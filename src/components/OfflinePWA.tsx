"use client";

import { useEffect, useState } from "react";
import { WifiOff } from "lucide-react";

export function OfflinePWA() {
  const [offline, setOffline] = useState(false);

  useEffect(() => {
    const updateStatus = () => setOffline(!navigator.onLine);
    updateStatus();
    window.addEventListener("online", updateStatus);
    window.addEventListener("offline", updateStatus);

    if ("serviceWorker" in navigator) {
      void navigator.serviceWorker.register("/sw.js").catch(() => undefined);
    }

    return () => {
      window.removeEventListener("online", updateStatus);
      window.removeEventListener("offline", updateStatus);
    };
  }, []);

  if (!offline) return null;
  return (
    <div className="offline-banner" role="status">
      <WifiOff size={15} />
      <span>Offline mode — ပြင်ဆင်ချက်များကို ဒီဖုန်းပေါ်မှာသုံးနိုင်ပါတယ်။</span>
    </div>
  );
}
