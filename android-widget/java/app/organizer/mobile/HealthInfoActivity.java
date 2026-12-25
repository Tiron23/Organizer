package app.organizer.mobile;

import android.app.Activity;
import android.os.Bundle;
import android.widget.TextView;

// Datenschutz-Hinweis, den Health Connect in seiner Freigabe verlinkt. Ohne ihn lehnt Android die Freigabe ab.
public class HealthInfoActivity extends Activity {
    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        TextView t = new TextView(this);
        int p = Math.round(24 * getResources().getDisplayMetrics().density);
        t.setPadding(p, p * 3, p, p);
        t.setTextSize(17);
        t.setText("Diese App liest Schritte, Schlaf, Ruhepuls, Herzfrequenzvariabilität und Gewicht aus Health Connect, um sie dir zusammengefasst zu zeigen. "
            + "Diese Werte bleiben auf diesem Handy und werden nicht weitergegeben. "
            + "Essen und Trainings, die du in der App einträgst, schreibt sie in Health Connect. Andere Apps wie Google Health sehen sie nur, wenn du es ihnen dort erlaubst. "
            + "Die Freigabe kannst du jederzeit in den Einstellungen von Health Connect zurücknehmen.");
        setContentView(t);
    }
}
