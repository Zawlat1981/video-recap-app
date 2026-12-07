"use client";

import { useEffect, useRef, useState } from "react";
import { Copy, Download, Sparkles, Trash2 } from "lucide-react";
import { requestPersistentStorage } from "./aiStorage";
import { contextMessages, loadChat, saveChat } from "./aiChat";
import type { ChatMessage } from "./aiChat";

type Status = "not-loaded" | "loading" | "ready" | "generating";
type WorkerMessage =
  | { type: "progress"; loaded: number; total: number }
  | { type: "initializing" }
  | { type: "ready"; workerUrl: string }
  | { type: "result"; text: string }
  | { type: "error"; message: string };

export function AIScript({ idea, setIdea }: { idea: string; setIdea: (value: string) => void }) {
  const [messages, setMessages] = useState<ChatMessage[]>(() => loadChat(typeof localStorage === "undefined" ? undefined : localStorage));
  const messagesRef = useRef(messages);
  const pending = useRef<ChatMessage | null>(null);
  const threadEnd = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<Status>("not-loaded");
  const [progress, setProgress] = useState<number | null>(null);
  const [message, setMessage] = useState("");
  const [storageWarning, setStorageWarning] = useState("");
  const worker = useRef<Worker | null>(null);
  const loadId = useRef(0);

  useEffect(() => () => { loadId.current++; worker.current?.terminate(); worker.current = null; }, []);
  useEffect(() => { threadEnd.current?.scrollIntoView?.({ block: "nearest" }); }, [messages, status]);

  function updateMessages(next: ChatMessage[]) {
    messagesRef.current = next;
    setMessages(next);
    const error = saveChat(localStorage, next);
    if (error) setMessage(error);
  }

  async function load() {
    if (worker.current) return;
    const id = ++loadId.current;
    setStatus("loading");
    setProgress(null);
    setMessage("");
    setStorageWarning("");
    try {
      const storageResult = await requestPersistentStorage(navigator.storage);
      if (loadId.current !== id) return;
      if (storageResult) setStorageWarning(storageResult);
      if (!navigator.serviceWorker?.controller || !("caches" in window)) {
        throw new Error("Offline storage is not ready. Open the app online, allow offline setup, then reload.");
      }
      for (const path of ["/ai-runtime/transformers.min.js", "/ai-runtime/ort-wasm-simd-threaded.jsep.mjs", "/ai-runtime/ort-wasm-simd-threaded.jsep.wasm"]) {
        const response = await fetch(path);
        if (!response.ok || !await caches.match(new URL(path, location.origin).href)) {
          throw new Error("Offline AI runtime could not be cached. Check storage and internet, then retry.");
        }
      }
      if (loadId.current !== id) return;
      const instance = new Worker(new URL("./aiScript.worker.ts", import.meta.url), { type: "module" });
      worker.current = instance;
      instance.onmessage = async ({ data }: MessageEvent<WorkerMessage>) => {
        if (worker.current !== instance) return;
        if (data.type === "progress") setProgress(data.total > 0 ? Math.min(100, Math.floor(data.loaded / data.total * 100)) : null);
        if (data.type === "initializing") setProgress(null);
        if (data.type === "ready") {
          try {
            if (!await caches.match(data.workerUrl)) throw new Error("Offline AI worker could not be cached. Check storage and retry.");
            if (worker.current !== instance) return;
            setStatus("ready"); setProgress(null); setMessage("");
          } catch (error) {
            if (worker.current !== instance) return;
            setMessage(error instanceof Error ? error.message : String(error));
            instance.terminate();
            worker.current = null;
            setStatus("not-loaded");
            setProgress(null);
          }
        }
        if (data.type === "result") {
          pending.current = null;
          updateMessages([...messagesRef.current, { id: crypto.randomUUID(), role: "assistant", content: data.text, createdAt: Date.now() }]);
          setStatus("ready");
        }
        if (data.type === "error") {
          if (pending.current) {
            const failed = pending.current;
            pending.current = null;
            updateMessages(messagesRef.current.filter((item) => item.id !== failed.id));
            setIdea(failed.content);
          }
          setMessage(data.message);
          instance.terminate();
          worker.current = null;
          setStatus("not-loaded");
          setProgress(null);
        }
      };
      instance.onerror = (event) => {
        if (worker.current !== instance) return;
        setMessage(`AI worker failed: ${event.message || "Unable to initialize the offline engine."}`);
        instance.terminate();
        worker.current = null;
        setStatus("not-loaded");
      };
      instance.postMessage({ type: "load" });
    } catch (error) {
      if (loadId.current === id) {
        setStatus("not-loaded");
        setMessage(error instanceof Error ? error.message : String(error));
      }
    }
  }

  function generate() {
    if (!idea.trim() || !worker.current || status !== "ready") return;
    setMessage("");
    setStatus("generating");
    const userMessage: ChatMessage = { id: crypto.randomUUID(), role: "user", content: idea.trim(), createdAt: Date.now() };
    pending.current = userMessage;
    const next = [...messagesRef.current, userMessage];
    updateMessages(next);
    setIdea("");
    worker.current.postMessage({ type: "generate", messages: contextMessages(next) });
  }

  function newStory() {
    if (status === "generating" || !messagesRef.current.length) return;
    if (!window.confirm("New Story လုပ်လျှင် သိမ်းထားသော chat history အားလုံး ဖျက်ပါမည်။ ဆက်လုပ်မလား။")) return;
    updateMessages([]);
    setMessage("");
  }

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setMessage("Prompt copied.");
    } catch (error) {
      setMessage(`Copy failed. Select and copy the text instead. ${error instanceof Error ? error.message : ""}`);
    }
  }

  return <div className="editor-fields">
    <div className="editor-section-head"><button className="editor-secondary" type="button" disabled={status === "generating" || !messages.length} onClick={newStory}><Trash2 size={16} /> New Story / Clear History</button></div>
    <div><span className="editor-badge" role="status">{status === "not-loaded" ? "Not Loaded" : status === "loading" ? "Downloading / Loading..." : status === "generating" ? "Generating..." : "Offline Ready"}</span></div>
    <p>ပထမအကြိမ်တွင် AI model 1.8 GB ခန့် download လုပ်ရပါမည်။ ဖုန်း storage နှင့် memory လုံလောက်ရန် လိုအပ်ပါသည်။</p>
    <button className="editor-secondary" type="button" disabled={status !== "not-loaded"} onClick={() => void load()}><Download size={16} /> Download / Load Offline AI (1.5B)</button>
    {status === "loading" && <div className="editor-ai-progress"><span>{progress === null ? "Preparing model..." : `Model file: ${progress}%`}</span><progress aria-label="AI model download progress" max={100} {...(progress === null ? {} : { value: progress })} /></div>}
    <div className="editor-ai-thread" aria-label="AI Script chat history">
      {!messages.length && <p className="editor-hint">Chat history ကို ဒီစက်ထဲမှာသာ သိမ်းထားပါမည်။ ဇာတ်လမ်းအစကို ရေးပြီး ဆက်ရေးခိုင်းနိုင်ပါသည်။</p>}
      {messages.map((item) => item.role === "user"
        ? <div key={item.id} className="editor-ai-user">{item.content}</div>
        : <div key={item.id} className="editor-ai-output"><div className="editor-section-head"><strong>AI Director</strong><button className="editor-secondary" type="button" onClick={() => void copy(item.content)}><Copy size={16} /> Copy Prompt</button></div><pre>{item.content}</pre></div>)}
      {status === "generating" && <p className="editor-hint" role="status">AI Director is writing...</p>}
      <div ref={threadEnd} />
    </div>
    <label>Story idea / follow-up (မြန်မာ / English)<textarea rows={4} maxLength={4000} value={idea} onChange={(event) => setIdea(event.target.value)} placeholder="ဇာတ်လမ်းအကြံအစည် သို့မဟုတ် “Write Scene 3 next” ဟု ရေးပါ…" /></label>
    <button className="editor-primary" type="button" disabled={status !== "ready" || !idea.trim()} onClick={generate}><Sparkles size={16} /> Generate Script &amp; Flow Prompt</button>
    {storageWarning && <p className="editor-message" role="status">{storageWarning}</p>}
    {message && <p className="editor-message" role="status">{message}</p>}
  </div>;
}
