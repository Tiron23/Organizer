package app.organizer.mobile;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

// Ersetzt die von Capacitor erzeugte MainActivity, damit das Widget-Plugin registriert wird.
public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(WidgetBridgePlugin.class);
        super.onCreate(savedInstanceState);
    }
}
