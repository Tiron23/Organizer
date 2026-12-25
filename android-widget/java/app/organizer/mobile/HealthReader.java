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
import android.health.connect.datatypes.InstantRecord;
import android.health.connect.datatypes.RestingHeartRateRecord;
import android.health.connect.datatypes.SleepSessionRecord;
import android.health.connect.datatypes.StepsRecord;
import android.health.connect.datatypes.WeightRecord;
import android.os.OutcomeReceiver;
import androidx.annotation.RequiresApi;
import com.getcapacitor.JSObject;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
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

    static void read(Context ctx, boolean steps, boolean sleep, boolean resting, boolean weight, Consumer<JSObject> done) {
        ctx.getMainExecutor().execute(() -> new HealthReader(ctx, done).run(steps, sleep, resting, weight));
    }

    private void run(boolean steps, boolean sleep, boolean resting, boolean weight) {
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
            if (sleep) sum("sleepMin", SleepSessionRecord.SLEEP_DURATION_TOTAL,
                today.minusDays(1).atTime(18, 0).atZone(zone).toInstant(), now, v -> v / 60000);
            if (resting) {
                latest("resting", RestingHeartRateRecord.class, month, now, r -> r.getBeatsPerMinute());
                sum("restingAvg", RestingHeartRateRecord.BPM_AVG, month, now, v -> v);
            }
            if (weight) latest("weight", WeightRecord.class, month, now, r -> Math.round(r.getWeight().getInGrams() / 100) / 10.0);
        }
        finish();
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

    // Neuester Einzelwert im Zeitraum, dazu als <key>At der Zeitpunkt
    private <T extends InstantRecord> void latest(String key, Class<T> type, Instant from, Instant to, Map<T> map) {
        open++;
        try {
            ReadRecordsRequestUsingFilters<T> req = new ReadRecordsRequestUsingFilters.Builder<>(type)
                .setTimeRangeFilter(new TimeInstantRangeFilter.Builder().setStartTime(from).setEndTime(to).build())
                .setAscending(false).setPageSize(1).build();
            hc.readRecords(req, main, new OutcomeReceiver<ReadRecordsResponse<T>, HealthConnectException>() {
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
