import { useCallback, useEffect, useMemo, useState } from 'react'

import {
  askCodex,
  fetchConfig,
  fetchStatus,
  refreshData,
  refreshEarningsData,
  runSchedulerNow,
  updatePortfolio,
  updateScheduler,
  updateWatchlist,
} from './api'
import type {
  AskCodexResponse,
  CodexRecommendation,
  EarningsSession,
  PortfolioEntry,
  RefreshResult,
  SchedulerConfig,
  SchedulerState,
  StatusResponse,
  StockAlert,
} from './types'

const formatCurrency = (value: number | null): string => {
  if (value === null) {
    return 'n/a'
  }
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 2,
  }).format(value)
}

const formatPercent = (value: number | null): string => {
  if (value === null) {
    return 'n/a'
  }
  return `${value >= 0 ? '+' : ''}${value.toFixed(2)}%`
}

const formatNumber = (value: number | null): string => {
  if (value === null) {
    return 'n/a'
  }
  return value.toFixed(2)
}

const formatAbsPercent = (value: number | null): string => {
  if (value === null) {
    return 'n/a'
  }
  return `${Math.abs(value).toFixed(2)}%`
}

const formatEarningsSession = (session: EarningsSession | null): string => {
  if (!session) {
    return 'n/a'
  }

  if (session === 'pre-market') {
    return 'Pre-market'
  }
  if (session === 'after-hours') {
    return 'After-hours'
  }
  if (session === 'during-market') {
    return 'During market'
  }
  return 'Time not specified'
}

const formatCalendarDate = (isoDate: string | null): string => {
  if (!isoDate) {
    return 'n/a'
  }

  const date = new Date(`${isoDate}T00:00:00Z`)
  if (Number.isNaN(date.getTime())) {
    return 'n/a'
  }

  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(date)
}

const daysUntilDate = (isoDate: string | null): number | null => {
  if (!isoDate) {
    return null
  }

  const target = new Date(`${isoDate}T00:00:00Z`)
  if (Number.isNaN(target.getTime())) {
    return null
  }

  const now = new Date()
  const startOfTodayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
  const dayMs = 24 * 60 * 60 * 1000
  return Math.round((target.getTime() - startOfTodayUtc) / dayMs)
}

const formattedTimestamp = (isoString: string | undefined | null): string => {
  if (!isoString) {
    return 'Never'
  }

  const date = new Date(isoString)
  if (Number.isNaN(date.getTime())) {
    return 'Unknown'
  }

  return date.toLocaleString()
}

const alertToneClass = (alert: StockAlert): string => {
  if (alert.severity === 'critical') {
    return 'border-l-[var(--danger)] bg-[#fff1ed]'
  }
  if (alert.severity === 'warning') {
    return 'border-l-[var(--warning)] bg-[#fff8e8]'
  }
  return 'border-l-[var(--accent)] bg-[#ecfbfb]'
}

const formatAlertValue = (alert: StockAlert): string => {
  if (alert.window !== 'EARNINGS') {
    return formatPercent(alert.value)
  }

  const daysUntil = Math.abs(Math.round(alert.value))
  if (daysUntil === 0) {
    return 'Today'
  }
  if (daysUntil === 1) {
    return '1 day'
  }
  return `${String(daysUntil)} days`
}

const percentToneClass = (value: number | null): string => {
  if (value === null) {
    return 'text-[var(--text-soft)]'
  }
  if (value > 0) {
    return 'text-[var(--success)]'
  }
  if (value < 0) {
    return 'text-[var(--danger)]'
  }
  return 'text-[var(--text-soft)]'
}

const removeAtIndex = <T,>(items: T[], index: number): T[] => {
  return items.filter((_, itemIndex) => itemIndex !== index)
}

interface EarningsCalendarItem {
  symbol: string
  nextEarningsDate: string
  daysUntil: number
  session: EarningsSession | null
  earningsVolatility4qPct: number | null
  earningsDataSource: string
  trend: 'up' | 'down' | 'mixed'
  pct1w: number | null
}

interface PreEarningsActionItem {
  symbol: string
  nextEarningsDate: string
  session: EarningsSession | null
  daysUntil: number
  exposurePct: number | null
  positionValue: number
  volatility4qPct: number | null
  riskLevel: 'high' | 'medium' | 'low'
  action: string
}

function App() {
  const [status, setStatus] = useState<StatusResponse | null>(null)
  const [recommendation, setRecommendation] = useState<CodexRecommendation | null>(null)
  const [codexSource, setCodexSource] = useState<'schema' | 'stdout' | 'fallback' | null>(null)
  const [codexWarnings, setCodexWarnings] = useState<string[]>([])

  const [watchlistSymbols, setWatchlistSymbols] = useState<string[]>([])
  const [newWatchlistSymbol, setNewWatchlistSymbol] = useState('')

  const [portfolioDraft, setPortfolioDraft] = useState<PortfolioEntry[]>([])
  const [newPortfolioSymbol, setNewPortfolioSymbol] = useState('')
  const [newPortfolioShares, setNewPortfolioShares] = useState('')
  const [newPortfolioEntryPrice, setNewPortfolioEntryPrice] = useState('')

  const [schedulerState, setSchedulerState] = useState<SchedulerState | null>(null)
  const [schedulerDraft, setSchedulerDraft] = useState<SchedulerConfig>({
    enabled: false,
    cron: '15 18 * * 1-5',
    timezone: 'America/New_York',
    runCodexAfterRefresh: true,
    searchEnabled: true,
  })

  const [isStatusLoading, setIsStatusLoading] = useState(true)
  const [isRefreshing, setIsRefreshing] = useState(false)
  const [isRefreshingEarnings, setIsRefreshingEarnings] = useState(false)
  const [isAskingCodex, setIsAskingCodex] = useState(false)
  const [isSavingWatchlist, setIsSavingWatchlist] = useState(false)
  const [isSavingPortfolio, setIsSavingPortfolio] = useState(false)
  const [isSavingScheduler, setIsSavingScheduler] = useState(false)
  const [isRunningSchedulerNow, setIsRunningSchedulerNow] = useState(false)

  const [searchEnabled, setSearchEnabled] = useState(true)
  const [refreshBeforeCodex, setRefreshBeforeCodex] = useState(true)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)

  const latestRefresh: RefreshResult | null = status?.latestRefresh ?? null

  const loadInitial = useCallback(async () => {
    setIsStatusLoading(true)
    setErrorMessage(null)

    try {
      const [nextStatus, config] = await Promise.all([fetchStatus(), fetchConfig()])
      setStatus(nextStatus)
      setWatchlistSymbols(config.watchlist.symbols)
      setPortfolioDraft(config.portfolio)
      setSchedulerState(config.scheduler)
      setSchedulerDraft(config.scheduler.config)
      setSearchEnabled(config.scheduler.config.searchEnabled)
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to load app data.'
      setErrorMessage(message)
    } finally {
      setIsStatusLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadInitial()
  }, [loadInitial])

  const handleRefresh = useCallback(async () => {
    setIsRefreshing(true)
    setErrorMessage(null)

    try {
      const response = await refreshData()
      setStatus({
        ok: true,
        summary: response.refreshResult.summary,
        latestRefresh: response.refreshResult,
      })
      if (
        previousRecommendationNotMatchingDate(recommendation, response.refreshResult.generatedAt)
      ) {
        setRecommendation(null)
        setCodexSource(null)
        setCodexWarnings([])
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to refresh market data.'
      setErrorMessage(message)
    } finally {
      setIsRefreshing(false)
    }
  }, [recommendation])

  const handleRefreshEarnings = useCallback(async () => {
    setIsRefreshingEarnings(true)
    setErrorMessage(null)

    try {
      const response = await refreshEarningsData()
      setStatus({
        ok: true,
        summary: response.refreshResult.summary,
        latestRefresh: response.refreshResult,
      })
      if (
        previousRecommendationNotMatchingDate(recommendation, response.refreshResult.generatedAt)
      ) {
        setRecommendation(null)
        setCodexSource(null)
        setCodexWarnings([])
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to refresh earnings data.'
      setErrorMessage(message)
    } finally {
      setIsRefreshingEarnings(false)
    }
  }, [recommendation])

  const handleAskCodex = useCallback(async () => {
    setIsAskingCodex(true)
    setErrorMessage(null)

    try {
      const response: AskCodexResponse = await askCodex({
        refreshFirst: refreshBeforeCodex,
        searchEnabled,
      })

      setRecommendation(response.codexResult.recommendation)
      setCodexSource(response.codexResult.source)
      setCodexWarnings(response.codexResult.warnings)

      if (response.refreshResult) {
        setStatus({
          ok: true,
          summary: response.refreshResult.summary,
          latestRefresh: response.refreshResult,
        })
      }
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Failed to generate Codex recommendations.'
      setErrorMessage(message)
    } finally {
      setIsAskingCodex(false)
    }
  }, [refreshBeforeCodex, searchEnabled])

  const handleAddWatchlistSymbol = useCallback(() => {
    const normalized = newWatchlistSymbol.trim().toUpperCase()
    if (!normalized) {
      return
    }
    if (watchlistSymbols.includes(normalized)) {
      setNewWatchlistSymbol('')
      return
    }
    setWatchlistSymbols((previous) => [...previous, normalized])
    setNewWatchlistSymbol('')
  }, [newWatchlistSymbol, watchlistSymbols])

  const handleSaveWatchlist = useCallback(async () => {
    setIsSavingWatchlist(true)
    setErrorMessage(null)

    try {
      const response = await updateWatchlist(watchlistSymbols)
      setWatchlistSymbols(response.watchlist.symbols)
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to save watchlist.'
      setErrorMessage(message)
    } finally {
      setIsSavingWatchlist(false)
    }
  }, [watchlistSymbols])

  const handleAddPortfolioEntry = useCallback(() => {
    const symbol = newPortfolioSymbol.trim().toUpperCase()
    const shares = Number(newPortfolioShares)
    const entryPrice = Number(newPortfolioEntryPrice)

    if (
      !symbol ||
      !Number.isFinite(shares) ||
      !Number.isFinite(entryPrice) ||
      shares <= 0 ||
      entryPrice <= 0
    ) {
      return
    }

    setPortfolioDraft((previous) => {
      const withoutExisting = previous.filter((entry) => entry.symbol !== symbol)
      return [...withoutExisting, { symbol, shares, entryPrice }]
    })

    setNewPortfolioSymbol('')
    setNewPortfolioShares('')
    setNewPortfolioEntryPrice('')
  }, [newPortfolioSymbol, newPortfolioShares, newPortfolioEntryPrice])

  const handleSavePortfolio = useCallback(async () => {
    setIsSavingPortfolio(true)
    setErrorMessage(null)

    try {
      const response = await updatePortfolio(portfolioDraft)
      setPortfolioDraft(response.portfolio)
      await handleRefresh()
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to save portfolio.'
      setErrorMessage(message)
    } finally {
      setIsSavingPortfolio(false)
    }
  }, [handleRefresh, portfolioDraft])

  const handleSaveScheduler = useCallback(async () => {
    setIsSavingScheduler(true)
    setErrorMessage(null)

    try {
      const response = await updateScheduler(schedulerDraft)
      setSchedulerState(response.scheduler)
      setSchedulerDraft(response.scheduler.config)
      setSearchEnabled(response.scheduler.config.searchEnabled)
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to update scheduler.'
      setErrorMessage(message)
    } finally {
      setIsSavingScheduler(false)
    }
  }, [schedulerDraft])

  const handleRunSchedulerNow = useCallback(async () => {
    setIsRunningSchedulerNow(true)
    setErrorMessage(null)

    try {
      const response = await runSchedulerNow()
      setSchedulerState(response.scheduler)
      await handleRefresh()
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to run scheduler now.'
      setErrorMessage(message)
    } finally {
      setIsRunningSchedulerNow(false)
    }
  }, [handleRefresh])

  const topNews = useMemo(() => {
    if (!latestRefresh) {
      return []
    }
    return latestRefresh.news.slice(0, 10)
  }, [latestRefresh])

  const topAlerts = useMemo(() => {
    if (!latestRefresh) {
      return []
    }
    return latestRefresh.alerts.slice(0, 8)
  }, [latestRefresh])

  const earningsCalendar = useMemo(() => {
    if (!latestRefresh) {
      return []
    }

    const rows: EarningsCalendarItem[] = []

    latestRefresh.metrics.forEach((metric) => {
      if (!metric.nextEarningsDate) {
        return
      }

      const daysUntil = daysUntilDate(metric.nextEarningsDate)
      if (daysUntil === null) {
        return
      }

      rows.push({
        symbol: metric.symbol,
        nextEarningsDate: metric.nextEarningsDate,
        daysUntil,
        session: metric.nextEarningsSession,
        earningsVolatility4qPct: metric.earningsVolatility4qPct,
        earningsDataSource: metric.earningsDataSource,
        trend: metric.trend,
        pct1w: metric.pct1w,
      })
    })

    return rows.sort((left, right) => left.daysUntil - right.daysUntil)
  }, [latestRefresh])

  const earningsSoon = useMemo(() => {
    return earningsCalendar.filter((item) => item.daysUntil >= 0 && item.daysUntil <= 14).slice(0, 8)
  }, [earningsCalendar])

  const earningsMissing = useMemo(() => {
    if (!latestRefresh) {
      return []
    }
    return latestRefresh.metrics
      .filter((metric) => !metric.nextEarningsDate)
      .map((metric) => metric.symbol)
  }, [latestRefresh])

  const preEarningsActions = useMemo(() => {
    if (!latestRefresh) {
      return []
    }

    const metricsBySymbol = new Map(latestRefresh.metrics.map((metric) => [metric.symbol, metric]))
    const totalPortfolioValue = latestRefresh.portfolio.positions.reduce((sum, position) => {
      return sum + (position.marketValue ?? position.costBasis)
    }, 0)

    const rows: PreEarningsActionItem[] = []

    latestRefresh.portfolio.positions.forEach((position) => {
      const metric = metricsBySymbol.get(position.symbol)
      if (!metric?.nextEarningsDate) {
        return
      }

      const daysUntil = daysUntilDate(metric.nextEarningsDate)
      if (daysUntil === null || daysUntil < 0 || daysUntil > 7) {
        return
      }

      const positionValue = position.marketValue ?? position.costBasis
      const exposurePct = totalPortfolioValue > 0 ? (positionValue / totalPortfolioValue) * 100 : null
      const volatility = metric.earningsVolatility4qPct
      const riskLevel: PreEarningsActionItem['riskLevel'] =
        daysUntil <= 1 || (exposurePct !== null && exposurePct >= 20) || (volatility ?? 0) >= 6
          ? 'high'
          : daysUntil <= 2 || (exposurePct !== null && exposurePct >= 12) || (volatility ?? 0) >= 4
            ? 'medium'
            : 'low'

      const action =
        riskLevel === 'high'
          ? 'Trim 10-25% or hedge before the print. Avoid adding until post-earnings direction confirms.'
          : riskLevel === 'medium'
            ? 'Avoid fresh adds ahead of earnings. Keep sizing controlled and predefine exit levels.'
            : 'Hold current size and wait for earnings reaction before increasing risk.'

      rows.push({
        symbol: position.symbol,
        nextEarningsDate: metric.nextEarningsDate,
        session: metric.nextEarningsSession,
        daysUntil,
        exposurePct: exposurePct === null ? null : Number(exposurePct.toFixed(2)),
        positionValue,
        volatility4qPct: volatility,
        riskLevel,
        action,
      })
    })

    return rows.sort((left, right) => {
      if (left.daysUntil !== right.daysUntil) {
        return left.daysUntil - right.daysUntil
      }
      return (right.exposurePct ?? 0) - (left.exposurePct ?? 0)
    })
  }, [latestRefresh])

  const earningsSourceBreakdown = useMemo(() => {
    if (!latestRefresh) {
      return ''
    }

    const counts = latestRefresh.metrics.reduce(
      (accumulator, metric) => {
        accumulator[metric.earningsDataSource] += 1
        return accumulator
      },
      {
        nasdaq: 0,
        finnhub: 0,
        polygon: 0,
        mixed: 0,
        none: 0,
      },
    )

    return [
      counts.nasdaq ? `${String(counts.nasdaq)} Nasdaq` : null,
      counts.finnhub ? `${String(counts.finnhub)} Finnhub` : null,
      counts.polygon ? `${String(counts.polygon)} Polygon` : null,
      counts.mixed ? `${String(counts.mixed)} Mixed` : null,
      counts.none ? `${String(counts.none)} Missing` : null,
    ]
      .filter(Boolean)
      .join(' · ')
  }, [latestRefresh])

  const hasDataset = (latestRefresh?.metrics.length ?? 0) > 0

  return (
    <main className="mx-auto min-h-screen w-full max-w-7xl px-4 py-6 md:px-8 md:py-8">
      <section className="panel-float rounded-[var(--radius-lg)] border border-[var(--line)] bg-[var(--panel)] p-6 shadow-[var(--shadow-panel)] md:p-8">
        <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
          <div className="space-y-2">
            <p className="text-sm font-medium uppercase tracking-[0.18em] text-[var(--text-soft)]">
              Stockmarket Discipline App
            </p>
            <h1
              data-testid="app-title"
              className="text-3xl font-semibold leading-tight md:text-4xl"
            >
              Daily Discipline Signals + Codex Intelligence
            </h1>
            <p className="max-w-3xl text-[var(--text-soft)]">
              Refresh market data into CSV/JSON outputs, then run Codex CLI with web search to
              generate actionable profit-taking and dip-entry suggestions.
            </p>
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <button
              type="button"
              data-testid="refresh-data-button"
              onClick={() => void handleRefresh()}
              disabled={isRefreshing}
              className="rounded-[var(--radius-md)] border border-[var(--line)] bg-[var(--panel-muted)] px-4 py-3 text-sm font-semibold text-[var(--text)] transition hover:border-[var(--accent)] hover:bg-[var(--accent-soft)] disabled:cursor-not-allowed disabled:opacity-60"
            >
              {isRefreshing ? 'Refreshing…' : 'Refresh Data'}
            </button>
            <button
              type="button"
              data-testid="refresh-earnings-button"
              onClick={() => void handleRefreshEarnings()}
              disabled={isRefreshingEarnings}
              className="rounded-[var(--radius-md)] border border-[var(--line)] bg-[var(--panel-muted)] px-4 py-3 text-sm font-semibold text-[var(--text)] transition hover:border-[var(--accent)] hover:bg-[var(--accent-soft)] disabled:cursor-not-allowed disabled:opacity-60"
            >
              {isRefreshingEarnings ? 'Refreshing…' : 'Refresh Earnings'}
            </button>
            <button
              type="button"
              data-testid="ask-codex-button"
              onClick={() => void handleAskCodex()}
              disabled={isAskingCodex}
              className="rounded-[var(--radius-md)] border border-transparent bg-[var(--accent)] px-4 py-3 text-sm font-semibold text-white transition hover:brightness-105 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {isAskingCodex ? 'Running Codex…' : 'Ask Codex'}
            </button>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-4 text-sm text-[var(--text-soft)]">
          <label className="inline-flex cursor-pointer items-center gap-2">
            <input
              data-testid="search-enabled-checkbox"
              type="checkbox"
              checked={searchEnabled}
              onChange={(event) => {
                const checked = event.target.checked
                setSearchEnabled(checked)
                setSchedulerDraft((previous) => ({ ...previous, searchEnabled: checked }))
              }}
              className="h-4 w-4 rounded border-[var(--line)]"
            />
            Enable Codex web search by default
          </label>

          <label className="inline-flex cursor-pointer items-center gap-2">
            <input
              data-testid="refresh-before-codex-checkbox"
              type="checkbox"
              checked={refreshBeforeCodex}
              onChange={(event) => setRefreshBeforeCodex(event.target.checked)}
              className="h-4 w-4 rounded border-[var(--line)]"
            />
            Refresh dataset before asking Codex
          </label>
        </div>

        <p className="mt-3 text-xs text-[var(--text-soft)]">
          Last refresh: {formattedTimestamp(latestRefresh?.generatedAt)}
        </p>
      </section>

      {errorMessage ? (
        <section
          data-testid="error-state"
          className="panel-float mt-4 rounded-[var(--radius-md)] border border-[#f4c4b5] bg-[#fff4f1] p-4 text-sm text-[var(--danger)]"
        >
          {errorMessage}
        </section>
      ) : null}

      {isStatusLoading ? (
        <section
          data-testid="loading-state"
          className="panel-float mt-4 rounded-[var(--radius-md)] border border-[var(--line)] bg-[var(--panel)] p-6 text-[var(--text-soft)]"
        >
          Loading latest dataset and portfolio summary…
        </section>
      ) : null}

      {!isStatusLoading && !hasDataset ? (
        <section
          data-testid="empty-state"
          className="panel-float mt-4 rounded-[var(--radius-md)] border border-[var(--line)] bg-[var(--panel)] p-6"
        >
          <h2 className="text-xl font-semibold">No dataset generated yet</h2>
          <p className="mt-2 max-w-2xl text-[var(--text-soft)]">
            Click <strong>Refresh Data</strong> to fetch watchlist prices and market news, generate
            alerts, and write `market_matrix.csv` for Excel analysis.
          </p>
        </section>
      ) : null}

      <div className="mt-4 grid gap-4 lg:grid-cols-12">
        <section className="panel-float rounded-[var(--radius-md)] border border-[var(--line)] bg-[var(--panel)] p-5 lg:col-span-7">
          <h2 className="text-lg font-semibold">Manage Watchlist</h2>
          <p className="mt-1 text-sm text-[var(--text-soft)]">
            Add or remove symbols, then save. Next refresh will include new stocks.
          </p>

          <div className="mt-3 flex flex-wrap gap-2">
            {watchlistSymbols.map((symbol, index) => (
              <span
                key={symbol}
                className="inline-flex items-center gap-2 rounded-full border border-[var(--line)] bg-[var(--panel-muted)] px-3 py-1 text-sm"
              >
                {symbol}
                <button
                  type="button"
                  data-testid={`remove-watchlist-${symbol}`}
                  onClick={() => setWatchlistSymbols((previous) => removeAtIndex(previous, index))}
                  className="rounded px-1 text-[var(--danger)] hover:bg-[#ffe9e1]"
                >
                  ×
                </button>
              </span>
            ))}
          </div>

          <div className="mt-4 flex flex-wrap gap-2">
            <input
              data-testid="watchlist-input"
              type="text"
              value={newWatchlistSymbol}
              onChange={(event) => setNewWatchlistSymbol(event.target.value)}
              placeholder="Ticker e.g. NFLX"
              className="w-44 rounded-[var(--radius-sm)] border border-[var(--line)] bg-white px-3 py-2 text-sm"
            />
            <button
              type="button"
              data-testid="add-watchlist-button"
              onClick={handleAddWatchlistSymbol}
              className="rounded-[var(--radius-sm)] border border-[var(--line)] bg-[var(--panel-muted)] px-3 py-2 text-sm font-medium"
            >
              Add Symbol
            </button>
            <button
              type="button"
              data-testid="save-watchlist-button"
              onClick={() => void handleSaveWatchlist()}
              disabled={isSavingWatchlist}
              className="rounded-[var(--radius-sm)] border border-transparent bg-[var(--accent)] px-3 py-2 text-sm font-semibold text-white disabled:opacity-60"
            >
              {isSavingWatchlist ? 'Saving…' : 'Save Watchlist'}
            </button>
          </div>
        </section>

        <section className="panel-float rounded-[var(--radius-md)] border border-[var(--line)] bg-[var(--panel)] p-5 lg:col-span-5">
          <h2 className="text-lg font-semibold">Automation Scheduler</h2>
          <p className="mt-1 text-sm text-[var(--text-soft)]">
            Runs in backend while app is open. Use cron + timezone for daily automation.
          </p>

          <div className="mt-3 grid gap-2 text-sm">
            <label className="inline-flex items-center gap-2">
              <input
                data-testid="scheduler-enabled-checkbox"
                type="checkbox"
                checked={schedulerDraft.enabled}
                onChange={(event) =>
                  setSchedulerDraft((previous) => ({ ...previous, enabled: event.target.checked }))
                }
                className="h-4 w-4 rounded border-[var(--line)]"
              />
              Enable scheduler
            </label>

            <label className="inline-flex items-center gap-2">
              <span className="w-20 text-[var(--text-soft)]">Cron</span>
              <input
                data-testid="scheduler-cron-input"
                type="text"
                value={schedulerDraft.cron}
                onChange={(event) =>
                  setSchedulerDraft((previous) => ({ ...previous, cron: event.target.value }))
                }
                className="flex-1 rounded-[var(--radius-sm)] border border-[var(--line)] px-2 py-1"
              />
            </label>

            <label className="inline-flex items-center gap-2">
              <span className="w-20 text-[var(--text-soft)]">Timezone</span>
              <input
                data-testid="scheduler-timezone-input"
                type="text"
                value={schedulerDraft.timezone}
                onChange={(event) =>
                  setSchedulerDraft((previous) => ({ ...previous, timezone: event.target.value }))
                }
                className="flex-1 rounded-[var(--radius-sm)] border border-[var(--line)] px-2 py-1"
              />
            </label>

            <label className="inline-flex items-center gap-2">
              <input
                type="checkbox"
                checked={schedulerDraft.runCodexAfterRefresh}
                onChange={(event) =>
                  setSchedulerDraft((previous) => ({
                    ...previous,
                    runCodexAfterRefresh: event.target.checked,
                  }))
                }
                className="h-4 w-4 rounded border-[var(--line)]"
              />
              Run Codex after refresh
            </label>
          </div>

          <div className="mt-4 flex flex-wrap gap-2">
            <button
              type="button"
              data-testid="save-scheduler-button"
              onClick={() => void handleSaveScheduler()}
              disabled={isSavingScheduler}
              className="rounded-[var(--radius-sm)] border border-[var(--line)] bg-[var(--panel-muted)] px-3 py-2 text-sm font-semibold disabled:opacity-60"
            >
              {isSavingScheduler ? 'Saving…' : 'Save Scheduler'}
            </button>
            <button
              type="button"
              data-testid="run-scheduler-now-button"
              onClick={() => void handleRunSchedulerNow()}
              disabled={isRunningSchedulerNow}
              className="rounded-[var(--radius-sm)] border border-transparent bg-[var(--accent)] px-3 py-2 text-sm font-semibold text-white disabled:opacity-60"
            >
              {isRunningSchedulerNow ? 'Running…' : 'Run Now'}
            </button>
          </div>

          <dl className="mt-3 space-y-1 text-xs text-[var(--text-soft)]">
            <div className="flex justify-between gap-2">
              <dt>Last run</dt>
              <dd>{formattedTimestamp(schedulerState?.lastRunAt)}</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt>Last success</dt>
              <dd>{formattedTimestamp(schedulerState?.lastSuccessAt)}</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt>Last error</dt>
              <dd className="text-right text-[var(--danger)]">
                {schedulerState?.lastError ?? 'None'}
              </dd>
            </div>
          </dl>
        </section>

        <section className="panel-float rounded-[var(--radius-md)] border border-[var(--line)] bg-[var(--panel)] p-5 lg:col-span-12">
          <h2 className="text-lg font-semibold">Portfolio Entries</h2>
          <p className="mt-1 text-sm text-[var(--text-soft)]">
            Add symbol, shares, and your entry price. Save to update `data/portfolio.csv`.
          </p>

          <div className="mt-3 overflow-x-auto">
            <table
              className="min-w-full border-collapse text-sm"
              data-testid="portfolio-edit-table"
            >
              <thead>
                <tr className="border-b border-[var(--line)] text-left text-xs uppercase tracking-[0.12em] text-[var(--text-soft)]">
                  <th className="px-2 py-2">Symbol</th>
                  <th className="px-2 py-2">Shares</th>
                  <th className="px-2 py-2">Entry Price</th>
                  <th className="px-2 py-2">Action</th>
                </tr>
              </thead>
              <tbody>
                {portfolioDraft.map((entry, index) => (
                  <tr
                    key={`${entry.symbol}-${String(index)}`}
                    className="border-b border-[var(--line)]/70"
                  >
                    <td className="px-2 py-2 font-medium">{entry.symbol}</td>
                    <td className="px-2 py-2">{entry.shares}</td>
                    <td className="px-2 py-2">{formatCurrency(entry.entryPrice)}</td>
                    <td className="px-2 py-2">
                      <button
                        type="button"
                        onClick={() =>
                          setPortfolioDraft((previous) => removeAtIndex(previous, index))
                        }
                        className="rounded border border-[#f4c4b5] bg-[#fff4f1] px-2 py-1 text-xs text-[var(--danger)]"
                      >
                        Remove
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="mt-4 flex flex-wrap gap-2">
            <input
              data-testid="portfolio-symbol-input"
              type="text"
              value={newPortfolioSymbol}
              onChange={(event) => setNewPortfolioSymbol(event.target.value)}
              placeholder="Symbol"
              className="w-32 rounded-[var(--radius-sm)] border border-[var(--line)] px-3 py-2 text-sm"
            />
            <input
              data-testid="portfolio-shares-input"
              type="number"
              min="0"
              step="0.01"
              value={newPortfolioShares}
              onChange={(event) => setNewPortfolioShares(event.target.value)}
              placeholder="Shares"
              className="w-32 rounded-[var(--radius-sm)] border border-[var(--line)] px-3 py-2 text-sm"
            />
            <input
              data-testid="portfolio-entry-price-input"
              type="number"
              min="0"
              step="0.01"
              value={newPortfolioEntryPrice}
              onChange={(event) => setNewPortfolioEntryPrice(event.target.value)}
              placeholder="Entry Price"
              className="w-36 rounded-[var(--radius-sm)] border border-[var(--line)] px-3 py-2 text-sm"
            />
            <button
              type="button"
              data-testid="add-portfolio-button"
              onClick={handleAddPortfolioEntry}
              className="rounded-[var(--radius-sm)] border border-[var(--line)] bg-[var(--panel-muted)] px-3 py-2 text-sm font-medium"
            >
              Add / Replace
            </button>
            <button
              type="button"
              data-testid="save-portfolio-button"
              onClick={() => void handleSavePortfolio()}
              disabled={isSavingPortfolio}
              className="rounded-[var(--radius-sm)] border border-transparent bg-[var(--accent)] px-3 py-2 text-sm font-semibold text-white disabled:opacity-60"
            >
              {isSavingPortfolio ? 'Saving…' : 'Save Portfolio'}
            </button>
          </div>
        </section>
      </div>

      {hasDataset && latestRefresh ? (
        <div className="mt-4 grid gap-4 lg:grid-cols-12">
          <section className="panel-float rounded-[var(--radius-md)] border border-[var(--line)] bg-[var(--panel)] p-5 lg:col-span-4">
            <h2 className="text-lg font-semibold">Portfolio Summary</h2>
            <dl className="mt-3 space-y-2 text-sm">
              <div className="flex items-center justify-between">
                <dt className="text-[var(--text-soft)]">Cost Basis</dt>
                <dd>{formatCurrency(latestRefresh.portfolio.summary.totalCostBasis)}</dd>
              </div>
              <div className="flex items-center justify-between">
                <dt className="text-[var(--text-soft)]">Market Value</dt>
                <dd>{formatCurrency(latestRefresh.portfolio.summary.totalMarketValue)}</dd>
              </div>
              <div className="flex items-center justify-between">
                <dt className="text-[var(--text-soft)]">Unrealized P/L</dt>
                <dd
                  className={percentToneClass(
                    latestRefresh.portfolio.summary.totalUnrealizedPnl ?? null,
                  )}
                >
                  {formatCurrency(latestRefresh.portfolio.summary.totalUnrealizedPnl)}
                </dd>
              </div>
              <div className="flex items-center justify-between">
                <dt className="text-[var(--text-soft)]">Return %</dt>
                <dd
                  className={percentToneClass(
                    latestRefresh.portfolio.summary.totalReturnPct ?? null,
                  )}
                >
                  {formatPercent(latestRefresh.portfolio.summary.totalReturnPct)}
                </dd>
              </div>
            </dl>
          </section>

          <section
            data-testid="alerts-panel"
            className="panel-float rounded-[var(--radius-md)] border border-[var(--line)] bg-[var(--panel)] p-5 lg:col-span-8"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold">Discipline Alerts</h2>
              <span className="rounded-full bg-[var(--panel-muted)] px-3 py-1 text-xs font-medium text-[var(--text-soft)]">
                {latestRefresh.alerts.length} active
              </span>
            </div>

            {topAlerts.length === 0 ? (
              <p className="mt-3 text-sm text-[var(--text-soft)]">No thresholds triggered today.</p>
            ) : (
              <ul className="mt-3 space-y-2">
                {topAlerts.map((alert) => (
                  <li
                    key={alert.id}
                    className={`rounded-[var(--radius-sm)] border border-[var(--line)] border-l-4 px-3 py-2 ${alertToneClass(alert)}`}
                  >
                    <p className="text-sm font-semibold">
                      {alert.symbol} · {alert.window} · {formatAlertValue(alert)}
                    </p>
                    <p className="text-sm text-[var(--text-soft)]">{alert.message}</p>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="panel-float rounded-[var(--radius-md)] border border-[var(--line)] bg-[var(--panel)] p-5 lg:col-span-7">
            <h2 className="text-lg font-semibold">Watchlist Matrix + Indicators</h2>
            <div className="mt-3 overflow-x-auto">
              <table data-testid="watchlist-table" className="min-w-full border-collapse text-sm">
                <thead>
                  <tr className="border-b border-[var(--line)] text-left text-xs uppercase tracking-[0.12em] text-[var(--text-soft)]">
                    <th className="px-2 py-2">Symbol</th>
                    <th className="px-2 py-2">Next Earnings</th>
                    <th className="px-2 py-2">Session</th>
                    <th className="px-2 py-2">4Q Post-ER Move</th>
                    <th className="px-2 py-2">Source</th>
                    <th className="px-2 py-2">Price</th>
                    <th className="px-2 py-2">1D</th>
                    <th className="px-2 py-2">1W</th>
                    <th className="px-2 py-2">1M</th>
                    <th className="px-2 py-2">RSI14</th>
                    <th className="px-2 py-2">SMA20 %</th>
                    <th className="px-2 py-2">SMA50 %</th>
                    <th className="px-2 py-2">MACD Hist</th>
                    <th className="px-2 py-2">Trend</th>
                  </tr>
                </thead>
                <tbody>
                  {latestRefresh.metrics.map((metric) => (
                    <tr key={metric.symbol} className="border-b border-[var(--line)]/70">
                      <td className="px-2 py-2 font-medium">{metric.symbol}</td>
                      <td
                        data-testid={`watchlist-earnings-${metric.symbol}`}
                        className="px-2 py-2"
                      >
                        {formatCalendarDate(metric.nextEarningsDate)}
                      </td>
                      <td className="px-2 py-2">{formatEarningsSession(metric.nextEarningsSession)}</td>
                      <td className="px-2 py-2">{formatAbsPercent(metric.earningsVolatility4qPct)}</td>
                      <td className="px-2 py-2 capitalize">{metric.earningsDataSource}</td>
                      <td className="px-2 py-2">{formatCurrency(metric.latestClose)}</td>
                      <td className={`px-2 py-2 ${percentToneClass(metric.pct1d)}`}>
                        {formatPercent(metric.pct1d)}
                      </td>
                      <td className={`px-2 py-2 ${percentToneClass(metric.pct1w)}`}>
                        {formatPercent(metric.pct1w)}
                      </td>
                      <td className={`px-2 py-2 ${percentToneClass(metric.pct1m)}`}>
                        {formatPercent(metric.pct1m)}
                      </td>
                      <td className="px-2 py-2">{formatNumber(metric.rsi14)}</td>
                      <td className={`px-2 py-2 ${percentToneClass(metric.distanceFromSma20Pct)}`}>
                        {formatPercent(metric.distanceFromSma20Pct)}
                      </td>
                      <td className={`px-2 py-2 ${percentToneClass(metric.distanceFromSma50Pct)}`}>
                        {formatPercent(metric.distanceFromSma50Pct)}
                      </td>
                      <td className={`px-2 py-2 ${percentToneClass(metric.macdHistogram)}`}>
                        {formatNumber(metric.macdHistogram)}
                      </td>
                      <td className="px-2 py-2 capitalize">{metric.trend}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <div className="grid gap-4 lg:col-span-5">
            <section
              data-testid="earnings-helper"
              className="panel-float rounded-[var(--radius-md)] border border-[var(--line)] bg-[var(--panel)] p-5"
            >
              <h2 className="text-lg font-semibold">Earnings Helper</h2>
              <p className="mt-1 text-sm text-[var(--text-soft)]">
                Upcoming earnings in the next 14 days, sorted by closest date.
              </p>

              {earningsSoon.length === 0 ? (
                <p className="mt-3 text-sm text-[var(--text-soft)]">
                  No earnings events found in the next two weeks.
                </p>
              ) : (
                <ul className="mt-3 space-y-2" data-testid="earnings-helper-list">
                  {earningsSoon.map((item) => (
                    <li
                      key={`${item.symbol}-${item.nextEarningsDate}`}
                      data-testid={`earnings-helper-${item.symbol}`}
                      className="rounded-[var(--radius-sm)] border border-[var(--line)] bg-[var(--panel-muted)] px-3 py-2"
                    >
                      <p className="text-sm font-semibold">
                        {item.symbol} · {formatCalendarDate(item.nextEarningsDate)}
                      </p>
                      <p className="text-xs text-[var(--text-soft)]">
                        {item.daysUntil === 0
                          ? 'Today'
                          : item.daysUntil === 1
                            ? 'In 1 day'
                            : `In ${String(item.daysUntil)} days`}{' '}
                        · {formatEarningsSession(item.session)} · 4Q post-ER:{' '}
                        {formatAbsPercent(item.earningsVolatility4qPct)} · Trend: {item.trend} ·
                        1W: {formatPercent(item.pct1w)} · Source: {item.earningsDataSource}
                      </p>
                    </li>
                  ))}
                </ul>
              )}

              {earningsSourceBreakdown ? (
                <p className="mt-3 text-xs text-[var(--text-soft)]" data-testid="earnings-source-breakdown">
                  Coverage: {earningsSourceBreakdown}
                </p>
              ) : null}

              {earningsMissing.length > 0 ? (
                <div className="mt-4 rounded-[var(--radius-sm)] border border-[var(--line)] bg-white px-3 py-2">
                  <p className="text-xs font-semibold uppercase tracking-[0.1em] text-[var(--text-soft)]">
                    Missing earnings date
                  </p>
                  <p className="mt-1 text-sm text-[var(--text-soft)]" data-testid="earnings-missing">
                    {earningsMissing.join(', ')}
                  </p>
                </div>
              ) : null}

              <p className="mt-3 text-xs text-[var(--text-soft)]">
                Optional premium keys increase coverage: `FINNHUB_API_KEY` and/or
                `POLYGON_API_KEY`.
              </p>
            </section>

            <section
              data-testid="pre-earnings-helper"
              className="panel-float rounded-[var(--radius-md)] border border-[var(--line)] bg-[var(--panel)] p-5"
            >
              <h2 className="text-lg font-semibold">Pre-Earnings Action Helper</h2>
              <p className="mt-1 text-sm text-[var(--text-soft)]">
                Portfolio-sized actions for positions reporting within 7 days.
              </p>

              {preEarningsActions.length === 0 ? (
                <p className="mt-3 text-sm text-[var(--text-soft)]">
                  No portfolio positions with earnings in the next week.
                </p>
              ) : (
                <ul className="mt-3 space-y-2" data-testid="pre-earnings-list">
                  {preEarningsActions.map((item) => (
                    <li
                      key={`${item.symbol}-${item.nextEarningsDate}`}
                      data-testid={`pre-earnings-${item.symbol}`}
                      className={`rounded-[var(--radius-sm)] border px-3 py-2 ${
                        item.riskLevel === 'high'
                          ? 'border-[#f4c4b5] bg-[#fff4f1]'
                          : item.riskLevel === 'medium'
                            ? 'border-[#f6deb0] bg-[#fff8e8]'
                            : 'border-[var(--line)] bg-[var(--panel-muted)]'
                      }`}
                    >
                      <p className="text-sm font-semibold">
                        {item.symbol} · {formatCalendarDate(item.nextEarningsDate)} (
                        {formatEarningsSession(item.session)})
                      </p>
                      <p className="mt-1 text-xs text-[var(--text-soft)]">
                        {item.daysUntil === 0
                          ? 'Today'
                          : item.daysUntil === 1
                            ? 'In 1 day'
                            : `In ${String(item.daysUntil)} days`}
                        {' · '}Exposure: {formatAbsPercent(item.exposurePct)}
                        {' · '}Position value: {formatCurrency(item.positionValue)}
                        {' · '}4Q post-ER move: {formatAbsPercent(item.volatility4qPct)}
                        {' · '}Risk: {item.riskLevel}
                      </p>
                      <p className="mt-1 text-sm text-[var(--text-soft)]">{item.action}</p>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="panel-float rounded-[var(--radius-md)] border border-[var(--line)] bg-[var(--panel)] p-5">
              <h2 className="text-lg font-semibold">Latest Market News</h2>
              {topNews.length === 0 ? (
                <p className="mt-3 text-sm text-[var(--text-soft)]">No news fetched yet.</p>
              ) : (
                <ul className="mt-3 space-y-3" data-testid="news-list">
                  {topNews.map((item, index) => (
                    <li key={`${item.symbol}-${item.link}-${String(index)}`}>
                      <p className="text-xs uppercase tracking-[0.12em] text-[var(--text-soft)]">
                        {item.symbol} · {item.source}
                      </p>
                      {item.link ? (
                        <a
                          href={item.link}
                          target="_blank"
                          rel="noreferrer"
                          className="text-sm font-medium underline-offset-2 hover:underline"
                        >
                          {item.title}
                        </a>
                      ) : (
                        <p className="text-sm font-medium">{item.title}</p>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>

          <section
            data-testid="codex-recommendation-panel"
            className="panel-float rounded-[var(--radius-md)] border border-[var(--line)] bg-[var(--panel)] p-5 lg:col-span-12"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-lg font-semibold">Codex Recommendation</h2>
              {codexSource ? (
                <span className="rounded-full bg-[var(--panel-muted)] px-3 py-1 text-xs font-medium text-[var(--text-soft)]">
                  Source: {codexSource}
                </span>
              ) : null}
            </div>

            {codexWarnings.length > 0 ? (
              <div className="mt-3 rounded-[var(--radius-sm)] border border-[#f6deb0] bg-[#fff8e8] p-3 text-xs text-[var(--warning)]">
                {codexWarnings.map((warning) => (
                  <p key={warning}>{warning}</p>
                ))}
              </div>
            ) : null}

            {!recommendation ? (
              <p className="mt-3 text-sm text-[var(--text-soft)]">
                No recommendation generated yet. Run <strong>Ask Codex</strong> to get disciplined
                actions based on today&apos;s matrix and news.
              </p>
            ) : (
              <div className="mt-3 grid gap-4 md:grid-cols-2">
                <article className="rounded-[var(--radius-sm)] border border-[var(--line)] bg-[var(--panel-muted)] p-4">
                  <h3 className="font-semibold">High Priority Actions</h3>
                  {recommendation.highPriorityActions.length === 0 ? (
                    <p className="mt-2 text-sm text-[var(--text-soft)]">No actions returned.</p>
                  ) : (
                    <ul className="mt-2 space-y-2 text-sm">
                      {recommendation.highPriorityActions.map((item) => (
                        <li key={`${item.symbol}-${item.action}`}>
                          <p className="font-medium">
                            {item.symbol}: {item.action} ({item.confidence})
                          </p>
                          <p className="text-[var(--text-soft)]">{item.rationale}</p>
                        </li>
                      ))}
                    </ul>
                  )}
                </article>

                <article className="rounded-[var(--radius-sm)] border border-[var(--line)] bg-[var(--panel-muted)] p-4">
                  <h3 className="font-semibold">Discipline Checklist</h3>
                  {recommendation.disciplineChecklist.length === 0 ? (
                    <p className="mt-2 text-sm text-[var(--text-soft)]">No checklist returned.</p>
                  ) : (
                    <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-[var(--text-soft)]">
                      {recommendation.disciplineChecklist.map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                  )}
                </article>

                <article className="rounded-[var(--radius-sm)] border border-[var(--line)] bg-[var(--panel-muted)] p-4">
                  <h3 className="font-semibold">Profit-Taking Candidates</h3>
                  {recommendation.profitTakingCandidates.length === 0 ? (
                    <p className="mt-2 text-sm text-[var(--text-soft)]">No candidates returned.</p>
                  ) : (
                    <ul className="mt-2 space-y-2 text-sm">
                      {recommendation.profitTakingCandidates.map((item) => (
                        <li key={`${item.symbol}-${item.reason}`}>
                          <p className="font-medium">{item.symbol}</p>
                          <p className="text-[var(--text-soft)]">{item.reason}</p>
                          <p className="text-[var(--text-soft)]">
                            Plan: {item.suggestedDiscipline}
                          </p>
                        </li>
                      ))}
                    </ul>
                  )}
                </article>

                <article className="rounded-[var(--radius-sm)] border border-[var(--line)] bg-[var(--panel-muted)] p-4">
                  <h3 className="font-semibold">Dip-Entry Candidates</h3>
                  {recommendation.dipEntryCandidates.length === 0 ? (
                    <p className="mt-2 text-sm text-[var(--text-soft)]">No candidates returned.</p>
                  ) : (
                    <ul className="mt-2 space-y-2 text-sm">
                      {recommendation.dipEntryCandidates.map((item) => (
                        <li key={`${item.symbol}-${item.reason}`}>
                          <p className="font-medium">{item.symbol}</p>
                          <p className="text-[var(--text-soft)]">{item.reason}</p>
                          <p className="text-[var(--text-soft)]">Invalidator: {item.invalidator}</p>
                        </li>
                      ))}
                    </ul>
                  )}
                </article>

                <article className="rounded-[var(--radius-sm)] border border-[var(--line)] bg-[var(--panel-muted)] p-4 md:col-span-2">
                  <h3 className="font-semibold">Macro Context</h3>
                  <p className="mt-2 text-sm text-[var(--text-soft)]">{recommendation.macroView}</p>
                  <p className="mt-3 text-xs text-[var(--text-soft)]">
                    Generated at: {formattedTimestamp(recommendation.generatedAt)}
                  </p>
                  <p className="mt-1 text-xs text-[var(--text-soft)]">
                    {recommendation.disclaimer}
                  </p>
                </article>
              </div>
            )}
          </section>
        </div>
      ) : null}
    </main>
  )
}

const previousRecommendationNotMatchingDate = (
  recommendation: CodexRecommendation | null,
  generatedAt: string,
): boolean => {
  if (!recommendation) {
    return false
  }

  return recommendation.generatedAt !== generatedAt
}

export default App
