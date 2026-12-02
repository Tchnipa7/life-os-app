package app.lifeos.tracker;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

public class NotifyReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context ctx, Intent intent) {
        int id = intent.getIntExtra("id", 0);
        Notifs.show(ctx, id, intent.getStringExtra("title"), intent.getStringExtra("body"));
        Notifs.remove(ctx, id);
    }
}
