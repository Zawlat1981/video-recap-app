export async function requestPersistentStorage(storage: StorageManager | undefined): Promise<string> {
  if (!storage || typeof storage.persist !== "function") {
    return "Persistent storage is unavailable; the browser may remove the cached AI model.";
  }
  try {
    if (await storage.persist()) return "";
    return "Persistent storage was not granted; the browser may remove the cached AI model.";
  } catch (error) {
    return `Persistent storage request failed; the browser may remove the cached AI model. ${error instanceof Error ? error.message : String(error)}`;
  }
}
