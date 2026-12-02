package app.lifeos.tracker;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Build;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.Iterator;

/** Reminders scheduled on the phone (no server needed). The list is kept so it survives a reboot. */
final class Notifs {
    private Notifs() {}
    private static final String KEY = "notif_pending";
    static final String CHANNEL = "lifeos_reminders";

    private static synchronized JSONObject all(Context ctx) {
        try { return new JSONObject(Store.prefs(ctx).getString(KEY, "{}")); } catch (Exception e) { return new JSONObject(); }
    }
    private static synchronized void save(Context ctx, JSONObject o) { Store.prefs(ctx).edit().putString(KEY, o.toString()).commit(); }

    static JSONArray pendingIds(Context ctx) {
        JSONArray ids = new JSONArray();
        Iterator<String> it = all(ctx).keys();
        while (it.hasNext()) ids.put(Integer.parseInt(it.next()));
        return ids;
    }

    static synchronized void schedule(Context ctx, String json) {
        try {
            JSONArray arr = new JSONArray(json);
            JSONObject all = all(ctx);
            for (int i = 0; i < arr.length(); i++) {
                JSONObject n = arr.getJSONObject(i);
                all.put(String.valueOf(n.getInt("id")), n);
                setAlarm(ctx, n);
            }
            save(ctx, all);
        } catch (Exception ignored) { }
    }

    static synchronized void cancel(Context ctx, String idsJson) {
        try {
            JSONArray ids = new JSONArray(idsJson);
            JSONObject all = all(ctx);
            AlarmManager am = ctx.getSystemService(AlarmManager.class);
            for (int i = 0; i < ids.length(); i++) {
                String id = String.valueOf(ids.getInt(i));
                JSONObject n = all.optJSONObject(id);
                if (n != null) am.cancel(pending(ctx, n));
                all.remove(id);
            }
            save(ctx, all);
        } catch (Exception ignored) { }
    }

    static synchronized void remove(Context ctx, int id) {
        JSONObject all = all(ctx);
        all.remove(String.valueOf(id));
        save(ctx, all);
    }

    static synchronized void rescheduleAll(Context ctx) {
        JSONObject all = all(ctx);
        JSONObject keep = new JSONObject();
        long now = System.currentTimeMillis();
        Iterator<String> it = all.keys();
        while (it.hasNext()) {
            String k = it.next();
            JSONObject n = all.optJSONObject(k);
            if (n != null && n.optLong("at") > now) {
                try { keep.put(k, n); } catch (Exception ignored) { }
                setAlarm(ctx, n);
            }
        }
        save(ctx, keep);
    }

    private static PendingIntent pending(Context ctx, JSONObject n) {
        int id = n.optInt("id");
        Intent i = new Intent(ctx, NotifyReceiver.class).setAction("app.lifeos.NOTIFY." + id);
        i.putExtra("id", id).putExtra("title", n.optString("title")).putExtra("body", n.optString("body"));
        return PendingIntent.getBroadcast(ctx, id, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static void setAlarm(Context ctx, JSONObject n) {
        AlarmManager am = ctx.getSystemService(AlarmManager.class);
        long at = n.optLong("at");
        PendingIntent pi = pending(ctx, n);
        if (Build.VERSION.SDK_INT >= 31 && !am.canScheduleExactAlarms()) am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi);
        else am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi);
    }

    static void show(Context ctx, int id, String title, String body) {
        NotificationManager nm = ctx.getSystemService(NotificationManager.class);
        if (nm.getNotificationChannel(CHANNEL) == null) {
            NotificationChannel ch = new NotificationChannel(CHANNEL, "Reminders", NotificationManager.IMPORTANCE_HIGH);
            ch.setDescription("Morning plan, evening check-in, task and budget reminders");
            nm.createNotificationChannel(ch);
        }
        Intent open = new Intent(ctx, MainActivity.class).setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent pi = PendingIntent.getActivity(ctx, id, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Notification n = new Notification.Builder(ctx, CHANNEL)
                .setSmallIcon(R.drawable.ic_stat_lifeos)
                .setColor(0xFF2A78D6)
                .setContentTitle(title)
                .setContentText(body)
                .setStyle(new Notification.BigTextStyle().bigText(body))
                .setAutoCancel(true)
                .setContentIntent(pi)
                .build();
        nm.notify(id, n);
    }
}
