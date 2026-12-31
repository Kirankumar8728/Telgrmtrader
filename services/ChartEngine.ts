// ChartEngine.ts
import { ChartConnectionManager } from './ChartConnectionManager';
import { HistoryLoader } from './HistoryLoader';
import { TickSubscriptionManager } from './TickSubscriptionManager';
import { ChartCache } from './ChartCache';
import { ChartStateMachine, ChartState } from './ChartStateMachine';
import { WebSocketManager } from './WebSocketManager';

export class ChartEngine {
  private static instance: ChartEngine | null = null;
  private currentSymbol: string = '';
  private currentTimeframe: string = '';
  private activeLoadSeq: number = 0;
  private isLoadingInProgress: boolean = false;

  private constructor() {
    // Listen to tick updates to verify active streaming state transitions
    TickSubscriptionManager.getInstance().registerTickListener(() => {
      const stateMachine = ChartStateMachine.getInstance();
      if (stateMachine.getState() === ChartState.READY) {
        stateMachine.transition(ChartState.STREAMING);
      }
    });

    // Auto-recovery flow: When connection shifts back to CONNECTED after a drop, reload data
    ChartStateMachine.getInstance().registerListener((state) => {
      if (state === ChartState.CONNECTED) {
        if (this.currentSymbol && this.currentTimeframe && !this.isLoadingInProgress) {
          console.log('[ChartEngine] Restoring active chart session on reconnect for:', this.currentSymbol, this.currentTimeframe);
          this.reloadCurrentSession();
        }
      }
    });
  }

  public static getInstance(): ChartEngine {
    if (!ChartEngine.instance) {
      ChartEngine.instance = new ChartEngine();
    }
    return ChartEngine.instance;
  }

  public connect() {
    ChartConnectionManager.getInstance().connect();
  }

  public disconnect() {
    this.activeLoadSeq += 1;
    this.isLoadingInProgress = false;
    TickSubscriptionManager.getInstance().unsubscribe();
    ChartConnectionManager.getInstance().disconnect();
    this.currentSymbol = '';
    this.currentTimeframe = '';
  }

  private async reloadCurrentSession() {
    const symbol = this.currentSymbol;
    const timeframe = this.currentTimeframe;
    if (!symbol || !timeframe) return;

    const seq = ++this.activeLoadSeq;
    this.isLoadingInProgress = true;
    const stateMachine = ChartStateMachine.getInstance();
    stateMachine.transition(ChartState.LOADING_HISTORY);

    try {
      const candles = await HistoryLoader.getInstance().loadHistory(symbol, timeframe);
      if (seq !== this.activeLoadSeq) return;

      const cache = ChartCache.getInstance();
      cache.setCandles(candles);
      if (candles.length > 0) {
        cache.setLastPrice(candles[candles.length - 1].close);
      }
      stateMachine.transition(ChartState.READY);

      // Subscribe live ticks
      TickSubscriptionManager.getInstance().subscribe(symbol, timeframe);
      stateMachine.transition(ChartState.STREAMING);
    } catch (e: any) {
      if (seq !== this.activeLoadSeq) return;
      console.error('[ChartEngine] Failed to restore session during reconnect:', e);
      stateMachine.transition(ChartState.ERROR, e.message || 'Failed to reload data');
    } finally {
      if (seq === this.activeLoadSeq) {
        this.isLoadingInProgress = false;
      }
    }
  }

  public async setSymbolAndTimeframe(symbol: string, timeframe: string) {
    if (!symbol || !timeframe) return;

    const isSameSymbol = this.currentSymbol === symbol;
    const isSameTimeframe = this.currentTimeframe === timeframe;

    if (isSameSymbol && isSameTimeframe) {
      // Data matches current active stream. Skip redundant fetches.
      return;
    }

    console.log(`[ChartEngine] Modifying stream from ${this.currentSymbol}(${this.currentTimeframe}) to ${symbol}(${timeframe})`);

    const seq = ++this.activeLoadSeq;
    this.isLoadingInProgress = true;

    // 1. Cancel previous live ticks
    TickSubscriptionManager.getInstance().unsubscribe();

    this.currentSymbol = symbol;
    this.currentTimeframe = timeframe;

    const cache = ChartCache.getInstance();
    cache.setSymbol(symbol);
    cache.setTimeframe(timeframe);

    const wsManager = WebSocketManager.getInstance();
    const stateMachine = ChartStateMachine.getInstance();

    if (!wsManager.isConnected()) {
      console.log('[ChartEngine] Socket not open. Initiating connection first.');
      stateMachine.transition(ChartState.CONNECTING);
      ChartConnectionManager.getInstance().connect();

      // Wait for connected state before proceeding to load history with 10s timeout
      try {
        await new Promise<void>((resolve, reject) => {
          let elapsed = 0;
          const check = setInterval(() => {
            if (seq !== this.activeLoadSeq) {
              clearInterval(check);
              resolve();
              return;
            }
            if (wsManager.isConnected()) {
              clearInterval(check);
              resolve();
            } else {
              elapsed += 100;
              if (elapsed >= 10000) {
                clearInterval(check);
                reject(new Error('WebSocket connection timeout'));
              }
            }
          }, 100);
        });
      } catch (e: any) {
        if (seq === this.activeLoadSeq) {
          this.isLoadingInProgress = false;
          stateMachine.transition(ChartState.ERROR, e.message || 'Connection failed');
        }
        return;
      }
      if (seq !== this.activeLoadSeq) return;
    }

    // 2. Load candles only (subscribe=0)
    stateMachine.transition(ChartState.LOADING_HISTORY);
    try {
      const candles = await HistoryLoader.getInstance().loadHistory(symbol, timeframe);
      if (seq !== this.activeLoadSeq) return;

      cache.setCandles(candles);
      if (candles.length > 0) {
        cache.setLastPrice(candles[candles.length - 1].close);
      }
      stateMachine.transition(ChartState.READY);

      // 3. Subscribe live ticks
      TickSubscriptionManager.getInstance().subscribe(symbol, timeframe);
      stateMachine.transition(ChartState.STREAMING);
    } catch (e: any) {
      if (seq !== this.activeLoadSeq) return;
      console.error('[ChartEngine] Error loading history or subscribing ticks:', e);
      stateMachine.transition(ChartState.ERROR, e.message || 'Failed to load chart data');
    } finally {
      if (seq === this.activeLoadSeq) {
        this.isLoadingInProgress = false;
      }
    }
  }

  public async changeSymbol(symbol: string) {
    await this.setSymbolAndTimeframe(symbol, this.currentTimeframe || '1m');
  }

  public async changeTimeframe(timeframe: string) {
    await this.setSymbolAndTimeframe(this.currentSymbol || 'R_100', timeframe);
  }

  public getCurrentSymbol(): string {
    return this.currentSymbol;
  }

  public getCurrentTimeframe(): string {
    return this.currentTimeframe;
  }

  public forceReload() {
    const sym = this.currentSymbol;
    const tf = this.currentTimeframe;
    this.currentSymbol = '';
    this.currentTimeframe = '';
    this.setSymbolAndTimeframe(sym, tf);
  }
}
