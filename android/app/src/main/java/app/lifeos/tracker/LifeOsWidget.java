package app.lifeos.tracker;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.widget.RemoteViews;

import org.json.JSONArray;
import org.json.JSONObject;

/** Home-screen widget: today's habits. Tap one to tick it, even when the app is closed. */
public class LifeOsWidget extends AppWidgetProvider {
    static final String TOGGLE = "app.lifeos.tracker.WIDGET_TOGGLE";

    public static void refreshAll(Context ctx) {
        AppWidgetManager m = AppWidgetManager.getInstance(ctx);
        int[] ids = m.getAppWidgetIds(new ComponentName(ctx, LifeOsWidget.class));
        for (int id : ids) update(ctx, m, id);
    }

    @Override
    public void onUpdate(Context ctx, AppWidgetManager m, int[] ids) {
        for (int id : ids) update(ctx, m, id);
    }

    static void update(Context ctx, AppWidgetManager m, int wid) {
        JSONObject snap = Store.snapshot(ctx);
        JSONArray hs = snap.optJSONArray("habits");
        int total = hs == null ? 0 : hs.length(), done = 0;
        for (int i = 0; i < total; i++) if (hs.optJSONObject(i).optBoolean("done")) done++;

        RemoteViews v = new RemoteViews(ctx.getPackageName(), R.layout.widget_lifeos);
        v.setTextViewText(R.id.w_title, Store.prettyToday());
        v.setTextViewText(R.id.w_score, total == 0 ? "" : done + "/" + total + " habits");
        v.setProgressBar(R.id.w_progress, Math.max(1, total), done, false);

        Intent svc = new Intent(ctx, WidgetService.class).putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, wid);
        svc.setData(Uri.parse(svc.toUri(Intent.URI_INTENT_SCHEME)));
        v.setRemoteAdapter(R.id.w_list, svc);
        v.setEmptyView(R.id.w_list, R.id.w_empty);

        Intent toggle = new Intent(ctx, LifeOsWidget.class).setAction(TOGGLE);
        v.setPendingIntentTemplate(R.id.w_list, PendingIntent.getBroadcast(ctx, 0, toggle, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_MUTABLE));
        PendingIntent open = PendingIntent.getActivity(ctx, 1, new Intent(ctx, MainActivity.class), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        v.setOnClickPendingIntent(R.id.w_header, open);
        v.setOnClickPendingIntent(R.id.w_empty, open);

        m.updateAppWidget(wid, v);
        m.notifyAppWidgetViewDataChanged(wid, R.id.w_list);
    }

    @Override
    public void onReceive(Context ctx, Intent intent) {
        super.onReceive(ctx, intent);
        if (!TOGGLE.equals(intent.getAction())) return;
        final String habitId = intent.getStringExtra("habitId");
        if (habitId == null) return;

        JSONObject snap = Store.snapshot(ctx);
        final String date = snap.optString("date");
        boolean nowDone = false;
        JSONArray hs = snap.optJSONArray("habits");
        try {
            if (hs != null) for (int i = 0; i < hs.length(); i++) {
                JSONObject h = hs.getJSONObject(i);
                if (habitId.equals(h.optString("id"))) { nowDone = !h.optBoolean("done"); h.put("done", nowDone); }
            }
        } catch (Exception ignored) { }
        Store.saveSnapshot(ctx, snap);
        final JSONObject entry = new JSONObject();
        try { entry.put("date", date).put("habitId", habitId).put("done", nowDone); } catch (Exception ignored) { }
        Store.queueAdd(ctx, entry); // the app applies this the next time it opens
        refreshAll(ctx);

        // Also try to send it to the sheet right away
        final String url = snap.optString("url"), key = snap.optString("key");
        final boolean done = nowDone;
        if (url.isEmpty()) return;
        final PendingResult pr = goAsync();
        new Thread(() -> {
            try {
                JSONObject op = new JSONObject().put("id", "w" + System.currentTimeMillis()).put("fn", "setHabit")
                        .put("args", new JSONArray().put(date).put(habitId).put(done));
                JSONObject body = new JSONObject().put("key", key).put("pull", false).put("ops", new JSONArray().put(op));
                JSONObject res = new JSONObject(Net.post(url, body.toString()));
                JSONArray results = res.optJSONArray("results");
                if (res.optBoolean("ok") && results != null && results.length() == 1 && results.getJSONObject(0).optBoolean("ok")) {
                    Store.queueRemove(ctx, entry);
                }
            } catch (Exception ignored) {
                // offline: the app will send it later
            } finally {
                pr.finish();
            }
        }).start();
    }
}
