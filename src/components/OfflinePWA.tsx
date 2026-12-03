"use client";

import { useEffect, useState } from "react";
import { WifiOff } from "lucide-react";

export function OfflinePWA() {
  const [offline, setOffline] = useState(false);
  const [cacheError, setCacheError] = useState(false);

  useEffect(() => {
    const updateStatus = () => setOffline(!navigator.onLine);
    updateStatus();
    window.addEventListener("online", updateStatus);
    window.addEventListener("offline", updateStatus);

    if ("serviceWorker" in navigator) {
      void navigator.serviceWorker.register("/sw.js").catch(() => setCacheError(true));
    }

    return () => {
      window.removeEventListener("online", updateStatus);
      window.removeEventListener("offline", updateStatus);
    };
  }, []);

  if (!offline && !cacheError) return null;
  return (
    <div className="offline-banner" role="status">
      <WifiOff size={15} />
      <span>{cacheError ? "Offline cache စတင်မရပါ။ Internet ရှိချိန် ပြန်ဖွင့်ပါ။" : "Offline mode — ဒီစက်ပေါ်မှာ တည်းဖြတ်နိုင်ပါတယ်။"}</span>
    </div>
  );
}
