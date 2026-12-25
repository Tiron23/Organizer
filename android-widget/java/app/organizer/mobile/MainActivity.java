package app.organizer.mobile;

import android.os.Bundle;
import android.webkit.WebView;
import androidx.activity.OnBackPressedCallback;
import com.getcapacitor.BridgeActivity;

// Ersetzt die von Capacitor erzeugte MainActivity, damit die Plugins für Widget und Gesundheitsdaten registriert werden
// und die Zurück-Taste zur vorigen Seite führt, statt die App zu schließen.
public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(WidgetBridgePlugin.class);
        registerPlugin(HealthPlugin.class);
        super.onCreate(savedInstanceState);
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                WebView web = getBridge() == null ? null : getBridge().getWebView();
                if (web == null) { moveTaskToBack(true); return; }
                // organizerBack() in app.js schließt zuerst offene Fenster und meldet dann true
                web.evaluateJavascript("!!(window.organizerBack && window.organizerBack())", done -> {
                    if ("true".equals(done)) return;
                    if (web.canGoBack()) web.goBack(); else moveTaskToBack(true);
                });
            }
        });
    }
}
