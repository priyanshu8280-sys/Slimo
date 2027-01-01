package com.slimo.compressor;

import android.content.*;
import android.content.pm.PackageInstaller;

/** Hears back from Android's installer. Not exported, so other apps cannot reach it. */
public class UpdateReceiver extends BroadcastReceiver {
    @Override public void onReceive(Context c, Intent i) {
        Intent ask = i.getParcelableExtra(Intent.EXTRA_INTENT);
        Updater.answer(c, i.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE), ask, i.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE));
    }
}
