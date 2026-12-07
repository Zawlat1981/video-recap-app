type ModelCache = Pick<Cache, "match" | "put" | "delete">;

export const MODEL_PART_BYTES = 32 * 1024 * 1024;

const partKey = (url: string, index: number) => `${url}?clipnest-part=${index}`;

async function downloadPart(fetchRange: (start: number, end: number) => Promise<Response>, start: number, end: number, onBytes: (loaded: number) => void) {
  const response = await fetchRange(start, end);
  const size = end - start + 1;
  if (response.status !== 206 || !response.body) throw new Error(`Model download failed (HTTP ${response.status}).`);
  const chunks: Uint8Array[] = [];
  let loaded = 0;
  const reader = response.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loaded += value.byteLength;
    onBytes(Math.min(loaded, size));
  }
  if (loaded !== size) throw new Error("Model download was incomplete.");
  return new Blob(chunks as BlobPart[]);
}

// Downloads the model in cached parts so an interrupted download resumes from the last finished part,
// then joins the parts into one cached file. Incomplete parts are never stored.
export async function cacheModelInParts(options: {
  cache: ModelCache;
  url: string;
  total: number;
  fetchRange: (start: number, end: number) => Promise<Response>;
  onProgress: (loaded: number) => void;
  partSize?: number;
  retries?: number;
  retryDelayMs?: number;
  beforeDownload?: (missingBytes: number) => void | Promise<void>;
}) {
  const { cache, url, total, fetchRange, onProgress, partSize = MODEL_PART_BYTES, retries = 3, retryDelayMs = 1500 } = options;
  const count = Math.ceil(total / partSize);
  const size = (index: number) => Math.min(partSize, total - index * partSize);
  const missing: number[] = [];
  for (let index = 0; index < count; index++) {
    const stored = await cache.match(partKey(url, index));
    if (Number(stored?.headers.get("Content-Length")) !== size(index)) missing.push(index);
  }
  await options.beforeDownload?.(missing.reduce((sum, index) => sum + size(index), 0));
  let done = total - missing.reduce((sum, index) => sum + size(index), 0);
  onProgress(done);
  for (const index of missing) {
    const start = index * partSize;
    for (let attempt = 0; ; attempt++) {
      try {
        const blob = await downloadPart(fetchRange, start, start + size(index) - 1, (loaded) => onProgress(done + loaded));
        await cache.put(partKey(url, index), new Response(blob, { headers: { "Content-Length": String(size(index)) } }));
        break;
      } catch (error) {
        if (attempt >= retries) throw error;
        await new Promise((resolve) => setTimeout(resolve, retryDelayMs * (attempt + 1)));
      }
    }
    done += size(index);
    onProgress(done);
  }

  let index = 0;
  let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  let joined = 0;
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      while (index < count) {
        if (!reader) {
          const part = await cache.match(partKey(url, index));
          if (!part?.body) throw new Error("A downloaded model part is missing. Please retry.");
          reader = part.body.getReader();
        }
        const { done: finished, value } = await reader.read();
        if (finished) { reader = null; index++; continue; }
        joined += value.byteLength;
        controller.enqueue(value);
        return;
      }
      if (joined !== total) throw new Error("Model download was incomplete. Please retry.");
      controller.close();
    },
  });
  await cache.put(url, new Response(body, { status: 200, headers: { "Content-Length": String(total) } }));
  for (let i = 0; i < count; i++) await cache.delete(partKey(url, i));
}
