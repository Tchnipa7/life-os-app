package app.lifeos.tracker;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Alarms are wiped when the phone restarts or the app is updated: put them back. */
public class BootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context ctx, Intent intent) {
        Notifs.rescheduleAll(ctx);
        LifeOsWidget.refreshAll(ctx);
    }
}
