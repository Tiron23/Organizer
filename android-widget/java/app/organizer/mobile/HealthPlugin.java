package app.organizer.mobile;

import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.util.function.Consumer;

// Liest Gesundheitsdaten aus Health Connect (dort legt z. B. Google Health sie ab) für die Kachel „Gesundheit“ (gesundheit.js).
// und schreibt Essen und Trainings aus der App dorthin, damit Google Health sie lesen kann. Braucht Android 14, weil Health Connect erst dort fest zum System gehört.
@CapacitorPlugin(name = "OrganizerHealth", permissions = {
    @Permission(alias = "health", strings = { HealthPlugin.STEPS, HealthPlugin.SLEEP, HealthPlugin.RESTING, HealthPlugin.WEIGHT,
        HealthPlugin.HRV, HealthPlugin.WRITE_FOOD, HealthPlugin.WRITE_WORKOUTS })
})
public class HealthPlugin extends Plugin {
    static final String STEPS = "android.permission.health.READ_STEPS";
    static final String SLEEP = "android.permission.health.READ_SLEEP";
    static final String RESTING = "android.permission.health.READ_RESTING_HEART_RATE";
    static final String WEIGHT = "android.permission.health.READ_WEIGHT";
    static final String HRV = "android.permission.health.READ_HEART_RATE_VARIABILITY";
    static final String WRITE_FOOD = "android.permission.health.WRITE_NUTRITION";
    static final String WRITE_WORKOUTS = "android.permission.health.WRITE_EXERCISE";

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
        granted.put("hrv", ok && has(HRV));
        granted.put("writeFood", ok && has(WRITE_FOOD));
        granted.put("writeWorkouts", ok && has(WRITE_WORKOUTS));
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
        HealthReader.read(getContext(), has(STEPS), has(SLEEP), has(RESTING), has(WEIGHT), has(HRV), call::resolve);
    }

    // sync({ from, food: [...], workouts: [...] }): alle Einträge ab from (ms). Neue und geänderte werden geschrieben,
    // in der App gelöschte auch in Health Connect gelöscht. Fehlt eine Liste oder die Freigabe, bleibt dieser Teil unberührt.
    @PluginMethod
    public void sync(PluginCall call) {
        if (!supported()) { call.reject("Health Connect fehlt"); return; }
        Long from = call.getLong("from");
        if (from == null) { call.reject("from fehlt"); return; }
        JSArray food = has(WRITE_FOOD) ? call.getArray("food") : null, workouts = has(WRITE_WORKOUTS) ? call.getArray("workouts") : null;
        Consumer<String> last = error -> { if (error == null) call.resolve(); else call.reject(error); };
        Consumer<String> second = error -> {
            if (workouts == null) last.accept(error);
            else HealthWriter.workouts(getContext(), workouts, from, e -> last.accept(error != null ? error : e));
        };
        if (food == null) second.accept(null); else HealthWriter.food(getContext(), food, from, second);
    }
}
