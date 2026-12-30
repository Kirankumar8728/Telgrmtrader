import { useState, useEffect, useCallback } from 'react';
import {
  getTelegramWebApp,
  isTelegramMiniApp,
  TelegramHomeScreenStatus,
} from '../src/services/telegramService';

export function useTelegramHomeScreen() {
  const [isTelegram, setIsTelegram] = useState<boolean>(() => isTelegramMiniApp());
  const [isSupported, setIsSupported] = useState<boolean>(false);
  const [status, setStatus] = useState<TelegramHomeScreenStatus>('unsupported');
  const [isAdding, setIsAdding] = useState<boolean>(false);

  useEffect(() => {
    const checkSupport = () => {
      const tg = getTelegramWebApp();
      const inTg = isTelegramMiniApp();
      setIsTelegram(inTg);

      if (!inTg || !tg || typeof tg.addToHomeScreen !== 'function') {
        setIsSupported(false);
        setStatus('unsupported');
        return;
      }

      setIsSupported(true);

      if (typeof tg.checkHomeScreenStatus === 'function') {
        try {
          tg.checkHomeScreenStatus((resStatus) => {
            setStatus(resStatus || 'unknown');
          });
        } catch {
          setStatus('unknown');
        }
      } else {
        setStatus('unknown');
      }
    };

    checkSupport();

    // Re-check briefly after Telegram WebApp script settles
    const retryTimer = setTimeout(checkSupport, 450);

    const tg = getTelegramWebApp();
    const handleAdded = () => {
      setIsAdding(false);
      setStatus('added');
    };
    const handleFailed = () => {
      setIsAdding(false);
    };

    tg?.onEvent?.('homeScreenAdded', handleAdded);
    tg?.onEvent?.('homeScreenFailed', handleFailed);

    return () => {
      clearTimeout(retryTimer);
      tg?.offEvent?.('homeScreenAdded', handleAdded);
      tg?.offEvent?.('homeScreenFailed', handleFailed);
    };
  }, []);

  const addToDesktop = useCallback(() => {
    const tg = getTelegramWebApp();
    if (!tg || typeof tg.addToHomeScreen !== 'function') {
      return false;
    }

    setIsAdding(true);
    try {
      tg.addToHomeScreen();
      // Fallback reset if Telegram client doesn't fire homeScreenAdded/homeScreenFailed
      setTimeout(() => {
        setIsAdding(false);
        if (typeof tg.checkHomeScreenStatus === 'function') {
          try {
            tg.checkHomeScreenStatus((resStatus) => {
              if (resStatus) setStatus(resStatus);
            });
          } catch {
            // ignore
          }
        }
      }, 2500);
      return true;
    } catch {
      setIsAdding(false);
      return false;
    }
  }, []);

  const canShowAddToDesktop =
    isTelegram &&
    isSupported &&
    status !== 'unsupported' &&
    status !== 'added';

  return {
    isTelegram,
    isSupported,
    status,
    isAdding,
    canShowAddToDesktop,
    addToDesktop,
  };
}
