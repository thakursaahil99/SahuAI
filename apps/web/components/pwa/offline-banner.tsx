"use client";

import { useEffect, useState } from "react";

/** Small top banner while the device has no connection (build prompt §11.9). */
export function OfflineBanner() {
  const [offline, setOffline] = useState(false);

  useEffect(() => {
    const update = () => setOffline(!navigator.onLine);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);

  if (!offline) return null;
  return (
    <div
      role="status"
      className="fixed inset-x-0 top-0 z-50 flex justify-center pt-[max(0.5rem,env(safe-area-inset-top))]"
    >
      <p className="rounded-full border border-warn/40 bg-panel px-4 py-1.5 text-sm shadow-lg backdrop-blur">
        📴 You're offline. Sahu will answer again once you're back online.
      </p>
    </div>
  );
}
