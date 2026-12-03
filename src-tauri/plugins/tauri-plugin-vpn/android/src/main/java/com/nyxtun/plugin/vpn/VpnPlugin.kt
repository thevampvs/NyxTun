package com.nyxtun.plugin.vpn

import android.app.Activity
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.net.VpnService
import android.os.Build
import androidx.activity.result.ActivityResult
import app.tauri.annotation.ActivityCallback
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSArray
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin

@InvokeArg
class StartVpnArgs {
    var configPath: String = ""
    var configJson: String = ""
    var mixedPort: Int = 10808
    var splitMode: String = "all"
    var splitApps: List<String> = emptyList()
}

@TauriPlugin
class VpnPlugin(private val activity: Activity) : Plugin(activity) {

    @Command
    fun startVpn(invoke: Invoke) {
        try {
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

    private fun launchServiceAndWait(invoke: Invoke) {
        try {
            val args = invoke.parseArgs(StartVpnArgs::class.java)
            NyxTunVpnService.lastError = null

            val svcIntent = Intent(activity, NyxTunVpnService::class.java).apply {
                action = NyxTunVpnService.ACTION_START
                putExtra(NyxTunVpnService.EXTRA_CONFIG_PATH, args.configPath)
                putExtra(NyxTunVpnService.EXTRA_MIXED_PORT, args.mixedPort)
                putExtra(NyxTunVpnService.EXTRA_SPLIT_MODE, args.splitMode)
                putStringArrayListExtra(NyxTunVpnService.EXTRA_SPLIT_APPS, ArrayList(args.splitApps))
            }

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                activity.startForegroundService(svcIntent)
            } else {
                activity.startService(svcIntent)
            }

            Thread {
                val deadline = System.currentTimeMillis() + 3500L
                while (System.currentTimeMillis() < deadline) {
                    if (NyxTunVpnService.isRunning.get()) {
                        val ret = JSObject()
                        ret.put("running", true)
                        invoke.resolve(ret)
                        return@Thread
                    }
                    val err = NyxTunVpnService.lastError
                    if (err != null) {
                        invoke.reject(err)
                        return@Thread
                    }
                    Thread.sleep(80)
                }
                val err = NyxTunVpnService.lastError
                if (err != null) {
                    invoke.reject(err)
                } else {
                    val ret = JSObject()
                    ret.put("running", NyxTunVpnService.isRunning.get())
                    invoke.resolve(ret)
                }
            }.start()
        } catch (ex: Exception) {
            invoke.reject(ex.message ?: "Failed to start NyxTunVpnService")
        }
    }

    @Command
    fun stopVpn(invoke: Invoke) {
        try {
            val svcIntent = Intent(activity, NyxTunVpnService::class.java).apply {
                action = NyxTunVpnService.ACTION_STOP
            }
            activity.startService(svcIntent)
            NyxTunVpnService.isRunning.set(false)
            invoke.resolve(JSObject())
        } catch (ex: Exception) {
            invoke.reject(ex.message ?: "Failed to stop VPN")
        }
    }

    @Command
    fun isVpnRunning(invoke: Invoke) {
        val ret = JSObject()
        ret.put("running", NyxTunVpnService.isRunning.get())
        ret.put("error", NyxTunVpnService.lastError)
        invoke.resolve(ret)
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
