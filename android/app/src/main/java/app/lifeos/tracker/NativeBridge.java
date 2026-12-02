package app.lifeos.tracker;

import android.Manifest;
import android.content.Context;
import android.content.pm.PackageManager;
import android.os.Build;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;

import org.json.JSONObject;

/** Methods the page can call as window.LifeOSNative.* (wrapped by bridge.js). */
public class NativeBridge {
    private final MainActivity activity;
    private final WebView web;
    private final Context ctx;

    NativeBridge(MainActivity activity, WebView web) {
        this.activity = activity;
        this.web = web;
        this.ctx = activity.getApplicationContext();
    }

    @JavascriptInterface public String prefGet(String key) {
        String v = Store.prefs(ctx).getString(key, null);
        return v == null ? "\u0000" : v;
    }
    @JavascriptInterface public void prefSet(String key, String value) { Store.prefs(ctx).edit().putString(key, value).commit(); }
    @JavascriptInterface public void prefRemove(String key) { Store.prefs(ctx).edit().remove(key).commit(); }

    @JavascriptInterface public String notifPermission() {
        if (Build.VERSION.SDK_INT >= 33 && ctx.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return "prompt";
        return "granted";
    }
    @JavascriptInterface public void requestNotifPermission() { activity.runOnUiThread(activity::askNotificationPermission); }
    @JavascriptInterface public String notifPending() { return Notifs.pendingIds(ctx).toString(); }
    @JavascriptInterface public void notifCancel(String idsJson) { Notifs.cancel(ctx, idsJson); }
    @JavascriptInterface public void notifSchedule(String json) { Notifs.schedule(ctx, json); }

    @JavascriptInterface public void widgetRefresh() { LifeOsWidget.refreshAll(ctx); }

    @JavascriptInterface public void httpPost(final String cbId, final String url, final String body) {
        new Thread(() -> {
            String res;
            boolean ok;
            try { res = Net.post(url, body); ok = true; }
            catch (Exception e) { res = String.valueOf(e.getMessage()); ok = false; }
            final String js = "window.__nativeHttpDone(" + JSONObject.quote(cbId) + "," + ok + "," + JSONObject.quote(res) + ")";
            web.post(() -> web.evaluateJavascript(js, null));
        }).start();
    }
}
