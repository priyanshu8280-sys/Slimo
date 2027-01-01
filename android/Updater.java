package com.slimo.compressor;

import android.app.*;
import android.content.*;
import android.content.pm.PackageInstaller;
import android.net.Uri;
import android.os.*;
import android.provider.Settings;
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
    private static final String PAGE = "https://github.com/priyanshu8280-sys/Slimo/releases/latest";
    private static final String BASE = PAGE + "/download/";
    private static final long EVERY = 6 * 3600_000L; // the app can stay open for days, so look again now and then
    private static final Handler ui = new Handler(Looper.getMainLooper());
    private static long last = -EVERY;
    private static boolean busy;
    private static MainActivity screen; // the open screen, or null

    // All fields above are only touched on the main thread.

    /** Called each time the app comes to the front. */
    static void opened(MainActivity a, boolean choosingFiles) {
        screen = a;
        SharedPreferences p = a.getSharedPreferences("update", 0);
        if (p.getBoolean("allowing", false)) { // back from the settings page; Android may have restarted the app meanwhile
            p.edit().remove("allowing").apply();
            if (a.getPackageManager().canRequestPackageInstalls()) { check(true, true); return; }
            say("Slimo was not allowed to install the update");
        }
        if (!choosingFiles && SystemClock.elapsedRealtime() - last >= EVERY) check(false, false);
    }
    static void closed(MainActivity a) { if (screen == a) screen = null; }

    /** asked = the person tapped the button, so always answer. go = they already said yes to the update. */
    static void check(boolean asked, boolean go) {
        if (busy || screen == null) return;
        Context c = screen.getApplicationContext();
        busy = true; last = SystemClock.elapsedRealtime();
        if (asked) label("Checking…", true);
        new Thread(() -> {
            try {
                JSONObject j = new JSONObject(new String(retry(() -> read("version.json", null)), StandardCharsets.UTF_8));
                boolean newer = j.getLong("code") > c.getPackageManager().getPackageInfo(c.getPackageName(), 0).getLongVersionCode();
                ui.post(() -> {
                    idle();
                    if (!newer) { if (asked) say("You have the newest Slimo"); return; }
                    label("Update", false);
                    if (go) fetch(c, j.optString("sha256")); else offer(j);
                });
            } catch (Exception e) {
                Log.w("Slimo", "Update check failed", e);
                ui.post(() -> { idle(); last = -EVERY; if (asked) say("Could not check. Turn on the internet and try again"); });
            }
        }).start();
    }

    private static void offer(JSONObject j) {
        if (screen == null || screen.isFinishing()) { last = -EVERY; return; }
        String notes = j.optString("notes");
        Context c = screen.getApplicationContext();
        new AlertDialog.Builder(screen).setTitle("Slimo " + j.optString("name") + " is ready")
                .setMessage(notes.isEmpty() ? "A new version is available." : notes)
                .setPositiveButton("Update", (d, w) -> { if (allowed()) fetch(c, j.optString("sha256")); })
                .setNegativeButton("Later", null).show();
    }

    /** Android wants a one-time yes before an app may install anything. Asked before the download, so nothing is lost on the way. */
    private static boolean allowed() {
        MainActivity a = screen;
        if (a == null) return false;
        if (a.getPackageManager().canRequestPackageInstalls()) return true;
        new AlertDialog.Builder(a).setTitle("One step, only once")
                .setMessage("On the next screen, turn on the switch for Slimo. Then come back here and the update starts by itself.")
                .setPositiveButton("Open settings", (d, w) -> {
                    a.getSharedPreferences("update", 0).edit().putBoolean("allowing", true).commit(); // commit: the app may be closed right away
                    try { a.startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + a.getPackageName()))); }
                    catch (ActivityNotFoundException e) { a.getSharedPreferences("update", 0).edit().remove("allowing").apply(); failed("This phone has no setting for it."); }
                }).setNegativeButton("Later", null).show();
        return false;
    }

    private static void fetch(Context c, String sha) {
        if (busy) return;
        busy = true;
        label("Downloading…", true);
        new Thread(() -> {
            byte[] apk;
            try {
                apk = retry(() -> {
                    byte[] b = read("Slimo.apk", n -> ui.post(() -> label("Downloading " + n + "%", true)));
                    StringBuilder hex = new StringBuilder();
                    for (byte x : MessageDigest.getInstance("SHA-256").digest(b)) hex.append(String.format("%02x", x));
                    if (!hex.toString().equalsIgnoreCase(sha)) throw new IOException("The download does not match");
                    return b;
                });
            } catch (Exception e) { Log.w("Slimo", "Download failed", e); ui.post(() -> failed("The download stopped. Check your internet.")); return; }
            ui.post(() -> { label("Installing…", true); say("If Google asks, tap Scan app. Slimo closes when the update is done"); });
            try { Thread.sleep(1500); install(c, apk); } // a moment to read the message
            catch (Exception e) { Log.w("Slimo", "Install failed", e); ui.post(() -> failed("Your phone did not start the install.")); }
        }).start();
    }

    private static void install(Context c, byte[] apk) throws IOException {
        PackageInstaller pi = c.getPackageManager().getPackageInstaller();
        for (PackageInstaller.SessionInfo old : pi.getMySessions()) try { pi.abandonSession(old.getSessionId()); } catch (RuntimeException ignored) { } // half-finished tries
        PackageInstaller.SessionParams p = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
        p.setAppPackageName(c.getPackageName());
        if (Build.VERSION.SDK_INT >= 31) p.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED);
        try (PackageInstaller.Session s = pi.openSession(pi.createSession(p))) {
            try (OutputStream o = s.openWrite("slimo", 0, apk.length)) { o.write(apk); s.fsync(o); }
            int flags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0);
            s.commit(PendingIntent.getBroadcast(c, 1, new Intent(c, UpdateReceiver.class), flags).getIntentSender());
        }
    }

    /** Android's answer about the install, passed on by UpdateReceiver. A finished update closes the app, so success rarely arrives here. */
    static void answer(Context c, int status, Intent ask, String detail) {
        if (status == PackageInstaller.STATUS_PENDING_USER_ACTION && ask != null) {
            try { if (screen != null) screen.startActivity(ask); else c.startActivity(ask.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); }
            catch (RuntimeException e) { Log.w("Slimo", "Could not ask", e); failed("Your phone did not show the install question."); }
            return;
        }
        if (status == PackageInstaller.STATUS_SUCCESS) { idle(); return; }
        Log.w("Slimo", "Install answer " + status + ": " + detail);
        if (detail != null && detail.contains("VERIFICATION")) { // Google Play Protect said no, or the person tapped "Don't install app"
            failed("Google Play Protect stopped it. It does this for apps that are not from the Play Store.\n\nTap Try again, then tap Scan app when Google asks."); return;
        }
        if (status == PackageInstaller.STATUS_FAILURE_ABORTED) { idle(); label("Update", false); say("The update was stopped"); return; }
        failed(status == PackageInstaller.STATUS_FAILURE_STORAGE ? "Your phone is full. Free some space first."
                : status == PackageInstaller.STATUS_FAILURE_BLOCKED ? "Your phone blocked it." : "Your phone refused it" + (detail == null ? "." : ":\n" + detail));
    }

    private static void failed(String why) {
        idle(); label("Update", false); // not offered again by itself for a while: the button stays
        if (screen == null || screen.isFinishing()) return;
        MainActivity a = screen;
        new AlertDialog.Builder(a).setTitle("The update did not finish")
                .setMessage(why)
                .setPositiveButton("Try again", (d, w) -> { if (allowed()) check(true, true); })
                .setNeutralButton("Download page", (d, w) -> { try { a.startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(PAGE))); } catch (ActivityNotFoundException e) { say("No browser was found"); } })
                .setNegativeButton("Later", null).show();
    }

    private static void idle() { busy = false; label("Check for update", false); }
    private static String text = "Check for update";
    private static boolean working;
    private static void label(String t, boolean w) { text = t; working = w; showLabel(); }
    /** Also called when the page has just loaded. */
    static void showLabel() { if (screen != null) screen.updateLabel(text, working); }
    private static void say(String s) { if (screen != null) Toast.makeText(screen, s, Toast.LENGTH_LONG).show(); }

    interface Progress { void at(int percent); }

    private static byte[] read(String name, Progress progress) throws IOException {
        HttpURLConnection h = (HttpURLConnection) new URL(BASE + name).openConnection();
        h.setConnectTimeout(10000); h.setReadTimeout(20000); h.setUseCaches(false);
        try (InputStream in = h.getInputStream()) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] b = new byte[65536];
            int size = h.getContentLength(), shown = -1;
            for (int n; (n = in.read(b)) > 0; ) {
                out.write(b, 0, n);
                int now = size > 0 ? (int) (out.size() * 100L / size) : -1;
                if (progress != null && now > shown) progress.at(shown = now);
            }
            return out.toByteArray();
        } finally { h.disconnect(); }
    }

    /** Three tries with a short wait in between, so a brief loss of connection does not matter. */
    private static byte[] retry(Callable<byte[]> job) throws Exception {
        for (int n = 1; n < 3; n++) try { return job.call(); } catch (Exception e) { Log.w("Slimo", "Try " + n + " failed", e); Thread.sleep(n * 1500L); }
        return job.call();
    }
}
