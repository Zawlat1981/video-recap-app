export function modelDownloadResponse(response: Response, expectedBytes: number, onProgress: (loaded: number) => void): Response {
  if (!response.ok || !response.body) throw new Error(`Model download failed (HTTP ${response.status}).`);
  let downloaded = 0;
  let percent = -1;
  const body = response.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      downloaded += chunk.byteLength;
      const current = Math.floor(downloaded / expectedBytes * 100);
      if (current !== percent) {
        percent = current;
        onProgress(downloaded);
      }
      controller.enqueue(chunk);
    },
    flush() {
      if (downloaded !== expectedBytes) throw new Error("Model download was incomplete. Please retry.");
    },
  }));
  const headers = new Headers(response.headers);
  headers.set("Content-Length", String(expectedBytes));
  return new Response(body, { status: 200, headers });
}
