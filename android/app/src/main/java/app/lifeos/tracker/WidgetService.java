package app.lifeos.tracker;

import android.content.Context;
import android.content.Intent;
import android.widget.RemoteViews;
import android.widget.RemoteViewsService;

import org.json.JSONArray;
import org.json.JSONObject;

public class WidgetService extends RemoteViewsService {
    @Override
    public RemoteViewsFactory onGetViewFactory(Intent intent) {
        return new Factory(getApplicationContext());
    }

    static class Factory implements RemoteViewsFactory {
        private final Context ctx;
        private JSONArray habits = new JSONArray();

        Factory(Context ctx) { this.ctx = ctx; }

        @Override public void onCreate() { }
        @Override public void onDestroy() { }
        @Override public void onDataSetChanged() {
            JSONArray hs = Store.snapshot(ctx).optJSONArray("habits");
            habits = hs == null ? new JSONArray() : hs;
        }
        @Override public int getCount() { return habits.length(); }

        @Override
        public RemoteViews getViewAt(int position) {
            JSONObject h = habits.optJSONObject(position);
            RemoteViews r = new RemoteViews(ctx.getPackageName(), R.layout.widget_habit_row);
            if (h == null) return r;
            boolean done = h.optBoolean("done");
            r.setTextViewText(R.id.r_icon, h.optString("icon"));
            r.setTextViewText(R.id.r_name, h.optString("name"));
            r.setTextViewText(R.id.r_check, done ? "✓" : "");
            r.setInt(R.id.r_check, "setBackgroundResource", done ? R.drawable.w_check_on : R.drawable.w_check_off);
            r.setInt(R.id.r_root, "setBackgroundResource", done ? R.drawable.w_row_on : R.drawable.w_row);
            r.setOnClickFillInIntent(R.id.r_root, new Intent().putExtra("habitId", h.optString("id")));
            return r;
        }

        @Override public RemoteViews getLoadingView() { return null; }
        @Override public int getViewTypeCount() { return 1; }
        @Override public long getItemId(int position) { return position; }
        @Override public boolean hasStableIds() { return false; }
    }
}
