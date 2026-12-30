import React from 'react';
import { MonitorDown, Loader2, WifiOff } from 'lucide-react';
import { useOnlineStatus } from '../hooks/useOnlineStatus';

interface TelegramDesktopButtonProps {
  visible: boolean;
  isAdding?: boolean;
  onAddToDesktop: () => void;
  compact?: boolean;
}

export const TelegramDesktopButton: React.FC<TelegramDesktopButtonProps> = ({
  visible,
  isAdding = false,
  onAddToDesktop,
  compact = false,
}) => {
  if (!visible) {
    return null;
  }

  if (compact) {
    return (
      <button
        type="button"
        onClick={onAddToDesktop}
        disabled={isAdding}
        title="Add to Desktop"
        className="px-2 py-1.5 bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/30 rounded-xl text-[9px] font-black uppercase tracking-wider text-sky-300 flex items-center gap-1 active:scale-95 transition-all shrink-0 disabled:opacity-60"
      >
        {isAdding ? (
          <Loader2 className="w-3 h-3 animate-spin" />
        ) : (
          <MonitorDown className="w-3 h-3" />
        )}
        <span>Desktop</span>
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={onAddToDesktop}
      disabled={isAdding}
      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/30 text-sky-300 text-[10px] font-black uppercase tracking-wider transition-all shrink-0 disabled:opacity-60"
      title="Add Bynex Trader to Desktop"
    >
      {isAdding ? (
        <Loader2 className="w-3.5 h-3.5 animate-spin" />
      ) : (
        <MonitorDown className="w-3.5 h-3.5" />
      )}
      <span>Add to Desktop</span>
    </button>
  );
};

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div className="fixed bottom-16 sm:bottom-4 left-1/2 -translate-x-1/2 z-[180] px-4 py-2 rounded-full bg-amber-500/95 text-black text-xs font-black uppercase tracking-wider flex items-center gap-2 shadow-xl">
      <WifiOff className="w-3.5 h-3.5" />
      <span>Offline — Waiting for Network</span>
    </div>
  );
};
