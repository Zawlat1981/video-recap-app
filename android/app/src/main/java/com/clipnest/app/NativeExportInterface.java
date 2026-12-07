package com.clipnest.app;

import android.Manifest;
import android.content.ContentValues;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import android.widget.Toast;
import androidx.core.content.ContextCompat;
import androidx.core.content.FileProvider;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;
import org.json.JSONObject;

/** Separate bridge so file saves never block the LLM worker or replace its callbacks. */
public class NativeExportInterface {
    static final int STORAGE_PERMISSION = 9721;
    private final MainActivity activity;
    private final WebView webView;
    private OutputStream output;
    private Uri pendingUri;
    private File pendingFile;
    private Uri lastUri;
    private String lastMime;
    private String pendingMime;
    private String filename;

    NativeExportInterface(MainActivity activity, WebView webView) {
        this.activity = activity;
        this.webView = webView;
    }

    @JavascriptInterface
    public String decodeImage(String dataUrl) {
        try {
            int comma = dataUrl.indexOf(',');
            if (comma < 0) throw new Exception("Invalid image data.");
            byte[] data = Base64.decode(dataUrl.substring(comma + 1), Base64.DEFAULT);
            Bitmap bitmap = BitmapFactory.decodeByteArray(data, 0, data.length);
            if (bitmap == null) throw new Exception("HEIC is not supported on this device. Convert it to JPG or PNG first.");
            ByteArrayOutputStream buffer = new ByteArrayOutputStream();
            try {
                if (!bitmap.compress(Bitmap.CompressFormat.JPEG, 95, buffer)) throw new Exception("Image conversion failed.");
                return new JSONObject().put("data", "data:image/jpeg;base64," + Base64.encodeToString(buffer.toByteArray(), Base64.NO_WRAP)).toString();
            } finally { bitmap.recycle(); }
        } catch (Exception e) { return error(e); }
    }

    @JavascriptInterface
    public boolean hasStoragePermission() {
        return Build.VERSION.SDK_INT >= 29 || ContextCompat.checkSelfPermission(activity, Manifest.permission.WRITE_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED;
    }

    @JavascriptInterface
    public void requestStoragePermission() {
        activity.runOnUiThread(() -> activity.requestPermissions(new String[] { Manifest.permission.WRITE_EXTERNAL_STORAGE }, STORAGE_PERMISSION));
    }

    void permissionResult(boolean granted) {
        webView.post(() -> webView.evaluateJavascript("window.dispatchEvent(new CustomEvent('clipnest-storage-permission',{detail:" + granted + "}))", null));
    }

    @JavascriptInterface
    public synchronized String beginSave(String name, String mime) {
        if (output != null) return error(new Exception("Another save is already in progress."));
        try {
            if (!hasStoragePermission()) throw new Exception("Downloads storage permission is required.");
            if (!"video/mp4".equals(mime) && !"video/webm".equals(mime)) throw new Exception("Unsupported video format.");
            String extension = "video/mp4".equals(mime) ? ".mp4" : ".webm";
            filename = "ClipNest-" + System.currentTimeMillis() + extension;
            if (Build.VERSION.SDK_INT >= 29) {
                ContentValues values = new ContentValues();
                values.put(MediaStore.Downloads.DISPLAY_NAME, filename);
                values.put(MediaStore.Downloads.MIME_TYPE, mime);
                values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
                values.put(MediaStore.Downloads.IS_PENDING, 1);
                pendingUri = activity.getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                if (pendingUri == null) throw new Exception("Cannot create Downloads file.");
                output = activity.getContentResolver().openOutputStream(pendingUri);
            } else {
                File directory = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS);
                if (!directory.exists() && !directory.mkdirs()) throw new Exception("Cannot open Downloads folder.");
                pendingFile = new File(directory, filename);
                if (!pendingFile.createNewFile()) throw new Exception("File already exists. Try again.");
                output = new FileOutputStream(pendingFile);
            }
            if (output == null) throw new Exception("Cannot open Downloads file.");
            pendingMime = mime;
            return "{}";
        } catch (Exception e) { abortSave(); return error(e); }
    }

    @JavascriptInterface
    public synchronized String saveExportedVideo(String base64Data, String fileName, String mimeType) {
        if (base64Data == null || base64Data.isEmpty()) return error(new Exception("Video data is empty."));
        String result = beginSave(fileName, mimeType);
        if (!"{}".equals(result)) return result;
        int comma = base64Data.indexOf(',');
        result = appendSave(comma >= 0 ? base64Data.substring(comma + 1) : base64Data);
        return "{}".equals(result) ? finishSave() : result;
    }

    @JavascriptInterface
    public synchronized String appendSave(String base64) {
        try {
            if (output == null) throw new Exception("Save has not started.");
            output.write(Base64.decode(base64, Base64.DEFAULT));
            return "{}";
        } catch (Exception e) { abortSave(); return error(e); }
    }

    @JavascriptInterface
    public synchronized String finishSave() {
        try {
            if (output == null) throw new Exception("Save has not started.");
            output.close();
            output = null;
            if (pendingUri != null) {
                ContentValues values = new ContentValues();
                values.put(MediaStore.Downloads.IS_PENDING, 0);
                if (activity.getContentResolver().update(pendingUri, values, null, null) != 1) throw new Exception("Cannot finish Downloads file.");
                lastUri = pendingUri;
                pendingUri = null;
            } else {
                lastUri = FileProvider.getUriForFile(activity, activity.getPackageName() + ".fileprovider", pendingFile);
                android.media.MediaScannerConnection.scanFile(activity, new String[] { pendingFile.getAbsolutePath() }, new String[] { pendingMime }, null);
                pendingFile = null;
            }
            lastMime = pendingMime;
            pendingMime = null;
            String saved = filename;
            activity.runOnUiThread(() -> Toast.makeText(activity, "Downloads ဖိုဒါထဲသို့ သိမ်းဆည်းပြီးပါပြီ! " + saved, Toast.LENGTH_LONG).show());
            return new JSONObject().put("name", saved).toString();
        } catch (Exception e) { abortSave(); return error(e); }
    }

    @JavascriptInterface
    public synchronized void abortSave() {
        if (output != null) {
            try { output.close(); } catch (Exception ignored) { android.util.Log.e("ClipNest", "Could not close export", ignored); }
            output = null;
        }
        if (pendingUri != null) {
            try { activity.getContentResolver().delete(pendingUri, null, null); }
            catch (Exception e) { android.util.Log.e("ClipNest", "Could not remove incomplete export", e); }
            pendingUri = null;
        }
        if (pendingFile != null) {
            if (pendingFile.exists() && !pendingFile.delete()) android.util.Log.e("ClipNest", "Could not remove incomplete export");
            pendingFile = null;
        }
        pendingMime = null;
    }

    @JavascriptInterface
    public synchronized String shareLast() {
        try {
            if (lastUri == null) throw new Exception("Save the video before sharing.");
            Intent intent = new Intent(Intent.ACTION_SEND);
            intent.setType(lastMime);
            intent.putExtra(Intent.EXTRA_STREAM, lastUri);
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            activity.runOnUiThread(() -> {
                try { activity.startActivity(Intent.createChooser(intent, "Share video")); }
                catch (Exception e) {
                    android.util.Log.e("ClipNest", "Could not share export", e);
                    Toast.makeText(activity, "Cannot share video: " + e.getMessage(), Toast.LENGTH_LONG).show();
                }
            });
            return "{}";
        } catch (Exception e) { return error(e); }
    }

    private static String error(Exception e) {
        return "{\"error\":" + JSONObject.quote(e.getMessage() == null ? e.toString() : e.getMessage()) + "}";
    }
}
