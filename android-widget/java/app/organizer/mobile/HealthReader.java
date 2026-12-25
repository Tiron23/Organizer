package app.organizer.mobile;

import android.content.Context;
import android.health.connect.AggregateRecordsRequest;
import android.health.connect.AggregateRecordsResponse;
import android.health.connect.HealthConnectException;
import android.health.connect.HealthConnectManager;
import android.health.connect.ReadRecordsRequestUsingFilters;
import android.health.connect.ReadRecordsResponse;
import android.health.connect.TimeInstantRangeFilter;
import android.health.connect.datatypes.AggregationType;
import android.health.connect.datatypes.HeartRateVariabilityRmssdRecord;
import android.health.connect.datatypes.InstantRecord;
import android.health.connect.datatypes.Record;
import android.health.connect.datatypes.RestingHeartRateRecord;
import android.health.connect.datatypes.SleepSessionRecord;
import android.health.connect.datatypes.StepsRecord;
import android.health.connect.datatypes.WeightRecord;
import android.os.OutcomeReceiver;
import androidx.annotation.RequiresApi;
import com.getcapacitor.JSObject;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.concurrent.Executor;
import java.util.function.Consumer;

// Eigene Klasse, damit ältere Android-Versionen die Health-Connect-Klassen gar nicht erst laden.
// Schritte und Schlaf werden zusammengerechnet abgefragt: Health Connect zählt dann nichts doppelt,
// wenn mehrere Apps dieselbe Nacht oder dieselben Schritte melden.
@RequiresApi(34)
final class HealthReader {
    private final HealthConnectManager hc;
    private final Executor main;
    private final Consumer<JSObject> done;
    private final JSObject out = new JSObject();
    private final JSObject errors = new JSObject();
    private int open = 1; // alles läuft auf dem Haupt-Thread, deshalb reicht ein einfacher Zähler

    private HealthReader(Context ctx, Consumer<JSObject> done) {
        this.hc = ctx.getSystemService(HealthConnectManager.class);
        this.main = ctx.getMainExecutor();
        this.done = done;
    }

    static void read(Context ctx, boolean steps, boolean sleep, boolean resting, boolean weight, boolean hrv, Consumer<JSObject> done) {
        ctx.getMainExecutor().execute(() -> new HealthReader(ctx, done).run(steps, sleep, resting, weight, hrv));
    }

    private void run(boolean steps, boolean sleep, boolean resting, boolean weight, boolean hrv) {
        ZoneId zone = ZoneId.systemDefault();
        LocalDate today = LocalDate.now(zone);
        Instant now = Instant.now(), midnight = today.atStartOfDay(zone).toInstant();
        // Ohne Extra-Freigabe sind nur die letzten 30 Tage lesbar
        Instant month = now.minus(29, ChronoUnit.DAYS);
        out.put("day", today.toString());
        if (hc == null) errors.put("all", "Health Connect fehlt");
        else {
            if (steps) sum("steps", StepsRecord.STEPS_COUNT_TOTAL, midnight, now, v -> v);
            // Die Nacht auf heute: ab gestern 18 Uhr
            Instant evening = today.minusDays(1).atTime(18, 0).atZone(zone).toInstant();
            if (sleep) {
                sum("sleepMin", SleepSessionRecord.SLEEP_DURATION_TOTAL, evening, now, v -> v / 60000);
                list("stages", SleepSessionRecord.class, evening, now, this::stages);
            }
            if (hrv) list("hrv", HeartRateVariabilityRmssdRecord.class, month, now, r -> hrv(r, today, zone));
            if (resting) {
                latest("resting", RestingHeartRateRecord.class, month, now, r -> r.getBeatsPerMinute());
                sum("restingAvg", RestingHeartRateRecord.BPM_AVG, month, now, v -> v);
            }
            if (weight) latest("weight", WeightRecord.class, month, now, r -> Math.round(r.getWeight().getInGrams() / 100) / 10.0);
        }
        finish();
    }

    // Minuten je Schlafphase. Melden mehrere Apps dieselbe Nacht, zählt die mit den meisten Angaben.
    private void stages(List<SleepSessionRecord> sessions) {
        java.util.Map<String, long[]> byApp = new HashMap<>();
        for (SleepSessionRecord s : sessions) {
            long[] sum = byApp.computeIfAbsent(s.getMetadata().getDataOrigin().getPackageName(), k -> new long[5]);
            for (SleepSessionRecord.Stage g : s.getStages()) {
                int i;
                switch (g.getType()) {
                    case SleepSessionRecord.StageType.STAGE_TYPE_SLEEPING_DEEP: i = 0; break;
                    case SleepSessionRecord.StageType.STAGE_TYPE_SLEEPING_REM: i = 1; break;
                    case SleepSessionRecord.StageType.STAGE_TYPE_SLEEPING_LIGHT: i = 2; break;
                    case SleepSessionRecord.StageType.STAGE_TYPE_AWAKE:
                    case SleepSessionRecord.StageType.STAGE_TYPE_AWAKE_IN_BED: i = 3; break;
                    default: continue;
                }
                long ms = Duration.between(g.getStartTime(), g.getEndTime()).toMillis();
                sum[i] += ms;
                sum[4] += ms;
            }
        }
        long[] best = null;
        for (long[] x : byApp.values()) if (best == null || x[4] > best[4]) best = x;
        // Ohne Tief- und REM-Schlaf hat die Quelle keine echten Phasen gemessen
        if (best == null || best[0] + best[1] == 0) return;
        JSObject o = new JSObject();
        o.put("deep", Math.round(best[0] / 60000.0));
        o.put("rem", Math.round(best[1] / 60000.0));
        o.put("light", Math.round(best[2] / 60000.0));
        o.put("awake", Math.round(best[3] / 60000.0));
        out.put("stages", o);
    }

    // Herzfrequenzvariabilität (RMSSD): Mittel der letzten Nacht und Mittel der Nächte davor. Werte ab 18 Uhr zählen zum nächsten Tag.
    private void hrv(List<HeartRateVariabilityRmssdRecord> list, LocalDate today, ZoneId zone) {
        java.util.Map<LocalDate, double[]> days = new HashMap<>();
        for (HeartRateVariabilityRmssdRecord r : list) {
            double[] d = days.computeIfAbsent(r.getTime().atZone(zone).plusHours(6).toLocalDate(), k -> new double[2]);
            d[0] += r.getHeartRateVariabilityMillis();
            d[1]++;
        }
        double[] night = days.remove(today);
        if (night == null) return;
        out.put("hrv", Math.round(night[0] / night[1]));
        double sum = 0;
        int n = 0;
        for (java.util.Map.Entry<LocalDate, double[]> e : days.entrySet()) if (e.getKey().isBefore(today)) { sum += e.getValue()[0] / e.getValue()[1]; n++; }
        if (n >= 3) out.put("hrvAvg", Math.round(sum / n)); // darunter ist ein Vergleich nicht aussagekräftig
    }

    private interface Map<A> { Object of(A a); }

    private void finish() {
        if (--open > 0) return;
        out.put("errors", errors);
        done.accept(out);
    }

    private void failed(String key, Exception e) {
        errors.put(key, e.getClass().getSimpleName() + ": " + e.getMessage());
        finish();
    }

    private void sum(String key, AggregationType<Long> type, Instant from, Instant to, Map<Long> map) {
        open++;
        try {
            AggregateRecordsRequest<Long> req = new AggregateRecordsRequest.Builder<Long>(
                new TimeInstantRangeFilter.Builder().setStartTime(from).setEndTime(to).build()).addAggregationType(type).build();
            hc.aggregate(req, main, new OutcomeReceiver<AggregateRecordsResponse<Long>, HealthConnectException>() {
                @Override
                public void onResult(AggregateRecordsResponse<Long> r) {
                    Long v = r.get(type);
                    if (v != null) out.put(key, map.of(v));
                    finish();
                }
                @Override
                public void onError(HealthConnectException e) { failed(key, e); }
            });
        } catch (Exception e) { failed(key, e); }
    }

    // Alle Einträge im Zeitraum, neueste zuerst (höchstens 5000, mehr gibt Health Connect nicht auf einmal heraus)
    private <T extends Record> void list(String key, Class<T> type, Instant from, Instant to, Consumer<List<T>> use) {
        open++;
        try {
            hc.readRecords(request(type, from, to, 5000), main, new OutcomeReceiver<ReadRecordsResponse<T>, HealthConnectException>() {
                @Override
                public void onResult(ReadRecordsResponse<T> r) {
                    try { use.accept(r.getRecords()); } catch (Exception e) { failed(key, e); return; }
                    finish();
                }
                @Override
                public void onError(HealthConnectException e) { failed(key, e); }
            });
        } catch (Exception e) { failed(key, e); }
    }

    private static <T extends Record> ReadRecordsRequestUsingFilters<T> request(Class<T> type, Instant from, Instant to, int size) {
        return new ReadRecordsRequestUsingFilters.Builder<>(type)
            .setTimeRangeFilter(new TimeInstantRangeFilter.Builder().setStartTime(from).setEndTime(to).build())
            .setAscending(false).setPageSize(size).build();
    }

    // Neuester Einzelwert im Zeitraum, dazu als <key>At der Zeitpunkt
    private <T extends InstantRecord> void latest(String key, Class<T> type, Instant from, Instant to, Map<T> map) {
        open++;
        try {
            hc.readRecords(request(type, from, to, 1), main, new OutcomeReceiver<ReadRecordsResponse<T>, HealthConnectException>() {
                @Override
                public void onResult(ReadRecordsResponse<T> r) {
                    List<T> list = new ArrayList<>(r.getRecords());
                    if (!list.isEmpty()) {
                        out.put(key, map.of(list.get(0)));
                        out.put(key + "At", list.get(0).getTime().toString());
                    }
                    finish();
                }
                @Override
                public void onError(HealthConnectException e) { failed(key, e); }
            });
        } catch (Exception e) { failed(key, e); }
    }
}
