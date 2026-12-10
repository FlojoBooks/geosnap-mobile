package nl.alphatron.geosnapmobile;

import android.app.ActivityManager;
import android.app.ApplicationExitInfo;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;

import androidx.core.content.FileProvider;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.PrintWriter;
import java.io.StringWriter;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Comparator;
import java.util.Date;
import java.util.List;
import java.util.Locale;

@CapacitorPlugin(name = "CrashReporter")
public class CrashReporterPlugin extends Plugin {

    private static final String PREFS_NAME = "geosnap_crash_prefs";
    private static final String KEY_LAST_ACK_TS = "last_ack_crash_ts";
    private static final String CRASH_DIR_NAME = "crash-reports";
    private static final String BREADCRUMBS_FILE = "breadcrumbs.log";
    private static final String JS_ERRORS_FILE = "js-errors.log";
    private static final int MAX_LOG_LINES = 180;
    private static volatile boolean handlerInstalled = false;

    public static synchronized void installUncaughtExceptionHandler(Context appContext) {
        if (handlerInstalled || appContext == null) return;
        handlerInstalled = true;
        final Context ctx = appContext.getApplicationContext();
        final Thread.UncaughtExceptionHandler previous = Thread.getDefaultUncaughtExceptionHandler();

        Thread.setDefaultUncaughtExceptionHandler((thread, throwable) -> {
            try {
                writeNativeCrashFile(ctx, thread, throwable);
            } catch (Throwable ignored) {
                // Never block default crash handling
            }
            if (previous != null) {
                previous.uncaughtException(thread, throwable);
            }
        });
    }

    private static File getCrashDir(Context ctx) {
        File dir = new File(ctx.getFilesDir(), CRASH_DIR_NAME);
        if (!dir.exists()) {
            //noinspection ResultOfMethodCallIgnored
            dir.mkdirs();
        }
        return dir;
    }

    private static String formatIso(long ts) {
        return new SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.US).format(new Date(ts));
    }

    private static void writeNativeCrashFile(Context ctx, Thread thread, Throwable throwable) {
        long now = System.currentTimeMillis();
        File dir = getCrashDir(ctx);
        File file = new File(dir, "native-crash-" + now + ".txt");

        StringWriter sw = new StringWriter();
        PrintWriter pw = new PrintWriter(sw);
        pw.println("=== NATIVE ANDROID CRASH ===");
        pw.println("Tijdstip: " + formatIso(now));
        pw.println("Thread: " + (thread != null ? thread.getName() : "unknown"));
        pw.println("Exception: " + throwable.getClass().getName() + ": " + throwable.getMessage());
        pw.println();
        throwable.printStackTrace(pw);
        pw.flush();

        try (FileOutputStream fos = new FileOutputStream(file)) {
            fos.write(sw.toString().getBytes(StandardCharsets.UTF_8));
            fos.flush();
        } catch (Exception ignored) {}

        pruneOldNativeCrashes(dir);
    }

    private static void pruneOldNativeCrashes(File dir) {
        File[] files = dir.listFiles((d, name) -> name.startsWith("native-crash-") && name.endsWith(".txt"));
        if (files == null || files.length <= 5) return;
        Arrays.sort(files, Comparator.comparingLong(File::lastModified).reversed());
        for (int i = 5; i < files.length; i++) {
            //noinspection ResultOfMethodCallIgnored
            files[i].delete();
        }
    }

    private static synchronized void appendTrimmedLine(File file, String line) {
        try {
            List<String> lines = new ArrayList<>();
            if (file.exists()) {
                try (BufferedReader br = new BufferedReader(new InputStreamReader(new FileInputStream(file), StandardCharsets.UTF_8))) {
                    String l;
                    while ((l = br.readLine()) != null) {
                        lines.add(l);
                    }
                }
            }
            lines.add(line);
            if (lines.size() > MAX_LOG_LINES) {
                lines = lines.subList(lines.size() - MAX_LOG_LINES, lines.size());
            }
            StringBuilder sb = new StringBuilder();
            for (String l : lines) {
                sb.append(l).append('\n');
            }
            try (FileOutputStream fos = new FileOutputStream(file, false)) {
                fos.write(sb.toString().getBytes(StandardCharsets.UTF_8));
                fos.flush();
            }
        } catch (Exception ignored) {}
    }

    private static String readFileUtf8(File file, int maxBytes) {
        if (!file.exists()) return "";
        try (FileInputStream fis = new FileInputStream(file)) {
            int len = (int) Math.min(file.length(), maxBytes);
            byte[] buf = new byte[len];
            int total = 0;
            while (total < len) {
                int r = fis.read(buf, total, len - total);
                if (r <= 0) break;
                total += r;
            }
            return new String(buf, 0, total, StandardCharsets.UTF_8);
        } catch (Exception e) {
            return "(lezen mislukt: " + e.getMessage() + ")";
        }
    }

    private static String exitReasonToLabel(int reason) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return "UNKNOWN";
        switch (reason) {
            case ApplicationExitInfo.REASON_ANR: return "ANR (App reageerde niet meer)";
            case ApplicationExitInfo.REASON_CRASH: return "CRASH (Java/Kotlin crash)";
            case ApplicationExitInfo.REASON_CRASH_NATIVE: return "CRASH_NATIVE (Native/WebView crash)";
            case ApplicationExitInfo.REASON_EXCESSIVE_RESOURCE_USAGE: return "EXCESSIVE_RESOURCE_USAGE (Te veel geheugen/CPU)";
            case ApplicationExitInfo.REASON_LOW_MEMORY: return "LOW_MEMORY (Android sloot app wegens te weinig RAM)";
            case ApplicationExitInfo.REASON_SIGNALED: return "SIGNALED (Proces afgebroken door OS signaal)";
            case ApplicationExitInfo.REASON_USER_REQUESTED: return "USER_REQUESTED (Door gebruiker gesloten)";
            case ApplicationExitInfo.REASON_USER_STOPPED: return "USER_STOPPED";
            case ApplicationExitInfo.REASON_EXIT_SELF: return "EXIT_SELF (Normaal afgesloten)";
            case ApplicationExitInfo.REASON_INITIALIZATION_FAILURE: return "INITIALIZATION_FAILURE";
            case ApplicationExitInfo.REASON_PERMISSION_CHANGE: return "PERMISSION_CHANGE";
            case ApplicationExitInfo.REASON_OTHER: return "OTHER";
            default: return "CODE_" + reason;
        }
    }

    private static boolean isAbnormalExitReason(int reason) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return false;
        return reason == ApplicationExitInfo.REASON_ANR
                || reason == ApplicationExitInfo.REASON_CRASH
                || reason == ApplicationExitInfo.REASON_CRASH_NATIVE
                || reason == ApplicationExitInfo.REASON_EXCESSIVE_RESOURCE_USAGE
                || reason == ApplicationExitInfo.REASON_LOW_MEMORY
                || reason == ApplicationExitInfo.REASON_SIGNALED
                || reason == ApplicationExitInfo.REASON_INITIALIZATION_FAILURE;
    }

    @PluginMethod
    public void logBreadcrumb(PluginCall call) {
        String level = call.getString("level", "INFO");
        String message = call.getString("message", "");
        String target = call.getString("target", "breadcrumb");
        if (message == null || message.trim().isEmpty()) {
            call.resolve();
            return;
        }
        String sanitized = message.replace('\r', ' ').replace('\n', ' ').trim();
        if (sanitized.length() > 600) {
            sanitized = sanitized.substring(0, 600) + "...";
        }
        String line = "[" + formatIso(System.currentTimeMillis()) + "] [" + level + "] " + sanitized;
        Context ctx = getContext();
        File dir = getCrashDir(ctx);
        String fileName = "error".equalsIgnoreCase(target) ? JS_ERRORS_FILE : BREADCRUMBS_FILE;
        new Thread(() -> appendTrimmedLine(new File(dir, fileName), line)).start();
        call.resolve();
    }

    @PluginMethod
    public void getDiagnostics(PluginCall call) {
        try {
            Context ctx = getContext();
            JSObject ret = new JSObject();

            // App & Device info
            JSObject device = new JSObject();
            try {
                PackageInfo pi = ctx.getPackageManager().getPackageInfo(ctx.getPackageName(), 0);
                device.put("packageName", ctx.getPackageName());
                device.put("versionName", pi.versionName != null ? pi.versionName : "");
                device.put("versionCode", Build.VERSION.SDK_INT >= Build.VERSION_CODES.P ? pi.getLongVersionCode() : pi.versionCode);
            } catch (Exception ignored) {}
            device.put("manufacturer", Build.MANUFACTURER);
            device.put("model", Build.MODEL);
            device.put("androidVersion", Build.VERSION.RELEASE);
            device.put("sdkInt", Build.VERSION.SDK_INT);

            // RAM & JVM Heap info
            ActivityManager am = (ActivityManager) ctx.getSystemService(Context.ACTIVITY_SERVICE);
            if (am != null) {
                ActivityManager.MemoryInfo mi = new ActivityManager.MemoryInfo();
                am.getMemoryInfo(mi);
                device.put("ramTotalMb", Math.round(mi.totalMem / (1024.0 * 1024.0)));
                device.put("ramAvailMb", Math.round(mi.availMem / (1024.0 * 1024.0)));
                device.put("ramLowMemory", mi.lowMemory);
            }
            Runtime rt = Runtime.getRuntime();
            device.put("jvmMaxMb", Math.round(rt.maxMemory() / (1024.0 * 1024.0)));
            device.put("jvmUsedMb", Math.round((rt.totalMemory() - rt.freeMemory()) / (1024.0 * 1024.0)));
            ret.put("device", device);

            // Historical Android process exit reasons (API 30+)
            JSArray exitReasons = new JSArray();
            long latestCrashTs = 0;
            String latestCrashSummary = "";

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && am != null) {
                try {
                    List<ApplicationExitInfo> exits = am.getHistoricalProcessExitReasons(ctx.getPackageName(), 0, 8);
                    for (ApplicationExitInfo info : exits) {
                        JSObject item = new JSObject();
                        int reason = info.getReason();
                        long ts = info.getTimestamp();
                        boolean abnormal = isAbnormalExitReason(reason);
                        String label = exitReasonToLabel(reason);

                        item.put("timestamp", ts);
                        item.put("time", formatIso(ts));
                        item.put("reasonCode", reason);
                        item.put("reason", label);
                        item.put("abnormal", abnormal);
                        item.put("pssMb", Math.round(info.getPss() / 1024.0));
                        item.put("rssMb", Math.round(info.getRss() / 1024.0));
                        item.put("status", info.getStatus());
                        item.put("description", info.getDescription() != null ? info.getDescription() : "");

                        if (abnormal) {
                            try (InputStream traceIn = info.getTraceInputStream()) {
                                if (traceIn != null) {
                                    byte[] buf = new byte[4096];
                                    int n = traceIn.read(buf);
                                    if (n > 0) {
                                        item.put("trace", new String(buf, 0, n, StandardCharsets.UTF_8));
                                    }
                                }
                            } catch (Exception ignored) {}

                            if (ts > latestCrashTs) {
                                latestCrashTs = ts;
                                latestCrashSummary = label + (info.getRss() > 0 ? " (RAM: " + Math.round(info.getRss() / 1024.0) + " MB)" : "");
                            }
                        }
                        exitReasons.put(item);
                    }
                } catch (Exception ignored) {}
            }
            ret.put("exitReasons", exitReasons);

            // Native crash files
            File dir = getCrashDir(ctx);
            JSArray nativeCrashes = new JSArray();
            File[] crashFiles = dir.listFiles((d, name) -> name.startsWith("native-crash-") && name.endsWith(".txt"));
            if (crashFiles != null) {
                Arrays.sort(crashFiles, Comparator.comparingLong(File::lastModified).reversed());
                for (File f : crashFiles) {
                    JSObject cf = new JSObject();
                    cf.put("name", f.getName());
                    cf.put("timestamp", f.lastModified());
                    cf.put("time", formatIso(f.lastModified()));
                    cf.put("content", readFileUtf8(f, 16384));
                    nativeCrashes.put(cf);
                    if (f.lastModified() > latestCrashTs) {
                        latestCrashTs = f.lastModified();
                        latestCrashSummary = "Native Android crash (" + formatIso(f.lastModified()) + ")";
                    }
                }
            }
            ret.put("nativeCrashes", nativeCrashes);

            // Persisted JS errors & breadcrumbs on disk
            ret.put("jsErrorsLog", readFileUtf8(new File(dir, JS_ERRORS_FILE), 24576));
            ret.put("breadcrumbsLog", readFileUtf8(new File(dir, BREADCRUMBS_FILE), 24576));

            SharedPreferences prefs = ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
            long lastAckTs = prefs.getLong(KEY_LAST_ACK_TS, 0L);
            ret.put("latestCrashTs", latestCrashTs);
            ret.put("lastAckTs", lastAckTs);
            ret.put("hasUnseenCrash", latestCrashTs > lastAckTs);
            ret.put("latestCrashSummary", latestCrashSummary);

            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Kon diagnosegegevens niet ophalen: " + e.getMessage());
        }
    }

    @PluginMethod
    public void acknowledgeCrash(PluginCall call) {
        long ts = call.getLong("timestamp", System.currentTimeMillis());
        SharedPreferences prefs = getContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        prefs.edit().putLong(KEY_LAST_ACK_TS, ts).apply();
        call.resolve();
    }

    @PluginMethod
    public void clearLogs(PluginCall call) {
        try {
            Context ctx = getContext();
            File dir = getCrashDir(ctx);
            File[] files = dir.listFiles();
            if (files != null) {
                for (File f : files) {
                    //noinspection ResultOfMethodCallIgnored
                    f.delete();
                }
            }
            SharedPreferences prefs = ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
            prefs.edit().putLong(KEY_LAST_ACK_TS, System.currentTimeMillis()).apply();
            call.resolve();
        } catch (Exception e) {
            call.reject("Wis logs mislukt: " + e.getMessage());
        }
    }

    @PluginMethod
    public void shareReportFile(PluginCall call) {
        String content = call.getString("content", "");
        String fileName = call.getString("fileName", "geosnap-crashrapport.txt");
        if (content == null || content.isEmpty()) {
            call.reject("Rapport is leeg");
            return;
        }
        try {
            Context ctx = getContext();
            String safeName = fileName.replaceAll("[^a-zA-Z0-9._-]", "_");
            if (!safeName.endsWith(".txt")) safeName += ".txt";

            // Write into cache dir for FileProvider sharing
            File cacheFile = new File(ctx.getCacheDir(), safeName);
            try (FileOutputStream fos = new FileOutputStream(cacheFile)) {
                fos.write(content.getBytes(StandardCharsets.UTF_8));
                fos.flush();
            }

            // Also save a backup copy into app Documents/GeoSnap-CrashReports if writable
            String savedPath = cacheFile.getAbsolutePath();
            try {
                File docsRoot = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOCUMENTS);
                File reportDir = new File(docsRoot, "GeoSnap-CrashReports");
                if (reportDir.exists() || reportDir.mkdirs()) {
                    File docFile = new File(reportDir, safeName);
                    try (FileOutputStream fos = new FileOutputStream(docFile)) {
                        fos.write(content.getBytes(StandardCharsets.UTF_8));
                        fos.flush();
                    }
                    savedPath = docFile.getAbsolutePath();
                }
            } catch (Exception ignored) {}

            Uri uri = FileProvider.getUriForFile(ctx, ctx.getPackageName() + ".fileprovider", cacheFile);
            Intent sendIntent = new Intent(Intent.ACTION_SEND);
            sendIntent.setType("text/plain");
            sendIntent.putExtra(Intent.EXTRA_SUBJECT, "GeoSnap Crashrapport - " + safeName);
            sendIntent.putExtra(Intent.EXTRA_STREAM, uri);
            sendIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);

            Intent chooser = Intent.createChooser(sendIntent, "Crashrapport delen");
            chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(chooser);

            JSObject ret = new JSObject();
            ret.put("shared", true);
            ret.put("savedPath", savedPath);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Kon crashrapport niet delen: " + e.getMessage());
        }
    }
}
