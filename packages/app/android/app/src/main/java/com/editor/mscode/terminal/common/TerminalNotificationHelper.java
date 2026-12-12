package com.editor.mscode.terminal.common;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.PowerManager;
import android.util.Log;

import androidx.core.app.NotificationCompat;

import com.editor.mscode.terminal.TerminalForegroundService;

/**
 * Common foreground notification, channel, and partial WakeLock helper shared by
 * both Native Termux and Proot Alpine terminal sessions.
 */
public final class TerminalNotificationHelper {

    private static final String TAG        = "TerminalNotifHelper";
    public  static final String CHANNEL_ID = "mscode_terminal";
    public  static final int    NOTIF_ID   = 1001;

    private final Service service;
    private PowerManager.WakeLock wakeLock;
    private boolean wakeLockHeld = false;
    private volatile boolean foregroundActive = false;

    public TerminalNotificationHelper(Service service) {
        this.service = service;
    }

    public void createChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel ch = new NotificationChannel(
                CHANNEL_ID,
                "MS Code Terminal",
                NotificationManager.IMPORTANCE_DEFAULT
            );
            ch.setDescription("Keeps terminal & LSP sessions alive in the background");
            ch.setShowBadge(false);
            NotificationManager nm = service.getSystemService(NotificationManager.class);
            if (nm != null) nm.createNotificationChannel(ch);
        }
    }

    /**
     * Defensive startForeground wrapper (never throws even on Android 15 FGS quota limits).
     */
    public boolean startOrUpdateForeground(String text) {
        try {
            Notification n = buildNotification(text);
            if (Build.VERSION.SDK_INT >= 34) {
                service.startForeground(NOTIF_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
            } else {
                service.startForeground(NOTIF_ID, n);
            }
            foregroundActive = true;
            return true;
        } catch (Throwable t) {
            Log.e(TAG, "startForeground failed — continuing without FGS protection", t);
            foregroundActive = false;
            try {
                NotificationManager nm = service.getSystemService(NotificationManager.class);
                if (nm != null) nm.notify(NOTIF_ID, buildNotification(text));
            } catch (Throwable ignored) {}
            return false;
        }
    }

    public void onForegroundTimeout() {
        foregroundActive = false;
        try {
            service.stopForeground(Service.STOP_FOREGROUND_DETACH);
        } catch (Throwable t) {
            Log.w(TAG, "stopForeground in onTimeout failed", t);
        }
    }

    public boolean isForegroundActive() {
        return foregroundActive;
    }

    public Notification buildNotification(String text) {
        Intent stopIntent = new Intent(service, TerminalForegroundService.class);
        stopIntent.setAction(TerminalForegroundService.ACTION_STOP);
        PendingIntent stopPi = PendingIntent.getService(
            service, 0, stopIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        Intent openIntent = service.getPackageManager().getLaunchIntentForPackage(service.getPackageName());
        PendingIntent contentPi = openIntent != null
            ? PendingIntent.getActivity(
                service, 0, openIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE)
            : null;

        NotificationCompat.Builder b = new NotificationCompat.Builder(service, CHANNEL_ID)
            .setContentTitle("MS Code Terminal")
            .setContentText(text)
            .setSmallIcon(android.R.drawable.ic_menu_manage)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .setPriority(NotificationCompat.PRIORITY_DEFAULT)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .addAction(android.R.drawable.ic_menu_close_clear_cancel, "Stop", stopPi);

        if (contentPi != null) b.setContentIntent(contentPi);
        return b.build();
    }

    public synchronized boolean acquireWakeLock() {
        if (wakeLockHeld) return false;
        if (wakeLock == null) {
            PowerManager pm = (PowerManager) service.getSystemService(Context.POWER_SERVICE);
            if (pm == null) return false;
            wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "MsCode:Terminal");
            wakeLock.setReferenceCounted(false);
        }
        wakeLock.acquire();
        wakeLockHeld = true;
        return true;
    }

    public synchronized boolean releaseWakeLock() {
        if (wakeLockHeld && wakeLock != null) {
            wakeLock.release();
            wakeLockHeld = false;
            return true;
        }
        return false;
    }

    public synchronized boolean isWakeLockHeld() {
        return wakeLockHeld;
    }
}
