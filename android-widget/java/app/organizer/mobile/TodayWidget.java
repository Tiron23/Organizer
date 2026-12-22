package app.organizer.mobile;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.view.View;
import android.widget.RemoteViews;

import org.json.JSONArray;
import org.json.JSONObject;

import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Calendar;
import java.util.Collections;
import java.util.Date;
import java.util.List;
import java.util.Locale;

// Startbildschirm-Widget: nächster Termin und heutige Aufgaben.
// Liest den Schnappschuss, den die App über WidgetBridgePlugin ablegt, und rechnet "heute" selbst aus.
// Android ruft onUpdate etwa alle 30 Minuten auf, so fallen vergangene Termine heraus und der Tag wechselt.
public class TodayWidget extends AppWidgetProvider {
    private static final int[] ROW = { R.id.task_row1, R.id.task_row2, R.id.task_row3, R.id.task_row4 };
    private static final int[] DOT = { R.id.task_dot1, R.id.task_dot2, R.id.task_dot3, R.id.task_dot4 };
    private static final int[] TITLE = { R.id.task_title1, R.id.task_title2, R.id.task_title3, R.id.task_title4 };
    private static final int[] META = { R.id.task_meta1, R.id.task_meta2, R.id.task_meta3, R.id.task_meta4 };
    private static final Locale DE = Locale.GERMANY;

    @Override
    public void onUpdate(Context ctx, AppWidgetManager mgr, int[] ids) {
        for (int id : ids) mgr.updateAppWidget(id, build(ctx));
    }

    static void refreshAll(Context ctx) {
        AppWidgetManager mgr = AppWidgetManager.getInstance(ctx);
        int[] ids = mgr.getAppWidgetIds(new ComponentName(ctx, TodayWidget.class));
        for (int id : ids) mgr.updateAppWidget(id, build(ctx));
    }

    private static RemoteViews build(Context ctx) {
        RemoteViews v = new RemoteViews(ctx.getPackageName(), R.layout.widget_today);

        Intent open = new Intent(ctx, MainActivity.class);
        open.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent pi = PendingIntent.getActivity(ctx, 0, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        v.setOnClickPendingIntent(R.id.widget_root, pi);

        Calendar now = Calendar.getInstance();
        String today = new SimpleDateFormat("yyyy-MM-dd", DE).format(now.getTime());
        v.setTextViewText(R.id.header, new SimpleDateFormat("EEEE, d. MMMM", DE).format(now.getTime()).toUpperCase(DE));
        for (int r : ROW) v.setViewVisibility(r, View.GONE);
        v.setViewVisibility(R.id.task_more, View.GONE);

        String raw = ctx.getSharedPreferences(WidgetBridgePlugin.PREFS, Context.MODE_PRIVATE).getString(WidgetBridgePlugin.KEY, null);
        if (raw == null) {
            v.setTextViewText(R.id.event_when, "");
            v.setTextViewText(R.id.event_title, "Öffne einmal die App");
            return v;
        }
        try {
            JSONObject snap = new JSONObject(raw);
            fillEvent(v, snap.optJSONArray("events"), now);
            fillTasks(v, snap.optJSONArray("tasks"), today);
        } catch (Exception e) {
            v.setTextViewText(R.id.event_title, "Öffne einmal die App");
        }
        return v;
    }

    // Erster Termin, der noch nicht vorbei ist. Ganztägige zählen bis Tagesende.
    private static void fillEvent(RemoteViews v, JSONArray events, Calendar now) {
        long t = now.getTimeInMillis();
        JSONObject next = null;
        long nextStart = Long.MAX_VALUE;
        if (events != null) for (int i = 0; i < events.length(); i++) {
            JSONObject e = events.optJSONObject(i);
            if (e == null) continue;
            long start = e.optLong("start");
            long end = e.optLong("end", 0);
            boolean allDay = e.optBoolean("allDay");
            long until = allDay ? endOfDay(end > 0 ? end : start) : (end > 0 ? end : start + 60 * 60 * 1000L);
            if (until <= t) continue;
            if (start < nextStart) { nextStart = start; next = e; }
        }
        if (next == null) {
            v.setTextViewText(R.id.event_when, "Nächster Termin");
            v.setTextViewText(R.id.event_title, "Keine Termine in den nächsten Tagen");
            return;
        }
        boolean allDay = next.optBoolean("allDay");
        String when;
        if (nextStart <= t) when = allDay ? "Heute, ganztägig" : "Läuft gerade";
        else when = dayLabel(nextStart, now) + (allDay ? ", ganztägig"
                : ", " + new SimpleDateFormat("HH:mm", DE).format(new Date(nextStart)) + " Uhr");
        String loc = next.optString("location", "");
        if (!loc.isEmpty() && !"null".equals(loc)) when += " · " + loc;
        v.setTextViewText(R.id.event_when, when);
        v.setTextViewText(R.id.event_title, next.optString("title", ""));
    }

    // Offene Aufgaben, fällig heute oder überfällig. Überfällige zuerst, dann nach Priorität.
    private static void fillTasks(RemoteViews v, JSONArray tasks, String today) {
        List<JSONObject> list = new ArrayList<>();
        if (tasks != null) for (int i = 0; i < tasks.length(); i++) {
            JSONObject x = tasks.optJSONObject(i);
            if (x == null) continue;
            String due = x.optString("due", "");
            if (!due.isEmpty() && due.compareTo(today) <= 0) list.add(x);
        }
        Collections.sort(list, (a, b) -> {
            int c = a.optString("due").compareTo(b.optString("due"));
            return c != 0 ? c : Integer.compare(a.optInt("priority", 2), b.optInt("priority", 2));
        });
        if (list.isEmpty()) {
            v.setViewVisibility(ROW[0], View.VISIBLE);
            v.setTextViewText(TITLE[0], "Keine Aufgaben für heute");
            v.setTextViewText(META[0], "");
            v.setTextColor(DOT[0], Color.parseColor("#86EFAC"));
            v.setTextViewText(DOT[0], "✓");
            return;
        }
        int n = Math.min(ROW.length, list.size());
        for (int i = 0; i < n; i++) {
            JSONObject x = list.get(i);
            v.setViewVisibility(ROW[i], View.VISIBLE);
            v.setTextViewText(DOT[i], "●");
            v.setTextColor(DOT[i], color(x.optString("color", ""), "#A5B4FC"));
            v.setTextViewText(TITLE[i], (x.optInt("priority", 2) == 1 ? "! " : "") + x.optString("title", ""));
            v.setTextViewText(META[i], x.optString("due").compareTo(today) < 0 ? "überfällig" : "");
        }
        if (list.size() > n) {
            v.setViewVisibility(R.id.task_more, View.VISIBLE);
            v.setTextViewText(R.id.task_more, "+ " + (list.size() - n) + " weitere");
        }
    }

    private static String dayLabel(long ms, Calendar now) {
        Calendar d = Calendar.getInstance();
        d.setTimeInMillis(ms);
        Calendar tomorrow = (Calendar) now.clone();
        tomorrow.add(Calendar.DAY_OF_YEAR, 1);
        if (sameDay(d, now)) return "Heute";
        if (sameDay(d, tomorrow)) return "Morgen";
        return new SimpleDateFormat("EE d.M.", DE).format(d.getTime());
    }

    private static boolean sameDay(Calendar a, Calendar b) {
        return a.get(Calendar.YEAR) == b.get(Calendar.YEAR) && a.get(Calendar.DAY_OF_YEAR) == b.get(Calendar.DAY_OF_YEAR);
    }

    private static long endOfDay(long ms) {
        Calendar c = Calendar.getInstance();
        c.setTimeInMillis(ms);
        c.set(Calendar.HOUR_OF_DAY, 23); c.set(Calendar.MINUTE, 59); c.set(Calendar.SECOND, 59);
        return c.getTimeInMillis();
    }

    private static int color(String s, String fallback) {
        try { return Color.parseColor(s); } catch (Exception e) { return Color.parseColor(fallback); }
    }
}
