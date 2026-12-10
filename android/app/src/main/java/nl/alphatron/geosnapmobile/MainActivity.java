package nl.alphatron.geosnapmobile;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        CrashReporterPlugin.installUncaughtExceptionHandler(getApplicationContext());
        registerPlugin(AppUpdaterPlugin.class);
        registerPlugin(CrashReporterPlugin.class);
        registerPlugin(NativeZipPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
