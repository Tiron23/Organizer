package app.organizer.mobile;

import android.Manifest;
import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.WindowManager;

import java.util.List;

// Unsichtbares Fenster, das beim Tippen auf das RMV-Widget kurz aufgeht und den Standort holt.
// Nötig, weil Android den Standort mit der Erlaubnis „Während der Nutzung“ nur einem sichtbaren Fenster gibt.
public class RmvLocateActivity extends Activity implements LocationListener {
    private static final long FRESH_MS = 2 * 60_000L;   // so alt darf ein bekannter Standort sein, um sofort zu gelten
    private static final long USABLE_MS = 10 * 60_000L; // Notlösung nach Ablauf der Wartezeit
    private static final long WAIT_MS = 7000;
    private static final float GOOD_M = 150;

    private final Handler handler = new Handler(Looper.getMainLooper());
    private LocationManager lm;
    private Location best;
    private boolean done;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        String dest = getIntent().getStringExtra(RmvWidget.EXTRA_DEST);
        boolean known = false;
        for (String d : RmvWidget.DEST) known |= d.equals(dest);
        if (!known) { finish(); return; }
        RmvWidget.beginSearch(this, dest);
        if (!RmvWidget.prefs(this).contains("token")) { end("Öffne einmal die Organizer-App."); return; }
        if (allowed()) start();
        else if (state == null) requestPermissions(new String[] { Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION }, 1);
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
        if (done) return;
        if (allowed()) start(); else end("Bitte den Standort für Organizer erlauben.");
    }

    private boolean allowed() {
        return checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
                || checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }

    private void start() {
        // Während der Suche bleibt der Startbildschirm bedienbar.
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE | WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE);
        lm = (LocationManager) getSystemService(Context.LOCATION_SERVICE);
        List<String> providers = lm.getProviders(true);
        providers.remove(LocationManager.PASSIVE_PROVIDER);
        for (String p : providers) consider(last(p));
        if (best != null && age(best) < FRESH_MS && best.getAccuracy() <= GOOD_M) { use(best); return; }
        if (providers.isEmpty()) { end("Bitte den Standort am Handy einschalten."); return; }
        for (String p : providers) {
            try { lm.requestLocationUpdates(p, 0, 0, this, Looper.getMainLooper()); }
            catch (SecurityException | IllegalArgumentException e) { /* Anbieter mit dieser Erlaubnis nicht nutzbar */ }
        }
        handler.postDelayed(() -> {
            if (best != null && age(best) < USABLE_MS) use(best);
            else end("Standort nicht gefunden. Bitte nochmal tippen.");
        }, WAIT_MS);
    }

    private Location last(String provider) {
        try { return lm.getLastKnownLocation(provider); } catch (SecurityException | IllegalArgumentException e) { return null; }
    }

    private static long age(Location l) { return System.currentTimeMillis() - l.getTime(); }

    // Neuere Standorte gewinnen, bei ähnlichem Alter der genauere.
    private void consider(Location l) {
        if (l == null) return;
        if (best == null || l.getTime() - best.getTime() > FRESH_MS
                || (best.getTime() - l.getTime() < FRESH_MS && l.getAccuracy() <= best.getAccuracy())) best = l;
    }

    @Override
    public void onLocationChanged(Location l) {
        if (done) return;
        consider(l);
        // Bei „ungefährer Standort“ liefert Android nur etwa 2 km genau, dann entscheidet die Wartezeit.
        if (best == l && l.getAccuracy() <= GOOD_M) use(l);
    }

    private void use(Location l) {
        if (done) return;
        RmvWidget.prefs(this).edit()
                .putString("lat", String.valueOf(l.getLatitude())).putString("lon", String.valueOf(l.getLongitude()))
                .putLong("posAt", l.getTime()).apply();
        sendBroadcast(new Intent(this, RmvWidget.class).setAction(RmvWidget.ACTION_FETCH));
        end(null);
    }

    private void end(String error) {
        if (done) return;
        done = true;
        if (error != null) RmvWidget.fail(this, error);
        finish();
        overridePendingTransition(0, 0);
    }

    // Verlässt Tim das Fenster vorher (z. B. Home-Taste), nicht bei „Suche …“ stehen bleiben.
    @Override
    protected void onDestroy() {
        handler.removeCallbacksAndMessages(null);
        if (lm != null) lm.removeUpdates(this);
        if (!done && isFinishing()) RmvWidget.fail(this, "Abgebrochen. Bitte nochmal tippen.");
        super.onDestroy();
    }

    @Override public void onStatusChanged(String provider, int status, Bundle extras) { }
    @Override public void onProviderEnabled(String provider) { }
    @Override public void onProviderDisabled(String provider) { }
}
