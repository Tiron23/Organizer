package app.organizer.mobile;

import android.content.Context;
import android.content.SharedPreferences;
import android.health.connect.HealthConnectException;
import android.health.connect.HealthConnectManager;
import android.health.connect.InsertRecordsResponse;
import android.health.connect.RecordIdFilter;
import android.health.connect.datatypes.ExerciseSessionRecord;
import android.health.connect.datatypes.ExerciseSessionType;
import android.health.connect.datatypes.MealType;
import android.health.connect.datatypes.Metadata;
import android.health.connect.datatypes.NutritionRecord;
import android.health.connect.datatypes.Record;
import android.health.connect.datatypes.units.Energy;
import android.health.connect.datatypes.units.Mass;
import android.os.OutcomeReceiver;
import androidx.annotation.RequiresApi;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Executor;
import java.util.function.Consumer;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

// Schreibt Essen oder Trainings aus der App nach Health Connect. Jeder Eintrag trägt seine Datenbank-id als clientRecordId:
// Erneutes Schreiben ersetzt ihn, statt ihn zu verdoppeln. Was zuletzt geschrieben wurde, steht in den SharedPreferences.
@RequiresApi(34)
final class HealthWriter {
    private interface Build { Record of(JSONObject o, Metadata meta, Instant start, Instant end) throws JSONException; }

    // done erhält null oder die Fehlermeldung
    static void food(Context ctx, JSONArray list, long from, Consumer<String> done) {
        sync(ctx, "food", NutritionRecord.class, list, from, (o, meta, start, end) -> {
            NutritionRecord.Builder b = new NutritionRecord.Builder(meta, start, end)
                .setMealName(o.getString("name"))
                .setMealType(meal(o.optString("meal")))
                .setEnergy(Energy.fromCalories(amount(o, "kcal") * 1000)); // Health Connect rechnet in cal, nicht kcal
            b.setProtein(Mass.fromGrams(amount(o, "protein")));
            b.setTotalCarbohydrate(Mass.fromGrams(amount(o, "carbs")));
            b.setTotalFat(Mass.fromGrams(amount(o, "fat")));
            return b.build();
        }, done);
    }

    static void workouts(Context ctx, JSONArray list, long from, Consumer<String> done) {
        sync(ctx, "workouts", ExerciseSessionRecord.class, list, from, (o, meta, start, end) ->
            new ExerciseSessionRecord.Builder(meta, start, end,
                o.optBoolean("strength") ? ExerciseSessionType.EXERCISE_SESSION_TYPE_STRENGTH_TRAINING : ExerciseSessionType.EXERCISE_SESSION_TYPE_OTHER_WORKOUT)
                .setTitle(o.getString("name")).setNotes(o.optString("notes")).build(), done);
    }

    private static double amount(JSONObject o, String key) { return Math.max(0, o.optDouble(key, 0)); }

    private static int meal(String m) {
        switch (m) {
            case "fruehstueck": return MealType.MEAL_TYPE_BREAKFAST;
            case "mittag": return MealType.MEAL_TYPE_LUNCH;
            case "abend": return MealType.MEAL_TYPE_DINNER;
            case "snack": return MealType.MEAL_TYPE_SNACK;
            default: return MealType.MEAL_TYPE_UNKNOWN;
        }
    }

    private static void sync(Context ctx, String kind, Class<? extends Record> type, JSONArray list, long from, Build build, Consumer<String> done) {
        try {
            HealthConnectManager hc = ctx.getSystemService(HealthConnectManager.class);
            if (hc == null) { done.accept("Health Connect fehlt"); return; }
            SharedPreferences prefs = ctx.getSharedPreferences("organizer_health_" + kind, Context.MODE_PRIVATE);
            Map<String, String> stored = new HashMap<>();
            for (Map.Entry<String, ?> e : prefs.getAll().entrySet()) stored.put(e.getKey(), String.valueOf(e.getValue()));
            List<HealthDiff.Entry> entries = new ArrayList<>();
            for (int i = 0; i < list.length(); i++) {
                JSONObject o = list.getJSONObject(i);
                entries.add(new HealthDiff.Entry(o.getString("id"), o.getLong("start"), o.toString()));
            }
            HealthDiff diff = new HealthDiff(stored, entries, from);
            Instant now = Instant.now();
            List<Record> write = new ArrayList<>();
            for (int i = 0; i < list.length(); i++) {
                JSONObject o = list.getJSONObject(i);
                if (!diff.write.contains(o.getString("id"))) continue;
                Instant start = Instant.ofEpochMilli(o.getLong("start")), end = Instant.ofEpochMilli(o.getLong("end"));
                // Geht die Uhr des Handys nach, läge das Ende in der Zukunft, das nimmt Health Connect nicht an
                if (end.isAfter(now)) end = now;
                if (!start.isBefore(end)) start = end.minusSeconds(60);
                Metadata meta = new Metadata.Builder().setClientRecordId(o.getString("id")).setClientRecordVersion(now.toEpochMilli()).build();
                write.add(build.of(o, meta, start, end));
            }
            List<RecordIdFilter> delete = new ArrayList<>();
            for (String id : diff.delete) delete.add(RecordIdFilter.fromClientRecordId(type, id));

            Executor main = ctx.getMainExecutor();
            // Erst nach beiden Schritten merken. Schlägt einer fehl, holt der nächste Abgleich alles nach.
            Runnable remember = () -> {
                SharedPreferences.Editor e = prefs.edit().clear();
                for (Map.Entry<String, String> x : diff.next.entrySet()) e.putString(x.getKey(), x.getValue());
                e.apply();
                done.accept(null);
            };
            Runnable remove = () -> {
                if (delete.isEmpty()) { remember.run(); return; }
                try {
                    hc.deleteRecords(delete, main, new OutcomeReceiver<Void, HealthConnectException>() {
                        @Override public void onResult(Void v) { remember.run(); }
                        @Override public void onError(HealthConnectException e) { done.accept("Löschen: " + e.getMessage()); }
                    });
                } catch (Exception e) { done.accept("Löschen: " + e.getMessage()); }
            };
            if (write.isEmpty()) { remove.run(); return; }
            hc.insertRecords(write, main, new OutcomeReceiver<InsertRecordsResponse, HealthConnectException>() {
                @Override public void onResult(InsertRecordsResponse r) { remove.run(); }
                @Override public void onError(HealthConnectException e) { done.accept("Schreiben: " + e.getMessage()); }
            });
        } catch (Exception e) { done.accept(e.getClass().getSimpleName() + ": " + e.getMessage()); }
    }
}
