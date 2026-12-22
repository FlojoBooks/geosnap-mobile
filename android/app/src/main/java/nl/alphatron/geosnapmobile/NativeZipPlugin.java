package nl.alphatron.geosnapmobile;

import android.content.Context;
import android.net.Uri;
import android.os.Environment;
import android.util.Base64;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.Enumeration;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.TimeZone;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.zip.CRC32;
import java.util.zip.Deflater;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;
import java.util.zip.ZipOutputStream;

@CapacitorPlugin(name = "NativeZip")
public class NativeZipPlugin extends Plugin {

    private final ExecutorService executor = Executors.newSingleThreadExecutor();

    private File activeZipFile = null;
    private ZipOutputStream activeZos = null;
    private final Set<String> writtenEntries = new HashSet<>();
    private final Set<String> writtenDirs = new HashSet<>();

    // Chunked binary entry state (for files larger than ~1.2 MB)
    private File tempEntryFile = null;
    private FileOutputStream tempEntryFos = null;
    private CRC32 tempEntryCrc = null;
    private long tempEntrySize = 0L;
    private String tempEntryPath = null;

    private String sanitizeEntryPath(String rawPath) {
        if (rawPath == null) return "bestand";
        String cleaned = rawPath.replace('\\', '/').replaceAll("^/+", "");
        while (cleaned.contains("../")) {
            cleaned = cleaned.replace("../", "");
        }
        return cleaned.isEmpty() ? "bestand" : cleaned;
    }

    private String makeUniqueEntryPath(String path) {
        String normalized = sanitizeEntryPath(path);
        if (!writtenEntries.contains(normalized)) {
            writtenEntries.add(normalized);
            return normalized;
        }
        int dotIdx = normalized.lastIndexOf('.');
        int slashIdx = normalized.lastIndexOf('/');
        String base = (dotIdx > slashIdx) ? normalized.substring(0, dotIdx) : normalized;
        String ext = (dotIdx > slashIdx) ? normalized.substring(dotIdx) : "";
        int counter = 2;
        String candidate = base + "_" + counter + ext;
        while (writtenEntries.contains(candidate)) {
            counter++;
            candidate = base + "_" + counter + ext;
        }
        writtenEntries.add(candidate);
        return candidate;
    }

    private void ensureParentDirectories(String entryPath) throws IOException {
        if (activeZos == null || entryPath == null) return;
        int idx = entryPath.indexOf('/');
        while (idx > 0) {
            String dirPath = entryPath.substring(0, idx + 1);
            if (!writtenDirs.contains(dirPath)) {
                writtenDirs.add(dirPath);
                ZipEntry dirEntry = new ZipEntry(dirPath);
                dirEntry.setMethod(ZipEntry.STORED);
                dirEntry.setSize(0L);
                dirEntry.setCompressedSize(0L);
                dirEntry.setCrc(0L);
                activeZos.putNextEntry(dirEntry);
                activeZos.closeEntry();
            }
            idx = entryPath.indexOf('/', idx + 1);
        }
    }

    private void closeTempEntrySilent() {
        if (tempEntryFos != null) {
            try { tempEntryFos.close(); } catch (Exception ignored) {}
            tempEntryFos = null;
        }
        if (tempEntryFile != null && tempEntryFile.exists()) {
            //noinspection ResultOfMethodCallIgnored
            tempEntryFile.delete();
        }
        tempEntryFile = null;
        tempEntryCrc = null;
        tempEntrySize = 0L;
        tempEntryPath = null;
    }

    private void closeZipSilent(boolean deleteFile) {
        closeTempEntrySilent();
        if (activeZos != null) {
            try { activeZos.close(); } catch (Exception ignored) {}
            activeZos = null;
        }
        if (deleteFile && activeZipFile != null && activeZipFile.exists()) {
            //noinspection ResultOfMethodCallIgnored
            activeZipFile.delete();
        }
        activeZipFile = null;
        writtenEntries.clear();
        writtenDirs.clear();
    }

    @SuppressWarnings("deprecation")
    private File resolveOutputFile(Context ctx, String fileName) throws IOException {
        String safe = fileName.replace('\\', '/').replaceAll("^/+", "");
        while (safe.contains("../")) {
            safe = safe.replace("../", "");
        }
        if (safe.isEmpty()) safe = "geosnap-export.zip";
        if (!safe.toLowerCase().endsWith(".zip")) safe += ".zip";

        File publicDocs = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOCUMENTS);
        File target = new File(publicDocs, safe);
        File parent = target.getParentFile();
        if (parent != null && !parent.exists()) {
            //noinspection ResultOfMethodCallIgnored
            parent.mkdirs();
        }
        try {
            // Test writable
            if (target.exists()) {
                //noinspection ResultOfMethodCallIgnored
                target.delete();
            }
            if (target.createNewFile()) {
                return target;
            }
        } catch (Exception ignored) {
            // Fallback to app external Documents directory
        }

        File appDocs = ctx.getExternalFilesDir(Environment.DIRECTORY_DOCUMENTS);
        if (appDocs == null) appDocs = ctx.getCacheDir();
        File fallback = new File(appDocs, safe);
        File fbParent = fallback.getParentFile();
        if (fbParent != null && !fbParent.exists()) {
            //noinspection ResultOfMethodCallIgnored
            fbParent.mkdirs();
        }
        if (fallback.exists()) {
            //noinspection ResultOfMethodCallIgnored
            fallback.delete();
        }
        return fallback;
    }

    @PluginMethod
    public void beginZip(PluginCall call) {
        String fileName = call.getString("fileName", "geosnap-export.zip");
        Context ctx = getContext();
        executor.execute(() -> {
            try {
                closeZipSilent(true);
                File outFile = resolveOutputFile(ctx, fileName);
                FileOutputStream fos = new FileOutputStream(outFile);
                BufferedOutputStream bos = new BufferedOutputStream(fos, 65536);
                ZipOutputStream zos = new ZipOutputStream(bos);
                zos.setLevel(Deflater.DEFAULT_COMPRESSION);

                activeZipFile = outFile;
                activeZos = zos;
                writtenEntries.clear();
                writtenDirs.clear();

                JSObject ret = new JSObject();
                ret.put("filePath", outFile.getAbsolutePath());
                ret.put("fileName", outFile.getName());
                ret.put("uri", Uri.fromFile(outFile).toString());
                call.resolve(ret);
            } catch (Exception e) {
                closeZipSilent(true);
                call.reject("Kon ZIP-bestand niet aanmaken: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void addTextEntry(PluginCall call) {
        String entryPath = call.getString("entryPath", "");
        String text = call.getString("text", "");
        executor.execute(() -> {
            if (activeZos == null) {
                call.reject("Geen actieve ZIP-stream");
                return;
            }
            try {
                String uniquePath = makeUniqueEntryPath(entryPath);
                ensureParentDirectories(uniquePath);
                byte[] bytes = (text != null ? text : "").getBytes(StandardCharsets.UTF_8);
                ZipEntry entry = new ZipEntry(uniquePath);
                entry.setMethod(ZipEntry.DEFLATED);
                activeZos.putNextEntry(entry);
                activeZos.write(bytes);
                activeZos.closeEntry();
                call.resolve();
            } catch (Exception e) {
                call.reject("Tekst toevoegen aan ZIP mislukt (" + entryPath + "): " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void addBinaryEntry(PluginCall call) {
        String entryPath = call.getString("entryPath", "");
        String base64 = call.getString("base64", "");
        executor.execute(() -> {
            if (activeZos == null) {
                call.reject("Geen actieve ZIP-stream");
                return;
            }
            try {
                String uniquePath = makeUniqueEntryPath(entryPath);
                ensureParentDirectories(uniquePath);
                byte[] bytes = Base64.decode(base64 != null ? base64 : "", Base64.DEFAULT);
                CRC32 crc = new CRC32();
                crc.update(bytes);

                ZipEntry entry = new ZipEntry(uniquePath);
                entry.setMethod(ZipEntry.STORED);
                entry.setSize(bytes.length);
                entry.setCompressedSize(bytes.length);
                entry.setCrc(crc.getValue());

                activeZos.putNextEntry(entry);
                activeZos.write(bytes);
                activeZos.closeEntry();
                call.resolve();
            } catch (Exception e) {
                call.reject("Bestand toevoegen aan ZIP mislukt (" + entryPath + "): " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void beginBinaryEntry(PluginCall call) {
        String entryPath = call.getString("entryPath", "");
        Context ctx = getContext();
        executor.execute(() -> {
            if (activeZos == null) {
                call.reject("Geen actieve ZIP-stream");
                return;
            }
            try {
                closeTempEntrySilent();
                tempEntryPath = makeUniqueEntryPath(entryPath);
                tempEntryFile = new File(ctx.getCacheDir(), "geosnap-zip-entry.tmp");
                tempEntryFos = new FileOutputStream(tempEntryFile, false);
                tempEntryCrc = new CRC32();
                tempEntrySize = 0L;
                call.resolve();
            } catch (Exception e) {
                closeTempEntrySilent();
                call.reject("Start binair bestand mislukt (" + entryPath + "): " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void appendBinaryChunk(PluginCall call) {
        String base64 = call.getString("base64", "");
        executor.execute(() -> {
            if (tempEntryFos == null || tempEntryCrc == null) {
                call.reject("Geen actief binair ZIP-bestand");
                return;
            }
            try {
                byte[] bytes = Base64.decode(base64 != null ? base64 : "", Base64.DEFAULT);
                if (bytes.length > 0) {
                    tempEntryFos.write(bytes);
                    tempEntryCrc.update(bytes);
                    tempEntrySize += bytes.length;
                }
                call.resolve();
            } catch (Exception e) {
                closeTempEntrySilent();
                call.reject("Chunk schrijven mislukt: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void commitBinaryEntry(PluginCall call) {
        executor.execute(() -> {
            if (activeZos == null || tempEntryFile == null || tempEntryPath == null || tempEntryCrc == null) {
                closeTempEntrySilent();
                call.reject("Geen actief binair ZIP-bestand om af te ronden");
                return;
            }
            try {
                if (tempEntryFos != null) {
                    tempEntryFos.flush();
                    tempEntryFos.close();
                    tempEntryFos = null;
                }

                ensureParentDirectories(tempEntryPath);
                ZipEntry entry = new ZipEntry(tempEntryPath);
                entry.setMethod(ZipEntry.STORED);
                entry.setSize(tempEntrySize);
                entry.setCompressedSize(tempEntrySize);
                entry.setCrc(tempEntryCrc.getValue());

                activeZos.putNextEntry(entry);
                byte[] buffer = new byte[65536];
                try (BufferedInputStream bis = new BufferedInputStream(new FileInputStream(tempEntryFile), 65536)) {
                    int read;
                    while ((read = bis.read(buffer)) != -1) {
                        activeZos.write(buffer, 0, read);
                    }
                }
                activeZos.closeEntry();
                closeTempEntrySilent();
                call.resolve();
            } catch (Exception e) {
                closeTempEntrySilent();
                call.reject("Bestand afronden in ZIP mislukt: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void finishZip(PluginCall call) {
        executor.execute(() -> {
            if (activeZos == null || activeZipFile == null) {
                call.reject("Geen actieve ZIP om af te ronden");
                return;
            }
            try {
                closeTempEntrySilent();
                activeZos.finish();
                activeZos.flush();
                activeZos.close();
                activeZos = null;

                File doneFile = activeZipFile;
                activeZipFile = null;
                writtenEntries.clear();
                writtenDirs.clear();

                JSObject ret = new JSObject();
                ret.put("filePath", doneFile.getAbsolutePath());
                ret.put("fileName", doneFile.getName());
                ret.put("uri", Uri.fromFile(doneFile).toString());
                ret.put("sizeBytes", doneFile.length());
                call.resolve(ret);
            } catch (Exception e) {
                closeZipSilent(true);
                call.reject("ZIP afronden mislukt: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void abortZip(PluginCall call) {
        executor.execute(() -> {
            closeZipSilent(true);
            call.resolve();
        });
    }

    private static String toIsoUtc(long millis) {
        SimpleDateFormat sdf = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US);
        sdf.setTimeZone(TimeZone.getTimeZone("UTC"));
        return sdf.format(new Date(millis));
    }

    private static String readZipEntryText(ZipFile zf, ZipEntry entry, int maxBytes) throws IOException {
        try (InputStream is = zf.getInputStream(entry);
             ByteArrayOutputStream baos = new ByteArrayOutputStream()) {
            byte[] buf = new byte[8192];
            int total = 0;
            int read;
            while ((read = is.read(buf)) != -1) {
                int toWrite = Math.min(read, maxBytes - total);
                if (toWrite > 0) {
                    baos.write(buf, 0, toWrite);
                    total += toWrite;
                }
                if (total >= maxBytes) break;
            }
            return new String(baos.toByteArray(), StandardCharsets.UTF_8);
        }
    }

    private static void collectZipFiles(File dir, int depth, List<File> out, Set<String> seenPaths) {
        if (dir == null || !dir.exists() || !dir.isDirectory() || depth > 2) return;
        File[] children = dir.listFiles();
        if (children == null) return;
        for (File f : children) {
            if (f.isFile() && f.getName().toLowerCase(Locale.US).endsWith(".zip")) {
                String canon = f.getAbsolutePath();
                if (seenPaths.add(canon)) {
                    out.add(f);
                }
            } else if (f.isDirectory() && depth < 2) {
                // Scan relevante submappen (bijv. GeoSnap-Export-*)
                String name = f.getName().toLowerCase(Locale.US);
                if (name.contains("geosnap") || name.contains("export") || name.contains("schouw")) {
                    collectZipFiles(f, depth + 1, out, seenPaths);
                }
            }
        }
    }

    @PluginMethod
    @SuppressWarnings("deprecation")
    public void scanExportedSessions(PluginCall call) {
        Context ctx = getContext();
        executor.execute(() -> {
            try {
                List<File> zipFiles = new ArrayList<>();
                Set<String> seenPaths = new HashSet<>();

                File publicDocs = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOCUMENTS);
                collectZipFiles(publicDocs, 0, zipFiles, seenPaths);

                File appDocs = ctx.getExternalFilesDir(Environment.DIRECTORY_DOCUMENTS);
                collectZipFiles(appDocs, 0, zipFiles, seenPaths);

                JSArray matches = new JSArray();
                int scannedZips = 0;

                for (File zFile : zipFiles) {
                    scannedZips++;
                    String fileIso = toIsoUtc(zFile.lastModified() > 0 ? zFile.lastModified() : System.currentTimeMillis());
                    String fileName = zFile.getName();
                    boolean foundInZip = false;

                    try (ZipFile zf = new ZipFile(zFile)) {
                        // 1. Check overzicht.json (bulk exports)
                        ZipEntry overviewEntry = zf.getEntry("overzicht.json");
                        if (overviewEntry != null && !overviewEntry.isDirectory()) {
                            try {
                                String raw = readZipEntryText(zf, overviewEntry, 512 * 1024);
                                JSONObject obj = new JSONObject(raw);
                                String expDate = obj.optString("export_date", fileIso);
                                if (expDate.isEmpty()) expDate = fileIso;
                                JSONArray sessions = obj.optJSONArray("sessions");
                                if (sessions != null) {
                                    for (int i = 0; i < sessions.length(); i++) {
                                        JSONObject s = sessions.optJSONObject(i);
                                        if (s == null) continue;
                                        String sid = s.optString("id", "");
                                        String sname = s.optString("name", "");
                                        if (!sid.isEmpty() || !sname.isEmpty()) {
                                            JSObject m = new JSObject();
                                            m.put("sessionId", sid);
                                            m.put("sessionName", sname);
                                            m.put("exportedAt", expDate);
                                            m.put("fileName", fileName);
                                            m.put("photoCount", s.optInt("photo_count", -1));
                                            matches.put(m);
                                            foundInZip = true;
                                        }
                                    }
                                }
                            } catch (Exception ignored) {}
                        }

                        // 2. Check manifest.json (root of 1-level subfolders)
                        if (!foundInZip) {
                            Enumeration<? extends ZipEntry> entries = zf.entries();
                            while (entries.hasMoreElements()) {
                                ZipEntry ze = entries.nextElement();
                                if (ze.isDirectory()) continue;
                                String name = ze.getName().replace('\\', '/');
                                boolean isManifest = name.equals("manifest.json")
                                        || (name.endsWith("/manifest.json") && name.indexOf('/') == name.lastIndexOf('/'));
                                if (!isManifest) continue;

                                try {
                                    String raw = readZipEntryText(zf, ze, 2 * 1024 * 1024);
                                    JSONObject obj = new JSONObject(raw);
                                    String expDate = obj.optString("export_date", fileIso);
                                    if (expDate.isEmpty()) expDate = fileIso;
                                    JSONObject sess = obj.optJSONObject("session");
                                    if (sess != null) {
                                        String sid = sess.optString("id", "");
                                        String sname = sess.optString("name", "");
                                        JSONArray photosArr = obj.optJSONArray("photos");
                                        if (!sid.isEmpty() || !sname.isEmpty()) {
                                            JSObject m = new JSObject();
                                            m.put("sessionId", sid);
                                            m.put("sessionName", sname);
                                            m.put("exportedAt", expDate);
                                            m.put("fileName", fileName);
                                            m.put("photoCount", photosArr != null ? photosArr.length() : -1);
                                            matches.put(m);
                                            foundInZip = true;
                                        }
                                    }
                                } catch (Exception ignored) {}
                            }
                        }
                    } catch (Exception ignored) {
                        // Geen geldige/leesbare GeoSnap ZIP
                    }
                }

                JSObject ret = new JSObject();
                ret.put("scannedZipCount", scannedZips);
                ret.put("matches", matches);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("Scannen van eerdere exports mislukt: " + e.getMessage());
            }
        });
    }
}
