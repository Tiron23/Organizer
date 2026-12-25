# Organizer: Projektüberblick für Claude Code

Persönlicher Organizer von Tim (Student, Werkstudent). Aufgaben, Kalender, Notizen, Lernplan, Uni-Dateien und pro Modul ein Link zu NotebookLM. Läuft am PC im Browser und am Samsung-Handy als Android-App. Sprache der Oberfläche: Deutsch. Antworte Tim auf Deutsch, in kurzen und klaren Schritten. Tim programmiert nicht selbst, erkläre Schritte so, dass er sie ohne Vorwissen ausführen kann.

## Aufbau

- Reine Web-App ohne Build-Schritt: `index.html`, `app.js`, `style.css`, `config.js`, `manifest.json`, Icons. Kein Framework, kein Bundler.
- `app.js` baut die Oberfläche mit einer kleinen Hilfsfunktion `el()` (kein innerHTML mit Nutzerdaten). Ansichten: Heute, Kalender, To-Do (#aufgaben), Klausuren, Module (mit Unterseite #module/<id>/<reiter>), Notizen, Lernplan, Mehr. Navigation über `#hash`. Am Handy zeigt die untere Leiste nur Heute, Kalender, Uni (Lernplan, Module, Klausuren) und Fitness (Training, Essen), zusammengefasst über `GROUPS` in `app.js`; To-Do ist dort über Heute erreichbar. Am PC stehen alle Ansichten einzeln in der Seitenleiste. Zurück-Taste in der Android-App: `MainActivity.java` fragt zuerst `organizerBack()` in `app.js` (schließt offene Fenster), geht sonst zur vorigen Seite und ohne vorige Seite in den Hintergrund. Fenster deshalb immer mit Klasse `modal-bg` bauen.
- Feiertage im Kalender (Tag, Woche, Monat): `feiertage.js` berechnet die gesetzlichen Feiertage in Hessen selbst, ohne Datenbank. Sie sind keine Termine und lassen sich nicht bearbeiten.
- Supabase-Client kommt per CDN (`@supabase/supabase-js@2`). Zugangsdaten stehen in `config.js` (Project URL und Publishable Key, beides darf öffentlich sein). Den Secret Key niemals ins Repository.
- Live-Sync zwischen Geräten über Supabase Realtime (`postgres_changes`), zusätzlich Neuladen beim Zurückkehren in die App.

## Datenbank (Supabase, Projekt "Organizer", Ref `bjlwvjtjblftapnzkojg`, Region eu-west-1)

Tabellen in `public`, alle mit `user_id uuid default auth.uid()` und Row Level Security (Policy "own rows": nur eigene Zeilen):

- `modules` (name, color, notebooklm_url, file_categories text[] = Unterlagen-Kategorien des Moduls, Standard Skripte/Übungsaufgaben/Probeklausuren)
- `tasks` (module_id, title, notes, due_date, priority 1 hoch / 2 normal / 3 niedrig, done)
- `events` (module_id, title, kind termin|vorlesung|abgabe|klausur, start_at timestamptz, end_at, all_day, location). Klausur und Abgabe gelten als wichtig und erscheinen im Reiter „Klausuren“.
- `notes` (module_id, title, content, updated_at)
- `study_items` (module_id, title, planned_date, duration_min, done)
- `study_sessions` (module_id, study_item_id, started_at, minutes) = gelernte Zeit aus der Pomodoro-Uhr, eine Zeile pro Lernphase. Code in `pomodoro.js` und `pomodoro.css`, die Tabelle steht nicht in TABLES und wird dort selbst geladen.
- `files` (module_id, name, category = freier Kategoriename, Standard "Sonstiges", storage_path, size_bytes, mime_type). Dateien gibt es nur noch als „Unterlagen“ in der Modulseite (#module/<id>/unterlagen), kein eigener Menüpunkt.
- `flashcards` (module_id, front, back, box 1 bis 5 = Fach im Karteikasten, due_date = nächste Wiederholung, reviewed_at). Reiter „Karten“ in der Modulseite und Übersicht unter „Klausuren“, Code in `karten.js` und `karten.css`. Hauptweg für neue Karten: CSV-Datei der Lernkarten aus NotebookLM hochladen, die App liest sie selbst, ohne KI (Tim will möglichst wenig Token verbrauchen). Zusatzoption: Die Edge Function `ai-karten` (Claude Haiku) schlägt Karten aus Notizen oder eingefügtem Text vor, gespeichert wird erst nach Auswahl.
- `food_entries` (day, meal fruehstueck|mittag|abend|snack, name, amount, unit g|ml, kcal, protein, carbs, fat = Werte für die gegessene Menge) und `food_goals` (kcal = Tagesziel, eine Zeile pro Nutzer) gehören zum Kalorientracker „Essen“. Code in `essen.js` und `essen.css`, beide Tabellen stehen nicht in TABLES und werden dort geladen. Lebensmittel: `lebensmittel.json` aus dem Bundeslebensmittelschlüssel 4.0 (CC BY 4.0, Quelle muss in der App genannt bleiben), Markenprodukte und Barcodes direkt von Open Food Facts (ODbL, höchstens 10 Suchen und 15 Produktabrufe pro Minute, deshalb nie beim Tippen suchen). Per Sprachknopf (`ai.js`): `ai-parse` liefert mit `food: true` zusätzlich `foods` (Suchbegriffe, Menge, geschätzte Nährwerte), `aiFoods()` in `essen.js` sucht dazu das passende Lebensmittel, gespeichert wird erst nach Bestätigung. Barcode-Leser für Browser ohne eigene Funktion im Ordner `barcode/`. Die Android-App braucht dafür die Kamera-Berechtigung (CAMERA) aus `build-apk.yml`.
- `workouts` (name, started_at, duration_min, notes, exercises jsonb = Übungen mit Sätzen, import_key = Herkunft aus Strong, verhindert Doppelte) und `workout_templates` (name, exercises jsonb = Übung und Satzzahl, position) gehören zum Trainingsbereich „Training“, Vorbild ist die App Strong. Code in `training.js` und `training.css`, beide Tabellen stehen nicht in TABLES und werden dort geladen. Eine Übung wird über ihren Namen wiedererkannt. Übungsliste `uebungen.json` und Bilder in `uebungen/` stammen von RepDB: kostenlos nur in der App und nur mit dem sichtbaren Link „Exercise data by RepDB (repdb.co)“, nicht als Datensatz weitergeben, nicht in KI-Bildgeneratoren verwenden. Ausnahme: `ek-calf-press` stammt von Everkinetic (CC BY-SA 4.0, ebenfalls unten auf der Seite genannt). Eigene Übungen bekommen ihr Bild über `pic` (id aus der Liste) in exercises.

Kachel „Gesundheit“ auf Heute (`gesundheit.js`, `gesundheit.css`), ohne Tabelle: Schritte, Schlaf mit Phasen, Ruhepuls, Herzfrequenzvariabilität und Gewicht liest das Android-Plugin `OrganizerHealth` (`HealthPlugin.java`, `HealthReader.java`, ab Android 14) aus Health Connect, dorthin schreibt sie Google Health (Tim trägt ein Fitbit Air). Die Werte bleiben auf dem Handy, im Browser fehlt die Kachel. Der Tages-Score rechnet Schlaf und Schritte mit Training und Essen aus der App zusammen, Ziele und Punkte stehen oben in `gesundheit.js` (`GOAL`, `PARTS`). Umgekehrt schreibt `sync()` Essen und Trainings (nur mit Dauer) der letzten 30 Tage nach Health Connect (`HealthWriter.java`, `HealthDiff.java`): die Datenbank-id ist dort die clientRecordId, deshalb ersetzen Änderungen den Eintrag und Löschungen in der App löschen ihn auch dort. Gelesen werden sie von dort nie, damit im Score nichts doppelt zählt. Neue Werte brauchen eine Berechtigung in `android-widget/manifest-health-permissions.xml` und eine neue APK.

Dateien liegen im privaten Storage-Bucket `uni-files`, Pfad `<user_id>/<uuid>-<name>`, mit Policy auf den eigenen Ordner.

Wichtig:
- Die Rolle `authenticated` braucht ausdrückliche `GRANT`-Rechte auf die Tabellen (neuere Supabase-Projekte vergeben sie nicht automatisch). Das ist bereits eingerichtet. Bei neuen Tabellen: Grants und RLS-Policy nicht vergessen.
- Zeitzone des Nutzers: Europe/Berlin. Termine immer mit Zeitzone speichern.
- Es gibt genau einen Account (Tims E-Mail). Das Anlegen neuer Konten kann in Supabase abgeschaltet werden.
- Wenn Einträge über die Supabase-Anbindung (MCP) statt über die App angelegt werden, muss `user_id` ausdrücklich gesetzt werden (aus `auth.users`), sonst sieht die App die Zeilen nicht.

## Veröffentlichung

- Web: GitHub Pages aus dem Zweig `main`, Ordner root. Adresse: `https://<github-name>.github.io/organizer/`. In Supabase unter Authentication, URL Configuration muss die Site URL auf diese Adresse zeigen.
- Android: `.github/workflows/build-apk.yml` baut mit Capacitor 7 eine Debug-APK und legt sie im Release `apk-latest` ab (Datei `Organizer.apk`). Die App lädt ihren Inhalt live von der GitHub-Pages-Adresse (`server.url`). Änderungen an der Oberfläche brauchen deshalb keine neue APK. Eine neue APK ist nur für Änderungen an der nativen Hülle nötig (Workflow manuell starten über Actions, "Run workflow"). Die Debug-Signatur wechselt bei jedem Build, ein Update über eine bestehende Installation kann deshalb scheitern, dann zuerst deinstallieren.
- Das Datei-Öffnen in `app.js` (`openFile`) unterscheidet Browser und Capacitor-App.

## Entscheidungen von Tim

- Supabase als Backend, Hosting über GitHub Pages (eine Seite, die in Claude veröffentlicht wird, darf nicht auf Supabase zugreifen).
- NotebookLM nur als Link pro Modul, keine Einbettung.
- Familien-Freigaben (geteilte Pläne, mehrere Nutzer) vorerst nicht. Datenmodell trägt es später (eigene Freigabe-Tabelle, Policies erweitern).
- Ein KI-Button in der App, der Sprache in Termine verwandelt, ist offen. Er bräuchte einen API-Schlüssel (kostenpflichtig, getrennt vom Abo) und eine Supabase Edge Function, damit der Schlüssel nicht in der App liegt. Tim wollte zuerst die Kosten wissen und ein Ausgabenlimit. Einfachere Alternative: Eingabefeld mit festem Muster ohne KI.
- Zwei Android-Widgets, Quellen in `android-widget/`, eingebaut durch `build-apk.yml`. `TodayWidget` (Termine und Aufgaben) liest nur den Schnappschuss, den `widget-sync.js` ablegt. `RmvWidget` (nächste Verbindung von hier nach Hause, Frankfurt West, Riedberg, Westend) fragt selbst die Edge Function `rmv-widget` ab, die an `rmv-trip` weiterreicht. Kein Supabase-Login im Widget, sonst stört es die Anmeldung der App: Die App holt stattdessen einen eigenen Zugang, der nur Verbindungen abrufen darf. Den Standort holt das RMV-Widget nur beim Antippen (`RmvLocateActivity`), so von Tim gewünscht.

## Nächste Schritte

1. Aussehen und Struktur verbessern: klarere Startseite, weniger Klicks, übersichtlichere Navigation. Tim sammelt dazu Beispiele und Screenshots.
2. Eigenes App-Symbol statt des Capacitor-Standardsymbols.
3. Optional: Schnell-Eingabefeld für Termine und Aufgaben, KI-Button, Widget.

## Arbeitsweise

- Nach Änderungen kurz im Browser testen (Anmeldung, Aufgabe anlegen, Kalender, Notiz speichern) und auf Konsolenfehler achten.
- Kleine, überschaubare Commits. Nach dem Push aktualisiert sich GitHub Pages innerhalb von ein bis zwei Minuten.
- Bestehende Daten dürfen durch Änderungen am Schema nicht verloren gehen. Vor Schema-Änderungen kurz mit Tim abstimmen.
