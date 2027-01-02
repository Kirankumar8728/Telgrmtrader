import React, { useState, useEffect, useRef } from 'react';
import { TradeType, Proposal, SymbolContractCapabilities, DurationUnit } from '../types';
import { TrendingUp, TrendingDown, Target, ChevronDown, Loader2, Lock, AlertCircle } from 'lucide-react';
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
  contractCapabilities,
  assetSupportNotice,
  onOpenMarketSelector,
}) => {
  const [internalStake, setInternalStake] = useState(10);
  const [internalBasis, setInternalBasis] = useState<'stake' | 'payout'>('stake');
  const [internalDuration, setInternalDuration] = useState(2);
  const [internalDurationUnit, setInternalDurationUnit] = useState<'t' | 's' | 'm' | 'h' | 'd'>('m');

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
  const activeCapability = contractCapabilities?.byTradeType[activeGroup];
  const isCurrentTradeSupported = !contractCapabilities || Boolean(activeCapability?.supported);
  const hasAnySupportedOption = !contractCapabilities || contractCapabilities.supportedTradeTypes.length > 0;
  const durationHint = formatCapabilityConstraintHint(activeCapability, durationUnit as DurationUnit);
  const prevSymbolRef = useRef(underlying_symbol);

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

    if (!isConnected || !(stake > 0) || !(duration >= 1) || !isCurrentTradeSupported) return;
    
    const getTypes = () => {
      if (tradeType === 'CALL') return ['CALL', 'PUT'];
      if (tradeType === 'HIGHER') return ['HIGHER', 'LOWER'];
      if (tradeType === 'TOUCH') return ['ONETOUCH', 'NOTOUCH'];
      return [tradeType];
    };

    const fetchProposals = () => {
      const types = getTypes();
      types.forEach(type => {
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
      });
    };

    // If it's a trigger from a trade, do it faster
    const isManualTrigger = proposalTrigger > 0;
    const delay = isManualTrigger ? 50 : 180;

    const timer = setTimeout(fetchProposals, delay);
    return () => clearTimeout(timer);
  }, [underlying_symbol, tradeType, stake, basis, duration, durationUnit, barrier, currency, proposalTrigger, isConnected, isAuthenticated, isCurrentTradeSupported]);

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
      if (askPrice === 0) return null;
      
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

  const calculatePayout = (proposal: Proposal | undefined) => {
    if (!proposal || !proposal.payout || !proposal.ask_price) return '--';
    try {
      const payout = parseFloat(proposal.payout.toString());
      const askPrice = parseFloat(proposal.ask_price.toString());
      if (askPrice === 0) return '--';
      
      const netProfit = payout - askPrice;
      const percentage = ((netProfit / askPrice) * 100).toFixed(2);
      
      return `${formatCurrency(netProfit)} (+${percentage}%)`;
    } catch (e) {
      return '--';
    }
  };

  const getReturnPercentage = (proposal: Proposal | undefined) => {
    if (!proposal || !proposal.payout || !proposal.ask_price) return null;
    try {
      const payout = parseFloat(proposal.payout.toString());
      const askPrice = parseFloat(proposal.ask_price.toString());
      if (askPrice === 0) return null;

      const netProfit = payout - askPrice;
      return ((netProfit / askPrice) * 100).toFixed(0);
    } catch (e) {
      return null;
    }
  };

  const getButtonData = (side: 'up' | 'down') => {
    if (tradeType === 'CALL') {
      const type = side === 'up' ? 'CALL' : 'PUT';
      return {
        type,
        label: side === 'up' ? 'Rise' : 'Fall',
        proposal: proposals[type]
      };
    }
    if (tradeType === 'HIGHER') {
      const type = side === 'up' ? 'HIGHER' : 'LOWER';
      return {
        type,
        label: side === 'up' ? 'Higher' : 'Lower',
        proposal: proposals[type]
      };
    }
    if (tradeType === 'TOUCH') {
      const type = side === 'up' ? 'ONETOUCH' : 'NOTOUCH';
      return {
        type,
        label: side === 'up' ? 'Touch' : 'No Touch',
        proposal: proposals[type]
      };
    }
    return { type: tradeType, label: tradeType, proposal: proposals[tradeType] };
  };

  const upData = getButtonData('up');
  const downData = getButtonData('down');

  const [previewType, setPreviewType] = useState<string>('');

  useEffect(() => {
    if (upData?.type) {
      setPreviewType(upData.type);
    }
  }, [tradeType, upData?.type]);

  return (
    <div className={`z-30 ${compact ? 'space-y-1.5 p-0' : 'space-y-5 p-2.5 bg-[#0c0f17] rounded-3xl border border-white/5 shadow-2xl'}`}>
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
              className={`flex items-center ${compact ? 'gap-1 px-2.5 py-1 text-[9px]' : 'gap-1.5 px-3.5 py-2.5 text-[10.5px]'} rounded-full font-black uppercase whitespace-nowrap transition-all border ${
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

      {/* Asset has NO Binary/Digital Options (e.g., Boom/Crash or Crypto Multipliers-only) */}
      {contractCapabilities && !hasAnySupportedOption ? (
        <div className={`rounded-2xl border border-amber-500/20 bg-amber-500/5 ${compact ? 'p-2.5 space-y-1.5' : 'p-4 space-y-2.5'} text-center`}>
          <div className="flex items-center justify-center gap-1.5 text-amber-300 font-black uppercase text-[10px] tracking-wider">
            <Lock className="w-3.5 h-3.5" />
            Options Unavailable On {underlying_symbol}
          </div>
          <p className={`${compact ? 'text-[10px]' : 'text-[11px]'} text-gray-400 leading-relaxed`}>
            Rise/Fall, Higher/Lower, and Touch/No Touch are not supported on <span className="text-white font-bold">{underlying_symbol}</span>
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
                  {basis === 'stake' ? `STAKE (${currency})` : `PAYOUT (${currency})`}
                </span>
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
                  const minAmount = Number(config.min) || 0.35;
                  const parsed = parseFloat(stakeInput);
                  const normalized = Number.isFinite(parsed) && parsed >= minAmount ? parsed : Math.max(minAmount, stake || minAmount);
                  setStake(normalized);
                  setStakeInput(String(normalized));
                }}
                placeholder={String(config.min)}
                className={`w-full bg-transparent ${compact ? 'text-xs' : 'text-sm'} font-mono font-extrabold text-white outline-none mt-0.5`} 
              />
            </div>

            {/* Duration Input */}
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
                  className={`w-full bg-transparent ${compact ? 'text-xs' : 'text-sm'} font-mono font-extrabold text-white outline-none mt-0.5`} 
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

            {/* Barrier Input (Conditional) */}
            {['HIGHER', 'LOWER', 'TOUCH', 'NOTOUCH', 'ONETOUCH'].includes(tradeType) && (
              <div className={`col-span-2 bg-white/[0.02] hover:bg-white/[0.04] ${compact ? 'rounded-xl p-1.5' : 'rounded-2xl p-3'} border border-white/5 flex flex-col justify-between transition-colors`}>
                <div className="flex justify-between items-center mb-0.5">
                  <span className={`text-[8.5px] ${compact ? 'text-[7.5px]' : ''} font-black text-gray-500 uppercase tracking-widest`}>
                    Barrier {barrier.match(/^[+-]/) ? 'Offset' : 'Level'}
                  </span>
                  <span className="text-[8.5px] font-mono font-bold text-gray-400 bg-white/5 px-1.5 py-0.5 rounded border border-white/5">
                    Spot: {lastPrice.toFixed(4)}
                  </span>
                </div>
                <div className="relative flex items-center">
                  <input 
                    type="text" 
                    value={barrier} 
                    onChange={(e) => onBarrierChange(e.target.value)}
                    className={`w-full bg-transparent ${compact ? 'text-xs' : 'text-sm'} font-mono font-extrabold text-white outline-none placeholder-gray-700`} 
                    placeholder="+0.00 or 1234.56"
                  />
                  {/* Calculated Level Display */}
                  {barrier.match(/^[+-]/) && lastPrice > 0 && !isNaN(parseFloat(barrier)) && (
                    <div className="text-[8.5px] font-mono font-extrabold text-gray-400 ml-2 whitespace-nowrap bg-red-600/10 border border-red-500/10 px-1.5 py-0.5 rounded">
                      = {(lastPrice + parseFloat(barrier)).toFixed(4)}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Trade Buttons & Details Layout */}
          <div className={`flex ${compact ? 'gap-1.5 mb-1' : 'gap-4 mb-2'}`}>
            {/* RISE (Call) Column */}
            <div className={`flex-1 flex flex-col ${compact ? 'gap-0.5' : 'gap-2.5'}`}>
              {/* Estimate Details */}
              <div className="grid grid-cols-2 gap-0.5 px-0.5 text-[8.5px] font-bold text-gray-400">
                <div className="flex flex-col text-left">
                  <span className={`${compact ? 'text-[6.5px]' : 'text-[7.5px]'} text-gray-500 uppercase tracking-widest font-black`}>
                    {basis === 'stake' ? 'Est. Payout' : 'Est. Stake'}
                  </span>
                  <span className={`${compact ? 'text-[9.5px]' : 'text-[11px]'} font-mono font-extrabold text-emerald-400 mt-0.5`}>
                    {basis === 'stake' 
                      ? (upData.proposal?.payout ? formatCurrency(parseFloat(upData.proposal.payout.toString())) : '--')
                      : (upData.proposal?.ask_price ? formatCurrency(parseFloat(upData.proposal.ask_price.toString())) : '--')}
                  </span>
                </div>
                <div className="flex flex-col text-right">
                  <span className={`${compact ? 'text-[6.5px]' : 'text-[7.5px]'} text-gray-500 uppercase tracking-widest font-black`}>Net Profit</span>
                  <span className={`${compact ? 'text-[9.5px]' : 'text-[11px]'} font-mono font-extrabold text-emerald-400 mt-0.5`}>
                    {getProfitSummary(upData.proposal) 
                      ? `+${getProfitSummary(upData.proposal)?.amount} (${getProfitSummary(upData.proposal)?.percentage})` 
                      : '--'}
                  </span>
                </div>
              </div>
              
              <button 
                disabled={!isCurrentTradeSupported || !upData.proposal || buyingTypes.has(upData.type)}
                onClick={() => handleTrade(upData.type)} 
                className={`${compact ? 'h-10 rounded-xl' : 'h-14 rounded-2xl'} bg-emerald-500 hover:bg-emerald-400 active:scale-[0.98] transition-all flex items-center justify-center px-2 shadow-lg shadow-emerald-500/10 disabled:opacity-50 border border-white/5 relative overflow-hidden group green-glow cursor-pointer`}
              >
                <div className="flex items-center gap-1.5">
                  {buyingTypes.has(upData.type) ? (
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

            {/* FALL (Put) Column */}
            <div className={`flex-1 flex flex-col ${compact ? 'gap-0.5' : 'gap-2.5'}`}>
              {/* Estimate Details */}
              <div className="grid grid-cols-2 gap-0.5 px-0.5 text-[8.5px] font-bold text-gray-400">
                <div className="flex flex-col text-left">
                  <span className={`${compact ? 'text-[6.5px]' : 'text-[7.5px]'} text-gray-500 uppercase tracking-widest font-black`}>
                    {basis === 'stake' ? 'Est. Payout' : 'Est. Stake'}
                  </span>
                  <span className={`${compact ? 'text-[9.5px]' : 'text-[11px]'} font-mono font-extrabold text-rose-400 mt-0.5`}>
                    {basis === 'stake' 
                      ? (downData.proposal?.payout ? formatCurrency(parseFloat(downData.proposal.payout.toString())) : '--')
                      : (downData.proposal?.ask_price ? formatCurrency(parseFloat(downData.proposal.ask_price.toString())) : '--')}
                  </span>
                </div>
                <div className="flex flex-col text-right">
                  <span className={`${compact ? 'text-[6.5px]' : 'text-[7.5px]'} text-gray-500 uppercase tracking-widest font-black`}>Net Profit</span>
                  <span className={`${compact ? 'text-[9.5px]' : 'text-[11px]'} font-mono font-extrabold text-rose-400 mt-0.5`}>
                    {getProfitSummary(downData.proposal) 
                      ? `+${getProfitSummary(downData.proposal)?.amount} (${getProfitSummary(downData.proposal)?.percentage})` 
                      : '--'}
                  </span>
                </div>
              </div>

              <button 
                disabled={!isCurrentTradeSupported || !downData.proposal || buyingTypes.has(downData.type)}
                onClick={() => handleTrade(downData.type)} 
                className={`${compact ? 'h-10 rounded-xl' : 'h-14 rounded-2xl'} bg-rose-600 hover:bg-rose-500 active:scale-[0.98] transition-all flex items-center justify-center px-2 shadow-lg shadow-rose-600/10 disabled:opacity-50 border border-white/5 relative overflow-hidden group red-glow cursor-pointer`}
              >
                <div className="flex items-center gap-1.5">
                  {buyingTypes.has(downData.type) ? (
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
