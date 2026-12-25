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
import android.text.SpannableString;
import android.text.style.StrikethroughSpan;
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
// Abfahrtstafel mit den nächsten drei Verbindungen, Ausfälle durchgestrichen (Tims Wahl, 25.12.2026).
// Ein Tipp auf eine Verbindung öffnet sie in der App RMVgo, ein Tipp auf die Titelzeile den Organizer.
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

    private static final TimeZone BERLIN = TimeZone.getTimeZone("Europe/Berlin");
    private static final long MIN = 60_000L;
    // Von selbst nur nachladen, solange der letzte Tipp nicht zu lange her ist, sonst stimmt der Standort nicht mehr.
    private static final long AUTO_FETCH_MAX = 3 * 60 * MIN;
    private static final int ROWS = 3;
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
    static class Ride { String line, fromId, toId; long dep, depRt; boolean cancelled; }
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
                r.fromId = l.isNull("fromId") ? "" : l.optString("fromId", "");
                r.toId = l.isNull("toId") ? "" : l.optString("toId", "");
                r.dep = dep; r.depRt = depRt; r.cancelled = l.optBoolean("cancelled");
                if (x.rides.isEmpty()) x.dep = depRt > 0 ? depRt : dep;
                x.cancelled |= r.cancelled;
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

        v.removeAllViews(R.id.rmv_rows);
        v.setViewVisibility(R.id.rmv_foot, View.GONE);

        String status = p.getString("status", null), error = p.getString("error", null);
        long fetched = p.getLong("fetchedAt", 0);
        // Kopf, Knöpfe und Ränder brauchen rund 84 dp, eine Zeile mindestens 23 dp, die Fußzeile 17 dp.
        int h = options == null ? 0 : options.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, 0);
        int w = options == null ? 0 : options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 0);
        int room = (h > 0 ? h : 170) - 84;
        int rows = Math.max(1, Math.min(ROWS, room / 23));
        boolean foot = room - rows * 23 >= 17;
        // Bis der RMV-Schlüssel da ist, kommen die Daten von Transitous, das genannt werden muss.
        boolean transitous = p.getString("result", "").contains("\"source\":\"transitous\"");
        boolean hasResult = dest != null && dest.equals(p.getString("resultDest", null));
        v.setTextViewText(R.id.rmv_stand, status != null ? status : !hasResult ? "" : !foot && transitous ? hm(fetched) + " · Transitous" : "Stand " + hm(fetched));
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
        v.setViewVisibility(R.id.rmv_message, View.GONE);
        v.setViewVisibility(R.id.rmv_rows, View.VISIBLE);
        Trip main = null; // nächste Verbindung, die auch fährt
        for (Trip t : list) if (!t.cancelled) { main = t; break; }

        // Fußzeile: Fehler vor wackeligem Anschluss vor Fußweg. Für die ersten beiden darf eine Zeile weichen.
        String note = error != null ? error : main == null ? "" : !main.reachable ? hm(planned(main)) + ": Anschluss wackelt" : main.walkMin > 0 ? main.walkMin + " Min zu Fuß zur Haltestelle" : "";
        boolean urgent = error != null || (main != null && !main.reachable);
        if (urgent && !foot && rows > 1) { rows--; foot = true; }
        if (error != null && !foot) v.setTextViewText(R.id.rmv_title, error);
        if (foot && (transitous || !note.isEmpty())) {
            v.setViewVisibility(R.id.rmv_foot, View.VISIBLE);
            v.setTextViewText(R.id.rmv_note, note);
            color(ctx, v, R.id.rmv_note, urgent ? R.color.rmv_late : R.color.rmv_mut);
            v.setTextViewText(R.id.rmv_source, transitous ? "Daten: Transitous" : "");
        }

        List<Trip> show = new ArrayList<>(list.subList(0, Math.min(rows, list.size())));
        // Fallen alle gezeigten aus, steht in der letzten Zeile die nächste, die fährt.
        if (main != null && !show.contains(main)) show.set(show.size() - 1, main);
        for (int i = 0; i < rows; i++) {
            RemoteViews r = new RemoteViews(ctx.getPackageName(), R.layout.widget_rmv_row);
            // Leere Zeilen halten den Platz frei, damit die anderen oben bleiben.
            if (i < show.size()) row(ctx, r, show.get(i), i, w > 0 && w < 300 ? 2 : 3);
            else r.setViewVisibility(R.id.rmv_row, View.INVISIBLE);
            v.addView(R.id.rmv_rows, r);
        }
        return v;
    }

    private static long planned(Trip t) { return t.rides.isEmpty() ? t.dep : t.rides.get(0).dep; }

    // Link, den RMVgo als Verbindungssuche öffnet, gebaut wie der Teilen-Link der RMV-Auskunft.
    // Nur mit den langen Haltestellen-IDs füllt die App Start und Ziel aus. Ohne RMVgo öffnet sich der Browser.
    static Uri rmvgo(Trip t) {
        if (t.rides.isEmpty()) return null;
        Ride a = t.rides.get(0), z = t.rides.get(t.rides.size() - 1);
        if (a.fromId.isEmpty() || z.toId.isEmpty()) return null;
        SimpleDateFormat day = new SimpleDateFormat("dd.MM.yyyy", Locale.ROOT), clock = new SimpleDateFormat("HH:mm:ss", Locale.ROOT);
        day.setTimeZone(BERLIN);
        clock.setTimeZone(BERLIN);
        return Uri.parse("https://www.rmv.de/go/").buildUpon()
                .appendQueryParameter("language", "de_DE").appendQueryParameter("ulVersion", "1.2").appendQueryParameter("context", "TP")
                .appendQueryParameter("SID", a.fromId).appendQueryParameter("ZID", z.toId)
                .appendQueryParameter("date", day.format(new Date(a.dep))).appendQueryParameter("time", clock.format(new Date(a.dep)))
                .appendQueryParameter("timeSel", "depart").appendQueryParameter("start", "yes").build();
    }

    private static void row(Context ctx, RemoteViews r, Trip t, int index, int maxLines) {
        if (index > 0) r.setInt(R.id.rmv_row, "setBackgroundResource", R.drawable.rmv_row_line);
        Uri link = rmvgo(t);
        if (link != null) r.setOnClickPendingIntent(R.id.rmv_row, PendingIntent.getActivity(ctx, 0,
                new Intent(Intent.ACTION_VIEW, link).setFlags(Intent.FLAG_ACTIVITY_NEW_TASK), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));
        SpannableString dep = new SpannableString(hm(planned(t)));
        if (t.cancelled) dep.setSpan(new StrikethroughSpan(), 0, dep.length(), 0);
        r.setTextViewText(R.id.rmv_dep, dep);
        color(ctx, r, R.id.rmv_dep, t.cancelled ? R.color.rmv_late : R.color.rmv_fg);

        Ride first = t.rides.isEmpty() ? null : t.rides.get(0);
        boolean live = first != null && first.depRt > 0 && !t.cancelled;
        long d = live ? Math.round((first.depRt - first.dep) / (double) MIN) : 0;
        r.setTextViewText(R.id.rmv_delay, !live ? "" : d > 0 ? "+" + d : d < 0 ? "" + d : "±0");
        color(ctx, r, R.id.rmv_delay, d > 0 ? R.color.rmv_late : R.color.rmv_ok);

        r.setTextViewText(R.id.rmv_arr, t.cancelled ? "Fällt aus" : "an " + hm(t.arr));
        color(ctx, r, R.id.rmv_arr, t.cancelled || !t.reachable ? R.color.rmv_late : R.color.rmv_mut);

        int n = t.rides.size();
        for (int i = 0; i < Math.min(n, maxLines); i++) {
            String line = t.rides.get(i).line;
            line(ctx, r, i, i == maxLines - 1 && n > maxLines ? line + " …" : line, t.cancelled ? R.drawable.rmv_line_off
                    : line.startsWith("S") ? R.drawable.rmv_line_s : line.startsWith("U") ? R.drawable.rmv_line_u : R.drawable.rmv_line_r, t.cancelled);
        }
        if (n == 0) line(ctx, r, 0, "zu Fuß", R.drawable.rmv_line_off, true);
    }

    private static void line(Context ctx, RemoteViews row, int index, String text, int background, boolean muted) {
        RemoteViews l = new RemoteViews(ctx.getPackageName(), R.layout.widget_rmv_line);
        l.setViewVisibility(R.id.rmv_sep, index > 0 ? View.VISIBLE : View.GONE);
        l.setTextViewText(R.id.rmv_line, text);
        l.setInt(R.id.rmv_line, "setBackgroundResource", background);
        color(ctx, l, R.id.rmv_line, muted ? R.color.rmv_mut : R.color.rmv_on_fg);
        row.addView(R.id.rmv_lines, l);
    }

    private static void message(RemoteViews v, String text) {
        v.setViewVisibility(R.id.rmv_message, View.VISIBLE);
        v.setTextViewText(R.id.rmv_message, text);
        v.setViewVisibility(R.id.rmv_rows, View.INVISIBLE); // hält die Knöpfe unten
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
