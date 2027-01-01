package com.slimo.compressor;

import android.content.*;
import android.content.pm.PackageInstaller;
import android.util.Log;

/** Hears back from Android's installer. Not exported, so other apps cannot reach it. */
public class UpdateReceiver extends BroadcastReceiver {
    @Override public void onReceive(Context c, Intent i) {
        int status = i.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
        if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            Intent ask = i.getParcelableExtra(Intent.EXTRA_INTENT);
            if (ask != null) c.startActivity(ask.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        } else if (status != PackageInstaller.STATUS_SUCCESS && status != PackageInstaller.STATUS_FAILURE_ABORTED) {
            Log.w("Slimo", "Install failed: " + i.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE));
            Updater.say(c, "The update could not be installed.");
        }
    }
}
