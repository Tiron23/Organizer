package app.organizer.mobile;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.widget.RemoteViews;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.List;
import java.util.Locale;
import java.util.TimeZone;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

// Startbildschirm-Widget „Nächste Verbindung“: von hier zu einem festen Ziel, mit Echtzeit.
// Ein Tipp auf ein Ziel öffnet RmvLocateActivity (holt den Standort) und danach ACTION_FETCH (holt die Verbindungen).
// Abgefragt wird die Supabase-Funktion rmv-widget mit einem eigenen Zugang, der nur Verbindungen abrufen darf.
// Den Zugang legt die App über WidgetBridgePlugin.setTravel ab. Der RMV-Schlüssel ist nie auf dem Handy.
public class RmvWidget extends AppWidgetProvider {
    static final String PREFS = "organizer_rmv";
    static final String ACTION_FETCH = "app.organizer.mobile.RMV_FETCH";
    static final String ACTION_RENDER = "app.organizer.mobile.RMV_RENDER";
    static final String EXTRA_DEST = "dest";

    // Reihenfolge wie die Knöpfe. IDs sind die Strecken der Funktion rmv-trip.
    // „Bockenheim“ führt zum Bahnhof Frankfurt West, von dort läuft Tim.
    static final String[] DEST = { "home_here", "here_west", "here_riedberg", "here_westend" };
    private static final String[] DEST_NAME = { "Zuhause", "Bockenheim", "Riedberg", "Westend" };
    private static final int[] BTN = { R.id.rmv_btn1, R.id.rmv_btn2, R.id.rmv_btn3, R.id.rmv_btn4 };
    private static final int[] LEG = { R.id.rmv_leg1, R.id.rmv_leg2, R.id.rmv_leg3 };
    private static final int[] LINE = { R.id.rmv_line1, R.id.rmv_line2, R.id.rmv_line3 };
    private static final int[] TIME = { R.id.rmv_time1, R.id.rmv_time2, R.id.rmv_time3 };
    private static final int[] DELAY = { R.id.rmv_delay1, R.id.rmv_delay2, R.id.rmv_delay3 };

    private static final TimeZone BERLIN = TimeZone.getTimeZone("Europe/Berlin");
    private static final long MIN = 60_000L;
    // Von selbst nur nachladen, solange der letzte Tipp nicht zu lange her ist, sonst stimmt der Standort nicht mehr.
    private static final long AUTO_FETCH_MAX = 3 * 60 * MIN;
    private static final long POS_FRESH = 10 * MIN;
    private static final ExecutorService POOL = Executors.newSingleThreadExecutor();

    static SharedPreferences prefs(Context ctx) { return ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE); }

    @Override
    public void onUpdate(Context ctx, AppWidgetManager mgr, int[] ids) {
        refreshAll(ctx);
        SharedPreferences p = prefs(ctx);
        long now = System.currentTimeMillis();
        if (p.contains("token") && p.contains("lat") && now - p.getLong("posAt", 0) < AUTO_FETCH_MAX && now - p.getLong("fetchedAt", 0) > 5 * MIN) startFetch(ctx);
    }

    @Override
    public void onAppWidgetOptionsChanged(Context ctx, AppWidgetManager mgr, int id, Bundle options) {
        mgr.updateAppWidget(id, build(ctx, options, System.currentTimeMillis()));
    }

    @Override
    public void onReceive(Context ctx, Intent intent) {
        String a = intent.getAction();
        if (ACTION_FETCH.equals(a)) startFetch(ctx);
        else if (ACTION_RENDER.equals(a)) refreshAll(ctx);
        else super.onReceive(ctx, intent);
    }

    static void refreshAll(Context ctx) {
        AppWidgetManager mgr = AppWidgetManager.getInstance(ctx);
        int[] ids = mgr.getAppWidgetIds(new ComponentName(ctx, RmvWidget.class));
        long now = System.currentTimeMillis();
        for (int id : ids) mgr.updateAppWidget(id, build(ctx, mgr.getAppWidgetOptions(id), now));
        if (ids.length > 0) scheduleRender(ctx, now);
    }

    // Beginn einer neuen Suche. Verbindungen eines anderen Ziels verschwinden sofort.
    static void beginSearch(Context ctx, String dest) {
        SharedPreferences p = prefs(ctx);
        SharedPreferences.Editor e = p.edit().putString("dest", dest).putString("status", "Suche …").remove("error");
        if (!dest.equals(p.getString("resultDest", ""))) e.remove("result").remove("resultDest");
        e.apply();
        refreshAll(ctx);
    }

    static void fail(Context ctx, String message) {
        prefs(ctx).edit().remove("status").putString("error", message).apply();
        refreshAll(ctx);
    }

    /* ---------- Abruf ---------- */
    private void startFetch(Context context) {
        final Context ctx = context.getApplicationContext();
        final PendingResult pending = goAsync();
        POOL.execute(() -> {
            try { fetch(ctx); } finally { if (pending != null) pending.finish(); }
        });
    }

    static void fetch(Context ctx) {
        SharedPreferences p = prefs(ctx);
        String url = p.getString("url", null), token = p.getString("token", null);
        String dest = p.getString("dest", DEST[0]);
        if (url == null || token == null) { fail(ctx, "Öffne einmal die Organizer-App."); return; }
        if (!p.contains("lat")) { fail(ctx, "Tippe unten auf dein Ziel."); return; }
        String error = null;
        JSONObject data = null;
        HttpURLConnection c = null;
        try {
            JSONObject body = new JSONObject().put("route", dest)
                    .put("lat", Double.parseDouble(p.getString("lat", ""))).put("lon", Double.parseDouble(p.getString("lon", "")));
            c = (HttpURLConnection) new URL(url).openConnection();
            c.setConnectTimeout(4000);
            c.setReadTimeout(8000);
            c.setRequestMethod("POST");
            c.setDoOutput(true);
            c.setRequestProperty("Content-Type", "application/json");
            c.setRequestProperty("X-Widget-Token", token);
            c.getOutputStream().write(body.toString().getBytes(StandardCharsets.UTF_8));
            int code = c.getResponseCode();
            String text = read(code < 400 ? c.getInputStream() : c.getErrorStream());
            if (code == 401) error = "Öffne einmal die Organizer-App.";
            else {
                JSONObject j = new JSONObject(text);
                if (code >= 400) error = "NO_KEY".equals(j.optString("code")) ? "Der RMV-Schlüssel fehlt noch." : j.optString("error", "Verbindungen nicht verfügbar.");
                else data = j;
            }
        } catch (java.io.IOException e) {
            error = "Keine Verbindung zum Internet.";
        } catch (Exception e) {
            error = "Verbindungen nicht verfügbar.";
        } finally {
            if (c != null) c.disconnect();
        }
        // Inzwischen anderes Ziel getippt oder abgemeldet: Antwort verwerfen.
        if (!dest.equals(p.getString("dest", DEST[0])) || !token.equals(p.getString("token", null))) return;
        if (data == null) { fail(ctx, error); return; }
        p.edit().putString("result", data.toString()).putString("resultDest", dest)
                .putLong("fetchedAt", System.currentTimeMillis()).putLong("resultPosAt", p.getLong("posAt", 0))
                .remove("status").remove("error").apply();
        refreshAll(ctx);
    }

    private static String read(InputStream in) throws java.io.IOException {
        if (in == null) return "";
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] b = new byte[4096];
        for (int n; (n = in.read(b)) > 0; ) out.write(b, 0, n);
        in.close();
        return out.toString("UTF-8");
    }

    /* ---------- Auswertung ---------- */
    static class Ride { String line; long dep, depRt; boolean cancelled; }
    static class Trip { long leave, dep, arr; int walkMin; boolean cancelled, reachable; List<Ride> rides = new ArrayList<>(); }

    // Zeiten ohne Zeitzone sind deutsche Ortszeit.
    static long time(JSONObject o, String key) {
        String s = o.isNull(key) ? "" : o.optString(key, "");
        if (s.length() < 16) return 0;
        String zone = s.length() > 19 ? s.substring(19).replaceFirst("^\\.\\d+", "") : "";
        try {
            SimpleDateFormat f = new SimpleDateFormat(zone.isEmpty() ? "yyyy-MM-dd'T'HH:mm:ss" : "yyyy-MM-dd'T'HH:mm:ssXXX", Locale.ROOT);
            f.setTimeZone(BERLIN);
            return f.parse((s.length() < 19 ? s.substring(0, 16) + ":00" : s.substring(0, 19)) + zone).getTime();
        } catch (Exception e) { return 0; }
    }

    static List<Trip> trips(JSONObject result) {
        List<Trip> out = new ArrayList<>();
        JSONArray a = result == null ? null : result.optJSONArray("trips");
        if (a != null) for (int i = 0; i < a.length(); i++) {
            JSONObject t = a.optJSONObject(i);
            JSONArray legs = t == null ? null : t.optJSONArray("legs");
            if (legs == null || legs.length() == 0) continue;
            Trip x = new Trip();
            x.cancelled = t.optBoolean("cancelled");
            x.reachable = t.optBoolean("reachable", true);
            for (int k = 0; k < legs.length(); k++) {
                JSONObject l = legs.optJSONObject(k);
                if (l == null) continue;
                long dep = time(l, "dep"), depRt = time(l, "depRt"), arr = time(l, "arr"), arrRt = time(l, "arrRt");
                if (k == 0) x.leave = depRt > 0 ? depRt : dep;
                x.arr = arrRt > 0 ? arrRt : arr;
                if (!"ride".equals(l.optString("type"))) {
                    if (x.rides.isEmpty() && arr > dep) x.walkMin += (int) ((arr - dep) / MIN);
                    continue;
                }
                Ride r = new Ride();
                r.line = l.optString("line", "").replace(" ", "");
                if (r.line.isEmpty()) r.line = l.optString("cat", "?");
                r.dep = dep; r.depRt = depRt; r.cancelled = l.optBoolean("cancelled");
                if (x.rides.isEmpty()) x.dep = depRt > 0 ? depRt : dep;
                x.rides.add(r);
            }
            if (x.dep == 0) x.dep = x.leave;
            out.add(x);
        }
        return out;
    }

    static List<Trip> upcoming(SharedPreferences p, long now) {
        List<Trip> out = new ArrayList<>();
        try {
            for (Trip t : trips(new JSONObject(p.getString("result", "{}")))) if (t.dep > now) out.add(t);
        } catch (Exception e) { /* unlesbar: keine Verbindungen */ }
        return out;
    }

    /* ---------- Darstellung ---------- */
    private static String hm(long t) {
        SimpleDateFormat f = new SimpleDateFormat("HH:mm", Locale.GERMANY);
        f.setTimeZone(BERLIN);
        return f.format(new Date(t));
    }

    static RemoteViews build(Context ctx, Bundle options, long now) {
        RemoteViews v = new RemoteViews(ctx.getPackageName(), R.layout.widget_rmv);
        SharedPreferences p = prefs(ctx);
        String dest = p.getString("dest", null);

        Intent open = new Intent(ctx, MainActivity.class).setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        v.setOnClickPendingIntent(R.id.rmv_root, PendingIntent.getActivity(ctx, 0, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));
        for (int i = 0; i < DEST.length; i++) {
            boolean on = DEST[i].equals(dest);
            v.setOnClickPendingIntent(BTN[i], locate(ctx, DEST[i]));
            v.setInt(BTN[i], "setBackgroundResource", on ? R.drawable.rmv_btn_on : R.drawable.rmv_btn);
            color(ctx, v, BTN[i], on ? R.color.rmv_on_fg : R.color.rmv_fg);
        }
        v.setOnClickPendingIntent(R.id.rmv_refresh, locate(ctx, dest == null ? DEST[0] : dest));

        for (int id : LEG) v.setViewVisibility(id, View.GONE);
        v.setViewVisibility(R.id.rmv_walk, View.GONE);
        v.setViewVisibility(R.id.rmv_more, View.GONE);
        v.setTextViewText(R.id.rmv_warn, "");
        v.setTextViewText(R.id.rmv_next, "");

        String status = p.getString("status", null), error = p.getString("error", null);
        long fetched = p.getLong("fetchedAt", 0);
        int h = options == null ? 0 : options.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, 0);
        boolean small = h > 0 && h < 145;
        // Bis der RMV-Schlüssel da ist, kommen die Daten von Transitous, das genannt werden muss.
        boolean transitous = p.getString("result", "").contains("\"source\":\"transitous\"");
        boolean hasResult = dest != null && dest.equals(p.getString("resultDest", null));
        v.setTextViewText(R.id.rmv_stand, status != null ? status : !hasResult ? "" : small && transitous ? hm(fetched) + " · Transitous" : "Stand " + hm(fetched));
        if (dest == null) {
            v.setTextViewText(R.id.rmv_title, "Nächste Verbindung");
            message(v, p.contains("token") ? "Wohin? Tippe unten auf dein Ziel." : "Öffne einmal die Organizer-App.");
            return v;
        }
        long posAt = p.getLong("resultPosAt", 0);
        String from = hasResult && fetched - posAt > POS_FRESH ? "Standort von " + hm(posAt) : "Von hier";
        String to = dest;
        for (int i = 0; i < DEST.length; i++) if (DEST[i].equals(dest)) to = DEST_NAME[i];
        v.setTextViewText(R.id.rmv_title, from + " → " + to);

        List<Trip> list = hasResult ? upcoming(p, now) : new ArrayList<>();
        if (list.isEmpty()) {
            message(v, error != null ? error : status != null ? "Suche Verbindungen …" : "Zum Aktualisieren auf ↻ tippen.");
            return v;
        }
        // Groß steht die nächste Verbindung, die auch fährt. Fällt eine frühere aus, steht das daneben.
        int m = 0;
        while (m < list.size() && list.get(m).cancelled) m++;
        boolean allCancelled = m == list.size();
        if (allCancelled) m = 0;
        Trip t = list.get(m);
        v.setViewVisibility(R.id.rmv_message, View.GONE);
        v.setViewVisibility(R.id.rmv_main_row, View.VISIBLE);
        v.setViewVisibility(R.id.rmv_legs, View.VISIBLE);
        v.setTextViewText(R.id.rmv_main, hm(t.dep) + " → " + hm(t.arr));
        v.setTextViewText(R.id.rmv_warn, allCancelled ? "Fällt aus" : !t.reachable ? "Anschluss wackelt" : m > 0 ? hm(list.get(0).dep) + " fällt aus" : "");

        int n = t.rides.size();
        if (t.walkMin > 0 && n < 3) {
            v.setViewVisibility(R.id.rmv_walk, View.VISIBLE);
            v.setTextViewText(R.id.rmv_walk, t.walkMin + " Min zu Fuß");
        }
        for (int i = 0; i < Math.min(n, LEG.length); i++) {
            Ride r = t.rides.get(i);
            v.setViewVisibility(LEG[i], View.VISIBLE);
            v.setTextViewText(LINE[i], r.line);
            v.setInt(LINE[i], "setBackgroundResource", r.line.startsWith("S") ? R.drawable.rmv_line_s : r.line.startsWith("U") ? R.drawable.rmv_line_u : R.drawable.rmv_line_r);
            v.setTextViewText(TIME[i], hm(r.dep));
            long d = r.depRt > 0 ? Math.round((r.depRt - r.dep) / (double) MIN) : 0;
            v.setTextViewText(DELAY[i], r.cancelled ? "✕" : r.depRt == 0 ? "" : d > 0 ? "+" + d : "±0");
            color(ctx, v, DELAY[i], r.cancelled || d > 0 ? R.color.rmv_late : R.color.rmv_ok);
        }
        if (n > LEG.length) v.setViewVisibility(R.id.rmv_more, View.VISIBLE);

        StringBuilder next = new StringBuilder();
        for (int i = m + 1, k = 0; i < list.size() && k < 2; i++) {
            if (list.get(i).cancelled) continue;
            next.append(k++ == 0 ? "Danach " : "  ·  ").append(hm(list.get(i).dep)).append(" → ").append(hm(list.get(i).arr));
        }
        v.setTextViewText(R.id.rmv_next, error != null ? error : next.toString());
        color(ctx, v, R.id.rmv_next, error != null ? R.color.rmv_late : R.color.rmv_mut);
        v.setTextViewText(R.id.rmv_source, transitous ? "Daten: Transitous" : "");
        // Ist das Widget sehr niedrig, bleiben nur Zeiten und Knöpfe.
        v.setViewVisibility(R.id.rmv_next_row, small ? View.GONE : View.VISIBLE);
        if (small) v.setViewVisibility(R.id.rmv_legs, View.GONE);
        return v;
    }

    private static void message(RemoteViews v, String text) {
        v.setViewVisibility(R.id.rmv_message, View.VISIBLE);
        v.setTextViewText(R.id.rmv_message, text);
        v.setViewVisibility(R.id.rmv_main_row, View.GONE);
        v.setViewVisibility(R.id.rmv_legs, View.GONE);
        v.setViewVisibility(R.id.rmv_next_row, View.GONE);
    }

    // Ab Android 12 wechselt die Farbe mit Hell/Dunkel von selbst, davor beim nächsten Aktualisieren.
    private static void color(Context ctx, RemoteViews v, int view, int res) {
        if (Build.VERSION.SDK_INT >= 31) v.setColor(view, "setTextColor", res);
        else v.setTextColor(view, ctx.getResources().getColor(res));
    }

    private static PendingIntent locate(Context ctx, String dest) {
        Intent i = new Intent(ctx, RmvLocateActivity.class).setData(Uri.parse("organizer-rmv:" + dest)).putExtra(EXTRA_DEST, dest)
                .setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK | Intent.FLAG_ACTIVITY_NO_ANIMATION);
        return PendingIntent.getActivity(ctx, 0, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    // Kurz nach der nächsten Abfahrt neu zeichnen, damit abgefahrene Züge verschwinden (ohne Abruf, weckt das Handy nicht).
    private static void scheduleRender(Context ctx, long now) {
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return;
        PendingIntent pi = PendingIntent.getBroadcast(ctx, 0, new Intent(ctx, RmvWidget.class).setAction(ACTION_RENDER), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        List<Trip> list = upcoming(prefs(ctx), now);
        if (list.isEmpty()) { am.cancel(pi); return; }
        long first = Long.MAX_VALUE;
        for (Trip t : list) first = Math.min(first, t.dep);
        am.setWindow(AlarmManager.RTC, first + 1000, 10 * MIN, pi);
    }
}
