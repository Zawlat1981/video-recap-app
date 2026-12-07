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

export function AIScript({ idea, setIdea }: { idea: string; setIdea: (value: string) => void }) {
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
    } catch (error) {
      if (engine.current !== instance) return;
      setMessage(error instanceof Error ? error.message : String(error));
      resetEngine(instance);
    }
  }

  function receiveScript(text: string) {
    const current = memoryRef.current;
    const userText = pending.current?.content ?? "";
    const isFirst = current.chatHistory.length <= 1;
    pending.current = null;
    const assistant: ChatMessage = { id: crypto.randomUUID(), role: "assistant", content: text, createdAt: timestamp() };
    const rules = isFirst ? current.directorRules : learnFromUser(current.directorRules, userText);
    const nextMemory = { ...current, directorRules: rules, chatHistory: [...current.chatHistory, assistant] };
    updateMemory(nextMemory);
    // A correction followed by a regenerated answer is a high-value training pair.
    if (rules.lessons !== current.directorRules.lessons) saveExample(nextMemory.chatHistory, assistant.id, rules);
    setStatus("learning");
  }

  async function generate() {
    const instance = engine.current;
    if (!idea.trim() || !instance || status !== "ready") return;
    setMessage("");
    setStatus("generating");
    const userMessage: ChatMessage = { id: crypto.randomUUID(), role: "user", content: idea.trim(), createdAt: timestamp() };
    pending.current = userMessage;
    const next = { ...memoryRef.current, chatHistory: [...memoryRef.current.chatHistory, userMessage] };
    updateMemory(next);
    setIdea("");
    try {
      const storyBible = await instance.generate(
        { messages: contextMessages(next.chatHistory), memory: { storyBible: next.storyBible, directorRules: next.directorRules } },
        (text) => { if (engine.current === instance) receiveScript(text); },
      );
      if (engine.current !== instance) return;
      updateMemory({ ...memoryRef.current, storyBible });
      setStatus("ready");
    } catch (error) {
      if (engine.current !== instance) return;
      if (pending.current) {
        const failed = pending.current;
        pending.current = null;
        updateMemory({ ...memoryRef.current, chatHistory: memoryRef.current.chatHistory.filter((item) => item.id !== failed.id) });
        setIdea(failed.content);
      }
      setMessage(error instanceof Error ? error.message : String(error));
      resetEngine(instance);
    }
  }

  const busy = status === "generating" || status === "learning";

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
    <div className="editor-section-head">
      <button className="editor-secondary" type="button" disabled={busy || !messages.length} onClick={clearChat}><Trash2 size={16} /> Clear Chat Only</button>
      <button className="editor-secondary" type="button" aria-expanded={drawer} onClick={() => setDrawer(!drawer)}><Brain size={16} /> Memory / Train AI</button>
    </div>
    {drawer && <div className="editor-ai-memory" aria-label="AI Memory & Learned Rules">
      <p className="editor-hint">ဒီအချက်အလက်များကို ဒီစက်ထဲမှာသာ သိမ်းပြီး generate တိုင်း AI ထံ ထည့်ပေးပါသည်။ ပြင်ဆင်နိုင်ပါသည်။</p>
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
    <div><span className="editor-badge" role="status">{status === "not-loaded" ? "Not Loaded" : status === "loading" ? "Downloading / Loading..." : status === "generating" ? "Generating..." : status === "learning" ? "Updating memory..." : "Offline Ready"}</span></div>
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
        : <div key={item.id} className="editor-ai-output"><div className="editor-section-head"><strong>AI Director</strong><div className="editor-ai-actions"><button className="editor-secondary" type="button" disabled={examples.some((example) => example.id === item.id)} onClick={() => saveExample(memoryRef.current.chatHistory, item.id, memoryRef.current.directorRules)}><ThumbsUp size={16} /> {examples.some((example) => example.id === item.id) ? "Saved" : "Save as Pro Example"}</button><button className="editor-secondary" type="button" onClick={() => void copy(item.content)}><Copy size={16} /> Copy Prompt</button></div></div><pre>{item.content}</pre></div>)}
      {status === "generating" && <p className="editor-hint" role="status">AI Director is writing...</p>}
      {status === "learning" && <p className="editor-hint" role="status">AI Director is updating memory...</p>}
      <div ref={threadEnd} />
    </div>
    <label>Story idea / follow-up (မြန်မာ / English)<textarea rows={4} maxLength={4000} value={idea} onChange={(event) => setIdea(event.target.value)} placeholder="ဇာတ်လမ်းအကြံအစည် သို့မဟုတ် “Write Scene 3 next” ဟု ရေးပါ…" /></label>
    <button className="editor-primary" type="button" disabled={status !== "ready" || !idea.trim()} onClick={generate}><Sparkles size={16} /> Generate Script &amp; Flow Prompt</button>
    {storageWarning && <p className="editor-message" role="status">{storageWarning}</p>}
    {message && <p className="editor-message" role="status">{message}</p>}
  </div>;
}
