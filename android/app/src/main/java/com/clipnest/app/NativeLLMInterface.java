package com.clipnest.app;

import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import java.io.File;
import java.io.InputStream;
import java.io.RandomAccessFile;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Exposed to the WebView as window.NativeLLM.
 *
 * JavascriptInterface methods are synchronous and string-only, so the contract is a single
 * request(requestId, method, argsJson) entry point. Results come back asynchronously through
 * window.NativeLLMCallback(requestId, kind, payloadJson), where kind is one of
 * "progress" | "token" | "result" | "error". See src/services/nativeEngine.ts.
 */
public class NativeLLMInterface {
    static final String MODEL_NAME = "gemma-2-2b-it-Q4_K_M";
    static final String MODEL_FILE = "gemma-2-2b-it-Q4_K_M.gguf";
    static final String MODEL_URL =
        "https://huggingface.co/bartowski/gemma-2-2b-it-GGUF/resolve/main/" + MODEL_FILE;
    static final long MODEL_BYTES = 1708582752L;
    static final int CONTEXT_LENGTH = 4096;
    static final int DEFAULT_MAX_TOKENS = 700;

    private final Context context;
    private final WebView webView;
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final AtomicBoolean cancelled = new AtomicBoolean(false);
    private LlamaRunner runner;

    public NativeLLMInterface(Context context, WebView webView) {
        this.context = context.getApplicationContext();
        this.webView = webView;
    }

    private File modelFile() {
        return new File(context.getFilesDir(), MODEL_FILE);
    }

    private File partFile() {
        return new File(context.getFilesDir(), MODEL_FILE + ".part");
    }

    @JavascriptInterface
    public boolean isAvailable() {
        return true;
    }

    @JavascriptInterface
    public void openKeyPage() {
        Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse("https://aistudio.google.com/apikey"));
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        context.startActivity(intent);
    }

    @JavascriptInterface
    public void request(final String requestId, final String method, final String argsJson) {
        if ("cancel".equals(method)) {
            cancelled.set(true);
            if (runner != null) runner.abort();
            reply(requestId, "result", "{}");
            return;
        }
        worker.execute(
            new Runnable() {
                @Override
                public void run() {
                    try {
                        JSONObject args = argsJson == null || argsJson.isEmpty() ? new JSONObject() : new JSONObject(argsJson);
                        dispatch(requestId, method, args);
                    } catch (Throwable e) {
                        reply(requestId, "error", quote(e.getMessage() == null ? e.toString() : e.getMessage()));
                    }
                }
            }
        );
    }

    private void dispatch(String id, String method, JSONObject args) throws Exception {
        switch (method) {
            case "status":
                reply(id, "result", statusJson());
                break;
            case "download":
                download(id);
                reply(id, "result", statusJson());
                break;
            case "load":
                load(id);
                break;
            case "generate":
                generate(id, args);
                break;
            case "unload":
                unload();
                reply(id, "result", statusJson());
                break;
            case "deleteModel":
                unload();
                modelFile().delete();
                partFile().delete();
                reply(id, "result", statusJson());
                break;
            default:
                throw new IllegalArgumentException("Unknown NativeLLM method: " + method);
        }
    }

    private String statusJson() throws Exception {
        JSONObject json = new JSONObject();
        File model = modelFile();
        json.put("cached", model.isFile() && model.length() == MODEL_BYTES);
        json.put("sizeBytes", MODEL_BYTES);
        json.put("partialBytes", partFile().isFile() ? partFile().length() : 0);
        json.put("loaded", runner != null && runner.getLoaded());
        json.put("model", MODEL_NAME);
        return json.toString();
    }

    private void download(String id) throws Exception {
        File model = modelFile();
        if (model.isFile() && model.length() == MODEL_BYTES) return;

        File part = partFile();
        cancelled.set(false);
        long existing = part.isFile() ? part.length() : 0;
        if (existing > MODEL_BYTES) {
            part.delete();
            existing = 0;
        }

        HttpURLConnection connection = (HttpURLConnection) new URL(MODEL_URL).openConnection();
        connection.setConnectTimeout(20000);
        connection.setReadTimeout(30000);
        connection.setInstanceFollowRedirects(true);
        if (existing > 0) connection.setRequestProperty("Range", "bytes=" + existing + "-");

        try {
            int status = connection.getResponseCode();
            if (status == 416) {
                part.delete();
                throw new Exception("Download state was invalid. Tap download again.");
            }
            if (status != 200 && status != 206) throw new Exception("Download failed: HTTP " + status);
            if (status == 200) existing = 0;

            int lastPercent = -1;
            try (InputStream in = connection.getInputStream();
                RandomAccessFile out = new RandomAccessFile(part, "rw")) {
                out.setLength(existing);
                out.seek(existing);
                byte[] buffer = new byte[256 * 1024];
                long received = existing;
                int read;
                while ((read = in.read(buffer)) != -1) {
                    if (cancelled.get()) throw new Exception("Download cancelled");
                    out.write(buffer, 0, read);
                    received += read;
                    int percent = (int) (received * 100 / MODEL_BYTES);
                    if (percent != lastPercent) {
                        lastPercent = percent;
                        reply(id, "progress", "{\"loaded\":" + received + ",\"total\":" + MODEL_BYTES + "}");
                    }
                }
            }
        } finally {
            connection.disconnect();
        }

        if (part.length() != MODEL_BYTES) {
            throw new Exception("Download interrupted at " + part.length() + " of " + MODEL_BYTES + " bytes. Tap download again to resume.");
        }
        if (model.exists()) model.delete();
        if (!part.renameTo(model)) throw new Exception("Could not save the model file.");
    }

    private void load(final String id) throws Exception {
        File model = modelFile();
        if (!model.isFile() || model.length() != MODEL_BYTES) throw new Exception("Model is not downloaded yet.");
        if (runner != null && runner.getLoaded()) {
            reply(id, "result", statusJson());
            return;
        }
        if (runner != null) runner.release();
        runner = new LlamaRunner(context.getContentResolver());
        final Object lock = new Object();
        final String[] failure = new String[1];
        final boolean[] finished = new boolean[1];
        runner.load(
            model,
            CONTEXT_LENGTH,
            new Runnable() {
                @Override
                public void run() {
                    synchronized (lock) {
                        finished[0] = true;
                        lock.notifyAll();
                    }
                }
            },
            message -> {
                synchronized (lock) {
                    failure[0] = message;
                    finished[0] = true;
                    lock.notifyAll();
                }
                return kotlin.Unit.INSTANCE;
            }
        );
        synchronized (lock) {
            long deadline = System.currentTimeMillis() + 180000;
            while (!finished[0]) {
                long wait = deadline - System.currentTimeMillis();
                if (wait <= 0) throw new Exception("Loading the model timed out.");
                lock.wait(wait);
            }
        }
        if (failure[0] != null) {
            runner.release();
            runner = null;
            throw new Exception(failure[0]);
        }
        reply(id, "result", statusJson());
    }

    private void generate(final String id, JSONObject args) throws Exception {
        if (runner == null || !runner.getLoaded()) throw new Exception("Model is not loaded.");
        final int maxTokens = args.optInt("maxTokens", DEFAULT_MAX_TOKENS);
        String prompt = chatPrompt(args.getJSONArray("messages"));
        cancelled.set(false);

        final Object lock = new Object();
        final String[] output = new String[1];
        final String[] failure = new String[1];
        final int[] tokens = new int[1];
        final StringBuilder streamed = new StringBuilder();

        runner.generate(
            prompt,
            new LlamaRunner.Listener() {
                @Override
                public void onToken(String token) {
                    streamed.append(token);
                    tokens[0]++;
                    reply(id, "token", quote(token));
                    if (tokens[0] >= maxTokens && runner != null) runner.abort();
                }

                @Override
                public void onDone(String text) {
                    synchronized (lock) {
                        output[0] = text == null || text.isEmpty() ? streamed.toString() : text;
                        lock.notifyAll();
                    }
                }

                @Override
                public void onError(String message) {
                    synchronized (lock) {
                        failure[0] = message;
                        lock.notifyAll();
                    }
                }
            }
        );

        synchronized (lock) {
            long deadline = System.currentTimeMillis() + 15 * 60 * 1000;
            while (output[0] == null && failure[0] == null) {
                long wait = deadline - System.currentTimeMillis();
                if (wait <= 0) {
                    runner.abort();
                    throw new Exception("Generation timed out.");
                }
                lock.wait(wait);
            }
        }
        if (failure[0] != null && streamed.length() == 0) throw new Exception(failure[0]);
        String text = output[0] != null ? output[0] : streamed.toString();
        reply(id, "result", quote(text.replace("<end_of_turn>", "").trim()));
    }

    /** Gemma folds system instructions into the first user turn. */
    static String chatPrompt(JSONArray messages) throws Exception {
        StringBuilder prompt = new StringBuilder("<bos>");
        StringBuilder system = new StringBuilder();
        for (int i = 0; i < messages.length(); i++) {
            JSONObject message = messages.getJSONObject(i);
            String role = message.getString("role");
            if ("system".equals(role)) {
                system.append(message.getString("content")).append("\n\n");
                continue;
            }
            prompt.append("<start_of_turn>").append("assistant".equals(role) ? "model" : "user").append('\n');
            if ("user".equals(role) && system.length() > 0) {
                prompt.append(system);
                system.setLength(0);
            }
            prompt.append(message.getString("content")).append("<end_of_turn>\n");
        }
        prompt.append("<start_of_turn>model\n");
        return prompt.toString();
    }

    private void unload() {
        if (runner != null) {
            runner.release();
            runner = null;
        }
    }

    public void destroy() {
        unload();
        worker.shutdownNow();
    }

    private static String quote(String value) {
        return JSONObject.quote(value);
    }

    private void reply(String id, String kind, String payloadJson) {
        final String script =
            "window.NativeLLMCallback&&window.NativeLLMCallback(" + quote(id) + "," + quote(kind) + "," + quote(payloadJson) + ")";
        webView.post(
            new Runnable() {
                @Override
                public void run() {
                    webView.evaluateJavascript(script, null);
                }
            }
        );
    }
}
