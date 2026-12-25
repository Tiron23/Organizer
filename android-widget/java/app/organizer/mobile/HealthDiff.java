package app.organizer.mobile;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

// Vergleicht die Einträge der App mit dem, was schon in Health Connect steht: Was ist neu oder geändert, was wurde gelöscht?
// stored: id -> "<Beginn in ms>|<Prüfwert>"
final class HealthDiff {
    static final class Entry {
        final String id;
        final long start;
        final String content;
        Entry(String id, long start, String content) { this.id = id; this.start = start; this.content = content; }
        String mark() { return start + "|" + content.length() + ":" + content.hashCode(); }
    }

    final Set<String> write = new HashSet<>();
    final List<String> delete = new ArrayList<>();
    final Map<String, String> next = new HashMap<>();

    HealthDiff(Map<String, String> stored, List<Entry> current, long from) {
        for (Entry e : current) {
            next.put(e.id, e.mark());
            if (!e.mark().equals(stored.get(e.id))) write.add(e.id);
        }
        for (Map.Entry<String, String> s : stored.entrySet()) {
            if (next.containsKey(s.getKey())) continue;
            // Älter als der abgeglichene Zeitraum: fehlt nur deshalb in der Liste und bleibt in Health Connect stehen
            if (Long.parseLong(s.getValue().substring(0, s.getValue().indexOf('|'))) < from) continue;
            delete.add(s.getKey());
        }
    }
}
