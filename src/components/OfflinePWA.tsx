"use client";

import { useEffect, useState } from "react";
import { WifiOff } from "lucide-react";

export function OfflinePWA() {
  const [offline, setOffline] = useState(false);
  const [cacheError, setCacheError] = useState(false);
  const [updateError, setUpdateError] = useState(false);
  const [updateAvailable, setUpdateAvailable] = useState(false);

  useEffect(() => {
    let active = true;
    let registration: ServiceWorkerRegistration | undefined;
    let hadController = !!navigator.serviceWorker?.controller;
    const checkForUpdate = () => {
      if (!registration || !navigator.onLine) return;
      void registration.update().then(() => {
        if (active) setUpdateError(false);
      }).catch(() => {
        if (active) setUpdateError(true);
      });
    };
    const updateStatus = () => {
      setOffline(!navigator.onLine);
      if (navigator.onLine) checkForUpdate();
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") checkForUpdate();
    };
    const onControllerChange = () => {
      if (hadController) setUpdateAvailable(true);
      hadController = true;
    };
    updateStatus();
    window.addEventListener("online", updateStatus);
    window.addEventListener("offline", updateStatus);
    document.addEventListener("visibilitychange", onVisibility);

    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.addEventListener("controllerchange", onControllerChange);
      void navigator.serviceWorker.register("/sw.js", { updateViaCache: "none" }).then((result) => {
        if (!active) return;
        registration = result;
        checkForUpdate();
      }).catch(() => { if (active) setCacheError(true); });
    }

    return () => {
      active = false;
      window.removeEventListener("online", updateStatus);
      window.removeEventListener("offline", updateStatus);
      document.removeEventListener("visibilitychange", onVisibility);
      navigator.serviceWorker?.removeEventListener("controllerchange", onControllerChange);
    };
  }, []);

  if (!offline && !cacheError && !updateError && !updateAvailable) return null;
  return (
    <div className="offline-banner" role="status">
      {offline && <WifiOff size={15} />}
      {offline && <span>Offline mode — ဒီစက်ပေါ်မှာ တည်းဖြတ်နိုင်ပါတယ်။</span>}
      {cacheError && <span>Offline cache စတင်မရပါ။ Internet ရှိချိန် ပြန်ဖွင့်ပါ။</span>}
      {!offline && updateError && <span>Version အသစ်ကို စစ်မရပါ။ Internet ချိတ်ဆက်မှု စစ်ပြီး ပြန်ဖွင့်ပါ။</span>}
      {updateAvailable && <><span>Version အသစ် ရပါပြီ။ Export နှင့် draft သိမ်းပြီးမှ refresh လုပ်ပါ။</span>
        <button type="button" className="offline-refresh" onClick={() => {
          if (window.confirm("Refresh လုပ်လျှင် လက်ရှိ export ရပ်သွားပါမည်။ ဆက်လုပ်မလား။")) window.location.reload();
        }}>Refresh</button></>}
    </div>
  );
}
