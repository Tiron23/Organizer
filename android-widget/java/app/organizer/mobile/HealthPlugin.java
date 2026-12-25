package app.organizer.mobile;

import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

// Liest Gesundheitsdaten aus Health Connect (dort legt z. B. Google Health sie ab) für die Kachel „Gesundheit“ (gesundheit.js).
// Nur lesen, nichts schreiben. Braucht Android 14, weil Health Connect erst dort fest zum System gehört.
@CapacitorPlugin(name = "OrganizerHealth", permissions = {
    @Permission(alias = "health", strings = { HealthPlugin.STEPS, HealthPlugin.SLEEP, HealthPlugin.RESTING, HealthPlugin.WEIGHT })
})
public class HealthPlugin extends Plugin {
    static final String STEPS = "android.permission.health.READ_STEPS";
    static final String SLEEP = "android.permission.health.READ_SLEEP";
    static final String RESTING = "android.permission.health.READ_RESTING_HEART_RATE";
    static final String WEIGHT = "android.permission.health.READ_WEIGHT";

    static boolean supported() { return Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE; }

    private boolean has(String permission) {
        return getContext().checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED;
    }

    private JSObject state() {
        JSObject granted = new JSObject();
        boolean ok = supported();
        granted.put("steps", ok && has(STEPS));
        granted.put("sleep", ok && has(SLEEP));
        granted.put("resting", ok && has(RESTING));
        granted.put("weight", ok && has(WEIGHT));
        JSObject r = new JSObject();
        r.put("supported", ok);
        r.put("android", Build.VERSION.RELEASE);
        r.put("granted", granted);
        return r;
    }

    @PluginMethod
    public void status(PluginCall call) { call.resolve(state()); }

    // Zeigt die Freigabe von Health Connect. Nicht jede Freigabe muss erteilt werden.
    @PluginMethod
    public void connect(PluginCall call) {
        if (!supported()) { call.resolve(state()); return; }
        requestPermissionForAlias("health", call, "connected");
    }

    @PermissionCallback
    private void connected(PluginCall call) { call.resolve(state()); }

    // Health-Connect-Einstellungen für diese App, falls die Freigabe abgelehnt wurde und nicht mehr erscheint
    @PluginMethod
    public void openSettings(PluginCall call) {
        if (!supported()) { call.reject("Health Connect fehlt"); return; }
        try {
            Intent i = new Intent("android.health.connect.action.MANAGE_HEALTH_PERMISSIONS");
            i.putExtra(Intent.EXTRA_PACKAGE_NAME, getContext().getPackageName());
            getActivity().startActivity(i);
            call.resolve();
        } catch (Exception e) { call.reject("Einstellungen lassen sich nicht öffnen", e); }
    }

    @PluginMethod
    public void read(PluginCall call) {
        if (!supported()) { call.reject("Health Connect fehlt"); return; }
        HealthReader.read(getContext(), has(STEPS), has(SLEEP), has(RESTING), has(WEIGHT), call::resolve);
    }
}
