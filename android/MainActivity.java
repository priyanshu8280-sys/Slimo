package com.slimo.compressor;

import android.app.Activity;
import android.content.*;
import android.content.res.Configuration;
import android.graphics.Insets;
import android.net.Uri;
import android.os.*;
import android.provider.MediaStore;
import android.util.Base64;
import android.view.*;
import android.webkit.*;
import android.widget.FrameLayout;
import android.widget.Toast;
import java.io.*;
import java.util.*;

/** Shows the compressor page from the app's own assets, and connects it to Android's file picker and Downloads folder. */
public class MainActivity extends Activity {
    private static final String HOST = "appassets.androidplatform.net"; // reserved by Google for in-app content
    private static final String HOME = "https://" + HOST + "/index.html";
    private static final int PICK = 1;
    private FrameLayout frame;
    private WebView web;
    private ValueCallback<Uri[]> picking;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        frame = new FrameLayout(this);
        frame.setOnApplyWindowInsetsListener((v, in) -> {
            if (Build.VERSION.SDK_INT >= 30) {
                Insets i = in.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                v.setPadding(i.left, i.top, i.right, i.bottom);
                return WindowInsets.CONSUMED;
            }
            v.setPadding(in.getSystemWindowInsetLeft(), in.getSystemWindowInsetTop(), in.getSystemWindowInsetRight(), in.getSystemWindowInsetBottom());
            return in.consumeSystemWindowInsets();
        });
        setContentView(frame);
        paint();
        openPage();
    }

    /** Matches the frame and the status bar icons to light or dark, without restarting and losing the list. */
    private void paint() {
        frame.setBackgroundColor(getColor(R.color.page));
        if (web != null) web.setBackgroundColor(getColor(R.color.page));
        boolean night = (getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
        getWindow().setStatusBarColor(getColor(R.color.page));
        getWindow().setNavigationBarColor(getColor(R.color.page));
        getWindow().getDecorView().setSystemUiVisibility(night ? 0 : View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
    }

    @Override protected void onStart() { super.onStart(); Updater.opened(this, picking != null); }

    /** Shows what the updater is doing on the page's own button. */
    void updateLabel(String text, boolean working) {
        if (web != null) web.evaluateJavascript("window.showUpdate&&showUpdate(" + org.json.JSONObject.quote(text) + "," + working + ")", null);
    }

    @Override public void onConfigurationChanged(Configuration c) { super.onConfigurationChanged(c); paint(); }

    private void openPage() {
        web = new WebView(this);
        web.setBackgroundColor(getColor(R.color.page));
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true); // remembers the chosen quality
        s.setAllowFileAccess(false);
        s.setBlockNetworkLoads(true); // the page that handles files has no internet access; only Updater does
        web.addJavascriptInterface(new Saver(), "AndroidSaver");
        web.setWebViewClient(new WebViewClient() {
            @Override public void onPageFinished(WebView v, String url) { Updater.showLabel(); }
            @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
                Uri u = r.getUrl();
                if (!HOST.equals(u.getHost())) return null;
                String path = u.getPath().substring(1);
                String type = path.endsWith(".html") ? "text/html" : path.endsWith(".js") ? "text/javascript"
                        : path.endsWith(".css") ? "text/css" : path.endsWith(".svg") ? "image/svg+xml" : "application/octet-stream";
                try { return new WebResourceResponse(type, "utf-8", getAssets().open(path)); }
                catch (IOException e) { return new WebResourceResponse("text/plain", "utf-8", 404, "Not found", null, new ByteArrayInputStream(new byte[0])); }
            }
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) { return !HOST.equals(r.getUrl().getHost()); }
            @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) {
                frame.removeView(v); v.destroy();
                if (picking != null) picking = null;
                toast("That file needed more memory than this phone has free");
                openPage();
                return true;
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> result, FileChooserParams p) {
                if (picking != null) picking.onReceiveValue(null);
                picking = result;
                Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*")
                        .putExtra(Intent.EXTRA_MIME_TYPES, new String[]{"image/*", "application/pdf"})
                        .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                try { startActivityForResult(i, PICK); }
                catch (ActivityNotFoundException e) { picking = null; toast("No file picker was found on this phone"); return false; }
                return true;
            }
        });
        frame.addView(web, new FrameLayout.LayoutParams(-1, -1));
        web.loadUrl(HOME);
    }

    @Override protected void onActivityResult(int code, int result, Intent data) {
        super.onActivityResult(code, result, data);
        if (code != PICK || picking == null) return;
        List<Uri> uris = new ArrayList<>();
        if (result == RESULT_OK && data != null) {
            ClipData clip = data.getClipData();
            if (clip != null) for (int i = 0; i < clip.getItemCount(); i++) uris.add(clip.getItemAt(i).getUri());
            else if (data.getData() != null) uris.add(data.getData());
        }
        picking.onReceiveValue(uris.isEmpty() ? null : uris.toArray(new Uri[0]));
        picking = null;
    }

    /** Back closes the before and after view first; otherwise the app goes to the background and keeps its list. */
    @Override public void onBackPressed() {
        web.evaluateJavascript("(()=>{const d=document.querySelector('dialog[open]');if(d)d.close();return !!d})()",
                closed -> { if (!"true".equals(closed)) moveTaskToBack(true); });
    }

    @Override protected void onDestroy() { Updater.closed(this); frame.removeAllViews(); web.destroy(); super.onDestroy(); }

    private void toast(String text) { runOnUiThread(() -> Toast.makeText(this, text, Toast.LENGTH_LONG).show()); }

    /** Receives a finished file from the page in pieces and writes it to Downloads. Called on WebView's own thread. */
    private class Saver {
        private Uri uri;
        private OutputStream out;

        @JavascriptInterface public void checkUpdate() { runOnUiThread(() -> Updater.check(true, false)); }
        @JavascriptInterface public String version() {
            try { return getPackageManager().getPackageInfo(getPackageName(), 0).versionName; }
            catch (android.content.pm.PackageManager.NameNotFoundException e) { return ""; }
        }
        @JavascriptInterface public synchronized boolean begin(String name, String mime) {
            cancel();
            ContentValues v = new ContentValues();
            v.put(MediaStore.Downloads.DISPLAY_NAME, name);
            v.put(MediaStore.Downloads.MIME_TYPE, mime);
            v.put(MediaStore.Downloads.IS_PENDING, 1);
            try {
                uri = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
                out = new BufferedOutputStream(getContentResolver().openOutputStream(uri));
                return true;
            } catch (Exception e) { cancel(); return false; }
        }
        @JavascriptInterface public synchronized boolean write(String base64) {
            try { out.write(Base64.decode(base64, Base64.DEFAULT)); return true; }
            catch (Exception e) { cancel(); return false; }
        }
        @JavascriptInterface public synchronized boolean end() {
            try {
                out.close(); out = null;
                ContentValues v = new ContentValues();
                v.put(MediaStore.Downloads.IS_PENDING, 0);
                getContentResolver().update(uri, v, null, null);
                uri = null;
                return true;
            } catch (Exception e) { cancel(); return false; }
        }
        @JavascriptInterface public synchronized void cancel() {
            try { if (out != null) out.close(); } catch (IOException ignored) { }
            if (uri != null) getContentResolver().delete(uri, null, null);
            out = null; uri = null;
        }
    }
}
