import React, { useEffect, useState } from 'react';
import { WifiOff } from 'lucide-react';

export const OfflineBanner: React.FC = () => {
  const [connectionMayBeInterrupted, setConnectionMayBeInterrupted] = useState(
    typeof navigator !== 'undefined' && !navigator.onLine
  );

  useEffect(() => {
    const handleOnline = () => setConnectionMayBeInterrupted(false);
    const handleOffline = () => setConnectionMayBeInterrupted(true);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  if (!connectionMayBeInterrupted) return null;

  return (
    <div
      id="offline-banner"
      role="status"
      aria-live="polite"
      className="bg-amber-600 text-amber-50 px-4 py-2 text-xs font-semibold flex items-center justify-center gap-2 text-center sticky top-0 z-50 shadow-sm"
    >
      <WifiOff className="w-4 h-4 shrink-0" />
      <span>Your connection may be interrupted. Some features may not update until the connection is restored.</span>
    </div>
  );
};
