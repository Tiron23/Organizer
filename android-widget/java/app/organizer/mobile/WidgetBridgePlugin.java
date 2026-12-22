package app.organizer.mobile;

import android.content.Context;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

// Brücke von der Web-App (widget-sync.js) zum Startbildschirm-Widget.
// update({ data: "<JSON>" }) speichert den Schnappschuss, clear() löscht ihn (z. B. beim Abmelden).
@CapacitorPlugin(name = "OrganizerWidget")
public class WidgetBridgePlugin extends Plugin {
    static final String PREFS = "organizer_widget";
    static final String KEY = "snapshot";

    @PluginMethod
    public void update(PluginCall call) {
        String data = call.getString("data");
        if (data == null) { call.reject("data fehlt"); return; }
        Context ctx = getContext();
        ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(KEY, data).apply();
        TodayWidget.refreshAll(ctx);
        call.resolve();
    }

    @PluginMethod
    public void clear(PluginCall call) {
        Context ctx = getContext();
        ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().remove(KEY).apply();
        TodayWidget.refreshAll(ctx);
        call.resolve();
    }
}
