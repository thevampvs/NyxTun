package com.nyxtun.plugin.vpn

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.VpnService
import android.os.Build
import android.os.ParcelFileDescriptor
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import hev.htproxy.TProxyService
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedReader
import java.io.File
import java.io.InputStreamReader

data class VpnSessionParams(
    val configPath: String,
    val mixedPort: Int,
    val clashPort: Int,
    val clashSecret: String,
    val splitMode: String,
    val splitApps: List<String>,
    val serverName: String,
    val silentNotif: Boolean
)

class NyxTunVpnService : VpnService() {

    companion object {
        const val ACTION_START = "com.nyxtun.plugin.vpn.START"
        const val ACTION_STOP = "com.nyxtun.plugin.vpn.STOP"
        const val ACTION_UPDATE_NOTIF = "com.nyxtun.plugin.vpn.UPDATE_NOTIF"

        const val EXTRA_CONFIG_PATH = "config_path"
        const val EXTRA_MIXED_PORT = "mixed_port"
        const val EXTRA_CLASH_PORT = "clash_port"
        const val EXTRA_CLASH_SECRET = "clash_secret"
        const val EXTRA_SPLIT_MODE = "split_mode"
        const val EXTRA_SPLIT_APPS = "split_apps"
        const val EXTRA_SERVER_NAME = "server_name"
        const val EXTRA_SILENT_NOTIF = "silent_notif"

        const val SESSION_FILE = "vpn_session_params.json"
        const val STATUS_FILE = "vpn_status.json"
        const val NOTIF_ID = 1001

        private const val CHANNEL_ID = "nyxtun_vpn_channel"
        private const val CHANNEL_SILENT_ID = "nyxtun_vpn_silent"

        fun writeStatusFile(
            filesDir: File,
            state: String,
            error: String? = null,
            mixedPort: Int = 0,
            clashPort: Int = 0,
            clashSecret: String = "",
            serverName: String = ""
        ) {
            try {
                val obj = JSONObject().apply {
                    put("state", state)
                    put("error", error ?: JSONObject.NULL)
                    put("mixedPort", mixedPort)
                    put("clashPort", clashPort)
                    put("clashSecret", clashSecret)
                    put("serverName", serverName)
                    put("updatedAt", System.currentTimeMillis())
                }
                val tmp = File(filesDir, "$STATUS_FILE.tmp")
                val target = File(filesDir, STATUS_FILE)
                tmp.writeText(obj.toString())
                if (!tmp.renameTo(target)) {
                    target.writeText(obj.toString())
                    tmp.delete()
                }
            } catch (_: Exception) {
            }
        }
    }

    private var tunPfd: ParcelFileDescriptor? = null
    private var singboxProcess: Process? = null
    private var wakeLock: PowerManager.WakeLock? = null

    @Volatile
    private var userStopping = false

    @Volatile
    private var currentGeneration = 0L

    private fun saveSessionParams(params: VpnSessionParams) {
        try {
            val arr = JSONArray()
            for (pkg in params.splitApps) {
                arr.put(pkg)
            }
            val obj = JSONObject().apply {
                put("configPath", params.configPath)
                put("mixedPort", params.mixedPort)
                put("clashPort", params.clashPort)
                put("clashSecret", params.clashSecret)
                put("splitMode", params.splitMode)
                put("splitApps", arr)
                put("serverName", params.serverName)
                put("silentNotif", params.silentNotif)
            }
            val tmp = File(filesDir, "$SESSION_FILE.tmp")
            val target = File(filesDir, SESSION_FILE)
            tmp.writeText(obj.toString())
            if (!tmp.renameTo(target)) {
                target.writeText(obj.toString())
                tmp.delete()
            }
        } catch (_: Exception) {
        }
    }

    private fun loadSessionParams(): VpnSessionParams? {
        return try {
            val file = File(filesDir, SESSION_FILE)
            if (!file.exists()) return null
            val obj = JSONObject(file.readText())
            val apps = mutableListOf<String>()
            val arr = obj.optJSONArray("splitApps")
            if (arr != null) {
                for (i in 0 until arr.length()) {
                    val s = arr.optString(i, "")
                    if (s.isNotEmpty()) apps.add(s)
                }
            }
            val configPath = obj.optString("configPath", "")
            if (configPath.isEmpty() || !File(configPath).exists()) {
                return null
            }
            VpnSessionParams(
                configPath = configPath,
                mixedPort = obj.optInt("mixedPort", 10808),
                clashPort = obj.optInt("clashPort", 0),
                clashSecret = obj.optString("clashSecret", ""),
                splitMode = obj.optString("splitMode", "all"),
                splitApps = apps,
                serverName = obj.optString("serverName", ""),
                silentNotif = obj.optBoolean("silentNotif", false)
            )
        } catch (_: Exception) {
            null
        }
    }

    private fun deleteSessionParams() {
        try {
            File(filesDir, SESSION_FILE).delete()
        } catch (_: Exception) {
        }
    }

    private fun stopForegroundAndClearNotification() {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                stopForeground(STOP_FOREGROUND_REMOVE)
            } else {
                @Suppress("DEPRECATION")
                stopForeground(true)
            }
        } catch (_: Exception) {
        }
        try {
            getSystemService(NotificationManager::class.java)?.cancel(NOTIF_ID)
        } catch (_: Exception) {
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_STOP -> {
                userStopping = true
                currentGeneration++
                deleteSessionParams()
                writeStatusFile(filesDir, "stopped")
                stopTunnelInternal()
                stopForegroundAndClearNotification()
                stopSelf()
                return START_NOT_STICKY
            }
            ACTION_UPDATE_NOTIF -> {
                val serverName = intent.getStringExtra(EXTRA_SERVER_NAME) ?: ""
                val silentNotif = intent.getBooleanExtra(EXTRA_SILENT_NOTIF, false)
                loadSessionParams()?.let { old ->
                    saveSessionParams(old.copy(serverName = serverName, silentNotif = silentNotif))
                    if (tunPfd != null && singboxProcess?.isAlive == true) {
                        startForegroundWithNotification(serverName, silentNotif)
                        writeStatusFile(
                            filesDir = filesDir,
                            state = "running",
                            error = null,
                            mixedPort = old.mixedPort,
                            clashPort = old.clashPort,
                            clashSecret = old.clashSecret,
                            serverName = serverName
                        )
                    }
                }
                return START_STICKY
            }
            ACTION_START -> {
                val params = VpnSessionParams(
                    configPath = intent.getStringExtra(EXTRA_CONFIG_PATH) ?: "",
                    mixedPort = intent.getIntExtra(EXTRA_MIXED_PORT, 10808),
                    clashPort = intent.getIntExtra(EXTRA_CLASH_PORT, 0),
                    clashSecret = intent.getStringExtra(EXTRA_CLASH_SECRET) ?: "",
                    splitMode = intent.getStringExtra(EXTRA_SPLIT_MODE) ?: "all",
                    splitApps = intent.getStringArrayListExtra(EXTRA_SPLIT_APPS) ?: arrayListOf(),
                    serverName = intent.getStringExtra(EXTRA_SERVER_NAME) ?: "",
                    silentNotif = intent.getBooleanExtra(EXTRA_SILENT_NOTIF, false)
                )
                userStopping = false
                saveSessionParams(params)
                writeStatusFile(
                    filesDir = filesDir,
                    state = "starting",
                    mixedPort = params.mixedPort,
                    clashPort = params.clashPort,
                    clashSecret = params.clashSecret,
                    serverName = params.serverName
                )
                startForegroundWithNotification(params.serverName, params.silentNotif)
                val gen = ++currentGeneration
                Thread {
                    startTunnel(params, gen)
                }.start()
                return START_STICKY
            }
            else -> {
                // OS START_STICKY restart (intent == null) after background pressure or swipe
                val saved = loadSessionParams()
                if (saved == null) {
                    writeStatusFile(filesDir, "stopped")
                    stopForegroundAndClearNotification()
                    stopSelf()
                    return START_NOT_STICKY
                }
                userStopping = false
                startForegroundWithNotification(saved.serverName, saved.silentNotif)
                val gen = ++currentGeneration
                Thread {
                    startTunnel(saved, gen)
                }.start()
                return START_STICKY
            }
        }
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        // Tunnel lives in isolated :vpn process; keep it running when UI task is swiped away
        super.onTaskRemoved(rootIntent)
    }

    private fun startForegroundWithNotification(serverName: String, silentNotif: Boolean) {
        val nm = getSystemService(NotificationManager::class.java)
        val activeChannelId = if (silentNotif) CHANNEL_SILENT_ID else CHANNEL_ID

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            if (silentNotif) {
                val ch = NotificationChannel(
                    CHANNEL_SILENT_ID,
                    "NyxTun VPN (Silent)",
                    NotificationManager.IMPORTANCE_MIN
                ).apply {
                    setShowBadge(false)
                }
                nm?.createNotificationChannel(ch)
            } else {
                val ch = NotificationChannel(
                    CHANNEL_ID,
                    "NyxTun VPN",
                    NotificationManager.IMPORTANCE_LOW
                ).apply {
                    setShowBadge(false)
                }
                nm?.createNotificationChannel(ch)
            }
        }

        val stopIntent = Intent(this, NyxTunVpnService::class.java).apply {
            action = ACTION_STOP
        }
        val stopPending = PendingIntent.getService(
            this,
            0,
            stopIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val launchIntent = packageManager.getLaunchIntentForPackage(packageName)
        val openPending = if (launchIntent != null) {
            PendingIntent.getActivity(
                this,
                1,
                launchIntent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
        } else null

        val contentText = if (serverName.isNotBlank()) {
            "Connected • $serverName"
        } else {
            "Tunnel active • sing-box"
        }

        val builder = NotificationCompat.Builder(this, activeChannelId)
            .setContentTitle("NyxTun VPN")
            .setContentText(contentText)
            .setSmallIcon(android.R.drawable.ic_lock_lock)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .setContentIntent(openPending)
            .addAction(android.R.drawable.ic_menu_close_clear_cancel, "Disconnect", stopPending)

        if (silentNotif) {
            builder.setPriority(NotificationCompat.PRIORITY_MIN)
        } else {
            builder.setPriority(NotificationCompat.PRIORITY_LOW)
        }

        val notif: Notification = builder.build()

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            try {
                startForeground(NOTIF_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
            } catch (_: Exception) {
                startForeground(NOTIF_ID, notif)
            }
        } else {
            startForeground(NOTIF_ID, notif)
        }
    }

    private fun acquireWakeLock() {
        try {
            if (wakeLock?.isHeld == true) return
            val pm = getSystemService(PowerManager::class.java)
            wakeLock = pm?.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "nyxtun:vpn")?.apply {
                setReferenceCounted(false)
                acquire()
            }
        } catch (_: Exception) {
        }
    }

    private fun releaseWakeLock() {
        try {
            if (wakeLock?.isHeld == true) {
                wakeLock?.release()
            }
        } catch (_: Exception) {
        }
        wakeLock = null
    }

    @Synchronized
    private fun startTunnel(params: VpnSessionParams, gen: Long) {
        if (gen != currentGeneration || userStopping) return
        stopTunnelInternal()
        try {
            Runtime.getRuntime().exec(arrayOf("pkill", "-9", "-f", "libsingbox.so")).waitFor()
        } catch (_: Throwable) {
        }

        try {
            val nativeDir = applicationInfo.nativeLibraryDir
            val sbFile = File(nativeDir, "libsingbox.so")
            if (!sbFile.exists()) {
                val err = "libsingbox.so not found in $nativeDir"
                deleteSessionParams()
                writeStatusFile(filesDir, "error", error = err)
                stopForegroundAndClearNotification()
                stopSelf()
                return
            }

            acquireWakeLock()

            val pb = ProcessBuilder(sbFile.absolutePath, "run", "-c", params.configPath)
            pb.directory(filesDir)
            pb.redirectErrorStream(true)
            val proc = pb.start()
            singboxProcess = proc

            val errBuf = StringBuilder()
            Thread {
                try {
                    BufferedReader(InputStreamReader(proc.inputStream)).use { reader ->
                        var line: String?
                        while (reader.readLine().also { line = it } != null) {
                            val l = line ?: continue
                            if (l.contains("FATAL") || l.contains("ERROR") || l.contains("fatal")) {
                                synchronized(errBuf) {
                                    errBuf.append(l).append('\n')
                                }
                            }
                        }
                    }
                } catch (_: Exception) {
                }
            }.start()

            Thread.sleep(450)
            if (gen != currentGeneration || userStopping) {
                stopTunnelInternal()
                return
            }
            if (!proc.isAlive) {
                val errMsg = synchronized(errBuf) { errBuf.toString().trim() }
                    .ifEmpty { "sing-box exited with code ${proc.exitValue()}" }
                deleteSessionParams()
                writeStatusFile(filesDir, "error", error = errMsg)
                stopTunnelInternal()
                stopForegroundAndClearNotification()
                stopSelf()
                return
            }

            val builder = Builder()
                .setSession("NyxTun")
                .setMtu(8500)
                .addAddress("198.18.0.1", 30)
                .addRoute("0.0.0.0", 0)
                .addDnsServer("1.1.1.1")

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                builder.setMetered(false)
            }

            when (params.splitMode) {
                "include" -> {
                    var addedAny = false
                    for (pkg in params.splitApps) {
                        val clean = pkg.trim()
                        if (clean.isNotEmpty() && clean != packageName) {
                            try {
                                builder.addAllowedApplication(clean)
                                addedAny = true
                            } catch (_: Exception) {
                            }
                        }
                    }
                    if (!addedAny) {
                        builder.addDisallowedApplication(packageName)
                    }
                }
                "exclude" -> {
                    builder.addDisallowedApplication(packageName)
                    for (pkg in params.splitApps) {
                        val clean = pkg.trim()
                        if (clean.isNotEmpty() && clean != packageName) {
                            try {
                                builder.addDisallowedApplication(clean)
                            } catch (_: Exception) {
                            }
                        }
                    }
                }
                else -> {
                    builder.addDisallowedApplication(packageName)
                }
            }

            val pfd = builder.establish()
            if (pfd == null) {
                val err = "Failed to establish Android VPN interface"
                deleteSessionParams()
                writeStatusFile(filesDir, "error", error = err)
                stopTunnelInternal()
                stopForegroundAndClearNotification()
                stopSelf()
                return
            }
            tunPfd = pfd

            val ymlFile = File(filesDir, "hev-tunnel.yml")
            ymlFile.writeText(
                """
                tunnel:
                  name: tun0
                  mtu: 8500
                  multi-queue: false
                  ipv4: 198.18.0.1

                socks5:
                  port: ${params.mixedPort}
                  address: 127.0.0.1
                  udp: 'udp'

                misc:
                  task-stack-size: 86016
                """.trimIndent()
            )

            val started = TProxyService.TProxyStartService(ymlFile.absolutePath, pfd.fd)
            if (!started) {
                val err = "Failed to start hev-socks5-tunnel"
                deleteSessionParams()
                writeStatusFile(filesDir, "error", error = err)
                stopTunnelInternal()
                stopForegroundAndClearNotification()
                stopSelf()
                return
            }

            writeStatusFile(
                filesDir = filesDir,
                state = "running",
                error = null,
                mixedPort = params.mixedPort,
                clashPort = params.clashPort,
                clashSecret = params.clashSecret,
                serverName = params.serverName
            )

            // Watchdog thread: if sing-box crashes unexpectedly, clean up tunnel & notification so no ghost notification remains
            Thread {
                try {
                    val code = proc.waitFor()
                    if (gen == currentGeneration && !userStopping) {
                        val tailErr = synchronized(errBuf) { errBuf.toString().trim() }
                            .ifEmpty { "sing-box terminated unexpectedly ($code)" }
                        deleteSessionParams()
                        writeStatusFile(filesDir, "stopped", error = tailErr)
                        stopTunnelInternal()
                        stopForegroundAndClearNotification()
                        stopSelf()
                    }
                } catch (_: InterruptedException) {
                }
            }.start()
        } catch (ex: Exception) {
            val err = ex.message ?: "Unexpected Android VPN error"
            deleteSessionParams()
            writeStatusFile(filesDir, "error", error = err)
            stopTunnelInternal()
            stopForegroundAndClearNotification()
            stopSelf()
        }
    }

    @Synchronized
    private fun stopTunnelInternal() {
        try {
            if (TProxyService.TProxyIsRunning()) {
                TProxyService.TProxyStopService()
            }
        } catch (_: Throwable) {
        }

        try {
            tunPfd?.close()
        } catch (_: Exception) {
        }
        tunPfd = null

        try {
            singboxProcess?.destroy()
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                singboxProcess?.destroyForcibly()
            }
        } catch (_: Exception) {
        }
        singboxProcess = null

        releaseWakeLock()
    }

    override fun onRevoke() {
        userStopping = true
        currentGeneration++
        deleteSessionParams()
        writeStatusFile(filesDir, "stopped")
        stopTunnelInternal()
        stopForegroundAndClearNotification()
        stopSelf()
        super.onRevoke()
    }

    override fun onDestroy() {
        if (userStopping) {
            stopForegroundAndClearNotification()
        }
        stopTunnelInternal()
        super.onDestroy()
    }
}
