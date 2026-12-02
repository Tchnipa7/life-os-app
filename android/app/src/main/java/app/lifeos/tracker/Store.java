package app.lifeos.tracker;

import android.content.Context;
import android.content.SharedPreferences;

import org.json.JSONArray;
import org.json.JSONObject;

import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;

/** Shared storage between the app page and the widget. */
final class Store {
    private Store() {}
    static final TimeZone TZ = TimeZone.getTimeZone("Asia/Riyadh");

    static SharedPreferences prefs(Context ctx) {
        return ctx.getSharedPreferences("CapacitorStorage", Context.MODE_PRIVATE);
    }

    static String today() {
        SimpleDateFormat f = new SimpleDateFormat("yyyy-MM-dd", Locale.US);
        f.setTimeZone(TZ);
        return f.format(new Date());
    }

    static String prettyToday() {
        SimpleDateFormat f = new SimpleDateFormat("EEE d MMM", Locale.ENGLISH);
        f.setTimeZone(TZ);
        return f.format(new Date());
    }

    /** The app writes widget_snapshot; on a new day the ticks are reset for display. */
    static synchronized JSONObject snapshot(Context ctx) {
        try {
            JSONObject s = new JSONObject(prefs(ctx).getString("widget_snapshot", "{}"));
            String t = today();
            if (!t.equals(s.optString("date"))) {
                s.put("date", t);
                JSONArray hs = s.optJSONArray("habits");
                if (hs != null) for (int i = 0; i < hs.length(); i++) hs.getJSONObject(i).put("done", false);
            }
            return s;
        } catch (Exception e) {
            return new JSONObject();
        }
    }

    static synchronized void saveSnapshot(Context ctx, JSONObject s) {
        prefs(ctx).edit().putString("widget_snapshot", s.toString()).commit();
    }

    static synchronized void queueAdd(Context ctx, JSONObject entry) {
        try {
            JSONArray q = new JSONArray(prefs(ctx).getString("widget_queue", "[]"));
            q.put(entry);
            prefs(ctx).edit().putString("widget_queue", q.toString()).commit();
        } catch (Exception ignored) { }
    }

    static synchronized void queueRemove(Context ctx, JSONObject entry) {
        try {
            JSONArray q = new JSONArray(prefs(ctx).getString("widget_queue", "[]"));
            JSONArray out = new JSONArray();
            boolean removed = false;
            for (int i = 0; i < q.length(); i++) {
                JSONObject e = q.getJSONObject(i);
                boolean same = e.optString("date").equals(entry.optString("date")) && e.optString("habitId").equals(entry.optString("habitId"))
                        && e.optBoolean("done") == entry.optBoolean("done");
                if (same && !removed) { removed = true; continue; }
                out.put(e);
            }
            prefs(ctx).edit().putString("widget_queue", out.toString()).commit();
        } catch (Exception ignored) { }
    }
}
