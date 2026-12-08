"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Brain, Copy, Download, FileDown, Plus, RotateCcw, Sparkles, ThumbsUp, Trash2 } from "lucide-react";
import { contextMessages } from "./aiChat";
import type { ChatMessage } from "./aiChat";
import { appendLine, learnFromUser, loadMemory, saveMemory, SECTION_CHARS, emptyMemory } from "./aiMemory";
import type { DirectorRules, Memory } from "./aiMemory";
import { SYSTEM_PROMPT } from "./aiPrompt";
import { createEngine, detectEngineKind, engineInfo } from "../services/aiEngine";
import type { AIEngine, EngineKind } from "../services/aiEngine";
import type { NativeWindow } from "../services/nativeClient";
import type { AIMode, DirectorInput } from "../services/aiDirector";
import { GEMINI_KEY, testGeminiKey } from "../services/geminiEngine";
import { generateHybrid } from "../services/hybridEngine";
import { addExample, anonymize, buildExample, DATASET_KEY, loadExamples, loadShareOptIn, QUEUE_KEY, saveExamples, saveShareOptIn, toJsonl } from "./aiDataset";
import type { TrainingExample } from "./aiDataset";

type Status = "not-loaded" | "loading" | "ready" | "generating" | "learning";

const FIELDS = [
  ["storyBible", "characters", "Characters (အမည်၊ ပုံပန်း၊ အဝတ်အစား)"],
  ["storyBible", "locations", "Locations"],
  ["storyBible", "plot", "Plot summary"],
  ["directorRules", "rules", "Director's rules / style"],
  ["directorRules", "lessons", "Lessons learned"],
] as const;

const timestamp = () => Date.now();

export function AIScript({ idea, setIdea, verifiedKey, setVerifiedKey }: {
  idea: string; setIdea: (value: string) => void; verifiedKey: string; setVerifiedKey: (value: string) => void;
}) {
  const [memory, setMemory] = useState<Memory>(() => loadMemory(typeof localStorage === "undefined" ? undefined : localStorage));
  const memoryRef = useRef(memory);
  const [examples, setExamples] = useState<TrainingExample[]>(() => loadExamples(typeof localStorage === "undefined" ? undefined : localStorage, DATASET_KEY));
  const examplesRef = useRef(examples);
  const [queue, setQueue] = useState<TrainingExample[]>(() => loadExamples(typeof localStorage === "undefined" ? undefined : localStorage, QUEUE_KEY));
  const queueRef = useRef(queue);
  const [share, setShare] = useState(() => typeof localStorage !== "undefined" && loadShareOptIn(localStorage));
  const shareRef = useRef(share);
  const messages = memory.chatHistory;
  const [drawer, setDrawer] = useState(false);
  const [mode, setMode] = useState<AIMode>("director");
  const [key, setKey] = useState(() => {
    try { return typeof localStorage === "undefined" ? "" : localStorage.getItem(GEMINI_KEY) || ""; } catch { return ""; }
  });
  const [savedKey, setSavedKey] = useState(key);
  const [keyStatus, setKeyStatus] = useState("");
  const [testingKey, setTestingKey] = useState(false);
  const [fallbackNotice, setFallbackNotice] = useState("");
  const [newRule, setNewRule] = useState("");
  const pending = useRef<ChatMessage | null>(null);
  const threadEnd = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<Status>("not-loaded");
  const [progress, setProgress] = useState<number | null>(null);
  const [message, setMessage] = useState("");
  const [storageWarning, setStorageWarning] = useState("");
  const engine = useRef<AIEngine | null>(null);
  const kind = useSyncExternalStore<EngineKind>(() => () => {}, detectEngineKind, () => "web");
  const info = engineInfo(kind);
  const [awake, setAwake] = useState(false);

  useEffect(() => () => { engine.current?.dispose(); engine.current = null; }, []);
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === GEMINI_KEY || event.key === null) {
        setSavedKey(event.key === null ? "" : event.newValue || "");
        setKey(event.key === null ? "" : event.newValue || "");
        setKeyStatus("");
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);
  const needsAwake = status === "loading" || status === "generating" || status === "learning";
  useEffect(() => {
    if (!needsAwake) return;
    let lock: WakeLockSentinel | null = null;
    let active = true;
    const acquire = async () => {
      try {
        if (!navigator.wakeLock || document.visibilityState !== "visible") return;
        const next = await navigator.wakeLock.request("screen");
        if (active) { lock = next; setAwake(true); } else void next.release();
        next.addEventListener("release", () => { if (lock === next) setAwake(false); });
      } catch {
        if (active) setAwake(false);
      }
    };
    // The browser releases the lock when the tab is hidden, so ask again on return.
    const onVisible = () => { if (document.visibilityState === "visible" && active) void acquire(); };
    document.addEventListener("visibilitychange", onVisible);
    void acquire();
    return () => {
      active = false;
      document.removeEventListener("visibilitychange", onVisible);
      void lock?.release().catch(() => {});
      setAwake(false);
    };
  }, [needsAwake]);
  useEffect(() => { threadEnd.current?.scrollIntoView?.({ block: "nearest" }); }, [messages, status]);

  function saveExample(history: ChatMessage[], assistantId: string, rules: DirectorRules) {
    const index = history.findIndex((item) => item.id === assistantId);
    if (index < 1) return;
    const example = buildExample(assistantId, SYSTEM_PROMPT, contextMessages(history.slice(0, index + 1)), `${rules.rules}\n${rules.lessons}`, timestamp());
    const nextExamples = addExample(examplesRef.current, example);
    if (nextExamples === examplesRef.current) return;
    examplesRef.current = nextExamples;
    setExamples(nextExamples);
    let error = saveExamples(localStorage, DATASET_KEY, nextExamples);
    if (shareRef.current) {
      queueRef.current = addExample(queueRef.current, anonymize(example));
      setQueue(queueRef.current);
      error ||= saveExamples(localStorage, QUEUE_KEY, queueRef.current);
    }
    setMessage(error || "Saved as a training example.");
  }

  function toggleShare(enabled: boolean) {
    shareRef.current = enabled;
    setShare(enabled);
    const error = saveShareOptIn(localStorage, enabled);
    if (error) setMessage(error);
  }

  function exportDataset() {
    const url = URL.createObjectURL(new Blob([toJsonl(examplesRef.current)], { type: "application/jsonl" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "clipnest-director-dataset.jsonl";
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }

  function clearDataset() {
    if (!window.confirm("စုဆောင်းထားသော Training Examples နှင့် Share queue အားလုံး ဖျက်ပါမည်။ ဆက်လုပ်မလား။")) return;
    examplesRef.current = [];
    queueRef.current = [];
    setExamples([]);
    setQueue([]);
    setMessage(saveExamples(localStorage, DATASET_KEY, []) || saveExamples(localStorage, QUEUE_KEY, []));
  }

  function updateMemory(next: Memory) {
    memoryRef.current = next;
    setMemory(next);
    const error = saveMemory(localStorage, next);
    if (error) setMessage(error);
  }

  function resetEngine(instance: AIEngine) {
    instance.dispose();
    engine.current = null;
    setStatus("not-loaded");
    setProgress(null);
  }

  async function load() {
    if (engine.current) return;
    const instance = createEngine(kind);
    engine.current = instance;
    setStatus("loading");
    setProgress(null);
    setMessage("");
    setStorageWarning("");
    try {
      await instance.load({ onProgress: (percent) => { if (engine.current === instance) setProgress(percent); }, onWarning: (warning) => { if (engine.current === instance) setStorageWarning(warning); } });
      if (engine.current !== instance) return;
      setStatus("ready");
      setProgress(null);
      setMessage("");
      const last = memoryRef.current.chatHistory.at(-1);
      if (last?.role === "user") await runGeneration(last, instance, true);
    } catch (error) {
      if (engine.current !== instance) return;
      setMessage(error instanceof Error ? error.message : String(error));
      resetEngine(instance);
    }
  }

  function receiveScript(text: string, source: "gemini" | "gemma" | "qwen", selectedMode: AIMode) {
    const current = memoryRef.current;
    const userText = pending.current?.content ?? "";
    const isFirst = current.chatHistory.length <= 1;
    pending.current = null;
    const assistant: ChatMessage = { id: crypto.randomUUID(), role: "assistant", content: text, createdAt: timestamp(), source, mode: selectedMode };
    const rules = selectedMode !== "director" || isFirst ? current.directorRules : learnFromUser(current.directorRules, userText);
    const nextMemory = { ...current, directorRules: rules, chatHistory: [...current.chatHistory, assistant] };
    updateMemory(nextMemory);
    if (selectedMode === "director") saveExample(nextMemory.chatHistory, assistant.id, rules);
    setStatus("learning");
  }

  async function runGeneration(userMessage: ChatMessage, offline = engine.current, offlineOnly = false) {
    setMessage("");
    setStatus("generating");
    pending.current = userMessage;
    const current = memoryRef.current;
    const selectedMode = userMessage.mode ?? mode;
    const input: DirectorInput = { messages: contextMessages(current.chatHistory), memory: { storyBible: current.storyBible, directorRules: current.directorRules }, mode: selectedMode };
    const activeKey = savedKey || process.env.VITE_GEMINI_API_KEY || "";
    try {
      const storyBible = await generateHybrid({
        key: activeKey,
        online: navigator.onLine,
        offlineOnly,
        input,
        onReply: (text, source) => receiveScript(text, source === "gemini" ? "gemini" : kind === "native" ? "gemma" : "qwen", selectedMode),
        onWarning: setMessage,
        onFallback: () => {
          setFallbackNotice("⚠️ Online AI အခမဲ့အကြိမ်ရေ ပြည့်သွားပါသဖြင့် (သို့မဟုတ် အင်တာနက်ပြတ်သွားပါသဖြင့်) Offline AI မှ လုပ်လက်စအလုပ်ကို အလိုအလျောက် ဆက်လက်လုပ်ဆောင်ပေးနေပါသည်...");
        },
        offline: async (sameInput, onReply) => {
          if (!offline) {
            const instance = createEngine(kind);
            try {
              if (!await instance.isCached()) {
                throw new Error("Offline AI ကို Download / Load နှိပ်ပါ။ သင့်စာကို chat ထဲတွင် သိမ်းထားပါသည်။");
              }
              engine.current = instance;
              setStatus("loading");
              await instance.load({ onProgress: setProgress, onWarning: setStorageWarning });
              offline = instance;
              setStatus("generating");
            } catch (error) {
              if (engine.current === instance) resetEngine(instance);
              else instance.dispose();
              throw error;
            }
          }
          return offline.generate(sameInput, onReply, setMessage);
        },
      });
      updateMemory({ ...memoryRef.current, storyBible });
      setStatus(engine.current ? "ready" : "not-loaded");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
      setStatus(engine.current ? "ready" : "not-loaded");
    }
  }

  function generate() {
    if (!idea.trim() || busy || status === "loading" || memoryRef.current.chatHistory.at(-1)?.role === "user") return;
    setFallbackNotice("");
    const userMessage: ChatMessage = { id: crypto.randomUUID(), role: "user", content: idea.trim(), createdAt: timestamp(), mode };
    updateMemory({ ...memoryRef.current, chatHistory: [...memoryRef.current.chatHistory, userMessage] });
    setIdea("");
    void runGeneration(userMessage);
  }

  const busy = status === "generating" || status === "learning";
  const unfinished = messages.at(-1)?.role === "user" ? messages.at(-1) : undefined;

  async function saveAndTestKey() {
    const value = key.trim();
    setVerifiedKey("");
    try {
      if (value) localStorage.setItem(GEMINI_KEY, value);
      else localStorage.removeItem(GEMINI_KEY);
      setSavedKey(value);
    } catch (error) {
      setKeyStatus(`Key သိမ်းရန် မအောင်မြင်ပါ: ${error instanceof Error ? error.message : String(error)}`);
      return;
    }
    if (!value && !process.env.VITE_GEMINI_API_KEY) { setKeyStatus("Key ကို ထည့်ပါ။"); return; }
    try {
      setTestingKey(true);
      setKeyStatus("");
      const activeKey = value || process.env.VITE_GEMINI_API_KEY || "";
      await testGeminiKey(activeKey);
      if ((localStorage.getItem(GEMINI_KEY) || process.env.VITE_GEMINI_API_KEY || "") !== activeKey) {
        setKeyStatus("Key ပြောင်းလဲသွားပါသည်။ ပြန်လည်စစ်ဆေးပါ။");
        return;
      }
      setVerifiedKey(activeKey);
      setKeyStatus("✅ Key စစ်ဆေးမှု အောင်မြင်ပါပြီ။ အသုံးပြုရန် အဆင်သင့်ဖြစ်ပါပြီ။");
    } catch (error) {
      setKeyStatus(`${value ? "Key သိမ်းပြီးပါပြီ။ " : ""}Key စစ်ဆေးရန် မအောင်မြင်ပါ: ${error instanceof Error ? error.message : String(error)}`);
    } finally { setTestingKey(false); }
  }

  async function pasteKey() {
    try {
      setKey((await navigator.clipboard.readText()).trim());
      setKeyStatus("");
      setVerifiedKey("");
    } catch (error) {
      setKeyStatus(`Paste မအောင်မြင်ပါ။ Key ကို ကိုယ်တိုင်ထည့်ပါ။ ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  function openKeyPage() {
    try {
      const bridge = (window as unknown as NativeWindow).NativeLLM;
      if (bridge?.openKeyPage) bridge.openKeyPage();
      else window.open("https://aistudio.google.com/apikey", "_blank", "noopener,noreferrer");
    } catch (error) {
      setKeyStatus(`Google AI Studio ဖွင့်မရပါ: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  function clearChat() {
    if (busy || !memoryRef.current.chatHistory.length) return;
    if (!window.confirm("Chat ကိုသာ ဖျက်ပါမည်။ AI ၏ Story Bible နှင့် သင်ယူထားသော စည်းမျဉ်းများ ကျန်ရှိပါမည်။ ဆက်လုပ်မလား။")) return;
    updateMemory({ ...memoryRef.current, chatHistory: [] });
    setMessage("");
  }

  function resetMemory() {
    if (busy) return;
    if (!window.confirm("Memory အားလုံး (chat၊ Story Bible၊ စည်းမျဉ်းများ) ကို ဖျက်ပါမည်။ ပြန်မရနိုင်ပါ။ ဆက်လုပ်မလား။")) return;
    updateMemory(emptyMemory());
    setMessage("");
  }

  function editField(group: "storyBible" | "directorRules", key: string, value: string) {
    const current = memoryRef.current;
    updateMemory({ ...current, [group]: { ...current[group], [key]: value.slice(0, SECTION_CHARS) } });
  }

  function addRule() {
    if (busy || !newRule.trim()) return;
    const current = memoryRef.current;
    updateMemory({ ...current, directorRules: { ...current.directorRules, rules: appendLine(current.directorRules.rules, newRule) } });
    setNewRule("");
  }

  async function clearOldCaches() {
    const target = engine.current ?? createEngine(kind);
    try {
      setMessage(await target.clearOldCaches());
    } catch (error) {
      setMessage(`Could not clear old caches. ${error instanceof Error ? error.message : ""}`.trim());
    } finally {
      if (target !== engine.current) target.dispose();
    }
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
    <div className="editor-ai-actions" role="group" aria-label="AI mode">
      <button className={mode === "director" ? "editor-primary" : "editor-secondary"} type="button" disabled={busy || status === "loading"} aria-pressed={mode === "director"} onClick={() => setMode("director")}>Film Director</button>
      <button className={mode === "assistant" ? "editor-primary" : "editor-secondary"} type="button" disabled={busy || status === "loading"} aria-pressed={mode === "assistant"} onClick={() => setMode("assistant")}>General Assistant</button>
    </div>
    <div className="editor-section-head">
      <button className="editor-secondary" type="button" disabled={busy || !messages.length} onClick={clearChat}><Trash2 size={16} /> Clear Chat Only</button>
      <button className="editor-secondary" type="button" aria-expanded={drawer} onClick={() => setDrawer(!drawer)}><Brain size={16} /> Memory / Train AI</button>
    </div>
    {drawer && <div className="editor-ai-memory" aria-label="AI Memory & Learned Rules">
      <strong>Gemini API Key (Free from Google AI Studio)</strong>
      <button className="editor-primary" type="button" onClick={openKeyPage}>1. Key သွားယူရန် (Open Google AI Studio)</button>
      <details className="editor-ai-guide" open><summary>Key ယူနည်း အဆင့် ၄ ဆင့်</summary>
        <ol>
          <li>&quot;Key သွားယူရန်&quot; ခလုတ်ကို နှိပ်ပြီး မိမိ Gmail ဖြင့် ဝင်ပါ (ဘဏ်ကတ် မလိုပါ)။</li>
          <li>&quot;Create API key&quot; ခလုတ်ပြာကို နှိပ်ပါ (Project မေးပါက Create in new project ကို ရွေးပါ)။</li>
          <li>ထွက်လာသော AIza... စာသားဘေးမှ &quot;Copy&quot; ခလုတ်ကို နှိပ်ပါ။</li>
          <li>ဤ App သို့ ပြန်လာပြီး အောက်ပါ &quot;Paste Key&quot; ခလုတ်ကို နှိပ်၍ Save လုပ်ပါ။</li>
        </ol>
      </details>
      <label>Gemini API Key<input type="password" autoComplete="off" disabled={testingKey} value={key} onChange={(event) => { setKey(event.target.value); setKeyStatus(""); setVerifiedKey(""); }} placeholder="AIza... / AQ...." /></label>
      <div className="editor-ai-actions"><button className="editor-secondary" type="button" disabled={testingKey} onClick={() => void pasteKey()}>Paste Key</button><button className="editor-primary" type="button" disabled={testingKey} onClick={() => void saveAndTestKey()}>{testingKey ? "Testing..." : "Save & Test Key"}</button></div>
      {keyStatus && <p className={keyStatus.startsWith("✅") ? "editor-ai-connected" : "editor-message"} role="status">{keyStatus}</p>}
      <p className="editor-hint">Key ကို ဤစက်တွင် သိမ်းထားပါသည်။ Gemini သုံးလျှင် သင့်စာ၊ chat နှင့် memory ကို Google သို့ ပို့ပါမည်။ မျှဝေထားသော စက်တွင် key မသိမ်းပါနှင့်။</p>
      <p className="editor-hint">Memory ကို ဒီစက်တွင် သိမ်းပြီး generate တိုင်း ရွေးချယ်ထားသော AI ထံ ထည့်ပေးပါသည်။ ပြင်ဆင်နိုင်ပါသည်။</p>
      {FIELDS.map(([group, key, label]) => <label key={key}>{label}
        <textarea rows={3} maxLength={SECTION_CHARS} disabled={busy} value={memory[group][key as never]} onChange={(event) => editField(group, key, event.target.value)} />
      </label>)}
      <div className="editor-ai-add-rule">
        <input aria-label="New rule" maxLength={200} value={newRule} disabled={busy} onChange={(event) => setNewRule(event.target.value)} placeholder="e.g. Hero wears a black leather jacket" />
        <button className="editor-secondary" type="button" disabled={busy || !newRule.trim()} onClick={addRule}><Plus size={16} /> Add rule</button>
      </div>
      <div className="editor-ai-dataset">
        <strong>Collected Training Examples: {examples.length}</strong>
        <button className="editor-secondary" type="button" disabled={!examples.length} onClick={exportDataset}><FileDown size={16} /> Export Training Dataset (.jsonl)</button>
        <label className="editor-ai-share"><input type="checkbox" checked={share} onChange={(event) => toggleShare(event.target.checked)} /> Help Train Future Pro AI (Share Anonymous Script Improvements)</label>
        <p className="editor-hint">ပိတ်ထားသည်ကို မူလအတိုင်းထားပါသည်။ ဖွင့်ပါက နောက်ပိုင်း သိမ်းသော example များ၏ email၊ link၊ ဖုန်းနံပါတ် ကို ဖယ်ထုတ်ပြီး ဒီစက်ထဲ queue ထဲ ထည့်ထားပါမည် ({queue.length} queued)။ Cloud sync ကို မဖွင့်သေးသဖြင့် ဒေတာ မည်သည့်နေရာသို့မှ မပို့ပါ။ ပုံမှန်စာသားထဲရှိ ကိုယ်ရေးကိုယ်တာ အချက်များ အားလုံး မဖယ်နိုင်ပါ။</p>
        <button className="editor-secondary" type="button" disabled={!examples.length && !queue.length} onClick={clearDataset}><Trash2 size={16} /> Clear Training Data</button>
      </div>
      <button className="editor-secondary" type="button" disabled={busy} onClick={resetMemory}><RotateCcw size={16} /> Reset Full Memory</button>
    </div>}
    <div>{verifiedKey && <span className="editor-badge editor-ai-connected" role="status">Gemini ချိတ်ဆက်ပြီးပါပြီ (Ready)</span>} <span className="editor-badge" role="status">{status === "not-loaded" ? "Offline not loaded" : status === "loading" ? "Downloading / Loading..." : status === "generating" ? "Generating..." : status === "learning" ? "Updating memory..." : "Offline Ready"}</span></div>
    {fallbackNotice && <p className="editor-message" role="status">{fallbackNotice}</p>}
    <p>ပထမအကြိမ်တွင် AI model ({Math.round(info.bytes / 1e6)} MB ခန့်၊ {info.description}) download လုပ်ရပါမည်။ ဖုန်း storage လုံလောက်ရန် လိုအပ်ပါသည်။</p>
    <div className="editor-ai-actions">
      <button className="editor-secondary" type="button" disabled={status !== "not-loaded"} onClick={() => void load()}><Download size={16} /> Download / Load Offline AI ({info.label})</button>
      <button className="editor-secondary" type="button" disabled={status === "loading" || busy} onClick={() => void clearOldCaches()}><Trash2 size={16} /> {kind === "native" ? "Delete Downloaded Model" : "Clear Old Cached Models"}</button>
    </div>
    {status === "loading" && <div className="editor-ai-progress"><span>{progress === null ? "Preparing model..." : `Model file: ${progress}%`}</span><span className="editor-hint">{awake ? "Keeping screen awake until download finishes (100%)..." : "Keep this screen on until the download finishes (100%). If it stops, tap Download again to resume."}</span><progress aria-label="AI model download progress" max={100} {...(progress === null ? {} : { value: progress })} /></div>}
    <div className="editor-ai-thread" aria-label="AI Script chat history">
      {!messages.length && <p className="editor-hint">Chat history ကို ဒီစက်ထဲမှာသာ သိမ်းထားပါမည်။ ဇာတ်လမ်းအစကို ရေးပြီး ဆက်ရေးခိုင်းနိုင်ပါသည်။</p>}
      {messages.map((item) => item.role === "user"
        ? <div key={item.id} className="editor-ai-user">{item.content}</div>
        : <div key={item.id} className="editor-ai-output"><div className="editor-section-head"><strong>{item.mode === "assistant" ? "Assistant" : "AI Director"} {item.source && <span className="editor-badge">{item.source === "gemini" ? "Gemini Online" : item.source === "gemma" ? "Gemma Offline" : "Qwen Offline"}</span>}</strong><div className="editor-ai-actions">{item.mode !== "assistant" && <button className="editor-secondary" type="button" disabled={examples.some((example) => example.id === item.id)} onClick={() => saveExample(memoryRef.current.chatHistory, item.id, memoryRef.current.directorRules)}><ThumbsUp size={16} /> {examples.some((example) => example.id === item.id) ? "Saved" : "Save as Pro Example"}</button>}<button className="editor-secondary" type="button" onClick={() => void copy(item.content)}><Copy size={16} /> Copy</button></div></div><pre>{item.content}</pre></div>)}
      {status === "generating" && <p className="editor-hint" role="status">AI is writing...</p>}
      {status === "learning" && <p className="editor-hint" role="status">AI is updating memory...</p>}
      <div ref={threadEnd} />
    </div>
    {unfinished && !busy && status !== "loading" && <button className="editor-secondary" type="button" onClick={() => void runGeneration(unfinished)}>Retry saved message</button>}
    <label>{mode === "director" ? "Story idea / follow-up" : "Ask your assistant"} (မြန်မာ / Thai / English)<textarea rows={4} maxLength={4000} value={idea} onChange={(event) => setIdea(event.target.value)} placeholder={mode === "director" ? "ဇာတ်လမ်းအကြံအစည် သို့မဟုတ် “Write Scene 3 next” ဟု ရေးပါ…" : "ဘာကူညီပေးရမလဲ..."} /></label>
    <button className="editor-primary" type="button" disabled={busy || status === "loading" || !!unfinished || !idea.trim()} onClick={generate}><Sparkles size={16} /> {mode === "director" ? "Generate Script & Flow Prompt" : "Ask Assistant"}</button>
    {storageWarning && <p className="editor-message" role="status">{storageWarning}</p>}
    {message && <p className="editor-message" role="status">{message}</p>}
  </div>;
}
