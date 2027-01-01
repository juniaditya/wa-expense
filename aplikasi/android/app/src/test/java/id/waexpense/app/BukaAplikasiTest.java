package id.waexpense.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;
import static org.robolectric.Shadows.shadowOf;

import android.app.Application;
import android.content.ComponentName;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.content.pm.SigningInfo;
import android.net.Uri;
import android.os.Binder;
import android.support.customtabs.ICustomTabsService;
import com.google.androidbrowserhelper.trusted.LauncherActivity;
import java.lang.reflect.Proxy;
import java.util.ArrayList;
import java.util.List;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.android.controller.ActivityController;
import org.robolectric.annotation.Config;
import org.robolectric.annotation.Implementation;
import org.robolectric.annotation.Implements;
import org.robolectric.annotation.RealObject;
import org.robolectric.shadow.api.Shadow;
import org.robolectric.shadows.ShadowApplicationPackageManager;
import org.robolectric.shadows.ShadowLooper;

/** Membuka aplikasi seperti mengetuk ikonnya. v1.0.0 langsung tertutup di sini. */
@RunWith(RobolectricTestRunner.class)
@Config(sdk = {28, 34}, shadows = BukaAplikasiTest.PaketKetat.class)
public class BukaAplikasiTest {
    static final String CHROME = "com.android.chrome";

    /** Seperti Android asli: mengatur komponen yang tidak ada di manifest adalah error. */
    @Implements(className = "android.app.ApplicationPackageManager")
    public static class PaketKetat extends ShadowApplicationPackageManager {
        static int dipanggil;
        @RealObject PackageManager asli;

        @Implementation
        protected void setComponentEnabledSetting(ComponentName name, int state, int flags) {
            if (name.getClassName().startsWith("org.robolectric.")) return; // Milik simulator sendiri.
            dipanggil++;
            try {
                PackageInfo info = asli.getPackageInfo(name.getPackageName(), PackageManager.GET_ACTIVITIES
                        | PackageManager.GET_SERVICES | PackageManager.GET_RECEIVERS | PackageManager.GET_PROVIDERS
                        | PackageManager.MATCH_DISABLED_COMPONENTS);
                for (android.content.pm.ComponentInfo[] group : new android.content.pm.ComponentInfo[][] {
                        info.activities, info.services, info.receivers, info.providers}) {
                    if (group == null) continue;
                    for (android.content.pm.ComponentInfo item : group) if (item.name.equals(name.getClassName())) return;
                }
            } catch (PackageManager.NameNotFoundException error) {
                throw new IllegalArgumentException(error);
            }
            throw new IllegalArgumentException("Component class " + name.getClassName() + " does not exist in " + name.getPackageName());
        }
    }

    private final Application app = RuntimeEnvironment.getApplication();
    private ActivityController<LauncherActivity> layar;

    /** Pustaka menutup salinan kedua, jadi layar tiap tes harus ditutup. */
    @After
    public void tutupLayar() {
        if (layar != null) layar.destroy();
    }

    @Before
    public void pasangChrome() throws Exception {
        PaketKetat.dipanggil = 0;
        PackageInfo chrome = new PackageInfo();
        chrome.packageName = CHROME;
        chrome.setLongVersionCode(700000000L);
        chrome.applicationInfo = new ApplicationInfo();
        chrome.applicationInfo.packageName = CHROME;
        chrome.signingInfo = Shadow.newInstanceOf(SigningInfo.class);
        shadowOf(chrome.signingInfo).setSignatures(new Signature[] {new Signature("c0ffee")});
        var pm = shadowOf(app.getPackageManager());
        pm.installPackage(chrome);

        ComponentName browser = new ComponentName(CHROME, "Browser");
        pm.addActivityIfNotPresent(browser);
        IntentFilter web = new IntentFilter(Intent.ACTION_VIEW);
        web.addCategory(Intent.CATEGORY_BROWSABLE);
        web.addCategory(Intent.CATEGORY_DEFAULT);
        web.addDataScheme("http");
        web.addDataScheme("https");
        pm.addIntentFilterForActivity(browser, web);

        ComponentName service = new ComponentName(CHROME, "CustomTabs");
        pm.addServiceIfNotPresent(service);
        IntentFilter tabs = new IntentFilter("android.support.customtabs.action.CustomTabsService");
        tabs.addCategory("androidx.browser.trusted.category.TrustedWebActivities");
        tabs.addCategory("androidx.browser.trusted.category.TrustedWebActivitySplashScreensV1");
        pm.addIntentFilterForService(service, tabs);
    }

    /** Chrome yang mendukung layar penuh: sesi diterima, dan gambar pembuka dicatat. */
    private List<Uri> chromeLayarPenuh() {
        List<Uri> gambar = new ArrayList<>();
        ICustomTabsService service = (ICustomTabsService) Proxy.newProxyInstance(getClass().getClassLoader(),
                new Class<?>[] {ICustomTabsService.class}, (self, method, args) -> {
                    if (method.getName().equals("receiveFile")) gambar.add((Uri) args[1]);
                    if (method.getReturnType() == boolean.class) return true;
                    return method.getReturnType() == int.class ? 0 : null;
                });
        Binder binder = new Binder();
        binder.attachInterface(service, "android.support.customtabs.ICustomTabsService");
        shadowOf(app).setComponentNameAndServiceForBindService(new ComponentName(CHROME, "CustomTabs"), binder);
        return gambar;
    }

    private Intent ketukIkon() throws Exception {
        Intent ikon = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        layar = Robolectric.buildActivity(LauncherActivity.class, ikon);
        LauncherActivity activity = layar.setup().get();
        activity.onEnterAnimationComplete();
        Intent dibuka = null;
        for (int i = 0; i < 100 && dibuka == null; i++) {
            ShadowLooper.runUiThreadTasksIncludingDelayedTasks();
            dibuka = shadowOf(app).getNextStartedActivity();
            if (dibuka == null) Thread.sleep(50);
        }
        assertTrue("langkah yang menutup v1.0.0 harus benar-benar dilewati", PaketKetat.dipanggil > 0);
        assertNotNull("Chrome harus dibuka", dibuka);
        assertEquals(CHROME, dibuka.getPackage());
        assertEquals("wa-expense-psi.vercel.app", dibuka.getData().getHost());
        return dibuka;
    }

    @Test
    public void mengetukIkonMembukaLayarPenuhDenganGambarPembuka() throws Exception {
        List<Uri> gambar = chromeLayarPenuh();
        Intent dibuka = ketukIkon();
        assertTrue(dibuka.getBooleanExtra("android.support.customtabs.extra.LAUNCH_AS_TRUSTED_WEB_ACTIVITY", false));
        assertEquals("gambar pembuka dikirim ke Chrome", 1, gambar.size());
        assertEquals("id.waexpense.app.fileprovider", gambar.get(0).getAuthority());
    }

    @Test
    public void chromeTanpaLayarPenuhTetapMembukaWebsite() throws Exception {
        Intent dibuka = ketukIkon();
        assertFalse(dibuka.getBooleanExtra("android.support.customtabs.extra.LAUNCH_AS_TRUSTED_WEB_ACTIVITY", false));
    }

    @Test
    public void alamatYangDibukaBenar() throws Exception {
        var info = app.getPackageManager().getActivityInfo(
                new ComponentName(app, LauncherActivity.class), PackageManager.GET_META_DATA);
        assertEquals("https://wa-expense-psi.vercel.app/dashboard/chat?app=" + app.getPackageManager().getPackageInfo(app.getPackageName(), 0).versionName,
                info.metaData.getString("android.support.customtabs.trusted.DEFAULT_URL"));
    }
}
