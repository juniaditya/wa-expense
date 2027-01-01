package id.waexpense.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;
import static org.robolectric.Shadows.shadowOf;

import android.app.Application;
import android.app.Notification;
import android.app.NotificationManager;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.Messenger;
import android.support.customtabs.trusted.ITrustedWebActivityService;
import com.google.androidbrowserhelper.trusted.DelegationService;
import com.google.androidbrowserhelper.trusted.NotificationPermissionRequestActivity;
import java.util.List;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.annotation.Config;
import org.robolectric.shadows.ShadowLooper;

/** Jalur notifikasi: browser menemukan layanannya, izin diminta, lalu notifikasi tampil atas nama aplikasi. */
@RunWith(RobolectricTestRunner.class)
@Config(sdk = {28, 34})
public class NotifikasiTest {
    private static final String IZIN = "android.permission.POST_NOTIFICATIONS";
    private final Application app = RuntimeEnvironment.getApplication();

    @Test
    public void browserMenemukanLayananDanIkonnya() {
        Intent cari = new Intent("android.support.customtabs.trusted.TRUSTED_WEB_ACTIVITY_SERVICE").setPackage(app.getPackageName());
        List<ResolveInfo> hasil = app.getPackageManager().queryIntentServices(cari, PackageManager.MATCH_ALL);
        assertEquals(1, hasil.size());
        assertEquals(DelegationService.class.getName(), hasil.get(0).serviceInfo.name);
        assertTrue(hasil.get(0).serviceInfo.exported);

        DelegationService layanan = Robolectric.setupService(DelegationService.class);
        assertEquals(R.drawable.ic_notifikasi, layanan.onGetSmallIconId());
        assertNotNull(layanan.onGetSmallIconBitmap().getParcelable("android.support.customtabs.trusted.SMALL_ICON_BITMAP"));
    }

    @Test
    public void pemanggilYangBelumDiverifikasiDitolak() {
        DelegationService layanan = Robolectric.setupService(DelegationService.class);
        ITrustedWebActivityService pintu = ITrustedWebActivityService.Stub.asInterface(layanan.onBind(new Intent()));
        assertThrows(SecurityException.class, pintu::getSmallIconId);
    }

    @Test
    public void notifikasiTampilSetelahDiizinkan() {
        shadowOf(app).grantPermissions(IZIN);
        DelegationService layanan = Robolectric.setupService(DelegationService.class);
        NotificationManager pengelola = app.getSystemService(NotificationManager.class);
        shadowOf(pengelola).setNotificationsEnabled(true);
        Notification isi = new Notification.Builder(app, "x").setSmallIcon(R.drawable.ic_notifikasi).setContentTitle("Kos jatuh tempo besok").build();
        assertTrue(layanan.onNotifyNotificationWithChannel("p#1", 7, isi, "Umum"));
        assertEquals(1, shadowOf(pengelola).size());
        shadowOf(pengelola).setNotificationsEnabled(false);
        assertFalse(layanan.onAreNotificationsEnabled("Umum"));
    }

    @Test
    public void layarIzinTidakMenutupAplikasi() {
        AtomicReference<Bundle> jawaban = new AtomicReference<>();
        Messenger penerima = new Messenger(new Handler(Looper.getMainLooper(), pesan -> { jawaban.set(pesan.getData()); return true; }));
        Intent minta = new Intent(app, NotificationPermissionRequestActivity.class).putExtra("notificationChannelName", "Umum").putExtra("messenger", penerima);
        assertNotNull(app.getPackageManager().resolveActivity(minta, 0));
        NotificationPermissionRequestActivity layar = Robolectric.buildActivity(NotificationPermissionRequestActivity.class, minta).create().get();
        layar.onRequestPermissionsResult(0, new String[] {IZIN}, new int[] {PackageManager.PERMISSION_GRANTED});
        ShadowLooper.runUiThreadTasksIncludingDelayedTasks();
        assertNotNull(jawaban.get());
        assertTrue(jawaban.get().containsKey("permissionStatus"));
    }
}
