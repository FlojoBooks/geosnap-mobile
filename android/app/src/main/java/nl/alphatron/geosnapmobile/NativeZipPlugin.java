package nl.alphatron.geosnapmobile;

import android.content.Context;
import android.net.Uri;
import android.os.Environment;
import android.util.Base64;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.HashSet;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.zip.CRC32;
import java.util.zip.Deflater;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

@CapacitorPlugin(name = "NativeZip")
public class NativeZipPlugin extends Plugin {

    private final ExecutorService executor = Executors.newSingleThreadExecutor();

    private File activeZipFile = null;
    private ZipOutputStream activeZos = null;
    private final Set<String> writtenEntries = new HashSet<>();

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
}
