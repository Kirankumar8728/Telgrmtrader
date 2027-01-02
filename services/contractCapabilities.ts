import {
  ContractDurationConstraint,
  DurationUnit,
  Market,
  SymbolContractCapabilities,
  TradeType,
  TradeTypeCapability,
} from '../types';

export type TradeTypeGroup = 'CALL' | 'HIGHER' | 'TOUCH' | 'MULTIPLIER';

const UNIT_ORDER: DurationUnit[] = ['t', 's', 'm', 'h', 'd'];

export const getTradeTypeGroup = (tradeType: TradeType | string): TradeTypeGroup => {
  const upper = String(tradeType || 'CALL').toUpperCase();
  if (upper === 'MULTIPLIER' || upper === 'MULTUP' || upper === 'MULTDOWN') return 'MULTIPLIER';
  if (upper === 'HIGHER' || upper === 'LOWER') return 'HIGHER';
  if (upper === 'TOUCH' || upper === 'ONETOUCH' || upper === 'NOTOUCH') return 'TOUCH';
  return 'CALL';
};

export const getTradeTypeDisplayName = (group: TradeTypeGroup): string => {
  if (group === 'MULTIPLIER') return 'Multiplier';
  if (group === 'HIGHER') return 'Higher/Lower';
  if (group === 'TOUCH') return 'Touch/No Touch';
  return 'Rise/Fall';
};

export const parseContractDuration = (
  raw?: string | null
): { unit: DurationUnit; value: number; seconds?: number; ticks?: number } | null => {
  if (!raw || typeof raw !== 'string') return null;
  const match = raw.trim().match(/^(\d+)\s*([tsmhd])$/i);
  if (!match) return null;
  const value = parseInt(match[1], 10);
  const unit = match[2].toLowerCase() as DurationUnit;
  if (!Number.isFinite(value) || value <= 0) return null;
  if (unit === 't') return { unit, value, ticks: value };
  const mult = unit === 's' ? 1 : unit === 'm' ? 60 : unit === 'h' ? 3600 : 86400;
  return { unit, value, seconds: value * mult };
};

const buildEmptyCapability = (): TradeTypeCapability => ({
  supported: false,
  allowedUnits: [],
  defaultDuration: 2,
  defaultUnit: 'm',
  ranges: [],
});

const buildMultiplierCapability = (available: any[]): TradeTypeCapability => {
  const matching = available.filter((item) => {
    const ct = String(item?.contract_type || '').toUpperCase();
    return ct === 'MULTUP' || ct === 'MULTDOWN';
  });

  if (matching.length === 0) {
    return buildEmptyCapability();
  }

  const hasUp = matching.some((i) => String(i?.contract_type || '').toUpperCase() === 'MULTUP');
  const hasDown = matching.some((i) => String(i?.contract_type || '').toUpperCase() === 'MULTDOWN');
  if (!hasUp || !hasDown) {
    return buildEmptyCapability();
  }

  const primaryItems = matching.filter(
    (item) => String(item?.contract_type || '').toUpperCase() === 'MULTUP'
  );

  const multSet = new Set<number>();
  const cancelList: string[] = [];
  let defaultStake: number | undefined;

  for (const item of primaryItems) {
    if (Array.isArray(item?.multiplier_range)) {
      for (const m of item.multiplier_range) {
        const n = Number(m);
        if (Number.isFinite(n) && n > 0) multSet.add(n);
      }
    }
    if (Array.isArray(item?.cancellation_range)) {
      for (const c of item.cancellation_range) {
        const s = String(c).trim();
        if (s && !cancelList.includes(s)) cancelList.push(s);
      }
    }
    if (defaultStake === undefined && item?.default_stake !== undefined) {
      const ds = Number(item.default_stake);
      if (Number.isFinite(ds) && ds > 0) defaultStake = ds;
    }
  }

  const multiplierRange = Array.from(multSet).sort((a, b) => a - b);

  return {
    supported: true,
    allowedUnits: [],
    defaultDuration: 0,
    defaultUnit: 'm',
    multiplierRange: multiplierRange.length > 0 ? multiplierRange : [40, 100, 200, 300, 500],
    cancellationRange: cancelList,
    defaultStake,
    ranges: [],
  };
};

const buildGroupCapability = (
  available: any[],
  primaryType: string,
  secondaryType: string
): TradeTypeCapability => {
  const matching = available.filter((item) => {
    const ct = String(item?.contract_type || '').toUpperCase();
    return ct === primaryType || ct === secondaryType;
  });

  if (matching.length === 0) {
    return buildEmptyCapability();
  }

  const hasPrimary = matching.some((i) => String(i?.contract_type || '').toUpperCase() === primaryType);
  const hasSecondary = matching.some((i) => String(i?.contract_type || '').toUpperCase() === secondaryType);
  if (!hasPrimary || !hasSecondary) {
    return buildEmptyCapability();
  }

  const primaryItems = matching.filter(
    (item) => String(item?.contract_type || '').toUpperCase() === primaryType
  );

  const unitSet = new Set<DurationUnit>();
  const ranges: ContractDurationConstraint[] = [];

  let minTicks: number | undefined;
  let maxTicks: number | undefined;
  let minIntradaySec: number | undefined;
  let maxIntradaySec: number | undefined;
  let minDailySec: number | undefined;
  let maxDailySec: number | undefined;
  let defaultIntradayBarrier: string | undefined;
  let defaultDailyBarrier: string | undefined;
  let defaultTickBarrier: string | undefined;

  for (const item of primaryItems) {
    const expiryType = String(item?.expiry_type || '').toLowerCase();
    const parsedMin = parseContractDuration(item?.min_contract_duration);
    const parsedMax = parseContractDuration(item?.max_contract_duration);

    const constraint: ContractDurationConstraint = {
      expiry_type: expiryType,
      min_contract_duration: String(item?.min_contract_duration || ''),
      max_contract_duration: String(item?.max_contract_duration || ''),
      barrier: item?.barrier ?? null,
    };

    if (expiryType === 'tick' || parsedMin?.unit === 't' || parsedMax?.unit === 't') {
      unitSet.add('t');
      const lo = parsedMin?.ticks ?? 1;
      const hi = parsedMax?.ticks ?? 10;
      constraint.min_ticks = lo;
      constraint.max_ticks = hi;
      minTicks = minTicks === undefined ? lo : Math.min(minTicks, lo);
      maxTicks = maxTicks === undefined ? hi : Math.max(maxTicks, hi);
      if (!defaultTickBarrier && item?.barrier) {
        defaultTickBarrier = String(item.barrier);
      }
    } else if (expiryType === 'daily') {
      unitSet.add('d');
      const lo = parsedMin?.seconds ?? 86400;
      const hi = parsedMax?.seconds ?? 365 * 86400;
      constraint.min_seconds = lo;
      constraint.max_seconds = hi;
      minDailySec = minDailySec === undefined ? lo : Math.min(minDailySec, lo);
      maxDailySec = maxDailySec === undefined ? hi : Math.max(maxDailySec, hi);
      if (!defaultDailyBarrier && item?.barrier) {
        defaultDailyBarrier = String(item.barrier);
      }
    } else if (expiryType === 'intraday') {
      const lo = parsedMin?.seconds ?? 15;
      const hi = parsedMax?.seconds ?? 86400;
      constraint.min_seconds = lo;
      constraint.max_seconds = hi;
      minIntradaySec = minIntradaySec === undefined ? lo : Math.min(minIntradaySec, lo);
      maxIntradaySec = maxIntradaySec === undefined ? hi : Math.max(maxIntradaySec, hi);
      if (lo < 60) unitSet.add('s');
      if (lo < 3600 && hi >= 60) unitSet.add('m');
      if (hi >= 3600) unitSet.add('h');
      if (!defaultIntradayBarrier && item?.barrier) {
        defaultIntradayBarrier = String(item.barrier);
      }
    }

    ranges.push(constraint);
  }

  const allowedUnits = UNIT_ORDER.filter((u) => unitSet.has(u));
  if (allowedUnits.length === 0) {
    return buildEmptyCapability();
  }

  let defaultUnit: DurationUnit = allowedUnits[0];
  let defaultDuration = 1;

  if (allowedUnits.includes('m') && minIntradaySec !== undefined) {
    defaultUnit = 'm';
    const minMinutes = Math.max(1, Math.ceil(minIntradaySec / 60));
    const maxMinutes = maxIntradaySec ? Math.max(minMinutes, Math.floor(maxIntradaySec / 60)) : 1440;
    defaultDuration = minMinutes <= 2 && maxMinutes >= 2 ? 2 : minMinutes;
  } else if (allowedUnits.includes('s') && minIntradaySec !== undefined) {
    defaultUnit = 's';
    defaultDuration = Math.max(15, minIntradaySec);
  } else if (allowedUnits.includes('h') && minIntradaySec !== undefined) {
    defaultUnit = 'h';
    defaultDuration = Math.max(1, Math.ceil(minIntradaySec / 3600));
  } else if (allowedUnits.includes('t')) {
    defaultUnit = 't';
    defaultDuration = Math.max(1, minTicks ?? 5);
  } else if (allowedUnits.includes('d')) {
    defaultUnit = 'd';
    defaultDuration = Math.max(1, Math.ceil((minDailySec ?? 86400) / 86400));
  }

  const nonTickMins = [minIntradaySec, minDailySec].filter((v): v is number => v !== undefined);
  const nonTickMaxs = [maxIntradaySec, maxDailySec].filter((v): v is number => v !== undefined);

  return {
    supported: true,
    allowedUnits,
    defaultDuration,
    defaultUnit,
    minTicks,
    maxTicks,
    minSeconds: nonTickMins.length > 0 ? Math.min(...nonTickMins) : undefined,
    maxSeconds: nonTickMaxs.length > 0 ? Math.max(...nonTickMaxs) : undefined,
    defaultIntradayBarrier,
    defaultDailyBarrier,
    defaultTickBarrier,
    ranges,
  };
};

export const parseContractsForResponse = (
  symbol: string,
  available: any[]
): SymbolContractCapabilities => {
  const safeList = Array.isArray(available) ? available : [];
  const supportedContractTypes = Array.from(
    new Set(
      safeList
        .map((item) => String(item?.contract_type || '').toUpperCase().trim())
        .filter(Boolean)
    )
  ).sort();

  const callCap = buildGroupCapability(safeList, 'CALL', 'PUT');
  const higherCap = buildGroupCapability(safeList, 'HIGHER', 'LOWER');
  const touchCap = buildGroupCapability(safeList, 'ONETOUCH', 'NOTOUCH');
  const multCap = buildMultiplierCapability(safeList);

  const supportedTradeTypes: TradeType[] = [];
  if (callCap.supported) supportedTradeTypes.push('CALL');
  if (higherCap.supported) supportedTradeTypes.push('HIGHER');
  if (touchCap.supported) supportedTradeTypes.push('TOUCH');
  if (multCap.supported) supportedTradeTypes.push('MULTIPLIER');

  return {
    symbol,
    supportedContractTypes,
    supportedTradeTypes,
    byTradeType: {
      CALL: callCap,
      HIGHER: higherCap,
      TOUCH: touchCap,
      MULTIPLIER: multCap,
    },
    fetchedAt: Date.now(),
  };
};

/**
 * Determines whether a market supports a trade type filter (Rise/Fall, Higher/Lower, Touch/No Touch, Multiplier).
 * Uses live `contracts_for` data when cached and falls back to verified Deriv API submarket rules immediately.
 */
export const isMarketSupportedForTradeType = (
  market: Market,
  group: TradeTypeGroup,
  contractsForBySymbol?: Record<string, SymbolContractCapabilities>
): boolean => {
  const sym = String(market?.underlying_symbol || '').trim();
  const cached = sym ? contractsForBySymbol?.[sym] : undefined;
  if (cached) {
    return Boolean(cached.byTradeType[group]?.supported);
  }

  const symUpper = sym.toUpperCase();
  const submarket = String(market?.submarket || '').toLowerCase();
  const mkt = String(market?.market || '').toLowerCase();

  if (group === 'CALL') {
    if (mkt === 'cryptocurrency' || symUpper.startsWith('CRY')) return false;
    if (symUpper.startsWith('RB')) return false;
    if (submarket === 'crash_index') {
      // Lower Boom/Crash (99, 100, 150N, 200, CRASH600) support CALL/PUT; 50, 300N, 500, 900, 1000 & BOOM600 do not
      return /^(BOOM|CRASH)(99|100|150N|200)$/.test(symUpper) || symUpper === 'CRASH600';
    }
    return true;
  }

  if (group === 'HIGHER' || group === 'TOUCH') {
    if (symUpper.startsWith('RB')) return false;
    if (
      submarket === 'random_index' ||
      submarket === 'random_daily' ||
      submarket === 'major_pairs' ||
      submarket === 'metals' ||
      mkt === 'indices'
    ) {
      return true;
    }
    return false;
  }

  if (group === 'MULTIPLIER') {
    if (mkt === 'cryptocurrency' || symUpper.startsWith('CRY')) return true;
    if (submarket === 'crash_index') {
      return !/^(BOOM|CRASH)(99|100|200)$/.test(symUpper);
    }
    if (
      submarket === 'random_index' ||
      submarket === 'jump_index' ||
      submarket === 'step_index' ||
      submarket === 'forex_basket' ||
      submarket === 'commodity_basket' ||
      submarket === 'major_pairs' ||
      submarket === 'metals'
    ) {
      return true;
    }
    return false;
  }

  return true;
};

export const clampDurationForCapability = (
  cap: TradeTypeCapability,
  duration: number,
  unit: DurationUnit
): { unit: DurationUnit; duration: number; adjusted: boolean } => {
  if (!cap.supported || cap.allowedUnits.length === 0) {
    return { unit, duration, adjusted: false };
  }

  const targetUnit = unit;
  let adjusted = false;

  if (!cap.allowedUnits.includes(unit)) {
    return {
      unit: cap.defaultUnit,
      duration: cap.defaultDuration,
      adjusted: true,
    };
  }

  const safeDur = Math.max(1, Math.floor(Number(duration) || 1));

  if (targetUnit === 't') {
    const lo = cap.minTicks ?? 1;
    const hi = cap.maxTicks ?? 10;
    const clamped = Math.max(lo, Math.min(hi, safeDur));
    return {
      unit: targetUnit,
      duration: clamped,
      adjusted: clamped !== duration,
    };
  }

  if (targetUnit === 'd') {
    const dailyRange = cap.ranges.find((r) => r.expiry_type === 'daily');
    const loDays = dailyRange?.min_seconds ? Math.max(1, Math.ceil(dailyRange.min_seconds / 86400)) : 1;
    const hiDays = dailyRange?.max_seconds ? Math.max(loDays, Math.floor(dailyRange.max_seconds / 86400)) : 365;
    const clamped = Math.max(loDays, Math.min(hiDays, safeDur));
    return {
      unit: targetUnit,
      duration: clamped,
      adjusted: clamped !== duration,
    };
  }

  const intradayRange = cap.ranges.find((r) => r.expiry_type === 'intraday');
  if (!intradayRange) {
    return { unit: cap.defaultUnit, duration: cap.defaultDuration, adjusted: true };
  }

  const unitMult = targetUnit === 's' ? 1 : targetUnit === 'm' ? 60 : 3600;
  const loSec = intradayRange.min_seconds ?? 15;
  const hiSec = intradayRange.max_seconds ?? 86400;
  const minVal = Math.max(1, Math.ceil(loSec / unitMult));
  const maxVal = Math.max(minVal, Math.floor(hiSec / unitMult));
  const clamped = Math.max(minVal, Math.min(maxVal, safeDur));
  if (clamped !== duration) adjusted = true;

  return { unit: targetUnit, duration: clamped, adjusted };
};

export const formatCapabilityConstraintHint = (
  cap: TradeTypeCapability | undefined,
  unit: DurationUnit
): string | null => {
  if (!cap || !cap.supported || cap.allowedUnits.length === 0) return null;
  if (unit === 't') {
    if (cap.minTicks !== undefined && cap.maxTicks !== undefined) {
      return `${cap.minTicks}–${cap.maxTicks} ticks`;
    }
    return null;
  }
  if (unit === 'd') {
    const dailyRange = cap.ranges.find((r) => r.expiry_type === 'daily');
    if (dailyRange) {
      return `${dailyRange.min_contract_duration}–${dailyRange.max_contract_duration}`;
    }
    return null;
  }
  const intradayRange = cap.ranges.find((r) => r.expiry_type === 'intraday');
  if (intradayRange) {
    return `${intradayRange.min_contract_duration}–${intradayRange.max_contract_duration}`;
  }
  return null;
};

export const formatUnsupportedContractFamilies = (contractTypes: string[]): string => {
  const families = new Set<string>();
  for (const raw of contractTypes) {
    const ct = raw.toUpperCase();
    if (ct === 'MULTUP' || ct === 'MULTDOWN') families.add('Multipliers');
    else if (ct === 'ACCU') families.add('Accumulators');
    else if (ct.startsWith('VANILLA')) families.add('Vanilla Options');
    else if (ct.startsWith('TURBOS')) families.add('Turbos');
    else if (ct.startsWith('DIGIT')) families.add('Digits');
    else if (ct.startsWith('ASIAN')) families.add('Asians');
  }
  return families.size > 0 ? Array.from(families).join(', ') : 'other Deriv contract types';
};
