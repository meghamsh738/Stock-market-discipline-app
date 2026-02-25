export type EarningsSession =
  | 'pre-market'
  | 'after-hours'
  | 'during-market'
  | 'time-not-specified'

export type EarningsDataSource = 'nasdaq' | 'finnhub' | 'polygon' | 'mixed' | 'none'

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
  trend: 'up' | 'down' | 'mixed'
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

export interface StockAlert {
  id: string
  symbol: string
  window: '1D' | '1W' | '1M' | 'STREAK' | 'EARNINGS'
  direction: 'up' | 'down'
  severity: 'info' | 'warning' | 'critical'
  value: number
  threshold: number
  message: string
}

export interface NewsItem {
  symbol: string
  title: string
  source: string
  publishedAt: string
  link: string
}

export interface PortfolioEntry {
  symbol: string
  shares: number
  entryPrice: number
}

export interface PortfolioPosition {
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

export interface DailySummary {
  generatedAt: string
  symbolsTracked: number
  alertsCount: number
  topAlerts: StockAlert[]
  topMovers: Array<{ symbol: string; pct1d: number }>
  portfolioSummary: PortfolioSummary
}

export interface RefreshResult {
  generatedAt: string
  metrics: SymbolMetrics[]
  alerts: StockAlert[]
  news: NewsItem[]
  portfolio: {
    positions: PortfolioPosition[]
    summary: PortfolioSummary
  }
  summary: DailySummary
}

export interface CodexRecommendation {
  generatedAt: string
  highPriorityActions: Array<{
    symbol: string
    action: string
    rationale: string
    confidence: 'low' | 'medium' | 'high'
  }>
  profitTakingCandidates: Array<{
    symbol: string
    reason: string
    suggestedDiscipline: string
  }>
  dipEntryCandidates: Array<{
    symbol: string
    reason: string
    invalidator: string
  }>
  riskFlags: Array<{
    symbol: string
    risk: string
    severity: 'low' | 'medium' | 'high'
  }>
  macroView: string
  disciplineChecklist: string[]
  disclaimer: string
}

export interface SchedulerConfig {
  enabled: boolean
  cron: string
  timezone: string
  runCodexAfterRefresh: boolean
  searchEnabled: boolean
}

export interface SchedulerState {
  config: SchedulerConfig
  isRunning: boolean
  lastRunAt: string | null
  lastSuccessAt: string | null
  lastError: string | null
}

export interface StatusResponse {
  ok: boolean
  summary: DailySummary | null
  latestRefresh: RefreshResult | null
}

export interface ConfigResponse {
  ok: boolean
  watchlist: {
    symbols: string[]
  }
  portfolio: PortfolioEntry[]
  scheduler: SchedulerState
}

export interface RefreshResponse {
  ok: boolean
  refreshResult: RefreshResult
}

export interface AskCodexResponse {
  ok: boolean
  refreshResult: RefreshResult | null
  codexResult: {
    recommendation: CodexRecommendation
    raw: string
    source: 'schema' | 'stdout' | 'fallback'
    warnings: string[]
  }
}

export interface WatchlistUpdateResponse {
  ok: boolean
  watchlist: {
    symbols: string[]
  }
}

export interface PortfolioUpdateResponse {
  ok: boolean
  portfolio: PortfolioEntry[]
}

export interface SchedulerResponse {
  ok: boolean
  scheduler: SchedulerState
}
