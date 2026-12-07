# ClipNest Video Studio

ClipNest is a browser-based video editor with local FFmpeg.wasm processing and a bundled Noto Sans Myanmar font. Enter Burmese captions as Unicode text.

## Run locally

```powershell
npm ci
npm run dev
```

The editor does not require the backend. The separate legacy backend and its tests are documented in [backend/README.md](./backend/README.md).

Run frontend checks with `npm run lint`, `npx tsc --noEmit`, and `npm run build`; run backend tests with `python -m pytest backend`.

## Use on Vercel and mobile

Visit the deployed site online first and allow its offline assets to cache. Afterwards, the editor and FFmpeg engine can run without an internet connection in a compatible browser. The desktop sidebar and mobile bottom bar switch between the editing tools.

The service worker checks the network first for the app shell and static assets, falling back to the last cached copy when the network is unavailable. API responses are not cached. When an updated worker is ready, use the Refresh button after saving your draft and finishing any export; refreshing cancels an active export. The LOCAL label describes on-device editing, not network connectivity. The offline banner reflects the browser's network status, which may not detect every internet outage.

**AI Script** downloads the Qwen2.5 0.5B q4 model (approximately 786 MB; the 1.8 GB 1.5B file crashed mobile Chrome tabs with out-of-memory while initializing) from Hugging Face on first load. Transformers.js and its ONNX WebAssembly runtime are bundled locally in `public/ai-runtime` during installation and before builds; they do not need a CDN. Open the app online and load the AI once to cache the worker, runtime and model. Use a secure browser with service-worker and Cache Storage support, a stable connection, and substantial free storage and RAM. Before download, the app requests persistent storage where supported; browsers may deny it, and even persistent storage can be manually cleared. A warning appears if persistence is unavailable or denied. After successful caching it can be loaded and used offline; the story idea and generated text stay on the device. Private mode or mobile WebViews may lack sufficient memory or storage. Model initialization and generation can be slow, and the model may not always follow the requested language or scene format; review the output. Leaving the tab releases AI memory; return and load again to reuse the cached model. The browser runtime is the self-contained `transformers.min.js` build, so no bare `onnxruntime-web` imports remain; `npm run build` copies it with the ONNX `.mjs`/`.wasm` files and fails if an unresolved `onnxruntime` import is found. The model is downloaded in 32 MB parts that are cached as they finish; if the connection drops, tap **Download** again and only the unfinished parts are fetched (each part retries automatically first). The parts are then joined into one cached file, so roughly twice the model size in free storage is needed briefly. While downloading or generating, the Screen Wake Lock API keeps the screen on where supported; the browser may still pause work if you switch apps. **Clear Old Cached Models** deletes cached files of any other model (for example the old 1.8 GB one) and unfinished download parts to free storage; run it after upgrading. The 0.5B model is faster and lighter but writes less detailed scripts and weaker Burmese than the old 1.5B model.

AI Script keeps a local **memory bank** in this browser's `localStorage` (never uploaded): the chat history, a **Story Bible** (characters, outfits, locations, plot) and **Director's rules and lessons learned**. Every generation sends the system prompt, the Story Bible, the rules and only the last 6 messages (about 4,000 characters), so a small model can keep a long project in mind. After each reply the app runs a second short generation to update the Story Bible, which adds some seconds on phones; the script is shown first. Your explicit preferences (`always`, `never`, ...) and corrections (`change`, `instead`, ...) are saved as rules and lessons by simple keyword matching. A small model can miss or mis-summarise details, so review and edit them in **Memory / Train AI**, where you can also add rules by hand. **Clear Chat Only** keeps the memory; **Reset Full Memory** deletes everything. Both ask for confirmation. Clearing browser data also deletes the memory. **Training dataset:** each reply has **Save as Pro Example**, and a regenerated answer after one of your corrections is saved automatically. Examples are stored only in this browser as chat-format pairs (system, user, assistant plus the active director rules); **Memory / Train AI** shows the count and **Export Training Dataset (.jsonl)** downloads them (up to 200 are kept). **Help Train Future Pro AI** is off by default; when on, an anonymized copy (emails, links and phone numbers removed, other personal details may remain) is queued locally. No cloud sync exists yet, so nothing is uploaded. **Clear Training Data** deletes the examples and queue.

Vercel installs dependencies with the optional ONNX Runtime Node CUDA download disabled. AI Script uses the browser WebAssembly runtime, not the server's CUDA binaries.

Video inputs are accessed locally through Blob URLs and FFmpeg's WORKERFS; the editor does not enforce a file-size limit. Browser memory, storage, and FFmpeg.wasm limits still apply, especially when exporting long or 4K videos. Output is held in memory, so successful export is not guaranteed for every file or device. Try 720p first. Microphone recording requires browser permission and a secure context.

For unadjusted clips without captions, added audio, or speed changes, the editor attempts fast stream copy only when the streams and trim boundaries meet strict compatibility checks; it verifies the resulting timestamps before accepting the output. Otherwise it re-encodes. WebCodecs exports apply the preview's canvas color filters before adding captions and use hardware-preferred H.264 encoding. Hardware preference is a browser hint, not a guarantee of GPU use or faster export. If WebCodecs or canvas filters are unavailable or fail, the editor uses FFmpeg's `ultrafast` CPU preset. The FFmpeg filters use different color math, so the appearance can vary between modes. Audio processing uses FFmpeg in either re-encoding mode.

Progress is an estimate and reaches 100% only after the video is saved to IndexedDB. Cancel stops the export. The latest completed video is kept separately from the project draft; use **Download video** to save it again or **Delete saved export** to free space. If storage fails, download the in-memory result before leaving the page. Browser storage can be evicted or cleared.

Export requests notification permission and a screen wake lock where supported. A completion notification opens the saved export; notifications require permission, a working service worker, and browser/OS support (on iOS, install the app to the Home Screen). Wake locks are released when the page is hidden and reacquired when visible. Browsers and mobile operating systems can throttle, suspend, or terminate background pages and workers, including while another app is open or the screen is locked. Neither workers nor wake locks guarantee background completion; keep the editor open and the screen awake for reliable exports. Closing or reloading the page cancels an unfinished export.

The project auto-saves in this browser's IndexedDB: clip files and order, per-clip trim, speed, captions, imported font, music, voice recording, and export/adjustment settings. An older single-video draft is migrated on the first successful save. Use **Clear Draft / New Project** to delete the saved project and its media after confirmation. Use one editor tab at a time; tabs share the same draft and can overwrite each other's changes. The save status reports storage errors; wait for confirmation before closing the page. Browser storage quotas, private browsing, and browser eviction can prevent saving or remove drafts, so keep copies of original files.

In **Cut & Trim**, set start/end and press **Apply Trim** to preview and export only that range. Pause playback at a point inside a clip and press **Split Clip** to create two editable parts; select an unwanted part and press **Delete Part**. **Change video** replaces the selected clip only; in **Merge Clips**, use each clip's replace button to replace that clip without changing the selection. Replacement resets that clip's trim range. Drag the handle, choose a position, or use the up/down buttons to reorder clips. Clip edits can be undone in **Cut & Trim**. In **Text & Fonts**, choose a preset or customize text width, outline, shadow, and background. Outlines are limited in proportion to font size in both preview and export to keep small text legible; saved outline settings remain unchanged. Burmese captions wrap by grapheme boundaries to fit the selected text width.

The orange timeline shows the pending Start–End range on the source video; changing Start pauses and seeks the preview to that point. **Apply Trim** keeps the selected range, while **Cut Out Range** removes it from the currently applied clip and locally re-encodes the remaining parts into one new clip for preview, further cuts and export. The operation can take time and use substantial memory; the original clip remains unchanged if it fails. **Undo** reverses clip edits one at a time, including add, move, split and delete. Its history is kept in memory only until the tab is reloaded or a new project is started. Re-encoding can reduce quality, and existing subtitle and added audio timings are not adjusted automatically. Wait for the draft save confirmation and keep your original file. Cut ranges and each remaining part must be at least 0.05 seconds; use **Delete Part** to remove a whole clip.

## Native Android app (Capacitor + llama.cpp)

The same UI can be packaged as an Android APK (`com.clipnest.app`). Inside the APK the AI Script tab uses `window.NativeLLM` (Qwen2.5-3B-Instruct Q4_K_M GGUF, ~2.1 GB, run by llama.cpp via `io.github.ljcamargo:llamacpp-kotlin`), so it is not limited by browser RAM. In a normal browser it keeps the 0.5B Transformers.js engine. Director's Memory, Story Bible and the `.jsonl` dataset collector run through the same TypeScript code on both.

```bash
npm run cap:sync      # build:native (static export to dist/) + cap sync android
npx cap open android  # then build/run from Android Studio
```

Requirements: JDK 21, Android SDK 36 and NDK (installed through Android Studio), an arm64-v8a or x86_64 device. The static export excludes `src/app/api` (the legacy backend routes), so those backend-only panels do not work in the APK.

The Android build uses Kotlin 2.3.20 to match the Kotlin metadata published with `llamacpp-kotlin:0.4.0` on Maven Central. Older Kotlin compilers cannot read this artifact.

- `src/services/aiEngine.ts` picks the engine (`window.NativeLLM` or Capacitor platform `android` means native). `webEngine.ts`, `nativeEngine.ts` and the shared Director pipeline `aiDirector.ts` live beside it.
- Bridge contract (`android/app/src/main/java/com/clipnest/app/NativeLLMInterface.java`): JS calls `NativeLLM.request(id, method, argsJson)` with `status | download | load | generate | unload | deleteModel | cancel`; Java replies through `window.NativeLLMCallback(id, kind, payloadJson)` where kind is `progress | token | result | error`.
- The model is downloaded (resumable, `.part` file) into `getFilesDir()`.

Status: the TypeScript side is built and tested here (including against a mock bridge). The Android Java and Kotlin sources compile, but have not been verified on a device.

## Deploy the legacy backend to Render

The current editor does not use this backend or expose its AI/cloud tools. The following instructions apply only to independent use of the legacy API.

The root `render.yaml` Blueprint builds the Docker backend as `recapkit-video-backend` in Singapore on Render's **Free** web-service plan, enables the `/health` check, requires an API key, and stores files temporarily under `/tmp/recapkit-storage`. The container listens on Render's default web-service port, `10000`. It does not create or require a persistent disk or payment method.

1. Push this repository to GitHub and open the Render Dashboard. Choose **New > Blueprint**, connect `Zawlat1981/video-recap-app`, and deploy the `main` branch.
2. When prompted, set `RECAPKIT_API_KEY` to a long random secret. You may reuse the secret already saved in Hugging Face, or generate a new one. Never commit it or send it in chat.
3. Wait until the service reports **Live** and `https://recapkit-video-backend.onrender.com/health` returns `{"status":"ok"}`.
4. Configure API clients with the backend URL and the API key.

**Free-plan limitations:** the service sleeps after 15 minutes without traffic, may take about a minute to wake, and has only 512 MB RAM, 0.1 CPU, and 750 instance-hours per workspace each month. Render can restart it at any time. Its filesystem is ephemeral, so uploaded videos, renders, and jobs are deleted when it sleeps, restarts, or redeploys. Large or AI/Whisper-heavy renders may be slow or run out of memory; this setup is for temporary experimentation, not reliable production editing. The API key protects API routes; health checks are public, while UUID media URLs remain available to browser playback/download as long as that instance's files exist.
