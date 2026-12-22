package app.organizer.mobile;

import android.content.Context;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

// Brücke von der Web-App (widget-sync.js) zum Startbildschirm-Widget.
// update({ data: "<JSON>" }) speichert den Schnappschuss, setTravel({ url, token }) den Zugang für das RMV-Widget,
// clear() löscht beides (z. B. beim Abmelden).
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
    public void setTravel(PluginCall call) {
        String url = call.getString("url"), token = call.getString("token");
        if (url == null || !url.startsWith("https://") || token == null) { call.reject("url oder token fehlt"); return; }
        Context ctx = getContext();
        RmvWidget.prefs(ctx).edit().putString("url", url).putString("token", token).apply();
        RmvWidget.refreshAll(ctx);
        call.resolve();
    }

    @PluginMethod
    public void clear(PluginCall call) {
        Context ctx = getContext();
        ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().remove(KEY).apply();
        TodayWidget.refreshAll(ctx);
        RmvWidget.prefs(ctx).edit().clear().apply();
        RmvWidget.refreshAll(ctx);
        call.resolve();
    }
}
