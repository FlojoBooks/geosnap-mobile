package nl.alphatron.geosnapmobile;

import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import androidx.core.content.FileProvider;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.BufferedInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;

@CapacitorPlugin(name = "AppUpdater")
public class AppUpdaterPlugin extends Plugin {

    @PluginMethod
    public void getAppInfo(PluginCall call) {
        try {
            Context ctx = getContext();
            PackageManager pm = ctx.getPackageManager();
            PackageInfo info = pm.getPackageInfo(ctx.getPackageName(), 0);
            long versionCode = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                    ? info.getLongVersionCode()
                    : info.versionCode;
            boolean canInstall = Build.VERSION.SDK_INT < Build.VERSION_CODES.O
                    || pm.canRequestPackageInstalls();

            JSObject ret = new JSObject();
            ret.put("versionName", info.versionName != null ? info.versionName : "");
            ret.put("versionCode", versionCode);
            ret.put("canInstallPackages", canInstall);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Kon app-info niet ophalen: " + e.getMessage());
        }
    }

    @PluginMethod
    public void openInstallPermissionSettings(PluginCall call) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                Intent intent = new Intent(
                        Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:" + getContext().getPackageName())
                );
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(intent);
            }
            call.resolve();
        } catch (Exception e) {
            call.reject("Kon instellingen niet openen: " + e.getMessage());
        }
    }

    @PluginMethod
    public void downloadAndInstallApk(PluginCall call) {
        String downloadUrl = call.getString("url");
        String token = call.getString("token", "");

        if (downloadUrl == null || downloadUrl.trim().isEmpty()) {
            call.reject("Download-URL ontbreekt");
            return;
        }

        Context ctx = getContext();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !ctx.getPackageManager().canRequestPackageInstalls()) {
            JSObject ret = new JSObject();
            ret.put("needsPermission", true);
            call.resolve(ret);
            return;
        }

        new Thread(() -> {
            HttpURLConnection conn = null;
            try {
                String currentUrl = downloadUrl.trim();
                URL initialParsed = new URL(currentUrl);
                String initialHost = initialParsed.getHost();
                int redirects = 0;

                while (redirects < 6) {
                    URL url = new URL(currentUrl);
                    conn = (HttpURLConnection) url.openConnection();
                    conn.setInstanceFollowRedirects(false);
                    conn.setConnectTimeout(15000);
                    conn.setReadTimeout(30000);
                    conn.setRequestProperty("User-Agent", "AlphatronGeoSnapMobile/1.0");

                    // Stuur Authorization + octet-stream alleen naar de oorspronkelijke host (voorkomt 400 bij GitHub 302 naar Azure Blob)
                    if (url.getHost().equalsIgnoreCase(initialHost)) {
                        conn.setRequestProperty("Accept", "application/octet-stream");
                        if (token != null && !token.trim().isEmpty()) {
                            conn.setRequestProperty("Authorization", "Bearer " + token.trim());
                        }
                    }

                    int status = conn.getResponseCode();
                    if (status == HttpURLConnection.HTTP_MOVED_PERM
                            || status == HttpURLConnection.HTTP_MOVED_TEMP
                            || status == HttpURLConnection.HTTP_SEE_OTHER
                            || status == 307
                            || status == 308) {
                        String location = conn.getHeaderField("Location");
                        conn.disconnect();
                        if (location == null || location.isEmpty()) {
                            call.reject("Redirect zonder Location header (HTTP " + status + ")");
                            return;
                        }
                        currentUrl = new URL(url, location).toString();
                        redirects++;
                        continue;
                    }

                    if (status < 200 || status >= 300) {
                        conn.disconnect();
                        call.reject("Download mislukt (HTTP " + status + ")");
                        return;
                    }
                    break;
                }

                if (conn == null) {
                    call.reject("Kon geen verbinding maken met download-URL");
                    return;
                }

                long totalBytes = conn.getContentLengthLong();
                File apkFile = new File(ctx.getCacheDir(), "geosnap-update.apk");
                if (apkFile.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    apkFile.delete();
                }

                try (InputStream in = new BufferedInputStream(conn.getInputStream());
                     FileOutputStream out = new FileOutputStream(apkFile)) {
                    byte[] buffer = new byte[16384];
                    long loaded = 0;
                    int lastPercent = -1;
                    int read;
                    while ((read = in.read(buffer)) != -1) {
                        out.write(buffer, 0, read);
                        loaded += read;
                        if (totalBytes > 0) {
                            int pct = (int) Math.min(100, (loaded * 100L) / totalBytes);
                            if (pct != lastPercent) {
                                lastPercent = pct;
                                JSObject progress = new JSObject();
                                progress.put("percent", pct);
                                progress.put("loaded", loaded);
                                progress.put("total", totalBytes);
                                notifyListeners("downloadProgress", progress);
                            }
                        }
                    }
                    out.flush();
                }
                conn.disconnect();

                if (!apkFile.exists() || apkFile.length() < 10000) {
                    call.reject("Gedownload bestand is ongeldig of te klein");
                    return;
                }

                // Controleer of het bestand echt een APK/ZIP is (begint met 'PK')
                byte[] header = new byte[2];
                try (FileInputStream fis = new FileInputStream(apkFile)) {
                    int n = fis.read(header);
                    if (n < 2 || header[0] != 0x50 || header[1] != 0x4B) {
                        call.reject("Gedownload bestand is geen geldige APK (controleer GitHub token)");
                        return;
                    }
                }

                Uri apkUri = FileProvider.getUriForFile(
                        ctx,
                        ctx.getPackageName() + ".fileprovider",
                        apkFile
                );
                Intent installIntent = new Intent(Intent.ACTION_VIEW);
                installIntent.setDataAndType(apkUri, "application/vnd.android.package-archive");
                installIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(installIntent);

                JSObject ret = new JSObject();
                ret.put("started", true);
                ret.put("bytes", apkFile.length());
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("Update downloaden mislukt: " + e.getMessage());
            } finally {
                if (conn != null) {
                    conn.disconnect();
                }
            }
        }).start();
    }
}
