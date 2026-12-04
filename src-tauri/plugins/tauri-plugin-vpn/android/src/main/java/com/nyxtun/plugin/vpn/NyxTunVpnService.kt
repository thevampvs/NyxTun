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
import androidx.core.app.NotificationCompat
import hev.htproxy.TProxyService
import java.io.BufferedReader
import java.io.File
import java.io.InputStreamReader
import java.util.concurrent.atomic.AtomicBoolean

class NyxTunVpnService : VpnService() {

    companion object {
        const val ACTION_START = "com.nyxtun.plugin.vpn.START"
        const val ACTION_STOP = "com.nyxtun.plugin.vpn.STOP"
        const val EXTRA_CONFIG_PATH = "config_path"
        const val EXTRA_MIXED_PORT = "mixed_port"
        const val EXTRA_SPLIT_MODE = "split_mode"
        const val EXTRA_SPLIT_APPS = "split_apps"
        const val EXTRA_SERVER_NAME = "server_name"
        const val EXTRA_SILENT_NOTIF = "silent_notif"

        private const val CHANNEL_ID = "nyxtun_vpn_channel"
        private const val CHANNEL_SILENT_ID = "nyxtun_vpn_silent"
        private const val NOTIF_ID = 1001

        val isRunning = AtomicBoolean(false)
        @Volatile
        var lastError: String? = null
    }

    private var tunPfd: ParcelFileDescriptor? = null
    private var singboxProcess: Process? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_STOP -> {
                stopTunnel()
                stopSelf()
                return START_NOT_STICKY
            }
            ACTION_START -> {
                val configPath = intent.getStringExtra(EXTRA_CONFIG_PATH) ?: ""
                val mixedPort = intent.getIntExtra(EXTRA_MIXED_PORT, 10808)
                val splitMode = intent.getStringExtra(EXTRA_SPLIT_MODE) ?: "all"
                val splitApps = intent.getStringArrayListExtra(EXTRA_SPLIT_APPS) ?: arrayListOf()
                val serverName = intent.getStringExtra(EXTRA_SERVER_NAME) ?: ""
                val silentNotif = intent.getBooleanExtra(EXTRA_SILENT_NOTIF, false)

                startForegroundWithNotification(serverName, silentNotif)
                Thread {
                    startTunnel(configPath, mixedPort, splitMode, splitApps)
                }.start()
                return START_STICKY
            }
        }
        return START_STICKY
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        // Keep VPN tunnel alive in background when user swipes the app from Recents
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
            startForeground(NOTIF_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
        } else {
            startForeground(NOTIF_ID, notif)
        }
    }

    @Synchronized
    private fun startTunnel(
        configPath: String,
        mixedPort: Int,
        splitMode: String,
        splitApps: List<String>
    ) {
        stopTunnel()
        lastError = null

        try {
            val nativeDir = applicationInfo.nativeLibraryDir
            val sbFile = File(nativeDir, "libsingbox.so")
            if (!sbFile.exists()) {
                lastError = "libsingbox.so not found in $nativeDir"
                stopSelf()
                return
            }

            val pb = ProcessBuilder(sbFile.absolutePath, "run", "-c", configPath)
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

            Thread.sleep(400)
            if (!proc.isAlive) {
                val errMsg = synchronized(errBuf) { errBuf.toString().trim() }
                lastError = errMsg.ifEmpty { "sing-box exited with code ${proc.exitValue()}" }
                stopTunnel()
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

            when (splitMode) {
                "include" -> {
                    var addedAny = false
                    for (pkg in splitApps) {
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
                    for (pkg in splitApps) {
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
                lastError = "Failed to establish Android VPN interface"
                stopTunnel()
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
                  port: $mixedPort
                  address: 127.0.0.1
                  udp: 'udp'

                misc:
                  task-stack-size: 86016
                """.trimIndent()
            )

            val started = TProxyService.TProxyStartService(ymlFile.absolutePath, pfd.fd)
            if (!started) {
                lastError = "Failed to start hev-socks5-tunnel"
                stopTunnel()
                stopSelf()
                return
            }

            isRunning.set(true)
        } catch (ex: Exception) {
            lastError = ex.message ?: "Unexpected Android VPN error"
            stopTunnel()
            stopSelf()
        }
    }

    @Synchronized
    private fun stopTunnel() {
        isRunning.set(false)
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
    }

    override fun onRevoke() {
        stopTunnel()
        stopSelf()
        super.onRevoke()
    }

    override fun onDestroy() {
        stopTunnel()
        super.onDestroy()
    }
}
