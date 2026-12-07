type CacheStore = Pick<CacheStorage, "keys" | "open" | "delete">;

// Removes every cached model file except the current model, including unfinished download parts.
// Returns the number of deleted entries.
export async function clearOldModelCaches(storage: CacheStore, keepPrefix: string): Promise<number> {
  let removed = 0;
  for (const name of await storage.keys()) {
    if (name === "transformers-cache") {
      const cache = await storage.open(name);
      for (const request of await cache.keys()) {
        if (!request.url.startsWith(keepPrefix) && await cache.delete(request)) removed++;
      }
    } else if (/transformers|huggingface/i.test(name) && await storage.delete(name)) {
      removed++;
    }
  }
  return removed;
}
