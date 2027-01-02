// HistoryLoader.ts
import { WebSocketManager } from './WebSocketManager';
import { MessageRouter } from './MessageRouter';
import { Candle } from './ChartCache';
import { TIMEFRAME_GRANULARITY } from '../constants';

export class HistoryLoader {
  private static instance: HistoryLoader | null = null;

  private constructor() {}

  public static getInstance(): HistoryLoader {
    if (!HistoryLoader.instance) {
      HistoryLoader.instance = new HistoryLoader();
    }
    return HistoryLoader.instance;
  }

  private getInitialCount(timeframe: string): number {
    if (timeframe === '24h') return 365;
    if (timeframe === '8h' || timeframe === '4h') return 500;
    if (timeframe === '2h' || timeframe === '1h') return 750;
    return 1000;
  }

  private fetchSingleAttempt(symbol: string, timeframe: string, count: number): Promise<Candle[]> {
    return new Promise((resolve, reject) => {
      const wsManager = WebSocketManager.getInstance();
      if (!wsManager.isConnected()) {
        reject(new Error('WebSocket is not connected'));
        return;
      }

      const reqId = MessageRouter.getInstance().getNextReqId();
      const granularity = TIMEFRAME_GRANULARITY[timeframe] ?? 60;
      const isTick = timeframe.endsWith('t');

      const request: any = {
        ticks_history: symbol,
        adjust_start_time: 1,
        count,
        end: 'latest',
        style: isTick ? 'ticks' : 'candles',
        req_id: reqId,
      };

      if (!isTick) {
        request.granularity = granularity;
      }

      console.log(`[HistoryLoader] Loading history for ${symbol} (${timeframe}, count=${count}) with req_id: ${reqId}`);

      const timeout = setTimeout(() => {
        MessageRouter.getInstance().unregisterReqIdHandler(reqId);
        reject(new Error('History request timeout after 15 seconds'));
      }, 15000);

      MessageRouter.getInstance().registerReqIdHandler(reqId, (data: any) => {
        clearTimeout(timeout);
        MessageRouter.getInstance().unregisterReqIdHandler(reqId);

        if (data.error) {
          const err: any = new Error(data.error.message || 'Error loading history');
          err.code = data.error.code;
          reject(err);
          return;
        }

        try {
          if (Array.isArray(data.candles)) {
            const candles: Candle[] = data.candles
              .map((c: any) => ({
                timestamp: Number(c.epoch) * 1000,
                open: parseFloat(c.open),
                high: parseFloat(c.high),
                low: parseFloat(c.low),
                close: parseFloat(c.close),
                volume: parseFloat(c.volume || c.count || '0'),
              }))
              .filter((c: Candle) => Number.isFinite(c.timestamp) && Number.isFinite(c.close));
            resolve(candles);
          } else if (data.history) {
            if (!Array.isArray(data.history.times) || data.history.times.length === 0) {
              resolve([]);
              return;
            }
            let prevTs = 0;
            const candles: Candle[] = data.history.times
              .map((t: number, i: number) => {
                const price = parseFloat(data.history.prices[i]);
                let ts = Number(t) * 1000;
                if (Number.isFinite(ts) && prevTs > 0 && ts <= prevTs) {
                  ts = prevTs + 1;
                }
                if (Number.isFinite(ts)) {
                  prevTs = ts;
                }
                return {
                  timestamp: ts,
                  open: price,
                  high: price,
                  low: price,
                  close: price,
                  volume: 1,
                };
              })
              .filter((c: Candle) => Number.isFinite(c.timestamp) && Number.isFinite(c.close));
            resolve(candles);
          } else {
            reject(new Error('Response missing candles or history data'));
          }
        } catch (e: any) {
          reject(new Error(`Failed to parse history response: ${e.message}`));
        }
      });

      const sent = wsManager.send(request);
      if (!sent) {
        clearTimeout(timeout);
        MessageRouter.getInstance().unregisterReqIdHandler(reqId);
        reject(new Error('Failed to send history request via WebSocket'));
      }
    });
  }

  public async loadHistory(symbol: string, timeframe: string): Promise<Candle[]> {
    const initialCount = this.getInitialCount(timeframe);
    const counts = Array.from(new Set([initialCount, Math.min(300, initialCount), 100]));

    let lastError: any = null;
    for (let i = 0; i < counts.length; i++) {
      const count = counts[i];
      if (!WebSocketManager.getInstance().isConnected()) {
        throw lastError || new Error('WebSocket is not connected');
      }
      try {
        const candles = await this.fetchSingleAttempt(symbol, timeframe, count);
        if (candles.length > 0 || i === counts.length - 1) {
          return candles;
        }
        console.warn(`[HistoryLoader] Empty candles returned for ${symbol} (${timeframe}, count=${count}); trying smaller count`);
      } catch (err: any) {
        lastError = err;
        const code = String(err?.code || '');
        if (code === 'InvalidSymbol') {
          throw err;
        }
        console.warn(`[HistoryLoader] Attempt ${i + 1} failed (${err?.message || 'unknown'}); trying fallback`);
      }
    }

    throw lastError || new Error('Failed to load history');
  }
}
