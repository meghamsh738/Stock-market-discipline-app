import fs from 'node:fs/promises'
import path from 'node:path'

import type { AlertThresholdConfig, PortfolioEntry } from '../shared/discipline'
import { ALERTS_FILE, PORTFOLIO_FILE, SCHEDULER_FILE, WATCHLIST_FILE } from './paths'

export interface WatchlistConfig {
  symbols: string[]
}

export interface SchedulerConfig {
  enabled: boolean
  cron: string
  timezone: string
  runCodexAfterRefresh: boolean
  searchEnabled: boolean
}

const FALLBACK_ALERTS: AlertThresholdConfig = {
  suddenDrop: { day: 4, week: 8, month: 12 },
  sustainedRise: { day: 2, week: 5, month: 10 },
  sustainedDrop: { day: 2, week: 5, month: 9 },
  streak: { upDays: 3, downDays: 3 },
}

const FALLBACK_SCHEDULER: SchedulerConfig = {
  enabled: false,
  cron: '15 18 * * 1-5',
  timezone: 'America/New_York',
  runCodexAfterRefresh: true,
  searchEnabled: true,
}

const readJson = async <T>(filePath: string, fallback: T): Promise<T> => {
  try {
    const content = await fs.readFile(filePath, 'utf8')
    return JSON.parse(content) as T
  } catch {
    return fallback
  }
}

const writeJson = async (filePath: string, payload: unknown): Promise<void> => {
  await fs.mkdir(path.dirname(filePath), { recursive: true })
  await fs.writeFile(filePath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8')
}

export const sanitizeSymbols = (symbols: string[]): string[] => {
  const unique = new Set<string>()

  for (const symbol of symbols) {
    const normalized = String(symbol).trim().toUpperCase()
    if (normalized) {
      unique.add(normalized)
    }
  }

  return [...unique]
}

export const sanitizePortfolioEntries = (entries: PortfolioEntry[]): PortfolioEntry[] => {
  return entries
    .map((entry) => ({
      symbol: String(entry.symbol ?? '')
        .trim()
        .toUpperCase(),
      shares: Number(entry.shares),
      entryPrice: Number(entry.entryPrice),
    }))
    .filter(
      (entry) =>
        entry.symbol &&
        Number.isFinite(entry.shares) &&
        Number.isFinite(entry.entryPrice) &&
        entry.shares > 0 &&
        entry.entryPrice > 0,
    )
}

export const readWatchlist = async (): Promise<WatchlistConfig> => {
  const raw = await readJson<WatchlistConfig>(WATCHLIST_FILE, { symbols: [] })
  return {
    symbols: sanitizeSymbols(raw.symbols ?? []),
  }
}

export const writeWatchlist = async (symbols: string[]): Promise<WatchlistConfig> => {
  const next = {
    symbols: sanitizeSymbols(symbols),
  }
  await writeJson(WATCHLIST_FILE, next)
  return next
}

const parsePortfolioCsv = (content: string): PortfolioEntry[] => {
  const [headerLine, ...dataLines] = content.split(/\r?\n/).filter(Boolean)

  if (!headerLine) {
    return []
  }

  const headers = headerLine.split(',').map((header) => header.trim().toLowerCase())
  const symbolIndex = headers.indexOf('symbol')
  const sharesIndex = headers.indexOf('shares')
  const entryPriceIndex = headers.indexOf('entry_price')

  if (symbolIndex < 0 || sharesIndex < 0 || entryPriceIndex < 0) {
    return []
  }

  return sanitizePortfolioEntries(
    dataLines.map((line) => {
      const fields = line.split(',').map((token) => token.trim())
      return {
        symbol: fields[symbolIndex] ?? '',
        shares: Number(fields[sharesIndex] ?? 0),
        entryPrice: Number(fields[entryPriceIndex] ?? 0),
      }
    }),
  )
}

const portfolioToCsv = (entries: PortfolioEntry[]): string => {
  const lines = ['symbol,shares,entry_price']

  for (const entry of entries) {
    lines.push(`${entry.symbol},${entry.shares},${entry.entryPrice}`)
  }

  return `${lines.join('\n')}\n`
}

export const readPortfolioEntries = async (): Promise<PortfolioEntry[]> => {
  try {
    const content = await fs.readFile(PORTFOLIO_FILE, 'utf8')
    return parsePortfolioCsv(content)
  } catch {
    return []
  }
}

export const writePortfolioEntries = async (
  entries: PortfolioEntry[],
): Promise<PortfolioEntry[]> => {
  const sanitized = sanitizePortfolioEntries(entries)
  await fs.mkdir(path.dirname(PORTFOLIO_FILE), { recursive: true })
  await fs.writeFile(PORTFOLIO_FILE, portfolioToCsv(sanitized), 'utf8')
  return sanitized
}

export const readAlertThresholds = async (): Promise<AlertThresholdConfig> => {
  const raw = await readJson<AlertThresholdConfig>(ALERTS_FILE, FALLBACK_ALERTS)
  return {
    suddenDrop: {
      day: Number(raw.suddenDrop?.day ?? FALLBACK_ALERTS.suddenDrop.day),
      week: Number(raw.suddenDrop?.week ?? FALLBACK_ALERTS.suddenDrop.week),
      month: Number(raw.suddenDrop?.month ?? FALLBACK_ALERTS.suddenDrop.month),
    },
    sustainedRise: {
      day: Number(raw.sustainedRise?.day ?? FALLBACK_ALERTS.sustainedRise.day),
      week: Number(raw.sustainedRise?.week ?? FALLBACK_ALERTS.sustainedRise.week),
      month: Number(raw.sustainedRise?.month ?? FALLBACK_ALERTS.sustainedRise.month),
    },
    sustainedDrop: {
      day: Number(raw.sustainedDrop?.day ?? FALLBACK_ALERTS.sustainedDrop.day),
      week: Number(raw.sustainedDrop?.week ?? FALLBACK_ALERTS.sustainedDrop.week),
      month: Number(raw.sustainedDrop?.month ?? FALLBACK_ALERTS.sustainedDrop.month),
    },
    streak: {
      upDays: Number(raw.streak?.upDays ?? FALLBACK_ALERTS.streak.upDays),
      downDays: Number(raw.streak?.downDays ?? FALLBACK_ALERTS.streak.downDays),
    },
  }
}

const sanitizeSchedulerConfig = (config: Partial<SchedulerConfig>): SchedulerConfig => {
  const cron = String(config.cron ?? FALLBACK_SCHEDULER.cron).trim()
  const timezone = String(config.timezone ?? FALLBACK_SCHEDULER.timezone).trim()

  return {
    enabled: Boolean(config.enabled),
    cron: cron || FALLBACK_SCHEDULER.cron,
    timezone: timezone || FALLBACK_SCHEDULER.timezone,
    runCodexAfterRefresh: config.runCodexAfterRefresh ?? FALLBACK_SCHEDULER.runCodexAfterRefresh,
    searchEnabled: config.searchEnabled ?? FALLBACK_SCHEDULER.searchEnabled,
  }
}

export const readSchedulerConfig = async (): Promise<SchedulerConfig> => {
  const raw = await readJson<Partial<SchedulerConfig>>(SCHEDULER_FILE, FALLBACK_SCHEDULER)
  return sanitizeSchedulerConfig(raw)
}

export const writeSchedulerConfig = async (
  nextConfig: Partial<SchedulerConfig>,
): Promise<SchedulerConfig> => {
  const current = await readSchedulerConfig()
  const merged = sanitizeSchedulerConfig({
    ...current,
    ...nextConfig,
  })
  await writeJson(SCHEDULER_FILE, merged)
  return merged
}
