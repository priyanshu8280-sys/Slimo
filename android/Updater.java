package com.slimo.compressor;

import android.app.*;
import android.content.*;
import android.content.pm.PackageInstaller;
import android.os.*;
import android.util.Log;
import android.widget.Toast;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.concurrent.Callable;
import org.json.JSONObject;

/**
 * Looks for a newer Slimo on its public GitHub releases page and installs it. Nothing about the person or their files is sent.
 * Android itself refuses the file unless it is signed with the same key as the installed app.
 */
final class Updater {
    private static final String BASE = "https://github.com/priyanshu8280-sys/Slimo/releases/latest/download/";
    private static final long EVERY = 6 * 3600_000L; // the app can stay open for days, so look again now and then
    private static long last = -EVERY;
    private static boolean busy;

    static void check(Activity a) {
        long now = SystemClock.elapsedRealtime();
        if (busy || now - last < EVERY) return;
        last = now;
        new Thread(() -> {
            try {
                JSONObject j = new JSONObject(new String(retry(() -> read("version.json")), StandardCharsets.UTF_8));
                long mine = a.getPackageManager().getPackageInfo(a.getPackageName(), 0).getLongVersionCode();
                if (j.getLong("code") > mine) a.runOnUiThread(() -> { if (!a.isFinishing() && !a.isDestroyed()) offer(a, j); });
            } catch (Exception e) { last = -EVERY; Log.w("Slimo", "Update check failed", e); } // tries again next time the app is opened
        }).start();
    }

    private static void offer(Activity a, JSONObject j) {
        String notes = j.optString("notes");
        new AlertDialog.Builder(a).setTitle("Slimo " + j.optString("name") + " is ready")
                .setMessage(notes.isEmpty() ? "A new version is available." : notes)
                .setPositiveButton("Update", (d, w) -> fetch(a.getApplicationContext(), j.optString("sha256")))
                .setNegativeButton("Later", null).show();
    }

    private static void fetch(Context c, String sha) {
        if (busy) return;
        busy = true;
        say(c, "Downloading the update");
        new Thread(() -> {
            try {
                install(c, retry(() -> {
                    byte[] b = read("Slimo.apk");
                    StringBuilder hex = new StringBuilder();
                    for (byte x : MessageDigest.getInstance("SHA-256").digest(b)) hex.append(String.format("%02x", x));
                    if (!hex.toString().equalsIgnoreCase(sha)) throw new IOException("The download does not match");
                    return b;
                }));
            } catch (Exception e) { Log.w("Slimo", "Update failed", e); say(c, "The update could not be downloaded. Please try again later."); }
            last = -EVERY; busy = false; // offers it again next time if it was not installed
        }).start();
    }

    private static void install(Context c, byte[] apk) throws IOException {
        PackageInstaller.SessionParams p = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
        p.setAppPackageName(c.getPackageName());
        if (Build.VERSION.SDK_INT >= 31) p.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED);
        PackageInstaller pi = c.getPackageManager().getPackageInstaller();
        try (PackageInstaller.Session s = pi.openSession(pi.createSession(p))) {
            try (OutputStream o = s.openWrite("slimo", 0, apk.length)) { o.write(apk); s.fsync(o); }
            int flags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0);
            s.commit(PendingIntent.getBroadcast(c, 1, new Intent(c, UpdateReceiver.class), flags).getIntentSender());
        }
    }

    private static byte[] read(String name) throws IOException {
        HttpURLConnection h = (HttpURLConnection) new URL(BASE + name).openConnection();
        h.setConnectTimeout(10000); h.setReadTimeout(20000);
        try (InputStream in = h.getInputStream()) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] b = new byte[65536];
            for (int n; (n = in.read(b)) > 0; ) out.write(b, 0, n);
            return out.toByteArray();
        } finally { h.disconnect(); }
    }

    /** Three tries with a short wait in between, so a brief loss of connection does not matter. */
    private static byte[] retry(Callable<byte[]> job) throws Exception {
        for (int n = 1; n < 3; n++) try { return job.call(); } catch (Exception e) { Log.w("Slimo", "Try " + n + " failed", e); Thread.sleep(n * 2500L); }
        return job.call();
    }

    static void say(Context c, String s) { c.getMainExecutor().execute(() -> Toast.makeText(c, s, Toast.LENGTH_LONG).show()); }
}
