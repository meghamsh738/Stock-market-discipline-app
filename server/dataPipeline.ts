import fs from 'node:fs/promises'
import { XMLParser } from 'fast-xml-parser'

import {
  buildPortfolioSnapshots,
  buildSymbolMetrics,
  evaluateAlerts,
  roundTo,
  summarizePortfolio,
  type EarningsDataSource,
  type EarningsSession,
  type SymbolEarningsContext,
  type SymbolMetrics,
  type StockAlert,
} from '../shared/discipline'
import { readAlertThresholds, readPortfolioEntries, readWatchlist } from './configStore'
import { OUTPUT_DIR, OUTPUT_FILES } from './paths'

export interface NewsItem {
  symbol: string
  title: string
  source: string
  publishedAt: string
  link: string
}

export interface DailySummary {
  generatedAt: string
  symbolsTracked: number
  alertsCount: number
  topAlerts: StockAlert[]
  topMovers: Array<{ symbol: string; pct1d: number }>
  portfolioSummary: ReturnType<typeof summarizePortfolio>
}

export interface RefreshResult {
  generatedAt: string
  metrics: SymbolMetrics[]
  alerts: StockAlert[]
  news: NewsItem[]
  portfolio: {
    positions: ReturnType<typeof buildPortfolioSnapshots>
    summary: ReturnType<typeof summarizePortfolio>
  }
  summary: DailySummary
}

const parser = new XMLParser({
  ignoreAttributes: false,
  trimValues: true,
})

const ensureOutputDirectory = async (): Promise<void> => {
  await fs.mkdir(OUTPUT_DIR, { recursive: true })
}

const csvValue = (value: string | number | null): string => {
  if (value === null) {
    return ''
  }
  const stringValue = String(value)
  if (!/[",\n]/.test(stringValue)) {
    return stringValue
  }
  return `"${stringValue.replaceAll('"', '""')}"`
}

const toCsv = (headers: string[], rows: Array<Array<string | number | null>>): string => {
  const allRows = [headers, ...rows]
  return allRows.map((row) => row.map(csvValue).join(',')).join('\n') + '\n'
}

const withTimeout = async (url: string, timeoutMs = 15000): Promise<Response> => {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)

  try {
    return await fetch(url, {
      signal: controller.signal,
      headers: {
        'user-agent': 'StockmarketDisciplineApp/0.2',
      },
    })
  } finally {
    clearTimeout(timer)
  }
}

const fetchPriceHistory = async (
  symbol: string,
): Promise<Array<{ date: string; close: number }>> => {
  const endpoint = `https://stooq.com/q/d/l/?s=${symbol.toLowerCase()}.us&i=d`

  try {
    const response = await withTimeout(endpoint)
    if (!response.ok) {
      return []
    }

    const body = await response.text()
    const rows = body
      .split(/\r?\n/)
      .slice(1)
      .map((line) => line.trim())
      .filter(Boolean)

    return rows
      .map((line) => {
        const [date, , , , close] = line.split(',')
        const parsedClose = Number(close)
        if (!date || !Number.isFinite(parsedClose)) {
          return null
        }
        return {
          date,
          close: parsedClose,
        }
      })
      .filter((row): row is { date: string; close: number } => row !== null)
      .slice(-150)
  } catch {
    return []
  }
}

const NASDAQ_EARNINGS_HORIZON_DAYS = 120
const NASDAQ_CALENDAR_FETCH_CONCURRENCY = 5
const NASDAQ_CALENDAR_CACHE_TTL_MS = 6 * 60 * 60 * 1000
const PREMIUM_HISTORY_WINDOW_DAYS = 540
const PREMIUM_UPCOMING_WINDOW_DAYS = 365

const FINNHUB_API_KEY = process.env.FINNHUB_API_KEY?.trim() ?? ''
const POLYGON_API_KEY = process.env.POLYGON_API_KEY?.trim() ?? ''

interface EarningsEvent {
  date: string
  session: EarningsSession | null
}

const emptyEarningsContext = (): SymbolEarningsContext => ({
  nextEarningsDate: null,
  nextEarningsSession: null,
  earningsVolatility4qPct: null,
  earningsVolatilitySampleSize: 0,
  earningsDataSource: 'none',
})

const nasdaqCalendarCache = new Map<string, { fetchedAt: number; rows: Array<{ symbol: string; session: EarningsSession | null }> }>()

const toIsoDateUtc = (date: Date): string => date.toISOString().slice(0, 10)

const startOfTodayUtc = (): Date => {
  const now = new Date()
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()))
}

const addUtcDays = (date: Date, days: number): Date => {
  const next = new Date(date)
  next.setUTCDate(next.getUTCDate() + days)
  return next
}

const daysUntilIsoDate = (isoDate: string): number | null => {
  const target = Date.parse(`${isoDate}T00:00:00Z`)
  if (Number.isNaN(target)) {
    return null
  }

  const dayMs = 24 * 60 * 60 * 1000
  return Math.round((target - startOfTodayUtc().getTime()) / dayMs)
}

const isWeekendUtc = (date: Date): boolean => {
  const day = date.getUTCDay()
  return day === 0 || day === 6
}

const normalizeSymbol = (symbol: string): string => symbol.trim().toUpperCase()

const normalizeIsoDate = (raw: unknown): string | null => {
  if (typeof raw !== 'string' || !raw.trim()) {
    return null
  }

  const candidate = raw.trim()
  if (/^\d{4}-\d{2}-\d{2}$/.test(candidate)) {
    return candidate
  }

  const parsed = Date.parse(candidate)
  if (Number.isNaN(parsed)) {
    return null
  }

  return toIsoDateUtc(new Date(parsed))
}

const mergeEarningsDataSource = (
  current: EarningsDataSource,
  next: EarningsDataSource,
): EarningsDataSource => {
  if (next === 'none') {
    return current
  }
  if (current === 'none') {
    return next
  }
  if (current === next) {
    return current
  }
  return 'mixed'
}

const mapNasdaqTimeToSession = (raw: unknown): EarningsSession | null => {
  if (typeof raw !== 'string') {
    return null
  }

  const value = raw.toLowerCase()
  if (value.includes('pre')) {
    return 'pre-market'
  }
  if (value.includes('after')) {
    return 'after-hours'
  }
  if (value.includes('during')) {
    return 'during-market'
  }
  if (value.includes('not')) {
    return 'time-not-specified'
  }
  return 'time-not-specified'
}

const mapPremiumSession = (raw: unknown): EarningsSession | null => {
  if (typeof raw !== 'string') {
    return null
  }

  const value = raw.trim().toLowerCase()
  if (value === 'bmo' || value.includes('pre')) {
    return 'pre-market'
  }
  if (value === 'amc' || value.includes('after')) {
    return 'after-hours'
  }
  if (value === 'dmh' || value.includes('during')) {
    return 'during-market'
  }
  if (value === 'na' || value === 'n/a' || value.includes('not')) {
    return 'time-not-specified'
  }
  return 'time-not-specified'
}

const fetchNasdaqEarningsRowsForDate = async (
  dateIso: string,
): Promise<Array<{ symbol: string; session: EarningsSession | null }>> => {
  const cached = nasdaqCalendarCache.get(dateIso)
  if (cached && Date.now() - cached.fetchedAt < NASDAQ_CALENDAR_CACHE_TTL_MS) {
    return cached.rows
  }

  const endpoint = `https://api.nasdaq.com/api/calendar/earnings?date=${encodeURIComponent(dateIso)}`

  try {
    const response = await withTimeout(endpoint, 8000)
    if (!response.ok) {
      return []
    }

    const payload = (await response.json()) as {
      data?: {
        rows?: Array<{ symbol?: string; time?: string }> | null
      } | null
    }

    const rows = payload.data?.rows
    if (!Array.isArray(rows)) {
      nasdaqCalendarCache.set(dateIso, { fetchedAt: Date.now(), rows: [] })
      return []
    }

    const parsedRows = rows
      .map((row) => {
        const symbol = typeof row.symbol === 'string' ? normalizeSymbol(row.symbol) : null
        if (!symbol) {
          return null
        }
        return {
          symbol,
          session: mapNasdaqTimeToSession(row.time),
        }
      })
      .filter((row): row is { symbol: string; session: EarningsSession | null } => row !== null)

    nasdaqCalendarCache.set(dateIso, { fetchedAt: Date.now(), rows: parsedRows })
    return parsedRows
  } catch {
    return []
  }
}

const findNasdaqUpcomingEarnings = async (symbols: string[]): Promise<Map<string, EarningsEvent>> => {
  const normalizedSymbols = Array.from(new Set(symbols.map((symbol) => normalizeSymbol(symbol)).filter(Boolean)))
  const targetSet = new Set(normalizedSymbols)
  const nextBySymbol = new Map<string, EarningsEvent>()

  if (normalizedSymbols.length === 0) {
    return nextBySymbol
  }

  const allFound = (): boolean => normalizedSymbols.every((symbol) => nextBySymbol.has(symbol))

  const todayUtc = startOfTodayUtc()
  let dayOffset = 0

  while (dayOffset <= NASDAQ_EARNINGS_HORIZON_DAYS && !allFound()) {
    const chunkDates: string[] = []

    while (
      chunkDates.length < NASDAQ_CALENDAR_FETCH_CONCURRENCY &&
      dayOffset <= NASDAQ_EARNINGS_HORIZON_DAYS
    ) {
      const candidateDate = addUtcDays(todayUtc, dayOffset)
      dayOffset += 1

      if (isWeekendUtc(candidateDate)) {
        continue
      }

      chunkDates.push(toIsoDateUtc(candidateDate))
    }

    if (chunkDates.length === 0) {
      break
    }

    const results = await Promise.all(
      chunkDates.map(async (dateIso) => {
        const rows = await fetchNasdaqEarningsRowsForDate(dateIso)
        return { dateIso, rows }
      }),
    )

    results.forEach(({ dateIso, rows }) => {
      rows.forEach((row) => {
        if (!targetSet.has(row.symbol) || nextBySymbol.has(row.symbol)) {
          return
        }

        nextBySymbol.set(row.symbol, {
          date: dateIso,
          session: row.session,
        })
      })
    })
  }

  return nextBySymbol
}

type PremiumProvider = 'finnhub' | 'polygon'

const premiumProviders = (): PremiumProvider[] => {
  const providers: PremiumProvider[] = []
  if (FINNHUB_API_KEY) {
    providers.push('finnhub')
  }
  if (POLYGON_API_KEY) {
    providers.push('polygon')
  }
  return providers
}

const dedupeEventsByDate = (events: EarningsEvent[]): EarningsEvent[] => {
  const byDate = new Map<string, EarningsEvent>()

  events.forEach((event) => {
    if (!byDate.has(event.date)) {
      byDate.set(event.date, event)
      return
    }

    const previous = byDate.get(event.date)
    if (previous && previous.session === null && event.session !== null) {
      byDate.set(event.date, event)
    }
  })

  return Array.from(byDate.values()).sort((left, right) => left.date.localeCompare(right.date))
}

const fetchFinnhubEvents = async (
  symbol: string,
  fromIso: string,
  toIso: string,
): Promise<EarningsEvent[]> => {
  if (!FINNHUB_API_KEY) {
    return []
  }

  const endpoint = `https://finnhub.io/api/v1/calendar/earnings?from=${encodeURIComponent(fromIso)}&to=${encodeURIComponent(toIso)}&symbol=${encodeURIComponent(symbol)}&token=${encodeURIComponent(FINNHUB_API_KEY)}`

  try {
    const response = await withTimeout(endpoint, 9000)
    if (!response.ok) {
      return []
    }

    const payload = (await response.json()) as {
      earningsCalendar?: Array<{ symbol?: string; date?: string; hour?: string }>
    }

    const rows = Array.isArray(payload.earningsCalendar) ? payload.earningsCalendar : []

    return dedupeEventsByDate(
      rows
        .map((row) => {
          const rowSymbol = typeof row.symbol === 'string' ? normalizeSymbol(row.symbol) : symbol
          if (normalizeSymbol(rowSymbol) !== normalizeSymbol(symbol)) {
            return null
          }

          const date = normalizeIsoDate(row.date)
          if (!date) {
            return null
          }

          return {
            date,
            session: mapPremiumSession(row.hour),
          }
        })
        .filter((row): row is EarningsEvent => row !== null),
    )
  } catch {
    return []
  }
}

const fetchPolygonEvents = async (
  symbol: string,
  fromIso: string,
  toIso: string,
): Promise<EarningsEvent[]> => {
  if (!POLYGON_API_KEY) {
    return []
  }

  const endpoint =
    `https://api.polygon.io/benzinga/v1/earnings?ticker=${encodeURIComponent(symbol)}` +
    `&from=${encodeURIComponent(fromIso)}&to=${encodeURIComponent(toIso)}&limit=100&apiKey=${encodeURIComponent(POLYGON_API_KEY)}`

  try {
    const response = await withTimeout(endpoint, 9000)
    if (!response.ok) {
      return []
    }

    const payload = (await response.json()) as {
      results?: Array<Record<string, unknown>>
      earnings?: Array<Record<string, unknown>>
    }

    const rows = Array.isArray(payload.results)
      ? payload.results
      : Array.isArray(payload.earnings)
        ? payload.earnings
        : []

    return dedupeEventsByDate(
      rows
        .map((row) => {
          const rowSymbolRaw = row.ticker ?? row.symbol
          const rowSymbol = typeof rowSymbolRaw === 'string' ? normalizeSymbol(rowSymbolRaw) : symbol
          if (normalizeSymbol(rowSymbol) !== normalizeSymbol(symbol)) {
            return null
          }

          const date = normalizeIsoDate(row.date ?? row.earnings_date ?? row.report_date)
          if (!date) {
            return null
          }

          return {
            date,
            session: mapPremiumSession(row.time ?? row.hour ?? row.session),
          }
        })
        .filter((row): row is EarningsEvent => row !== null),
    )
  } catch {
    return []
  }
}

const fetchPremiumEarningsEvents = async (
  provider: PremiumProvider,
  symbol: string,
  fromIso: string,
  toIso: string,
): Promise<EarningsEvent[]> => {
  if (provider === 'finnhub') {
    return fetchFinnhubEvents(symbol, fromIso, toIso)
  }
  return fetchPolygonEvents(symbol, fromIso, toIso)
}

const findIndexOnOrBefore = (points: Array<{ date: string; close: number }>, dateIso: string): number => {
  for (let index = points.length - 1; index >= 0; index -= 1) {
    if (points[index].date <= dateIso) {
      return index
    }
  }
  return -1
}

const findIndexOnOrAfter = (points: Array<{ date: string; close: number }>, dateIso: string): number => {
  for (let index = 0; index < points.length; index += 1) {
    if (points[index].date >= dateIso) {
      return index
    }
  }
  return -1
}

const postEarningsMovePct = (
  points: Array<{ date: string; close: number }>,
  event: EarningsEvent,
): number | null => {
  const session = event.session ?? 'time-not-specified'

  if (session === 'after-hours') {
    const baselineIndex = findIndexOnOrBefore(points, event.date)
    if (baselineIndex < 0 || baselineIndex + 1 >= points.length) {
      return null
    }

    const baseline = points[baselineIndex].close
    const reaction = points[baselineIndex + 1].close
    if (!Number.isFinite(baseline) || baseline === 0 || !Number.isFinite(reaction)) {
      return null
    }

    return Math.abs(((reaction - baseline) / baseline) * 100)
  }

  const reactionIndex = findIndexOnOrAfter(points, event.date)
  if (reactionIndex <= 0) {
    return null
  }

  const baseline = points[reactionIndex - 1].close
  const reaction = points[reactionIndex].close
  if (!Number.isFinite(baseline) || baseline === 0 || !Number.isFinite(reaction)) {
    return null
  }

  return Math.abs(((reaction - baseline) / baseline) * 100)
}

const computeEarningsVolatility = (
  points: Array<{ date: string; close: number }>,
  historicalEvents: EarningsEvent[],
): { averageAbsMovePct: number | null; sampleSize: number } => {
  if (points.length < 3 || historicalEvents.length === 0) {
    return {
      averageAbsMovePct: null,
      sampleSize: 0,
    }
  }

  const moves: number[] = []
  const sorted = [...historicalEvents].sort((left, right) => right.date.localeCompare(left.date))

  for (const event of sorted) {
    const move = postEarningsMovePct(points, event)
    if (move === null) {
      continue
    }

    moves.push(move)
    if (moves.length >= 4) {
      break
    }
  }

  if (moves.length === 0) {
    return {
      averageAbsMovePct: null,
      sampleSize: 0,
    }
  }

  const average = moves.reduce((sum, value) => sum + value, 0) / moves.length
  return {
    averageAbsMovePct: roundTo(average),
    sampleSize: moves.length,
  }
}

const resolveEarningsBySymbol = async (
  symbols: string[],
  priceHistoryBySymbol: Map<string, Array<{ date: string; close: number }>>,
): Promise<Map<string, SymbolEarningsContext>> => {
  const normalizedSymbols = Array.from(new Set(symbols.map((symbol) => normalizeSymbol(symbol)).filter(Boolean)))
  const contexts = new Map<string, SymbolEarningsContext>(
    normalizedSymbols.map((symbol) => [symbol, emptyEarningsContext()]),
  )

  if (normalizedSymbols.length === 0) {
    return contexts
  }

  const nasdaqUpcoming = await findNasdaqUpcomingEarnings(normalizedSymbols)
  normalizedSymbols.forEach((symbol) => {
    const context = contexts.get(symbol)
    const upcoming = nasdaqUpcoming.get(symbol)

    if (!context || !upcoming) {
      return
    }

    context.nextEarningsDate = upcoming.date
    context.nextEarningsSession = upcoming.session
    context.earningsDataSource = mergeEarningsDataSource(context.earningsDataSource, 'nasdaq')
  })

  const providers = premiumProviders()
  if (providers.length === 0) {
    return contexts
  }

  const today = startOfTodayUtc()
  const fromIso = toIsoDateUtc(addUtcDays(today, -PREMIUM_HISTORY_WINDOW_DAYS))
  const toIso = toIsoDateUtc(addUtcDays(today, PREMIUM_UPCOMING_WINDOW_DAYS))
  const todayIso = toIsoDateUtc(today)

  await Promise.all(
    normalizedSymbols.map(async (symbol) => {
      const context = contexts.get(symbol)
      if (!context) {
        return
      }

      const history = priceHistoryBySymbol.get(symbol) ?? []

      for (const provider of providers) {
        const providerEvents = await fetchPremiumEarningsEvents(provider, symbol, fromIso, toIso)
        if (providerEvents.length === 0) {
          continue
        }

        const upcoming = providerEvents.find((event) => event.date >= todayIso) ?? null
        if (!context.nextEarningsDate && upcoming) {
          context.nextEarningsDate = upcoming.date
          context.nextEarningsSession = upcoming.session
          context.earningsDataSource = mergeEarningsDataSource(context.earningsDataSource, provider)
        } else if (
          context.nextEarningsDate &&
          upcoming &&
          context.nextEarningsDate === upcoming.date &&
          context.nextEarningsSession === null &&
          upcoming.session !== null
        ) {
          context.nextEarningsSession = upcoming.session
          context.earningsDataSource = mergeEarningsDataSource(context.earningsDataSource, provider)
        }

        if (context.earningsVolatilitySampleSize === 0 && history.length > 0) {
          const historicalEvents = providerEvents.filter((event) => event.date < todayIso)
          const volatility = computeEarningsVolatility(history, historicalEvents)
          if (volatility.sampleSize > 0) {
            context.earningsVolatility4qPct = volatility.averageAbsMovePct
            context.earningsVolatilitySampleSize = volatility.sampleSize
            context.earningsDataSource = mergeEarningsDataSource(context.earningsDataSource, provider)
          }
        }
      }
    }),
  )

  return contexts
}

const normalizeNewsItems = (
  symbol: string,
  rawItems: unknown,
  fallbackSource: string,
): NewsItem[] => {
  const items = Array.isArray(rawItems) ? rawItems : rawItems ? [rawItems] : []

  return items
    .slice(0, 5)
    .map((item) => {
      if (typeof item !== 'object' || item === null) {
        return null
      }

      const raw = item as Record<string, unknown>
      const title = typeof raw.title === 'string' ? raw.title : ''
      const link = typeof raw.link === 'string' ? raw.link : ''
      const publishedAtRaw = typeof raw.pubDate === 'string' ? raw.pubDate : ''
      const publishedDate = publishedAtRaw ? new Date(publishedAtRaw) : null
      const source =
        typeof raw.source === 'string'
          ? raw.source
          : typeof raw['dc:creator'] === 'string'
            ? raw['dc:creator']
            : fallbackSource

      if (!title) {
        return null
      }

      return {
        symbol,
        title,
        source,
        publishedAt:
          publishedDate && !Number.isNaN(publishedDate.getTime())
            ? publishedDate.toISOString()
            : new Date().toISOString(),
        link,
      }
    })
    .filter((item): item is NewsItem => item !== null)
}

const fetchNewsForSymbol = async (symbol: string): Promise<NewsItem[]> => {
  const query = encodeURIComponent(`${symbol} stock`)
  const endpoint = `https://news.google.com/rss/search?q=${query}&hl=en-US&gl=US&ceid=US:en`

  try {
    const response = await withTimeout(endpoint)
    if (!response.ok) {
      return []
    }

    const xml = await response.text()
    const parsed = parser.parse(xml) as {
      rss?: {
        channel?: {
          item?: unknown
        }
      }
    }

    const rawItems = parsed.rss?.channel?.item
    return normalizeNewsItems(symbol, rawItems, 'Google News')
  } catch {
    return []
  }
}

const alertSeverityWeight: Record<StockAlert['severity'], number> = {
  critical: 0,
  warning: 1,
  info: 2,
}

const sortAlerts = (alerts: StockAlert[]): StockAlert[] => {
  return [...alerts].sort((left, right) => {
    const severityCompare = alertSeverityWeight[left.severity] - alertSeverityWeight[right.severity]
    if (severityCompare !== 0) {
      return severityCompare
    }
    return Math.abs(right.value) - Math.abs(left.value)
  })
}

const earningsSessionLabel = (session: EarningsSession | null): string => {
  if (session === 'pre-market') {
    return 'pre-market'
  }
  if (session === 'after-hours') {
    return 'after-hours'
  }
  if (session === 'during-market') {
    return 'during market'
  }
  return 'time not specified'
}

const buildEarningsRiskAlerts = (
  positions: ReturnType<typeof buildPortfolioSnapshots>,
  metricsBySymbol: Map<string, SymbolMetrics>,
): StockAlert[] => {
  const totalExposureBase = positions.reduce((sum, position) => {
    return sum + (position.marketValue ?? position.costBasis)
  }, 0)

  return positions.reduce<StockAlert[]>((alerts, position) => {
      const metric = metricsBySymbol.get(position.symbol)
      if (!metric?.nextEarningsDate) {
        return alerts
      }

      const daysUntil = daysUntilIsoDate(metric.nextEarningsDate)
      if (daysUntil === null || daysUntil < 0 || daysUntil >= 3) {
        return alerts
      }

      const exposureValue = position.marketValue ?? position.costBasis
      const exposurePct =
        totalExposureBase > 0 ? roundTo((exposureValue / totalExposureBase) * 100) : null

      const severity: StockAlert['severity'] =
        daysUntil <= 1 || (exposurePct !== null && exposurePct >= 20) ? 'critical' : 'warning'

      const dayLabel = daysUntil === 0 ? 'today' : `in ${String(daysUntil)} day${daysUntil === 1 ? '' : 's'}`
      const exposureLabel =
        exposurePct === null
          ? 'unknown exposure'
          : `${formatPercentForMessage(exposurePct)} of portfolio`

      alerts.push({
        id: `${position.symbol}-EARNINGS-${String(daysUntil)}-${severity}`,
        symbol: position.symbol,
        window: 'EARNINGS',
        direction: 'down',
        severity,
        value: daysUntil === 0 ? 0 : -daysUntil,
        threshold: -3,
        message: `${position.symbol} reports ${dayLabel} (${earningsSessionLabel(metric.nextEarningsSession)}); position is ${exposureLabel}.`,
      })
      return alerts
    }, [])
}

const formatPercentForMessage = (value: number): string => {
  return `${value.toFixed(2)}%`
}

const createRefreshResult = (params: {
  generatedAt: string
  metrics: SymbolMetrics[]
  alerts: StockAlert[]
  news: NewsItem[]
  portfolioPositions: ReturnType<typeof buildPortfolioSnapshots>
  portfolioSummary: ReturnType<typeof summarizePortfolio>
}): RefreshResult => {
  const topMovers = params.metrics
    .filter((metric) => metric.pct1d !== null)
    .map((metric) => ({ symbol: metric.symbol, pct1d: metric.pct1d ?? 0 }))
    .sort((left, right) => Math.abs(right.pct1d) - Math.abs(left.pct1d))
    .slice(0, 5)

  const summary: DailySummary = {
    generatedAt: params.generatedAt,
    symbolsTracked: params.metrics.length,
    alertsCount: params.alerts.length,
    topAlerts: params.alerts.slice(0, 6),
    topMovers,
    portfolioSummary: params.portfolioSummary,
  }

  return {
    generatedAt: summary.generatedAt,
    metrics: params.metrics,
    alerts: params.alerts,
    news: params.news,
    portfolio: {
      positions: params.portfolioPositions,
      summary: params.portfolioSummary,
    },
    summary,
  }
}

const writeOutputs = async (result: RefreshResult): Promise<void> => {
  await ensureOutputDirectory()

  const marketRows = result.metrics.map((metric) => [
    metric.symbol,
    metric.latestDate,
    metric.nextEarningsDate,
    metric.nextEarningsSession,
    metric.earningsVolatility4qPct,
    metric.earningsVolatilitySampleSize,
    metric.earningsDataSource,
    metric.latestClose,
    metric.pct1d,
    metric.pct1w,
    metric.pct1m,
    metric.streakUpDays,
    metric.streakDownDays,
    metric.drawdownFrom30dHigh,
    metric.sma20,
    metric.sma50,
    metric.rsi14,
    metric.macd,
    metric.macdSignal,
    metric.macdHistogram,
    metric.distanceFromSma20Pct,
    metric.distanceFromSma50Pct,
    metric.trend,
    result.news.filter((item) => item.symbol === metric.symbol).length,
  ])

  const marketCsv = toCsv(
    [
      'symbol',
      'latest_date',
      'next_earnings_date',
      'next_earnings_session',
      'earnings_volatility_4q_pct',
      'earnings_volatility_sample_size',
      'earnings_data_source',
      'latest_close',
      'pct_1d',
      'pct_1w',
      'pct_1m',
      'streak_up_days',
      'streak_down_days',
      'drawdown_from_30d_high_pct',
      'sma20',
      'sma50',
      'rsi14',
      'macd',
      'macd_signal',
      'macd_histogram',
      'distance_from_sma20_pct',
      'distance_from_sma50_pct',
      'trend',
      'news_count',
    ],
    marketRows,
  )

  const portfolioCsv = toCsv(
    [
      'symbol',
      'shares',
      'entry_price',
      'market_price',
      'cost_basis',
      'market_value',
      'unrealized_pnl',
      'return_pct',
    ],
    result.portfolio.positions.map((position) => [
      position.symbol,
      position.shares,
      position.entryPrice,
      position.marketPrice,
      position.costBasis,
      position.marketValue,
      position.unrealizedPnl,
      position.returnPct,
    ]),
  )

  const alertsCsv = toCsv(
    ['symbol', 'window', 'direction', 'severity', 'value', 'threshold', 'message'],
    result.alerts.map((alert) => [
      alert.symbol,
      alert.window,
      alert.direction,
      alert.severity,
      alert.value,
      alert.threshold,
      alert.message,
    ]),
  )

  await Promise.all([
    fs.writeFile(OUTPUT_FILES.marketMatrixCsv, marketCsv, 'utf8'),
    fs.writeFile(OUTPUT_FILES.portfolioSnapshotCsv, portfolioCsv, 'utf8'),
    fs.writeFile(OUTPUT_FILES.alertsCsv, alertsCsv, 'utf8'),
    fs.writeFile(OUTPUT_FILES.alertsJson, JSON.stringify(result.alerts, null, 2), 'utf8'),
    fs.writeFile(OUTPUT_FILES.newsJson, JSON.stringify(result.news, null, 2), 'utf8'),
    fs.writeFile(OUTPUT_FILES.refreshJson, JSON.stringify(result, null, 2), 'utf8'),
    fs.writeFile(OUTPUT_FILES.dailySummaryJson, JSON.stringify(result.summary, null, 2), 'utf8'),
  ])
}

export const refreshMarketData = async (): Promise<RefreshResult> => {
  const [watchlist, thresholdConfig, portfolioEntries] = await Promise.all([
    readWatchlist(),
    readAlertThresholds(),
    readPortfolioEntries(),
  ])

  const symbolData = await Promise.all(
    watchlist.symbols.map(async (symbol) => {
      const [history, news] = await Promise.all([fetchPriceHistory(symbol), fetchNewsForSymbol(symbol)])
      return {
        symbol,
        history,
        news,
      }
    }),
  )

  const priceHistoryBySymbol = new Map(
    symbolData.map((entry) => [normalizeSymbol(entry.symbol), entry.history]),
  )
  const earningsBySymbol = await resolveEarningsBySymbol(watchlist.symbols, priceHistoryBySymbol)

  const metrics = symbolData.map((entry) =>
    buildSymbolMetrics(
      entry.symbol,
      entry.history,
      earningsBySymbol.get(normalizeSymbol(entry.symbol)) ?? emptyEarningsContext(),
    ),
  )

  const technicalAlerts = metrics.flatMap((metric) => evaluateAlerts(metric, thresholdConfig))
  const metricsBySymbol = new Map(metrics.map((metric) => [metric.symbol, metric]))
  const portfolioPositions = buildPortfolioSnapshots(portfolioEntries, metricsBySymbol)
  const portfolioSummary = summarizePortfolio(portfolioPositions)
  const earningsRiskAlerts = buildEarningsRiskAlerts(portfolioPositions, metricsBySymbol)
  const alerts = sortAlerts([...technicalAlerts, ...earningsRiskAlerts])

  const news = symbolData
    .flatMap((entry) => entry.news)
    .sort((left, right) => right.publishedAt.localeCompare(left.publishedAt))

  const result = createRefreshResult({
    generatedAt: new Date().toISOString(),
    metrics,
    alerts,
    news,
    portfolioPositions,
    portfolioSummary,
  })

  await writeOutputs(result)
  return result
}

export const refreshEarningsData = async (): Promise<RefreshResult> => {
  const [watchlist, thresholdConfig, portfolioEntries, latestRefresh] = await Promise.all([
    readWatchlist(),
    readAlertThresholds(),
    readPortfolioEntries(),
    readLatestRefreshResult(),
  ])

  if (!latestRefresh) {
    return refreshMarketData()
  }

  const existingMetricsBySymbol = new Map(
    latestRefresh.metrics.map(
      (metric): [string, SymbolMetrics] => [normalizeSymbol(metric.symbol), metric],
    ),
  )
  if (watchlist.symbols.some((symbol) => !existingMetricsBySymbol.has(normalizeSymbol(symbol)))) {
    return refreshMarketData()
  }

  const historyEntries = await Promise.all(
    watchlist.symbols.map(async (symbol): Promise<[string, Array<{ date: string; close: number }>]> => {
      const history = await fetchPriceHistory(symbol)
      return [normalizeSymbol(symbol), history]
    }),
  )
  const priceHistoryBySymbol = new Map<string, Array<{ date: string; close: number }>>(
    historyEntries,
  )
  const earningsBySymbol = await resolveEarningsBySymbol(watchlist.symbols, priceHistoryBySymbol)

  const metrics = watchlist.symbols.map((symbol) => {
    const normalizedSymbol = normalizeSymbol(symbol)
    const history = priceHistoryBySymbol.get(normalizedSymbol)
    if (!history || history.length === 0) {
      const existingMetric = existingMetricsBySymbol.get(normalizedSymbol)
      return existingMetric ?? buildSymbolMetrics(symbol, [], earningsBySymbol.get(normalizedSymbol))
    }

    return buildSymbolMetrics(
      symbol,
      history,
      earningsBySymbol.get(normalizedSymbol) ?? emptyEarningsContext(),
    )
  })

  const technicalAlerts = metrics.flatMap((metric) => evaluateAlerts(metric, thresholdConfig))
  const metricsBySymbol = new Map(metrics.map((metric) => [metric.symbol, metric]))
  const portfolioPositions = buildPortfolioSnapshots(portfolioEntries, metricsBySymbol)
  const portfolioSummary = summarizePortfolio(portfolioPositions)
  const earningsRiskAlerts = buildEarningsRiskAlerts(portfolioPositions, metricsBySymbol)
  const alerts = sortAlerts([...technicalAlerts, ...earningsRiskAlerts])

  const result = createRefreshResult({
    generatedAt: new Date().toISOString(),
    metrics,
    alerts,
    news: latestRefresh.news,
    portfolioPositions,
    portfolioSummary,
  })

  await writeOutputs(result)
  return result
}

export const readLatestSummary = async (): Promise<DailySummary | null> => {
  try {
    const content = await fs.readFile(OUTPUT_FILES.dailySummaryJson, 'utf8')
    return JSON.parse(content) as DailySummary
  } catch {
    return null
  }
}

export const readLatestRefreshResult = async (): Promise<RefreshResult | null> => {
  try {
    const content = await fs.readFile(OUTPUT_FILES.refreshJson, 'utf8')
    return JSON.parse(content) as RefreshResult
  } catch {
    return null
  }
}
