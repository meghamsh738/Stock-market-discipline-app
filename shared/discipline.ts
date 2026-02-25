export type TrendDirection = 'up' | 'down' | 'mixed'

export interface PricePoint {
  date: string
  close: number
}

export interface AlertThresholdConfig {
  suddenDrop: {
    day: number
    week: number
    month: number
  }
  sustainedRise: {
    day: number
    week: number
    month: number
  }
  sustainedDrop: {
    day: number
    week: number
    month: number
  }
  streak: {
    upDays: number
    downDays: number
  }
}

export type EarningsSession =
  | 'pre-market'
  | 'after-hours'
  | 'during-market'
  | 'time-not-specified'

export type EarningsDataSource = 'nasdaq' | 'finnhub' | 'polygon' | 'mixed' | 'none'

export interface SymbolEarningsContext {
  nextEarningsDate: string | null
  nextEarningsSession: EarningsSession | null
  earningsVolatility4qPct: number | null
  earningsVolatilitySampleSize: number
  earningsDataSource: EarningsDataSource
}

export interface SymbolMetrics {
  symbol: string
  latestDate: string
  nextEarningsDate: string | null
  nextEarningsSession: EarningsSession | null
  earningsVolatility4qPct: number | null
  earningsVolatilitySampleSize: number
  earningsDataSource: EarningsDataSource
  latestClose: number | null
  pct1d: number | null
  pct1w: number | null
  pct1m: number | null
  streakUpDays: number
  streakDownDays: number
  drawdownFrom30dHigh: number | null
  trend: TrendDirection
  availablePoints: number
  sma20: number | null
  sma50: number | null
  rsi14: number | null
  macd: number | null
  macdSignal: number | null
  macdHistogram: number | null
  distanceFromSma20Pct: number | null
  distanceFromSma50Pct: number | null
}

export type AlertWindow = '1D' | '1W' | '1M' | 'STREAK' | 'EARNINGS'
export type AlertDirection = 'up' | 'down'
export type AlertSeverity = 'info' | 'warning' | 'critical'

export interface StockAlert {
  id: string
  symbol: string
  window: AlertWindow
  direction: AlertDirection
  severity: AlertSeverity
  value: number
  threshold: number
  message: string
}

export interface PortfolioEntry {
  symbol: string
  shares: number
  entryPrice: number
}

export interface PortfolioSnapshot {
  symbol: string
  shares: number
  entryPrice: number
  marketPrice: number | null
  costBasis: number
  marketValue: number | null
  unrealizedPnl: number | null
  returnPct: number | null
}

export interface PortfolioSummary {
  totalCostBasis: number
  totalMarketValue: number | null
  totalUnrealizedPnl: number | null
  totalReturnPct: number | null
}

export const roundTo = (value: number, digits = 2): number => {
  const factor = 10 ** digits
  return Math.round(value * factor) / factor
}

export const percentChange = (current: number, baseline: number): number => {
  if (!Number.isFinite(current) || !Number.isFinite(baseline) || baseline === 0) {
    return 0
  }
  return roundTo(((current - baseline) / baseline) * 100)
}

const latestValidPoint = (points: PricePoint[]): PricePoint | null => {
  if (points.length === 0) {
    return null
  }
  return points[points.length - 1]
}

const compareDaysAgo = (points: PricePoint[], daysAgo: number): PricePoint | null => {
  if (points.length === 0) {
    return null
  }
  const index = Math.max(0, points.length - 1 - daysAgo)
  return points[index] ?? null
}

const computeUpStreak = (points: PricePoint[]): number => {
  let streak = 0
  for (let index = points.length - 1; index > 0; index -= 1) {
    if (points[index].close > points[index - 1].close) {
      streak += 1
      continue
    }
    break
  }
  return streak
}

const computeDownStreak = (points: PricePoint[]): number => {
  let streak = 0
  for (let index = points.length - 1; index > 0; index -= 1) {
    if (points[index].close < points[index - 1].close) {
      streak += 1
      continue
    }
    break
  }
  return streak
}

const determineTrend = (
  pct1w: number | null,
  pct1m: number | null,
  distanceFromSma20Pct: number | null,
): TrendDirection => {
  if (pct1w === null || pct1m === null) {
    return 'mixed'
  }

  const aboveShortMean = distanceFromSma20Pct === null ? true : distanceFromSma20Pct >= 0

  if (pct1w >= 0 && pct1m >= 0 && aboveShortMean) {
    return 'up'
  }

  if (pct1w <= 0 && pct1m <= 0 && !aboveShortMean) {
    return 'down'
  }

  return 'mixed'
}

const computeSma = (values: number[], period: number): number | null => {
  if (values.length < period) {
    return null
  }

  const slice = values.slice(-period)
  const average = slice.reduce((sum, value) => sum + value, 0) / period
  return roundTo(average, 4)
}

const computeRsi = (values: number[], period: number): number | null => {
  if (values.length <= period) {
    return null
  }

  let gains = 0
  let losses = 0

  for (let index = values.length - period; index < values.length; index += 1) {
    const change = values[index] - values[index - 1]
    if (change > 0) {
      gains += change
    } else {
      losses += Math.abs(change)
    }
  }

  const averageGain = gains / period
  const averageLoss = losses / period

  if (averageLoss === 0) {
    return 100
  }

  const relativeStrength = averageGain / averageLoss
  const rsi = 100 - 100 / (1 + relativeStrength)
  return roundTo(rsi)
}

const computeEmaSeries = (values: number[], period: number): Array<number | null> => {
  const series = Array<number | null>(values.length).fill(null)

  if (values.length < period) {
    return series
  }

  let runningAverage = values.slice(0, period).reduce((sum, value) => sum + value, 0) / period
  series[period - 1] = runningAverage

  const multiplier = 2 / (period + 1)

  for (let index = period; index < values.length; index += 1) {
    runningAverage = values[index] * multiplier + runningAverage * (1 - multiplier)
    series[index] = runningAverage
  }

  return series
}

const computeMacd = (
  values: number[],
): {
  macd: number | null
  signal: number | null
  histogram: number | null
} => {
  if (values.length < 26) {
    return {
      macd: null,
      signal: null,
      histogram: null,
    }
  }

  const ema12 = computeEmaSeries(values, 12)
  const ema26 = computeEmaSeries(values, 26)

  const macdSeries = ema12.map((fast, index) => {
    const slow = ema26[index]
    if (fast === null || slow === null) {
      return null
    }
    return fast - slow
  })

  const compactMacd = macdSeries.filter((value): value is number => value !== null)
  const compactSignal = computeEmaSeries(compactMacd, 9)

  let signalCursor = 0
  const signalSeries = macdSeries.map((value) => {
    if (value === null) {
      return null
    }
    const signal = compactSignal[signalCursor] ?? null
    signalCursor += 1
    return signal
  })

  const latestMacd = macdSeries[macdSeries.length - 1]
  const latestSignal = signalSeries[signalSeries.length - 1]

  if (latestMacd === null || latestSignal === null) {
    return {
      macd: latestMacd === null ? null : roundTo(latestMacd),
      signal: latestSignal === null ? null : roundTo(latestSignal),
      histogram: null,
    }
  }

  return {
    macd: roundTo(latestMacd),
    signal: roundTo(latestSignal),
    histogram: roundTo(latestMacd - latestSignal),
  }
}

export const buildSymbolMetrics = (
  symbol: string,
  points: PricePoint[],
  earningsContext?: Partial<SymbolEarningsContext>,
): SymbolMetrics => {
  const latest = latestValidPoint(points)
  const oneDayAgo = compareDaysAgo(points, 1)
  const oneWeekAgo = compareDaysAgo(points, 5)
  const oneMonthAgo = compareDaysAgo(points, 21)

  const pct1d = latest && oneDayAgo ? percentChange(latest.close, oneDayAgo.close) : null
  const pct1w = latest && oneWeekAgo ? percentChange(latest.close, oneWeekAgo.close) : null
  const pct1m = latest && oneMonthAgo ? percentChange(latest.close, oneMonthAgo.close) : null

  const recentSlice = points.slice(-30)
  const highestRecent =
    recentSlice.length > 0 ? Math.max(...recentSlice.map((point) => point.close)) : null

  const drawdownFrom30dHigh =
    latest && highestRecent !== null ? percentChange(latest.close, highestRecent) : null

  const closes = points.map((point) => point.close)
  const sma20Raw = computeSma(closes, 20)
  const sma50Raw = computeSma(closes, 50)
  const rsi14 = computeRsi(closes, 14)
  const macd = computeMacd(closes)

  const sma20 = sma20Raw === null ? null : roundTo(sma20Raw)
  const sma50 = sma50Raw === null ? null : roundTo(sma50Raw)

  const distanceFromSma20Pct =
    latest && sma20Raw !== null ? percentChange(latest.close, sma20Raw) : null
  const distanceFromSma50Pct =
    latest && sma50Raw !== null ? percentChange(latest.close, sma50Raw) : null

  return {
    symbol,
    latestDate: latest?.date ?? 'n/a',
    nextEarningsDate: earningsContext?.nextEarningsDate ?? null,
    nextEarningsSession: earningsContext?.nextEarningsSession ?? null,
    earningsVolatility4qPct: earningsContext?.earningsVolatility4qPct ?? null,
    earningsVolatilitySampleSize: earningsContext?.earningsVolatilitySampleSize ?? 0,
    earningsDataSource: earningsContext?.earningsDataSource ?? 'none',
    latestClose: latest?.close ?? null,
    pct1d,
    pct1w,
    pct1m,
    streakUpDays: computeUpStreak(points),
    streakDownDays: computeDownStreak(points),
    drawdownFrom30dHigh,
    trend: determineTrend(pct1w, pct1m, distanceFromSma20Pct),
    availablePoints: points.length,
    sma20,
    sma50,
    rsi14,
    macd: macd.macd,
    macdSignal: macd.signal,
    macdHistogram: macd.histogram,
    distanceFromSma20Pct,
    distanceFromSma50Pct,
  }
}

const buildAlert = (
  symbol: string,
  window: AlertWindow,
  direction: AlertDirection,
  severity: AlertSeverity,
  value: number,
  threshold: number,
  message: string,
): StockAlert => ({
  id: `${symbol}-${window}-${direction}-${severity}-${Math.abs(value).toFixed(2)}`,
  symbol,
  window,
  direction,
  severity,
  value: roundTo(value),
  threshold: roundTo(threshold),
  message,
})

export const evaluateAlerts = (
  metrics: SymbolMetrics,
  thresholds: AlertThresholdConfig,
): StockAlert[] => {
  const alerts: StockAlert[] = []

  if (metrics.pct1d !== null) {
    if (metrics.pct1d <= -Math.abs(thresholds.suddenDrop.day)) {
      alerts.push(
        buildAlert(
          metrics.symbol,
          '1D',
          'down',
          'critical',
          metrics.pct1d,
          -Math.abs(thresholds.suddenDrop.day),
          `${metrics.symbol} dropped sharply in 1D.`,
        ),
      )
    }

    if (metrics.pct1d >= Math.abs(thresholds.sustainedRise.day)) {
      alerts.push(
        buildAlert(
          metrics.symbol,
          '1D',
          'up',
          'info',
          metrics.pct1d,
          Math.abs(thresholds.sustainedRise.day),
          `${metrics.symbol} is extending a short-term rise.`,
        ),
      )
    }
  }

  if (metrics.pct1w !== null) {
    if (metrics.pct1w <= -Math.abs(thresholds.suddenDrop.week)) {
      alerts.push(
        buildAlert(
          metrics.symbol,
          '1W',
          'down',
          'warning',
          metrics.pct1w,
          -Math.abs(thresholds.suddenDrop.week),
          `${metrics.symbol} is under notable weekly pressure.`,
        ),
      )
    }

    if (metrics.pct1w >= Math.abs(thresholds.sustainedRise.week)) {
      alerts.push(
        buildAlert(
          metrics.symbol,
          '1W',
          'up',
          'warning',
          metrics.pct1w,
          Math.abs(thresholds.sustainedRise.week),
          `${metrics.symbol} has been consistently strong this week.`,
        ),
      )
    }

    if (metrics.pct1w <= -Math.abs(thresholds.sustainedDrop.week)) {
      alerts.push(
        buildAlert(
          metrics.symbol,
          '1W',
          'down',
          'warning',
          metrics.pct1w,
          -Math.abs(thresholds.sustainedDrop.week),
          `${metrics.symbol} has a sustained weekly decline.`,
        ),
      )
    }
  }

  if (metrics.pct1m !== null) {
    if (metrics.pct1m <= -Math.abs(thresholds.suddenDrop.month)) {
      alerts.push(
        buildAlert(
          metrics.symbol,
          '1M',
          'down',
          'critical',
          metrics.pct1m,
          -Math.abs(thresholds.suddenDrop.month),
          `${metrics.symbol} is deeply discounted versus 1M performance.`,
        ),
      )
    }

    if (metrics.pct1m >= Math.abs(thresholds.sustainedRise.month)) {
      alerts.push(
        buildAlert(
          metrics.symbol,
          '1M',
          'up',
          'warning',
          metrics.pct1m,
          Math.abs(thresholds.sustainedRise.month),
          `${metrics.symbol} has rallied strongly across the month.`,
        ),
      )
    }

    if (metrics.pct1m <= -Math.abs(thresholds.sustainedDrop.month)) {
      alerts.push(
        buildAlert(
          metrics.symbol,
          '1M',
          'down',
          'critical',
          metrics.pct1m,
          -Math.abs(thresholds.sustainedDrop.month),
          `${metrics.symbol} has trended down for the month.`,
        ),
      )
    }
  }

  if (metrics.streakUpDays >= Math.abs(thresholds.streak.upDays)) {
    alerts.push(
      buildAlert(
        metrics.symbol,
        'STREAK',
        'up',
        'info',
        metrics.streakUpDays,
        Math.abs(thresholds.streak.upDays),
        `${metrics.symbol} has ${metrics.streakUpDays} up days in a row.`,
      ),
    )
  }

  if (metrics.streakDownDays >= Math.abs(thresholds.streak.downDays)) {
    alerts.push(
      buildAlert(
        metrics.symbol,
        'STREAK',
        'down',
        'warning',
        metrics.streakDownDays,
        Math.abs(thresholds.streak.downDays),
        `${metrics.symbol} has ${metrics.streakDownDays} down days in a row.`,
      ),
    )
  }

  return alerts
}

export const buildPortfolioSnapshots = (
  entries: PortfolioEntry[],
  metricsBySymbol: Map<string, SymbolMetrics>,
): PortfolioSnapshot[] => {
  return entries.map((entry) => {
    const symbolMetrics = metricsBySymbol.get(entry.symbol)
    const marketPrice = symbolMetrics?.latestClose ?? null
    const costBasis = roundTo(entry.shares * entry.entryPrice)

    if (marketPrice === null) {
      return {
        symbol: entry.symbol,
        shares: entry.shares,
        entryPrice: entry.entryPrice,
        marketPrice,
        costBasis,
        marketValue: null,
        unrealizedPnl: null,
        returnPct: null,
      }
    }

    const marketValue = roundTo(entry.shares * marketPrice)
    const unrealizedPnl = roundTo(marketValue - costBasis)
    const returnPct = costBasis > 0 ? roundTo((unrealizedPnl / costBasis) * 100) : 0

    return {
      symbol: entry.symbol,
      shares: entry.shares,
      entryPrice: entry.entryPrice,
      marketPrice,
      costBasis,
      marketValue,
      unrealizedPnl,
      returnPct,
    }
  })
}

export const summarizePortfolio = (snapshots: PortfolioSnapshot[]): PortfolioSummary => {
  const totals = snapshots.reduce(
    (accumulator, snapshot) => {
      accumulator.totalCostBasis += snapshot.costBasis
      if (snapshot.marketValue !== null) {
        accumulator.totalMarketValue += snapshot.marketValue
      } else {
        accumulator.hasMissingMarketData = true
      }
      return accumulator
    },
    {
      totalCostBasis: 0,
      totalMarketValue: 0,
      hasMissingMarketData: false,
    },
  )

  const totalCostBasis = roundTo(totals.totalCostBasis)

  if (totals.hasMissingMarketData) {
    return {
      totalCostBasis,
      totalMarketValue: null,
      totalUnrealizedPnl: null,
      totalReturnPct: null,
    }
  }

  const totalMarketValue = roundTo(totals.totalMarketValue)
  const totalUnrealizedPnl = roundTo(totalMarketValue - totalCostBasis)
  const totalReturnPct =
    totalCostBasis > 0 ? roundTo((totalUnrealizedPnl / totalCostBasis) * 100) : 0

  return {
    totalCostBasis,
    totalMarketValue,
    totalUnrealizedPnl,
    totalReturnPct,
  }
}
