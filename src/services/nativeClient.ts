export type NativeBridge = { request(requestId: string, method: string, argsJson: string): void; openKeyPage?(): void };
export type NativeWindow = {
  NativeLLM?: Partial<NativeBridge>;
  NativeLLMCallback?: (requestId: string, kind: string, payloadJson: string) => void;
  Capacitor?: { getPlatform?: () => string };
};

type Pending = {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  onProgress?: (payload: { loaded: number; total: number }) => void;
  onToken?: (token: string) => void;
};

export const NATIVE_MISSING = "Native LLM plugin is not installed in this build.";

/** True inside the Capacitor Android APK (bridge injected, or Capacitor reports the android platform). */
export function isNativeAndroid(win: NativeWindow): boolean {
  return typeof win.NativeLLM?.request === "function" || win.Capacitor?.getPlatform?.() === "android";
}

/**
 * Promise client for the window.NativeLLM bridge. The Java side only offers synchronous
 * string-based methods, so every call is request(id, method, argsJson) and answers arrive via
 * window.NativeLLMCallback(id, kind, payloadJson); kind is progress | token | result | error.
 */
export function createNativeClient(win: NativeWindow) {
  const pending = new Map<string, Pending>();
  let counter = 0;

  const handler: NonNullable<NativeWindow["NativeLLMCallback"]> = (requestId, kind, payloadJson) => {
    const entry = pending.get(requestId);
    if (!entry) return;
    let payload: unknown;
    try {
      payload = payloadJson ? JSON.parse(payloadJson) : undefined;
    } catch {
      payload = payloadJson;
    }
    if (kind === "progress") entry.onProgress?.(payload as { loaded: number; total: number });
    else if (kind === "token") entry.onToken?.(String(payload));
    else {
      pending.delete(requestId);
      if (kind === "error") entry.reject(new Error(typeof payload === "string" && payload ? payload : "Native LLM failed."));
      else entry.resolve(payload);
    }
  };
  win.NativeLLMCallback = handler;

  function call<T>(method: string, args: object = {}, handlers: Pick<Pending, "onProgress" | "onToken"> = {}): Promise<T> {
    const bridge = win.NativeLLM;
    if (typeof bridge?.request !== "function") return Promise.reject(new Error(NATIVE_MISSING));
    const requestId = `r${++counter}`;
    return new Promise<T>((resolve, reject) => {
      pending.set(requestId, { resolve: resolve as (value: unknown) => void, reject, ...handlers });
      try {
        (bridge as NativeBridge).request(requestId, method, JSON.stringify(args));
      } catch (error) {
        pending.delete(requestId);
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  function dispose() {
    for (const entry of pending.values()) entry.reject(new Error("Native LLM request cancelled."));
    pending.clear();
    if (win.NativeLLMCallback === handler) win.NativeLLMCallback = undefined;
  }

  return { call, dispose };
}
