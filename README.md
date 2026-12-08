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

In **Merge Clips**, add photos and videos together, reorder or replace them, and set each photo to 1–120 seconds with optional Smooth Zoom. Preview continues to the next clip and synchronizes added music, voice and captions when preceding clip durations are available; the global speed also affects photo duration. Export timing is limited to the selected frame rate. Photo settings and files are saved in the draft. Image decoding depends on browser support, and mixed photo exports use the CPU compatibility renderer, which may be slow or memory-intensive on phones.

Selected photos are converted to JPEG data URLs for preview and export; transparent areas are flattened to white. HEIC/HEIF support depends on the device's decoder; convert unsupported photos to JPEG or PNG before importing. Large photos and exports may require substantial memory.

New photos default to Fit + Blur BG; Fill / Crop offers horizontal and vertical positioning, and Fit Original adds black bars. Existing drafts retain their centered crop. Preview and export share the framing renderer; Smooth Zoom can crop the composed frame.

In **Text & Fonts**, Auto-Captions sends the selected voiceover to Google Gemini after confirmation, using the key in AI settings. It requires internet and an audio file of at most 14 MiB; existing subtitles are retained. New auto-captions use Bold, 85% width, 85% vertical position and size 22, and the preview jumps to 0.5 seconds when the first caption covers that time, otherwise to its start. The first listed nonempty caption takes priority when timestamps overlap; captions disappear at their end time. To split a paragraph offline, select a subtitle and enter text, then choose Split Long Text. It replaces that subtitle with short captions spread evenly over the video, or the voiceover if there is no video; timing is not speech recognition. Review text and timestamps, edit each card and press Save, or Jump to its start on the preview timeline.

Add a PNG or JPG channel logo in **Text & Fonts** or **Adjust & Export**. Set its corner, margins, size and opacity; the same overlay appears in the preview and throughout exports, above subtitles. The logo and settings are stored in this browser's localStorage across projects. Removing the logo clears that saved copy. Storage limits may prevent saving large images; try a smaller PNG or JPG. Clearing browser data also removes the logo.

In **Audio & Voice**, choose or record a voiceover and optionally add background music. Voice volume defaults to 100% (up to 150%); background music defaults to 17% and loops to the end of the video. Existing drafts retain their saved volumes. Preview reads audio into memory as data URLs, so large files may use substantial memory.

Visit the deployed site online first and allow its offline assets to cache. Afterwards, the editor and FFmpeg engine can run without an internet connection in a compatible browser. The desktop sidebar and mobile bottom bar switch between the editing tools.

The service worker checks the network first for the app shell and static assets, falling back to the last cached copy when the network is unavailable. API responses are not cached. When an updated worker is ready, use the Refresh button after saving your draft and finishing any export; refreshing cancels an active export. The LOCAL label describes on-device editing, not network connectivity. The offline banner reflects the browser's network status, which may not detect every internet outage.

**AI Studio** offers Film Director and General Assistant modes. In **Memory / Train AI**, open Google AI Studio, create a free API key, paste it and choose **Save & Test Key**. Availability and free-tier quotas depend on Google and your account. The key is stored in this browser's localStorage; anyone with access to the device or browser data can read it. Do not use shared devices or commit a key. An optional `VITE_GEMINI_API_KEY` build-time environment variable is supported, but is embedded in the public web/APK bundle and is not secret. A locally saved key takes precedence. Remove the saved key by clearing the input and saving.

Gemini 3.5 Flash-Lite is tried when online with a key, followed by Gemini 3.8 Flash and 3.6 Flash if unavailable. On a 404, key tests, AI Studio and Auto-Captions also discover an available Flash model supporting `generateContent`; the successful model is cached in memory for that key. Model capabilities, access and pricing depend on the account; check generated captions before use. Model discovery uses the API-key header and, if that is rejected with 401/403, retries with the key in the URL. URL credentials can appear in network or server logs; use a restricted key. The Ready badge means the key was successfully tested during the current editor session, not that quota or connectivity is guaranteed. Your prompt, recent chat and memory are sent to Google; do not send confidential information. On quota, connection or timeout errors AI Studio switches to the offline engine with the same context. If it is not downloaded, the message remains in chat; download/load the model to continue, or retry the saved message. Invalid keys and other API errors are shown instead of silently falling back. Director replies update the Story Bible and are recorded as local training examples; Assistant replies do not use screenplay formatting or update the Bible.

In browsers the offline engine remains Qwen2.5 0.5B q4 (~786 MB), because the Android GGUF model cannot run in Transformers.js. Open the app online and load it once to cache the worker, locally bundled runtime and model. A secure browser, service worker, Cache Storage, and substantial free storage and RAM are required. The model downloads in resumable 32 MB parts and temporarily needs about twice its size in free space. Browsers can deny persistent storage, evict caches, suspend work, or run out of memory. **Clear Old Cached Models** removes older cached models. Offline output can be slow or inaccurate; review it.

The shared **memory bank** holds chat history, the **Story Bible** (characters, outfits, locations, plot), and **Director's rules and lessons learned** in localStorage. Both engines receive the same memory and last 6 messages (about 4,000 characters). Director mode runs a second generation to update the Story Bible; a warning appears if that update fails. Explicit preferences and corrections are learned by keyword matching. Models can miss or mis-summarise details, so review and edit them in **Memory / Train AI**. **Clear Chat Only** keeps the memory; **Reset Full Memory** deletes it. Clearing browser data also deletes the memory. Director examples are kept locally (up to 200) and can be exported as `.jsonl`. The optional anonymized share queue remains local; it does not upload data and may still contain personal details. **Clear Training Data** deletes both.

Vercel installs dependencies with the optional ONNX Runtime Node CUDA download disabled. AI Script uses the browser WebAssembly runtime, not the server's CUDA binaries.

Video inputs are accessed locally through Blob URLs and FFmpeg's WORKERFS; the editor does not enforce a file-size limit. Browser memory, storage, and FFmpeg.wasm limits still apply, especially when exporting long or 4K videos. Output is held in memory, so successful export is not guaranteed for every file or device. Try 720p first. Microphone recording requires browser permission and a secure context.

For unadjusted clips without captions, a logo, added audio, or speed changes, the editor attempts fast stream copy only when the streams and trim boundaries meet strict compatibility checks; it verifies the resulting timestamps before accepting the output. Otherwise it re-encodes. WebCodecs exports apply the preview's canvas color filters before adding captions and use hardware-preferred H.264 encoding. Hardware preference is a browser hint, not a guarantee of GPU use or faster export. If WebCodecs or canvas filters are unavailable or fail, the editor uses FFmpeg's `ultrafast` CPU preset. The FFmpeg filters use different color math, so the appearance can vary between modes. Audio processing uses FFmpeg in either re-encoding mode.

Progress is an estimate and reaches 100% only after the video is saved to IndexedDB. Cancel stops the export. The latest completed video is kept separately from the project draft; use **Download video** to save it again or **Delete saved export** to free space. If storage fails, download the in-memory result before leaving the page. Browser storage can be evicted or cleared.

Export requests notification permission and a screen wake lock where supported. A completion notification opens the saved export; notifications require permission, a working service worker, and browser/OS support (on iOS, install the app to the Home Screen). Wake locks are released when the page is hidden and reacquired when visible. Browsers and mobile operating systems can throttle, suspend, or terminate background pages and workers, including while another app is open or the screen is locked. Neither workers nor wake locks guarantee background completion; keep the editor open and the screen awake for reliable exports. Closing or reloading the page cancels an unfinished export.

The project auto-saves in this browser's IndexedDB: clip files and order, per-clip trim, speed, captions, imported font, music, voice recording, and export/adjustment settings. An older single-video draft is migrated on the first successful save. Use **Clear Draft / New Project** to delete the saved project and its media after confirmation. Use one editor tab at a time; tabs share the same draft and can overwrite each other's changes. The save status reports storage errors; wait for confirmation before closing the page. Browser storage quotas, private browsing, and browser eviction can prevent saving or remove drafts, so keep copies of original files.

In **Cut & Trim**, set start/end and press **Apply Trim** to preview and export only that range. Pause playback at a point inside a clip and press **Split Clip** to create two editable parts; select an unwanted part and press **Delete Part**. **Change video** replaces the selected clip only; in **Merge Clips**, use each clip's replace button to replace that clip without changing the selection. Replacement resets that clip's trim range. Drag the handle, choose a position, or use the up/down buttons to reorder clips. Clip edits can be undone in **Cut & Trim**. In **Text & Fonts**, choose a preset or customize the selected subtitle's weight, text width, outline, shadow, and background. With two or more subtitles, **Apply Style to All Subtitles** copies the selected style without changing text or timing; individual subtitles can still be edited afterward. Existing drafts and manually added subtitles default to Regular. The bundled Myanmar font supports all three weights; imported static fonts may use browser-synthesized weights. Outlines are limited in proportion to font size in both preview and export to keep small text legible; saved outline settings remain unchanged. Burmese captions wrap by grapheme boundaries to fit the selected text width.

The orange timeline shows the pending Start–End range on the source video; changing Start pauses and seeks the preview to that point. **Apply Trim** keeps the selected range, while **Cut Out Range** removes it from the currently applied clip and locally re-encodes the remaining parts into one new clip for preview, further cuts and export. The operation can take time and use substantial memory; the original clip remains unchanged if it fails. **Undo** reverses clip edits one at a time, including add, move, split and delete. Its history is kept in memory only until the tab is reloaded or a new project is started. Re-encoding can reduce quality, and existing subtitle and added audio timings are not adjusted automatically. Wait for the draft save confirmation and keep your original file. Cut ranges and each remaining part must be at least 0.05 seconds; use **Delete Part** to remove a whole clip.

## Native Android app (Capacitor + llama.cpp)

The same UI can be packaged as an Android APK (`com.clipnest.app`). Its offline engine uses `window.NativeLLM` with Gemma 2 2B IT Q4_K_M GGUF (~1.71 GB), run by llama.cpp via `io.github.ljcamargo:llamacpp-kotlin`. Download and load it while online before relying on offline failover. The older Qwen file is not automatically deleted during the upgrade. In a normal browser the offline engine remains Qwen 0.5B. Memory and the `.jsonl` collector are shared by the online and offline engines within each installation, not synchronized between devices.

On Android, **Download video** saves to the public Downloads folder and offers sharing after a successful save. Android 8?9 require storage permission. Browser downloads continue to use the browser's normal download behavior.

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
