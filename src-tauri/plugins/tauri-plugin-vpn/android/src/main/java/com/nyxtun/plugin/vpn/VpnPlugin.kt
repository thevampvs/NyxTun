package com.nyxtun.plugin.vpn

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.app.NotificationManager
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.Uri
import android.net.VpnService
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import androidx.activity.result.ActivityResult
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import app.tauri.annotation.ActivityCallback
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSArray
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import org.json.JSONObject
import java.io.File
import java.net.InetSocketAddress
import java.net.Socket

@InvokeArg
class StartVpnArgs {
    var configPath: String = ""
    var configJson: String = ""
    var mixedPort: Int = 10808
    var clashPort: Int = 0
    var clashSecret: String = ""
    var splitMode: String = "all"
    var splitApps: List<String> = emptyList()
    var serverName: String = ""
    var silentNotification: Boolean = false
}

@InvokeArg
class UpdateNotifArgs {
    var serverName: String = ""
    var silentNotification: Boolean = false
}

@InvokeArg
class SaveExportArgs {
    var fileName: String = "export.json"
    var content: String = ""
}

@TauriPlugin
class VpnPlugin(private val activity: Activity) : Plugin(activity) {

    @Volatile
    private var pendingExportContent: ByteArray? = null

    @Command
    fun startVpn(invoke: Invoke) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                val perm = Manifest.permission.POST_NOTIFICATIONS
                if (ContextCompat.checkSelfPermission(activity, perm) != PackageManager.PERMISSION_GRANTED) {
                    ActivityCompat.requestPermissions(activity, arrayOf(perm), 2001)
                }
            }
            val prepareIntent = VpnService.prepare(activity)
            if (prepareIntent != null) {
                startActivityForResult(invoke, prepareIntent, "onVpnPermissionResult")
            } else {
                launchServiceAndWait(invoke)
            }
        } catch (ex: Exception) {
            invoke.reject(ex.message ?: "Failed to prepare Android VPN")
        }
    }

    @ActivityCallback
    fun onVpnPermissionResult(invoke: Invoke, result: ActivityResult) {
        if (result.resultCode == Activity.RESULT_OK) {
            launchServiceAndWait(invoke)
        } else {
            invoke.reject("VPN permission denied")
        }
    }

    private fun readStatusJson(): JSONObject? {
        return try {
            val file = File(activity.filesDir, NyxTunVpnService.STATUS_FILE)
            if (!file.exists()) return null
            JSONObject(file.readText())
        } catch (_: Exception) {
            null
        }
    }

    private fun launchServiceAndWait(invoke: Invoke) {
        try {
            val args = invoke.parseArgs(StartVpnArgs::class.java)
            NyxTunVpnService.writeStatusFile(
                filesDir = activity.filesDir,
                state = "starting",
                error = null,
                mixedPort = args.mixedPort,
                clashPort = args.clashPort,
                clashSecret = args.clashSecret,
                serverName = args.serverName
            )

            val svcIntent = Intent(activity, NyxTunVpnService::class.java).apply {
                action = NyxTunVpnService.ACTION_START
                putExtra(NyxTunVpnService.EXTRA_CONFIG_PATH, args.configPath)
                putExtra(NyxTunVpnService.EXTRA_MIXED_PORT, args.mixedPort)
                putExtra(NyxTunVpnService.EXTRA_CLASH_PORT, args.clashPort)
                putExtra(NyxTunVpnService.EXTRA_CLASH_SECRET, args.clashSecret)
                putExtra(NyxTunVpnService.EXTRA_SPLIT_MODE, args.splitMode)
                putStringArrayListExtra(NyxTunVpnService.EXTRA_SPLIT_APPS, ArrayList(args.splitApps))
                putExtra(NyxTunVpnService.EXTRA_SERVER_NAME, args.serverName)
                putExtra(NyxTunVpnService.EXTRA_SILENT_NOTIF, args.silentNotification)
            }

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                activity.startForegroundService(svcIntent)
            } else {
                activity.startService(svcIntent)
            }

            Thread {
                val deadline = System.currentTimeMillis() + 5000L
                while (System.currentTimeMillis() < deadline) {
                    val st = readStatusJson()
                    if (st != null) {
                        val state = st.optString("state", "")
                        if (state == "running") {
                            val ret = JSObject().apply {
                                put("running", true)
                                put("mixedPort", st.optInt("mixedPort", args.mixedPort))
                                put("clashPort", st.optInt("clashPort", args.clashPort))
                                put("clashSecret", st.optString("clashSecret", args.clashSecret))
                            }
                            invoke.resolve(ret)
                            return@Thread
                        }
                        if (state == "error" || state == "stopped") {
                            val rawErr = if (!st.isNull("error")) st.optString("error", "") else ""
                            val err = rawErr.ifEmpty { "Failed to start VPN service" }
                            invoke.reject(err)
                            return@Thread
                        }
                    }
                    Thread.sleep(80)
                }
                val st = readStatusJson()
                if (st != null && st.optString("state", "") == "running") {
                    val ret = JSObject().apply {
                        put("running", true)
                        put("mixedPort", st.optInt("mixedPort", args.mixedPort))
                        put("clashPort", st.optInt("clashPort", args.clashPort))
                        put("clashSecret", st.optString("clashSecret", args.clashSecret))
                    }
                    invoke.resolve(ret)
                } else {
                    val rawErr = if (st != null && !st.isNull("error")) st.optString("error", "") else ""
                    val err = rawErr.ifEmpty { "Timed out waiting for Android VPN service" }
                    invoke.reject(err)
                }
            }.start()
        } catch (ex: Exception) {
            invoke.reject(ex.message ?: "Failed to start NyxTunVpnService")
        }
    }

    @Command
    fun stopVpn(invoke: Invoke) {
        try {
            try {
                File(activity.filesDir, NyxTunVpnService.SESSION_FILE).delete()
            } catch (_: Exception) {
            }
            NyxTunVpnService.writeStatusFile(activity.filesDir, "stopped")
            val svcIntent = Intent(activity, NyxTunVpnService::class.java).apply {
                action = NyxTunVpnService.ACTION_STOP
            }
            try {
                activity.startService(svcIntent)
            } catch (_: Exception) {
                try {
                    activity.stopService(Intent(activity, NyxTunVpnService::class.java))
                } catch (_: Exception) {
                }
            }
            try {
                activity.getSystemService(NotificationManager::class.java)?.cancel(NyxTunVpnService.NOTIF_ID)
            } catch (_: Exception) {
            }
            invoke.resolve(JSObject())
        } catch (ex: Exception) {
            invoke.reject(ex.message ?: "Failed to stop VPN")
        }
    }

    private fun isLocalPortAlive(port: Int): Boolean {
        if (port <= 0) return false
        return try {
            Socket().use { sock ->
                sock.connect(InetSocketAddress("127.0.0.1", port), 350)
                true
            }
        } catch (_: Exception) {
            false
        }
    }

    private fun hasActiveSystemVpn(): Boolean {
        return try {
            val cm = activity.getSystemService(ConnectivityManager::class.java) ?: return false
            val net = cm.activeNetwork
            val caps = if (net != null) cm.getNetworkCapabilities(net) else null
            if (caps?.hasTransport(NetworkCapabilities.TRANSPORT_VPN) == true) return true
            @Suppress("DEPRECATION")
            cm.allNetworks.any { n ->
                cm.getNetworkCapabilities(n)?.hasTransport(NetworkCapabilities.TRANSPORT_VPN) == true
            }
        } catch (_: Exception) {
            false
        }
    }

    @Command
    fun isVpnRunning(invoke: Invoke) {
        Thread {
            val st = readStatusJson()
            val state = st?.optString("state", "") ?: ""
            val mixedPort = st?.optInt("mixedPort", 0) ?: 0
            val clashPort = st?.optInt("clashPort", 0) ?: 0
            val clashSecret = st?.optString("clashSecret", "") ?: ""
            val rawErr = if (st != null && !st.isNull("error")) st.optString("error", "") else ""

            val actuallyRunning = (state == "running") &&
                (isLocalPortAlive(clashPort) || (hasActiveSystemVpn() && isLocalPortAlive(mixedPort)))

            if (actuallyRunning) {
                val ret = JSObject().apply {
                    put("running", true)
                    put("mixedPort", mixedPort)
                    put("clashPort", clashPort)
                    put("clashSecret", clashSecret)
                }
                invoke.resolve(ret)
            } else {
                // Clean up stale notification or leftover state if tunnel actually died
                if (state == "running") {
                    NyxTunVpnService.writeStatusFile(activity.filesDir, "stopped")
                    try {
                        File(activity.filesDir, NyxTunVpnService.SESSION_FILE).delete()
                    } catch (_: Exception) {
                    }
                    try {
                        activity.stopService(Intent(activity, NyxTunVpnService::class.java))
                    } catch (_: Exception) {
                    }
                    try {
                        activity.getSystemService(NotificationManager::class.java)?.cancel(NyxTunVpnService.NOTIF_ID)
                    } catch (_: Exception) {
                    }
                }
                val ret = JSObject().apply {
                    put("running", false)
                    if (rawErr.isNotEmpty()) {
                        put("error", rawErr)
                    }
                }
                invoke.resolve(ret)
            }
        }.start()
    }

    @Command
    fun updateNotification(invoke: Invoke) {
        try {
            val args = invoke.parseArgs(UpdateNotifArgs::class.java)
            val st = readStatusJson()
            if (st?.optString("state", "") == "running") {
                val svcIntent = Intent(activity, NyxTunVpnService::class.java).apply {
                    action = NyxTunVpnService.ACTION_UPDATE_NOTIF
                    putExtra(NyxTunVpnService.EXTRA_SERVER_NAME, args.serverName)
                    putExtra(NyxTunVpnService.EXTRA_SILENT_NOTIF, args.silentNotification)
                }
                activity.startService(svcIntent)
            }
            invoke.resolve(JSObject())
        } catch (ex: Exception) {
            invoke.reject(ex.message ?: "Failed to update notification")
        }
    }

    @Command
    fun saveExportDocument(invoke: Invoke) {
        try {
            val args = invoke.parseArgs(SaveExportArgs::class.java)
            pendingExportContent = args.content.toByteArray(Charsets.UTF_8)
            val intent = Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
                addCategory(Intent.CATEGORY_OPENABLE)
                type = "application/json"
                putExtra(Intent.EXTRA_TITLE, args.fileName)
            }
            startActivityForResult(invoke, intent, "onSaveExportResult")
        } catch (ex: Exception) {
            pendingExportContent = null
            invoke.reject(ex.message ?: "Failed to open Android save dialog")
        }
    }

    @ActivityCallback
    fun onSaveExportResult(invoke: Invoke, result: ActivityResult) {
        val bytes = pendingExportContent
        pendingExportContent = null
        if (result.resultCode != Activity.RESULT_OK) {
            invoke.resolve(JSObject().apply { put("saved", false) })
            return
        }
        val uri: Uri? = result.data?.data
        if (uri == null || bytes == null) {
            invoke.resolve(JSObject().apply { put("saved", false) })
            return
        }
        Thread {
            try {
                val out = activity.contentResolver.openOutputStream(uri, "wt")
                    ?: activity.contentResolver.openOutputStream(uri)
                    ?: throw IllegalStateException("ContentResolver returned null stream")
                out.use { stream ->
                    stream.write(bytes)
                    stream.flush()
                }
                invoke.resolve(JSObject().apply { put("saved", true) })
            } catch (ex: Exception) {
                invoke.reject(ex.message ?: "Failed to write export file")
            }
        }.start()
    }

    @Command
    fun isBatteryOptimizationIgnored(invoke: Invoke) {
        val ignored = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            val pm = activity.getSystemService(PowerManager::class.java)
            pm?.isIgnoringBatteryOptimizations(activity.packageName) ?: true
        } else {
            true
        }
        val ret = JSObject()
        ret.put("ignored", ignored)
        invoke.resolve(ret)
    }

    @SuppressLint("BatteryLife")
    @Command
    fun requestBatteryOptimization(invoke: Invoke) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                val intent = Intent(
                    Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
                    Uri.parse("package:${activity.packageName}")
                )
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                activity.startActivity(intent)
            }
            invoke.resolve(JSObject())
        } catch (ex: Exception) {
            invoke.reject(ex.message ?: "Failed to open battery optimization settings")
        }
    }

    @Command
    fun openNotificationSettings(invoke: Invoke) {
        try {
            val intent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).apply {
                    putExtra(Settings.EXTRA_APP_PACKAGE, activity.packageName)
                }
            } else {
                Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
                    data = Uri.parse("package:${activity.packageName}")
                }
            }
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            activity.startActivity(intent)
            invoke.resolve(JSObject())
        } catch (ex: Exception) {
            invoke.reject(ex.message ?: "Failed to open notification settings")
        }
    }

    @Command
    fun listInstalledApps(invoke: Invoke) {
        Thread {
            try {
                val pm = activity.packageManager
                val apps = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    pm.getInstalledApplications(PackageManager.ApplicationInfoFlags.of(0))
                } else {
                    @Suppress("DEPRECATION")
                    pm.getInstalledApplications(0)
                }

                val list = apps
                    .filter { info ->
                        info.packageName != activity.packageName &&
                            (pm.getLaunchIntentForPackage(info.packageName) != null ||
                                (info.flags and ApplicationInfo.FLAG_SYSTEM) == 0)
                    }
                    .map { it.packageName }
                    .distinct()
                    .sorted()

                val arr = JSArray()
                for (pkg in list) {
                    arr.put(pkg)
                }
                val ret = JSObject()
                ret.put("apps", arr)
                invoke.resolve(ret)
            } catch (ex: Exception) {
                invoke.reject(ex.message ?: "Failed to list installed apps")
            }
        }.start()
    }
}
