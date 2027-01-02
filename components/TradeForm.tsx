import React, { useState, useEffect, useRef } from 'react';
import { TradeType, Proposal, SymbolContractCapabilities, DurationUnit } from '../types';
import { TrendingUp, TrendingDown, Target, Gauge, ChevronDown, Loader2, Lock, AlertCircle, Shield, Check } from 'lucide-react';
import { getCurrencyConfig } from '../constants';
import {
  getTradeTypeGroup,
  clampDurationForCapability,
  formatCapabilityConstraintHint,
  formatUnsupportedContractFamilies,
} from '../services/contractCapabilities';

interface TradeFormProps {
  underlying_symbol: string;
  onTrade: (params: any) => void;
  proposals: Record<string, Proposal>;
  subscribeProposal: (params: any) => void;
  clearProposals: () => void;
  clearError: () => void;
  isTrading: boolean;
  balance: number;
  error: string | null;
  isAuthenticated: boolean;
  onLogin: () => void;
  onShowLoginModal: () => void;
  barrier: string;
  onBarrierChange: (barrier: string) => void;
  lastPrice: number;
  tradeType: TradeType;
  onTradeTypeChange: (type: TradeType) => void;
  proposalTrigger?: number;
  currency?: string;
  isConnected?: boolean;
  compact?: boolean;
  stake?: number;
  onStakeChange?: (stake: number) => void;
  basis?: 'stake' | 'payout';
  onBasisChange?: (basis: 'stake' | 'payout') => void;
  duration?: number;
  onDurationChange?: (duration: number) => void;
  durationUnit?: 't' | 's' | 'm' | 'h' | 'd';
  onDurationUnitChange?: (unit: 't' | 's' | 'm' | 'h' | 'd') => void;
  multiplier?: number;
  onMultiplierChange?: (multiplier: number) => void;
  takeProfitEnabled?: boolean;
  onTakeProfitEnabledChange?: (enabled: boolean) => void;
  takeProfit?: string;
  onTakeProfitChange?: (val: string) => void;
  stopLossEnabled?: boolean;
  onStopLossEnabledChange?: (enabled: boolean) => void;
  stopLoss?: string;
  onStopLossChange?: (val: string) => void;
  cancellationEnabled?: boolean;
  onCancellationEnabledChange?: (enabled: boolean) => void;
  cancellationDuration?: string;
  onCancellationDurationChange?: (val: string) => void;
  contractCapabilities?: SymbolContractCapabilities;
  assetSupportNotice?: string | null;
  onOpenMarketSelector?: () => void;
}

const TradeForm: React.FC<TradeFormProps> = ({ 
  underlying_symbol, 
  onTrade, 
  proposals, 
  subscribeProposal, 
  clearProposals,
  clearError,
  isTrading,
  balance,
  error,
  isAuthenticated,
  onLogin,
  onShowLoginModal,
  barrier,
  onBarrierChange,
  lastPrice,
  tradeType,
  onTradeTypeChange,
  proposalTrigger = 0,
  currency = 'USD',
  isConnected = false,
  compact = false,
  stake: controlledStake,
  onStakeChange,
  basis: controlledBasis,
  onBasisChange,
  duration: controlledDuration,
  onDurationChange,
  durationUnit: controlledDurationUnit,
  onDurationUnitChange,
  multiplier: controlledMultiplier,
  onMultiplierChange,
  takeProfitEnabled: controlledTpEnabled,
  onTakeProfitEnabledChange,
  takeProfit: controlledTakeProfit,
  onTakeProfitChange,
  stopLossEnabled: controlledSlEnabled,
  onStopLossEnabledChange,
  stopLoss: controlledStopLoss,
  onStopLossChange,
  cancellationEnabled: controlledCancelEnabled,
  onCancellationEnabledChange,
  cancellationDuration: controlledCancelDuration,
  onCancellationDurationChange,
  contractCapabilities,
  assetSupportNotice,
  onOpenMarketSelector,
}) => {
  const [internalStake, setInternalStake] = useState(10);
  const [internalBasis, setInternalBasis] = useState<'stake' | 'payout'>('stake');
  const [internalDuration, setInternalDuration] = useState(2);
  const [internalDurationUnit, setInternalDurationUnit] = useState<'t' | 's' | 'm' | 'h' | 'd'>('m');
  const [internalMultiplier, setInternalMultiplier] = useState(100);
  const [internalTpEnabled, setInternalTpEnabled] = useState(false);
  const [internalTakeProfit, setInternalTakeProfit] = useState('10');
  const [internalSlEnabled, setInternalSlEnabled] = useState(false);
  const [internalStopLoss, setInternalStopLoss] = useState('5');
  const [internalCancelEnabled, setInternalCancelEnabled] = useState(false);
  const [internalCancelDuration, setInternalCancelDuration] = useState('15m');

  const stake = controlledStake !== undefined ? controlledStake : internalStake;
  const setStake = onStakeChange || setInternalStake;
  const basis = controlledBasis !== undefined ? controlledBasis : internalBasis;
  const setBasis = (next: 'stake' | 'payout') => {
    if (onBasisChange) onBasisChange(next);
    else setInternalBasis(next);
  };
  const duration = controlledDuration !== undefined ? controlledDuration : internalDuration;
  const setDuration = onDurationChange || setInternalDuration;
  const durationUnit = controlledDurationUnit !== undefined ? controlledDurationUnit : internalDurationUnit;
  const setDurationUnit = onDurationUnitChange || setInternalDurationUnit;

  const multiplier = controlledMultiplier !== undefined ? controlledMultiplier : internalMultiplier;
  const setMultiplier = onMultiplierChange || setInternalMultiplier;
  const takeProfitEnabled = controlledTpEnabled !== undefined ? controlledTpEnabled : internalTpEnabled;
  const setTakeProfitEnabled = onTakeProfitEnabledChange || setInternalTpEnabled;
  const takeProfit = controlledTakeProfit !== undefined ? controlledTakeProfit : internalTakeProfit;
  const setTakeProfit = onTakeProfitChange || setInternalTakeProfit;
  const stopLossEnabled = controlledSlEnabled !== undefined ? controlledSlEnabled : internalSlEnabled;
  const setStopLossEnabled = onStopLossEnabledChange || setInternalSlEnabled;
  const stopLoss = controlledStopLoss !== undefined ? controlledStopLoss : internalStopLoss;
  const setStopLoss = onStopLossChange || setInternalStopLoss;
  const cancellationEnabled = controlledCancelEnabled !== undefined ? controlledCancelEnabled : internalCancelEnabled;
  const setCancellationEnabled = onCancellationEnabledChange || setInternalCancelEnabled;
  const cancellationDuration = controlledCancelDuration !== undefined ? controlledCancelDuration : internalCancelDuration;
  const setCancellationDuration = onCancellationDurationChange || setInternalCancelDuration;

  const config = getCurrencyConfig(currency);

  const [stakeInput, setStakeInput] = useState<string>(() => String(stake));
  const [durationInput, setDurationInput] = useState<string>(() => String(duration));
  const stakeFocusedRef = useRef(false);
  const durationFocusedRef = useRef(false);

  useEffect(() => {
    if (!stakeFocusedRef.current) {
      setStakeInput(String(stake));
    }
  }, [stake]);

  useEffect(() => {
    if (!durationFocusedRef.current) {
      setDurationInput(String(duration));
    }
  }, [duration]);

  // Auto-close error message after 6 seconds
  useEffect(() => {
    if (error) {
      const timer = setTimeout(() => {
        clearError();
      }, 6000);
      return () => clearTimeout(timer);
    }
  }, [error, clearError]);

  const activeGroup = getTradeTypeGroup(tradeType);
  const isMultiplierMode = activeGroup === 'MULTIPLIER';
  const activeCapability = contractCapabilities?.byTradeType[activeGroup];
  const isCurrentTradeSupported = !contractCapabilities || Boolean(activeCapability?.supported);
  const hasAnySupportedOption = !contractCapabilities || contractCapabilities.supportedTradeTypes.length > 0;
  const durationHint = formatCapabilityConstraintHint(activeCapability, durationUnit as DurationUnit);
  const prevSymbolRef = useRef(underlying_symbol);

  const multiplierOptions =
    activeCapability?.multiplierRange && activeCapability.multiplierRange.length > 0
      ? activeCapability.multiplierRange
      : [40, 100, 200, 300, 500];
  const effectiveMultiplier = multiplierOptions.includes(multiplier)
    ? multiplier
    : multiplierOptions[0];

  const cancellationOptions = activeCapability?.cancellationRange || [];
  const supportsCancellation = cancellationOptions.length > 0;
  const effectiveCancelDuration = supportsCancellation
    ? (cancellationOptions.includes(cancellationDuration) ? cancellationDuration : cancellationOptions[0])
    : '';

  // Clear stale proposals immediately when switching asset so old asset IDs can't be bought
  useEffect(() => {
    if (prevSymbolRef.current !== underlying_symbol) {
      prevSymbolRef.current = underlying_symbol;
      clearProposals();
    }
  }, [underlying_symbol, clearProposals]);

  // Subscribe to live proposals when parameters & asset contract type are valid
  useEffect(() => {
    // Reset last ID ref when inputs change to allow fresh trades
    lastIdRef.current = null;

    if (!isConnected || !(stake > 0) || !isCurrentTradeSupported) return;
    if (!isMultiplierMode && !(duration >= 1)) return;
    
    const getTypes = () => {
      if (activeGroup === 'CALL') return ['CALL', 'PUT'];
      if (activeGroup === 'HIGHER') return ['HIGHER', 'LOWER'];
      if (activeGroup === 'TOUCH') return ['ONETOUCH', 'NOTOUCH'];
      if (activeGroup === 'MULTIPLIER') return ['MULTUP', 'MULTDOWN'];
      return [tradeType];
    };

    const fetchProposals = () => {
      const types = getTypes();
      types.forEach(type => {
        if (isMultiplierMode) {
          const params: any = {
            symbol: underlying_symbol,
            contract_type: type,
            amount: stake,
            basis: 'stake',
            multiplier: effectiveMultiplier,
            currency,
          };

          // Deriv API enforces mutual exclusivity between Deal Cancellation and Limit Orders (TP/SL)
          if (cancellationEnabled && supportsCancellation && effectiveCancelDuration) {
            params.cancellation = effectiveCancelDuration;
          } else {
            const limitOrder: Record<string, number> = {};
            if (takeProfitEnabled) {
              const tp = parseFloat(takeProfit);
              if (Number.isFinite(tp) && tp > 0) {
                limitOrder.take_profit = tp;
              }
            }
            if (stopLossEnabled) {
              const sl = parseFloat(stopLoss);
              if (Number.isFinite(sl) && sl > 0) {
                limitOrder.stop_loss = sl;
              }
            }
            if (Object.keys(limitOrder).length > 0) {
              params.limit_order = limitOrder;
            }
          }

          subscribeProposal(params);
        } else {
          const params: any = {
            symbol: underlying_symbol,
            contract_type: type,
            amount: stake,
            basis,
            duration,
            duration_unit: durationUnit,
            currency,
          };

          if (['HIGHER', 'LOWER', 'TOUCH', 'NOTOUCH', 'ONETOUCH'].includes(type) && barrier) {
            params.barrier = barrier;
          }

          subscribeProposal(params);
        }
      });
    };

    // If it's a trigger from a trade, do it faster
    const isManualTrigger = proposalTrigger > 0;
    const delay = isManualTrigger ? 50 : isMultiplierMode ? 120 : 180;

    const timer = setTimeout(fetchProposals, delay);
    return () => clearTimeout(timer);
  }, [
    underlying_symbol,
    tradeType,
    activeGroup,
    isMultiplierMode,
    stake,
    basis,
    duration,
    durationUnit,
    barrier,
    currency,
    proposalTrigger,
    isConnected,
    isAuthenticated,
    isCurrentTradeSupported,
    effectiveMultiplier,
    takeProfitEnabled,
    takeProfit,
    stopLossEnabled,
    stopLoss,
    cancellationEnabled,
    supportsCancellation,
    effectiveCancelDuration,
  ]);

  const [buyingTypes, setBuyingTypes] = useState<Set<string>>(new Set());
  const lastIdRef = useRef<string | null>(null);

  const handleTrade = (type: string) => {
    if (!isAuthenticated) {
      onShowLoginModal();
      return;
    }
    clearError();
    const proposal = proposals[type];
    
    // Prevent multiple clicks on the same proposal ID or while still sending previous one
    if (!proposal?.id || proposal.id === lastIdRef.current || buyingTypes.has(type)) {
      return;
    }

    lastIdRef.current = proposal.id;
    setBuyingTypes(prev => {
      const next = new Set(prev);
      next.add(type);
      return next;
    });
    
    onTrade({
      buy: proposal.id,
      price: parseFloat(proposal.ask_price.toString()),
      passthrough: { manual: true, type }
    });
  };

  // Clear buying state and lastIdRef when isTrading becomes false or error occurs
  useEffect(() => {
    if (!isTrading) {
      setBuyingTypes(new Set());
    }
  }, [isTrading]);

  useEffect(() => {
    if (error) {
      setBuyingTypes(new Set());
      lastIdRef.current = null;
    }
  }, [error]);

  const formatCurrency = (val: number) => {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: currency,
      minimumFractionDigits: config.decimals,
      maximumFractionDigits: config.decimals,
    }).format(val);
  };

  // Note: The payout displayed here is fetched directly from Deriv. 
  // Any markup (commission) configured in the Deriv Developer Dashboard for this App ID 
  // is automatically applied by the Deriv API to the payout and ask_price returned.
  
  const getProfitSummary = (proposal: Proposal | undefined) => {
    if (!proposal || !proposal.payout || !proposal.ask_price) return null;
    try {
      const payout = parseFloat(proposal.payout.toString());
      const askPrice = parseFloat(proposal.ask_price.toString());
      if (askPrice === 0 || payout <= 0) return null;
      
      const netProfit = payout - askPrice;
      const percentage = ((netProfit / askPrice) * 100).toFixed(0);
      
      return {
        amount: formatCurrency(netProfit),
        percentage: `${percentage}%`
      };
    } catch (e) {
      return null;
    }
  };

  const getButtonData = (side: 'up' | 'down') => {
    if (activeGroup === 'CALL') {
      const type = side === 'up' ? 'CALL' : 'PUT';
      return {
        type,
        label: side === 'up' ? 'Rise' : 'Fall',
        proposal: proposals[type]
      };
    }
    if (activeGroup === 'HIGHER') {
      const type = side === 'up' ? 'HIGHER' : 'LOWER';
      return {
        type,
        label: side === 'up' ? 'Higher' : 'Lower',
        proposal: proposals[type]
      };
    }
    if (activeGroup === 'TOUCH') {
      const type = side === 'up' ? 'ONETOUCH' : 'NOTOUCH';
      return {
        type,
        label: side === 'up' ? 'Touch' : 'No Touch',
        proposal: proposals[type]
      };
    }
    if (activeGroup === 'MULTIPLIER') {
      const type = side === 'up' ? 'MULTUP' : 'MULTDOWN';
      return {
        type,
        label: 'Buy',
        title: side === 'up' ? 'Buy Up Multiplier' : 'Buy Down Multiplier',
        proposal: proposals[type]
      };
    }
    return { type: tradeType, label: tradeType, title: tradeType, proposal: proposals[tradeType] };
  };

  const upData = getButtonData('up');
  const downData = getButtonData('down');

  const sampleMultProposal = upData.proposal || downData.proposal;
  const minStakeAmount = isMultiplierMode
    ? (Number(sampleMultProposal?.validation_params?.stake?.min) ||
       Number(sampleMultProposal?.contract_details?.minimum_stake) ||
       activeCapability?.defaultStake ||
       1)
    : (Number(config.min) || 0.35);

  const slMinHint = sampleMultProposal?.validation_params?.stop_loss?.min;
  const slMaxHint = sampleMultProposal?.validation_params?.stop_loss?.max;
  const tpMinHint = sampleMultProposal?.validation_params?.take_profit?.min;
  const tpMaxHint = sampleMultProposal?.validation_params?.take_profit?.max;

  const multCommission = sampleMultProposal?.commission !== undefined
    ? Number(sampleMultProposal.commission)
    : null;
  const multCancelFee = sampleMultProposal?.cancellation?.ask_price !== undefined
    ? Number(sampleMultProposal.cancellation.ask_price)
    : null;

  const handleToggleTakeProfit = () => {
    clearError();
    const next = !takeProfitEnabled;
    setTakeProfitEnabled(next);
    if (next && cancellationEnabled) {
      setCancellationEnabled(false);
    }
  };

  const handleToggleStopLoss = () => {
    clearError();
    const next = !stopLossEnabled;
    setStopLossEnabled(next);
    if (next && cancellationEnabled) {
      setCancellationEnabled(false);
    }
  };

  const handleToggleCancellation = () => {
    if (!supportsCancellation) return;
    clearError();
    const next = !cancellationEnabled;
    setCancellationEnabled(next);
    if (next) {
      if (takeProfitEnabled) setTakeProfitEnabled(false);
      if (stopLossEnabled) setStopLossEnabled(false);
    }
  };

  const isMultProposalSynced = (proposal: Proposal | undefined): boolean => {
    if (!isMultiplierMode) return true;
    if (!proposal) return false;

    if (proposal.multiplier !== undefined && Number(proposal.multiplier) !== effectiveMultiplier) {
      return false;
    }

    const cancelActive = Boolean(cancellationEnabled && supportsCancellation && effectiveCancelDuration);
    if (cancelActive && !proposal.cancellation) return false;
    if (!cancelActive && proposal.cancellation) return false;

    if (!cancelActive) {
      const tpParsed = takeProfitEnabled ? parseFloat(takeProfit) : NaN;
      const expectedTp = takeProfitEnabled && Number.isFinite(tpParsed) && tpParsed > 0
        ? Number(tpParsed.toFixed(config.decimals))
        : null;
      const propTpRaw = proposal.limit_order?.take_profit?.order_amount;
      const propTp = propTpRaw !== undefined && propTpRaw !== null ? Math.abs(Number(propTpRaw)) : null;
      if (expectedTp !== null) {
        if (propTp === null || Math.abs(propTp - expectedTp) > 0.02) return false;
      } else if (propTp !== null) {
        return false;
      }

      const slParsed = stopLossEnabled ? parseFloat(stopLoss) : NaN;
      const expectedSl = stopLossEnabled && Number.isFinite(slParsed) && slParsed > 0
        ? Number(slParsed.toFixed(config.decimals))
        : null;
      const propSlRaw = proposal.limit_order?.stop_loss?.order_amount;
      const propSl = propSlRaw !== undefined && propSlRaw !== null ? Math.abs(Number(propSlRaw)) : null;
      if (expectedSl !== null) {
        if (propSl === null || Math.abs(propSl - expectedSl) > 0.02) return false;
      } else if (propSl !== null) {
        return false;
      }
    }

    return true;
  };

  const upSynced = isMultProposalSynced(upData.proposal);
  const downSynced = isMultProposalSynced(downData.proposal);

  return (
    <div className={`z-30 ${compact ? 'space-y-1.5 p-0' : 'space-y-4 p-2.5 bg-[#0c0f17] rounded-3xl border border-white/5 shadow-2xl'}`}>
      {/* Trading Error Display (Moved Above Form) */}
      {error && (
        <div 
          id="table-error-msg" 
          className="bg-rose-500/10 text-rose-400 border border-rose-500/15 p-2 rounded-xl text-[10px] text-center font-bold animate-in fade-in slide-in-from-top-1 duration-300"
        >
          {error}
        </div>
      )}

      {/* Asset Auto-Adjustment Notice */}
      {assetSupportNotice && !error && (
        <div className="bg-amber-500/10 text-amber-300 border border-amber-500/20 px-2.5 py-1.5 rounded-xl text-[10px] text-center font-bold flex items-center justify-center gap-1.5">
          <AlertCircle className="w-3.5 h-3.5 flex-shrink-0" />
          <span>{assetSupportNotice}</span>
        </div>
      )}

      {/* Trade Type Selector */}
      <div className={`flex ${compact ? 'gap-1' : 'gap-1.5'} overflow-x-auto no-scrollbar pb-0.5`}>
        {[
          { id: 'CALL' as const, label: 'Rise/Fall', icon: <TrendingUp className={compact ? "w-3 h-3" : "w-3.5 h-3.5"} /> },
          { id: 'HIGHER' as const, label: 'Higher/Lower', icon: <TrendingUp className={compact ? "w-3 h-3" : "w-3.5 h-3.5"} /> },
          { id: 'TOUCH' as const, label: 'Touch/No Touch', icon: <Target className={compact ? "w-3 h-3" : "w-3.5 h-3.5"} /> },
          { id: 'MULTIPLIER' as const, label: 'Multiplier', icon: <Gauge className={compact ? "w-3 h-3" : "w-3.5 h-3.5"} /> },
        ].map(type => {
          const supported = !contractCapabilities || Boolean(contractCapabilities.byTradeType[type.id]?.supported);
          const isSelected = activeGroup === type.id && supported;
          return (
            <button
              key={type.id}
              type="button"
              disabled={!supported}
              title={supported ? type.label : `${type.label} is not supported on ${underlying_symbol}`}
              onClick={() => {
                if (!supported) return;
                clearError();
                onTradeTypeChange(type.id as TradeType);
              }}
              className={`flex items-center ${compact ? 'gap-1 px-2.5 py-1 text-[9px]' : 'gap-1.5 px-3 py-2 text-[10px]'} rounded-full font-black uppercase whitespace-nowrap shrink-0 transition-all border ${
                !supported
                  ? 'bg-white/[0.015] border-white/5 text-gray-600 opacity-45 cursor-not-allowed'
                  : isSelected
                    ? 'bg-red-600 border-red-600 text-white shadow-lg shadow-red-600/15' 
                    : 'bg-white/[0.03] border-white/5 text-gray-400 hover:text-white hover:bg-white/[0.06]'
              }`}
            >
              {supported ? type.icon : <Lock className={compact ? "w-2.5 h-2.5" : "w-3 h-3"} />}
              {type.label}
            </button>
          );
        })}
      </div>

      {/* Asset has NO Supported Options */}
      {contractCapabilities && !hasAnySupportedOption ? (
        <div className={`rounded-2xl border border-amber-500/20 bg-amber-500/5 ${compact ? 'p-2.5 space-y-1.5' : 'p-4 space-y-2.5'} text-center`}>
          <div className="flex items-center justify-center gap-1.5 text-amber-300 font-black uppercase text-[10px] tracking-wider">
            <Lock className="w-3.5 h-3.5" />
            Options Unavailable On {underlying_symbol}
          </div>
          <p className={`${compact ? 'text-[10px]' : 'text-[11px]'} text-gray-400 leading-relaxed`}>
            Rise/Fall, Higher/Lower, Touch/No Touch, and Multipliers are not supported on <span className="text-white font-bold">{underlying_symbol}</span>
            {contractCapabilities.supportedContractTypes.length > 0
              ? ` (Deriv offers ${formatUnsupportedContractFamilies(contractCapabilities.supportedContractTypes)} only).`
              : '.'}
          </p>
          {onOpenMarketSelector && (
            <button
              type="button"
              onClick={onOpenMarketSelector}
              className="inline-flex items-center justify-center px-3.5 py-1.5 rounded-xl bg-red-600 hover:bg-red-500 text-white font-black uppercase text-[10px] tracking-wider transition-colors"
            >
              Switch Supported Asset
            </button>
          )}
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-1.5">
            {/* Stake / Payout Input */}
            <div className={`bg-white/[0.02] hover:bg-white/[0.04] ${compact ? 'rounded-xl p-1.5' : 'rounded-2xl p-3'} border border-white/5 flex flex-col justify-between transition-colors`}>
              <div className="flex justify-between items-center mb-0.5 gap-1">
                <span className={`block ${compact ? 'text-[7.5px]' : 'text-[8.5px]'} font-black text-gray-400 uppercase tracking-widest truncate`}>
                  {isMultiplierMode ? `STAKE (${currency})` : (basis === 'stake' ? `STAKE (${currency})` : `PAYOUT (${currency})`)}
                </span>
                {!isMultiplierMode ? (
                  <button
                    type="button"
                    onClick={() => {
                      clearError();
                      setBasis(basis === 'stake' ? 'payout' : 'stake');
                    }}
                    className={`${compact ? 'text-[7px] px-1.5 py-0.5' : 'text-[8.5px] px-2.5 py-0.5'} font-black text-red-400 hover:text-red-300 uppercase tracking-wide bg-red-500/10 hover:bg-red-500/20 rounded-full transition-all whitespace-nowrap flex-shrink-0`}
                  >
                    Set {basis === 'stake' ? 'Payout' : 'Stake'}
                  </button>
                ) : (
                  <span className={`${compact ? 'text-[7px]' : 'text-[8px]'} font-mono font-bold text-gray-500 whitespace-nowrap`}>
                    Min {minStakeAmount}
                  </span>
                )}
              </div>
              <input 
                type="text"
                inputMode="decimal"
                value={stakeInput}
                onFocus={() => {
                  stakeFocusedRef.current = true;
                }}
                onChange={(e) => {
                  const raw = e.target.value.replace(',', '.');
                  if (raw === '' || /^\d*(\.\d*)?$/.test(raw)) {
                    setStakeInput(raw);
                    const parsed = parseFloat(raw);
                    if (raw !== '' && !raw.endsWith('.') && Number.isFinite(parsed) && parsed > 0) {
                      setStake(parsed);
                    }
                  }
                }}
                onBlur={() => {
                  stakeFocusedRef.current = false;
                  const parsed = parseFloat(stakeInput);
                  const normalized = Number.isFinite(parsed) && parsed >= minStakeAmount
                    ? parsed
                    : Math.max(minStakeAmount, stake || minStakeAmount);
                  setStake(normalized);
                  setStakeInput(String(normalized));
                }}
                placeholder={String(minStakeAmount)}
                className={`w-full bg-transparent ${compact ? 'text-xs' : 'text-sm'} font-mono font-extrabold text-white outline-none mt-0.5 tabular-nums`} 
              />
            </div>

            {/* Duration Input OR Multiplier Selector */}
            {isMultiplierMode ? (
              <div className={`bg-white/[0.02] hover:bg-white/[0.04] ${compact ? 'rounded-xl p-1.5' : 'rounded-2xl p-3'} border border-white/5 flex flex-col justify-between transition-colors`}>
                <div className="flex items-center justify-between gap-1 mb-0.5">
                  <span className={`block ${compact ? 'text-[7.5px]' : 'text-[8.5px]'} font-black text-gray-400 uppercase tracking-widest`}>
                    MULTIPLIER
                  </span>
                  <span className={`${compact ? 'text-[7px]' : 'text-[8px]'} font-mono font-bold text-red-400`}>
                    {multiplierOptions.length} tiers
                  </span>
                </div>
                <div className="relative flex items-center justify-between">
                  <select
                    value={effectiveMultiplier}
                    onChange={(e) => {
                      clearError();
                      setMultiplier(Number(e.target.value));
                    }}
                    className={`w-full bg-transparent ${compact ? 'text-xs' : 'text-sm'} font-mono font-extrabold text-white outline-none cursor-pointer pr-5 appearance-none tabular-nums`}
                  >
                    {multiplierOptions.map((m) => (
                      <option key={m} value={m} className="bg-[#0c0f17] text-white">
                        x{m}
                      </option>
                    ))}
                  </select>
                  <ChevronDown className="w-3.5 h-3.5 text-red-500 absolute right-0 pointer-events-none stroke-[2.5px]" />
                </div>
              </div>
            ) : (
              <div className={`bg-white/[0.02] hover:bg-white/[0.04] ${compact ? 'rounded-xl p-1.5' : 'rounded-2xl p-3'} border border-white/5 flex justify-between items-center transition-colors`}>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-1.5 mb-0.5">
                    <span className={`block ${compact ? 'text-[7.5px]' : 'text-[8.5px]'} font-black text-gray-400 uppercase tracking-widest`}>DURATION</span>
                    {durationHint && (
                      <span className="text-[7px] font-mono font-bold text-gray-500 truncate">{durationHint}</span>
                    )}
                  </div>
                  <input 
                    type="text"
                    inputMode="numeric"
                    value={durationInput}
                    onFocus={() => {
                      durationFocusedRef.current = true;
                    }}
                    onChange={(e) => {
                      const raw = e.target.value;
                      if (raw === '' || /^\d*$/.test(raw)) {
                        setDurationInput(raw);
                        const parsed = parseInt(raw, 10);
                        if (raw !== '' && Number.isFinite(parsed) && parsed >= 1) {
                          setDuration(parsed);
                        }
                      }
                    }}
                    onBlur={() => {
                      durationFocusedRef.current = false;
                      const parsed = parseInt(durationInput, 10);
                      let normalized = Number.isFinite(parsed) && parsed >= 1 ? parsed : Math.max(1, duration || 1);
                      if (activeCapability?.supported) {
                        const clamped = clampDurationForCapability(activeCapability, normalized, durationUnit as DurationUnit);
                        normalized = clamped.duration;
                      }
                      setDuration(normalized);
                      setDurationInput(String(normalized));
                    }}
                    placeholder="1"
                    className={`w-full bg-transparent ${compact ? 'text-xs' : 'text-sm'} font-mono font-extrabold text-white outline-none mt-0.5 tabular-nums`} 
                  />
                </div>
                <div className="relative flex items-center gap-1 flex-shrink-0">
                  <select 
                    value={durationUnit}
                    onChange={(e) => {
                      const nextUnit = e.target.value as DurationUnit;
                      setDurationUnit(nextUnit);
                      if (activeCapability?.supported) {
                        const clamped = clampDurationForCapability(activeCapability, duration, nextUnit);
                        if (clamped.duration !== duration) {
                          setDuration(clamped.duration);
                        }
                      }
                    }}
                    className={`bg-transparent ${compact ? 'text-[9px]' : 'text-[10px]'} font-black text-red-500 uppercase outline-none cursor-pointer pr-3.5 appearance-none text-right select-none`}
                  >
                    {[
                      { value: 't', label: 'TICKS' },
                      { value: 's', label: 'SEC' },
                      { value: 'm', label: 'MIN' },
                      { value: 'h', label: 'HOURS' },
                      { value: 'd', label: 'DAYS' },
                    ].map((opt) => {
                      const allowed = !activeCapability?.supported || activeCapability.allowedUnits.includes(opt.value as DurationUnit);
                      return (
                        <option
                          key={opt.value}
                          value={opt.value}
                          disabled={!allowed}
                          className="bg-[#0c0f17] disabled:text-gray-600"
                        >
                          {allowed ? opt.label : `${opt.label} (N/A)`}
                        </option>
                      );
                    })}
                  </select>
                  <ChevronDown className="w-3 h-3 text-red-500 absolute right-0 pointer-events-none stroke-[3px]" />
                </div>
              </div>
            )}

            {/* Multiplier Risk Management: Take Profit, Stop Loss & Deal Cancellation */}
            {isMultiplierMode && (
              <div className={`col-span-2 grid ${supportsCancellation ? 'grid-cols-2' : 'grid-cols-2'} gap-1.5`}>
                {/* Take Profit */}
                <div className={`bg-white/[0.02] ${compact ? 'rounded-xl p-1.5' : 'rounded-2xl p-2.5'} border ${takeProfitEnabled ? 'border-emerald-500/35 bg-emerald-500/[0.04]' : 'border-white/5'} transition-colors`}>
                  <button
                    type="button"
                    onClick={handleToggleTakeProfit}
                    className="w-full flex items-center justify-between gap-1 text-left"
                  >
                    <span className="flex items-center gap-1.5">
                      <span className={`w-3.5 h-3.5 rounded flex items-center justify-center border ${takeProfitEnabled ? 'bg-emerald-500 border-emerald-400 text-black' : 'border-white/20 bg-white/5'}`}>
                        {takeProfitEnabled && <Check className="w-2.5 h-2.5 stroke-[3px]" />}
                      </span>
                      <span className={`${compact ? 'text-[8px]' : 'text-[9px]'} font-black uppercase tracking-wider ${takeProfitEnabled ? 'text-emerald-400' : 'text-gray-400'}`}>
                        Take Profit
                      </span>
                    </span>
                    {tpMinHint !== undefined && tpMaxHint !== undefined && (
                      <span className="text-[7px] font-mono text-gray-500 truncate">
                        {tpMinHint}–{tpMaxHint}
                      </span>
                    )}
                  </button>
                  {takeProfitEnabled && (
                    <div className="mt-1.5 flex items-center gap-1 border-t border-white/5 pt-1">
                      <input
                        type="text"
                        inputMode="decimal"
                        value={takeProfit}
                        onChange={(e) => {
                          const raw = e.target.value.replace(',', '.');
                          if (raw === '' || /^\d*(\.\d*)?$/.test(raw)) {
                            setTakeProfit(raw);
                          }
                        }}
                        placeholder="10.00"
                        className={`w-full bg-transparent ${compact ? 'text-[11px]' : 'text-xs'} font-mono font-extrabold text-emerald-300 outline-none tabular-nums`}
                      />
                      <span className="text-[8px] font-black text-gray-500">{currency}</span>
                    </div>
                  )}
                </div>

                {/* Stop Loss */}
                <div className={`bg-white/[0.02] ${compact ? 'rounded-xl p-1.5' : 'rounded-2xl p-2.5'} border ${stopLossEnabled ? 'border-rose-500/35 bg-rose-500/[0.04]' : 'border-white/5'} transition-colors`}>
                  <button
                    type="button"
                    onClick={handleToggleStopLoss}
                    className="w-full flex items-center justify-between gap-1 text-left"
                  >
                    <span className="flex items-center gap-1.5">
                      <span className={`w-3.5 h-3.5 rounded flex items-center justify-center border ${stopLossEnabled ? 'bg-rose-500 border-rose-400 text-white' : 'border-white/20 bg-white/5'}`}>
                        {stopLossEnabled && <Check className="w-2.5 h-2.5 stroke-[3px]" />}
                      </span>
                      <span className={`${compact ? 'text-[8px]' : 'text-[9px]'} font-black uppercase tracking-wider ${stopLossEnabled ? 'text-rose-400' : 'text-gray-400'}`}>
                        Stop Loss
                      </span>
                    </span>
                    {slMinHint !== undefined && slMaxHint !== undefined && (
                      <span className="text-[7px] font-mono text-gray-500 truncate">
                        {slMinHint}–{slMaxHint}
                      </span>
                    )}
                  </button>
                  {stopLossEnabled && (
                    <div className="mt-1.5 flex items-center gap-1 border-t border-white/5 pt-1">
                      <input
                        type="text"
                        inputMode="decimal"
                        value={stopLoss}
                        onChange={(e) => {
                          const raw = e.target.value.replace(',', '.');
                          if (raw === '' || /^\d*(\.\d*)?$/.test(raw)) {
                            setStopLoss(raw);
                          }
                        }}
                        placeholder={String(Math.max(1, Math.round((stake / 2) * 100) / 100))}
                        className={`w-full bg-transparent ${compact ? 'text-[11px]' : 'text-xs'} font-mono font-extrabold text-rose-300 outline-none tabular-nums`}
                      />
                      <span className="text-[8px] font-black text-gray-500">{currency}</span>
                    </div>
                  )}
                </div>

                {/* Deal Cancellation (supported assets e.g. Volatility indices; mutually exclusive with TP/SL per Deriv API) */}
                {supportsCancellation && (
                  <div className={`col-span-2 bg-white/[0.02] ${compact ? 'rounded-xl px-2 py-1.5' : 'rounded-2xl px-3 py-2'} border ${cancellationEnabled ? 'border-amber-500/35 bg-amber-500/[0.04]' : 'border-white/5'} flex items-center justify-between gap-2 transition-colors`}>
                    <button
                      type="button"
                      onClick={handleToggleCancellation}
                      className="flex items-center gap-1.5 text-left min-w-0"
                    >
                      <span className={`w-3.5 h-3.5 rounded flex items-center justify-center border shrink-0 ${cancellationEnabled ? 'bg-amber-500 border-amber-400 text-black' : 'border-white/20 bg-white/5'}`}>
                        {cancellationEnabled && <Check className="w-2.5 h-2.5 stroke-[3px]" />}
                      </span>
                      <Shield className={`w-3 h-3 shrink-0 ${cancellationEnabled ? 'text-amber-400' : 'text-gray-500'}`} />
                      <span className={`${compact ? 'text-[8px]' : 'text-[9px]'} font-black uppercase tracking-wider truncate ${cancellationEnabled ? 'text-amber-300' : 'text-gray-400'}`}>
                        Deal Cancellation
                      </span>
                      {(takeProfitEnabled || stopLossEnabled) && !cancellationEnabled && (
                        <span className="text-[7px] font-bold text-gray-500 hidden sm:inline whitespace-nowrap">
                          (replaces TP/SL)
                        </span>
                      )}
                    </button>

                    <div className="flex items-center gap-2 shrink-0">
                      {cancellationEnabled && multCancelFee !== null && Number.isFinite(multCancelFee) && (
                        <span className="text-[8px] font-mono font-bold text-amber-300 tabular-nums">
                          Fee {formatCurrency(multCancelFee)}
                        </span>
                      )}
                      <div className="relative flex items-center">
                        <select
                          value={effectiveCancelDuration}
                          disabled={!cancellationEnabled}
                          onChange={(e) => {
                            clearError();
                            setCancellationDuration(e.target.value);
                          }}
                          className={`bg-transparent ${compact ? 'text-[9px]' : 'text-[10px]'} font-mono font-black uppercase outline-none pr-3.5 appearance-none text-right ${
                            cancellationEnabled ? 'text-amber-400 cursor-pointer' : 'text-gray-500 opacity-60 cursor-not-allowed'
                          }`}
                        >
                          {cancellationOptions.map((c) => (
                            <option key={c} value={c} className="bg-[#0c0f17] text-white">
                              {c.toUpperCase()}
                            </option>
                          ))}
                        </select>
                        <ChevronDown className="w-2.5 h-2.5 text-amber-400 absolute right-0 pointer-events-none" />
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Barrier Input (Conditional for Higher/Lower & Touch/No Touch) */}
            {['HIGHER', 'LOWER', 'TOUCH', 'NOTOUCH', 'ONETOUCH'].includes(tradeType) && (
              <div className={`col-span-2 bg-white/[0.02] hover:bg-white/[0.04] ${compact ? 'rounded-xl p-1.5' : 'rounded-2xl p-3'} border border-white/5 flex flex-col justify-between transition-colors`}>
                <div className="flex justify-between items-center mb-0.5">
                  <span className={`text-[8.5px] ${compact ? 'text-[7.5px]' : ''} font-black text-gray-500 uppercase tracking-widest`}>
                    Barrier {barrier.match(/^[+-]/) ? 'Offset' : 'Level'}
                  </span>
                  <span className="text-[8.5px] font-mono font-bold text-gray-400 bg-white/5 px-1.5 py-0.5 rounded border border-white/5 tabular-nums">
                    Spot: {lastPrice.toFixed(4)}
                  </span>
                </div>
                <div className="relative flex items-center">
                  <input 
                    type="text" 
                    value={barrier} 
                    onChange={(e) => onBarrierChange(e.target.value)}
                    className={`w-full bg-transparent ${compact ? 'text-xs' : 'text-sm'} font-mono font-extrabold text-white outline-none placeholder-gray-700 tabular-nums`} 
                    placeholder="+0.00 or 1234.56"
                  />
                  {/* Calculated Level Display */}
                  {barrier.match(/^[+-]/) && lastPrice > 0 && !isNaN(parseFloat(barrier)) && (
                    <div className="text-[8.5px] font-mono font-extrabold text-gray-400 ml-2 whitespace-nowrap bg-red-600/10 border border-red-500/10 px-1.5 py-0.5 rounded tabular-nums">
                      = {(lastPrice + parseFloat(barrier)).toFixed(4)}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Multiplier Summary Strip */}
          {isMultiplierMode && (
            <div className={`flex items-center justify-between gap-2 bg-white/[0.02] border border-white/5 ${compact ? 'rounded-xl px-2 py-1' : 'rounded-xl px-3 py-1.5'} text-[8.5px] font-mono`}>
              <div className="flex items-center gap-1 text-gray-400">
                <span className="uppercase font-sans font-bold text-gray-500">Commission:</span>
                <span className="text-white font-bold tabular-nums">
                  {multCommission !== null && Number.isFinite(multCommission) ? formatCurrency(multCommission) : '--'}
                </span>
              </div>
              <div className="flex items-center gap-1 text-gray-400">
                <span className="uppercase font-sans font-bold text-gray-500">Stop Out:</span>
                <span className="text-rose-400 font-bold tabular-nums">
                  {sampleMultProposal?.limit_order?.stop_out?.display_order_amount ||
                    (sampleMultProposal?.limit_order?.stop_out?.value ? `@ ${sampleMultProposal.limit_order.stop_out.value}` : '--')}
                </span>
              </div>
            </div>
          )}

          {/* Trade Buttons & Details Layout */}
          <div className={`flex ${compact ? 'gap-1.5 mb-1' : 'gap-4 mb-2'}`}>
            {/* UP / RISE / HIGHER / TOUCH Column */}
            <div className={`flex-1 flex flex-col ${compact ? 'gap-0.5' : 'gap-2'}`}>
              {isMultiplierMode ? (
                <div className="grid grid-cols-2 gap-0.5 px-0.5 text-[8.5px] font-bold text-gray-400">
                  <div className="flex flex-col text-left">
                    <span className={`${compact ? 'text-[6.5px]' : 'text-[7.5px]'} text-gray-500 uppercase tracking-widest font-black`}>
                      Total Cost
                    </span>
                    <span className={`${compact ? 'text-[9.5px]' : 'text-[11px]'} font-mono font-extrabold text-emerald-400 mt-0.5 tabular-nums`}>
                      {upData.proposal?.ask_price ? formatCurrency(parseFloat(upData.proposal.ask_price.toString())) : '--'}
                    </span>
                  </div>
                  <div className="flex flex-col text-right">
                    <span className={`${compact ? 'text-[6.5px]' : 'text-[7.5px]'} text-gray-500 uppercase tracking-widest font-black`}>
                      Stop Out
                    </span>
                    <span className={`${compact ? 'text-[9.5px]' : 'text-[10.5px]'} font-mono font-extrabold text-gray-300 mt-0.5 tabular-nums`}>
                      {upData.proposal?.limit_order?.stop_out?.value || '--'}
                    </span>
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-0.5 px-0.5 text-[8.5px] font-bold text-gray-400">
                  <div className="flex flex-col text-left">
                    <span className={`${compact ? 'text-[6.5px]' : 'text-[7.5px]'} text-gray-500 uppercase tracking-widest font-black`}>
                      {basis === 'stake' ? 'Est. Payout' : 'Est. Stake'}
                    </span>
                    <span className={`${compact ? 'text-[9.5px]' : 'text-[11px]'} font-mono font-extrabold text-emerald-400 mt-0.5 tabular-nums`}>
                      {basis === 'stake' 
                        ? (upData.proposal?.payout ? formatCurrency(parseFloat(upData.proposal.payout.toString())) : '--')
                        : (upData.proposal?.ask_price ? formatCurrency(parseFloat(upData.proposal.ask_price.toString())) : '--')}
                    </span>
                  </div>
                  <div className="flex flex-col text-right">
                    <span className={`${compact ? 'text-[6.5px]' : 'text-[7.5px]'} text-gray-500 uppercase tracking-widest font-black`}>Net Profit</span>
                    <span className={`${compact ? 'text-[9.5px]' : 'text-[11px]'} font-mono font-extrabold text-emerald-400 mt-0.5 tabular-nums`}>
                      {getProfitSummary(upData.proposal) 
                        ? `+${getProfitSummary(upData.proposal)?.amount} (${getProfitSummary(upData.proposal)?.percentage})` 
                        : '--'}
                    </span>
                  </div>
                </div>
              )}
              
              <button 
                disabled={!isCurrentTradeSupported || !upData.proposal || !upSynced || buyingTypes.has(upData.type)}
                onClick={() => handleTrade(upData.type)} 
                title={upData.title}
                aria-label={upData.title}
                className={`${compact ? 'h-10 rounded-xl' : 'h-14 rounded-2xl'} bg-emerald-500 hover:bg-emerald-400 active:scale-[0.98] transition-all flex items-center justify-center px-2 shadow-lg shadow-emerald-500/10 disabled:opacity-50 border border-white/5 relative overflow-hidden group green-glow cursor-pointer`}
              >
                <div className="flex items-center gap-1.5">
                  {buyingTypes.has(upData.type) || (isMultiplierMode && Boolean(upData.proposal) && !upSynced) ? (
                    <Loader2 className={`${compact ? 'w-3.5 h-3.5' : 'w-5 h-5'} text-white animate-spin`} />
                  ) : (
                    <TrendingUp className={`${compact ? 'w-3.5 h-3.5' : 'w-5 h-5'} text-white stroke-[3px]`} />
                  )}
                  <span className={`${compact ? 'text-xs' : 'text-sm'} font-extrabold text-white tracking-widest uppercase truncate`}>
                    {upData.label}
                  </span>
                </div>
              </button>
            </div>

            {/* DOWN / FALL / LOWER / NO TOUCH Column */}
            <div className={`flex-1 flex flex-col ${compact ? 'gap-0.5' : 'gap-2'}`}>
              {isMultiplierMode ? (
                <div className="grid grid-cols-2 gap-0.5 px-0.5 text-[8.5px] font-bold text-gray-400">
                  <div className="flex flex-col text-left">
                    <span className={`${compact ? 'text-[6.5px]' : 'text-[7.5px]'} text-gray-500 uppercase tracking-widest font-black`}>
                      Total Cost
                    </span>
                    <span className={`${compact ? 'text-[9.5px]' : 'text-[11px]'} font-mono font-extrabold text-rose-400 mt-0.5 tabular-nums`}>
                      {downData.proposal?.ask_price ? formatCurrency(parseFloat(downData.proposal.ask_price.toString())) : '--'}
                    </span>
                  </div>
                  <div className="flex flex-col text-right">
                    <span className={`${compact ? 'text-[6.5px]' : 'text-[7.5px]'} text-gray-500 uppercase tracking-widest font-black`}>
                      Stop Out
                    </span>
                    <span className={`${compact ? 'text-[9.5px]' : 'text-[10.5px]'} font-mono font-extrabold text-gray-300 mt-0.5 tabular-nums`}>
                      {downData.proposal?.limit_order?.stop_out?.value || '--'}
                    </span>
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-0.5 px-0.5 text-[8.5px] font-bold text-gray-400">
                  <div className="flex flex-col text-left">
                    <span className={`${compact ? 'text-[6.5px]' : 'text-[7.5px]'} text-gray-500 uppercase tracking-widest font-black`}>
                      {basis === 'stake' ? 'Est. Payout' : 'Est. Stake'}
                    </span>
                    <span className={`${compact ? 'text-[9.5px]' : 'text-[11px]'} font-mono font-extrabold text-rose-400 mt-0.5 tabular-nums`}>
                      {basis === 'stake' 
                        ? (downData.proposal?.payout ? formatCurrency(parseFloat(downData.proposal.payout.toString())) : '--')
                        : (downData.proposal?.ask_price ? formatCurrency(parseFloat(downData.proposal.ask_price.toString())) : '--')}
                    </span>
                  </div>
                  <div className="flex flex-col text-right">
                    <span className={`${compact ? 'text-[6.5px]' : 'text-[7.5px]'} text-gray-500 uppercase tracking-widest font-black`}>Net Profit</span>
                    <span className={`${compact ? 'text-[9.5px]' : 'text-[11px]'} font-mono font-extrabold text-rose-400 mt-0.5 tabular-nums`}>
                      {getProfitSummary(downData.proposal) 
                        ? `+${getProfitSummary(downData.proposal)?.amount} (${getProfitSummary(downData.proposal)?.percentage})` 
                        : '--'}
                    </span>
                  </div>
                </div>
              )}

              <button 
                disabled={!isCurrentTradeSupported || !downData.proposal || !downSynced || buyingTypes.has(downData.type)}
                onClick={() => handleTrade(downData.type)} 
                title={downData.title}
                aria-label={downData.title}
                className={`${compact ? 'h-10 rounded-xl' : 'h-14 rounded-2xl'} bg-rose-600 hover:bg-rose-500 active:scale-[0.98] transition-all flex items-center justify-center px-2 shadow-lg shadow-rose-600/10 disabled:opacity-50 border border-white/5 relative overflow-hidden group red-glow cursor-pointer`}
              >
                <div className="flex items-center gap-1.5">
                  {buyingTypes.has(downData.type) || (isMultiplierMode && Boolean(downData.proposal) && !downSynced) ? (
                    <Loader2 className={`${compact ? 'w-3.5 h-3.5' : 'w-5 h-5'} text-white animate-spin`} />
                  ) : (
                    <TrendingDown className={`${compact ? 'w-3.5 h-3.5' : 'w-5 h-5'} text-white stroke-[3px]`} />
                  )}
                  <span className={`${compact ? 'text-xs' : 'text-sm'} font-extrabold text-white tracking-widest uppercase truncate`}>
                    {downData.label}
                  </span>
                </div>
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
};

export default React.memo(TradeForm);
