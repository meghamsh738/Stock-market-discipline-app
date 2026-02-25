import type { CodexRecommendation } from './codexRunner'
import type { RefreshResult } from './dataPipeline'

const TELEGRAM_TEXT_LIMIT = 3900
const TRUE_VALUES = new Set(['1', 'true', 'yes', 'on'])
const FALSE_VALUES = new Set(['0', 'false', 'no', 'off'])
const DEFAULT_API_BASE_URL = 'https://api.telegram.org'

export type TelegramTrigger = 'startup' | 'refresh' | 'ask-codex' | 'scheduler'

export interface TelegramConfig {
  enabled: boolean
  botToken: string
  chatId: string
  apiBaseUrl: string
  sendOnStartup: boolean
  sendOnRefresh: boolean
  sendOnAskCodex: boolean
  sendOnScheduler: boolean
}

export interface RefreshTelegramOptions {
  refreshResult: RefreshResult
  trigger: Extract<TelegramTrigger, 'refresh' | 'scheduler'>
  context: string
}

export interface CodexTelegramOptions {
  refreshResult: RefreshResult | null
  recommendation: CodexRecommendation
  source: 'schema' | 'stdout' | 'fallback'
  warnings: string[]
  trigger: Extract<TelegramTrigger, 'ask-codex' | 'scheduler'>
  context: string
}

export interface StartupStatus {
  checkedAt: string
  desktopReady: boolean
  backendReady: boolean
  remoteAutostartEnabled: boolean
  remoteStarted: boolean
  remotePid: number | null
  remoteDir?: string
  remoteCommand?: string
  remoteError?: string | null
}

export interface StartupTelegramOptions {
  status: StartupStatus
  trigger: 'startup'
  context: string
}

const parseBooleanFlag = (raw: string | undefined, fallback: boolean): boolean => {
  if (!raw) {
    return fallback
  }

  const normalized = raw.trim().toLowerCase()
  if (TRUE_VALUES.has(normalized)) {
    return true
  }
  if (FALSE_VALUES.has(normalized)) {
    return false
  }
  return fallback
}

export const truncateForTelegram = (text: string, maxLength = TELEGRAM_TEXT_LIMIT): string => {
  if (text.length <= maxLength) {
    return text
  }

  const suffix = '\n… (truncated)'
  return `${text.slice(0, maxLength - suffix.length)}${suffix}`
}

const formatPct = (value: number | null): string => {
  if (value === null || !Number.isFinite(value)) {
    return 'n/a'
  }
  return `${value >= 0 ? '+' : ''}${value.toFixed(2)}%`
}

const formatCurrency = (value: number | null): string => {
  if (value === null || !Number.isFinite(value)) {
    return 'n/a'
  }
  return `${value >= 0 ? '+' : ''}$${Math.abs(value).toFixed(2)}`
}

const firstItems = (items: string[], max = 3): string[] => items.filter(Boolean).slice(0, max)

export const readTelegramConfig = (): TelegramConfig => ({
  enabled: parseBooleanFlag(process.env.TELEGRAM_ENABLED, true),
  botToken: process.env.TELEGRAM_BOT_TOKEN?.trim() ?? '',
  chatId:
    process.env.TELEGRAM_CHAT_ID?.trim() ?? process.env.TELEGRAM_ALLOWED_CHAT_ID?.trim() ?? '',
  apiBaseUrl: (process.env.TELEGRAM_API_BASE_URL?.trim() || DEFAULT_API_BASE_URL).replace(
    /\/+$/,
    '',
  ),
  sendOnStartup: parseBooleanFlag(process.env.TELEGRAM_SEND_ON_STARTUP, true),
  sendOnRefresh: parseBooleanFlag(process.env.TELEGRAM_SEND_ON_REFRESH, false),
  sendOnAskCodex: parseBooleanFlag(process.env.TELEGRAM_SEND_ON_ASK_CODEX, true),
  sendOnScheduler: parseBooleanFlag(process.env.TELEGRAM_SEND_ON_SCHEDULER, true),
})

export const isTelegramConfigured = (config: TelegramConfig = readTelegramConfig()): boolean =>
  config.enabled && Boolean(config.botToken) && Boolean(config.chatId)

const shouldSendForTrigger = (config: TelegramConfig, trigger: TelegramTrigger): boolean => {
  if (!isTelegramConfigured(config)) {
    return false
  }

  switch (trigger) {
    case 'startup':
      return config.sendOnStartup
    case 'refresh':
      return config.sendOnRefresh
    case 'ask-codex':
      return config.sendOnAskCodex
    case 'scheduler':
      return config.sendOnScheduler
    default:
      return false
  }
}

const withTimeout = async (url: string, init: RequestInit, timeoutMs = 15000): Promise<Response> => {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)

  try {
    return await fetch(url, {
      ...init,
      signal: controller.signal,
    })
  } finally {
    clearTimeout(timer)
  }
}

export const formatRefreshTelegramMessage = (options: RefreshTelegramOptions): string => {
  const { refreshResult, context } = options
  const topMovers = firstItems(
    refreshResult.summary.topMovers.map((mover) => `${mover.symbol} ${formatPct(mover.pct1d)}`),
  )
  const topAlerts = firstItems(
    refreshResult.summary.topAlerts.map((alert) => `${alert.symbol} ${alert.window} ${alert.severity}`),
  )
  const portfolioReturn = formatPct(refreshResult.summary.portfolioSummary.totalReturnPct)
  const portfolioPnl = formatCurrency(refreshResult.summary.portfolioSummary.totalUnrealizedPnl)

  const lines = [
    `Stockmarket Discipline Update (${context})`,
    `Generated: ${refreshResult.generatedAt}`,
    `Symbols tracked: ${String(refreshResult.summary.symbolsTracked)}`,
    `Alerts: ${String(refreshResult.summary.alertsCount)}`,
    `Top movers: ${topMovers.length > 0 ? topMovers.join(', ') : 'none'}`,
    `Top alerts: ${topAlerts.length > 0 ? topAlerts.join(' | ') : 'none'}`,
    `Portfolio return: ${portfolioReturn}`,
    `Portfolio P/L: ${portfolioPnl}`,
  ]

  return truncateForTelegram(lines.join('\n'))
}

export const formatCodexTelegramMessage = (options: CodexTelegramOptions): string => {
  const { recommendation, refreshResult, source, warnings, context } = options

  const highPriority = firstItems(
    recommendation.highPriorityActions.map(
      (item) => `${item.symbol}: ${item.action} (${item.confidence})`,
    ),
  )
  const riskFlags = firstItems(
    recommendation.riskFlags.map((item) => `${item.symbol}: ${item.risk} (${item.severity})`),
  )
  const checklist = firstItems(recommendation.disciplineChecklist, 4)
  const warningLine =
    warnings.length > 0 ? firstItems(warnings, 1)[0] : source === 'fallback' ? 'Fallback guidance used.' : 'none'

  const lines = [
    `Codex Recommendation (${context})`,
    `Generated: ${recommendation.generatedAt}`,
    `Source: ${source}`,
    `Warnings: ${warningLine}`,
    refreshResult
      ? `Summary: ${String(refreshResult.summary.symbolsTracked)} symbols, ${String(
          refreshResult.summary.alertsCount,
        )} alerts`
      : 'Summary: refresh result unavailable',
    `High-priority actions: ${highPriority.length > 0 ? highPriority.join(' | ') : 'none'}`,
    `Risk flags: ${riskFlags.length > 0 ? riskFlags.join(' | ') : 'none'}`,
    `Checklist: ${checklist.length > 0 ? checklist.join(' | ') : 'none'}`,
  ]

  return truncateForTelegram(lines.join('\n'))
}

const formatFlag = (value: boolean): string => (value ? 'yes' : 'no')

export const formatStartupTelegramMessage = (options: StartupTelegramOptions): string => {
  const { status, context } = options
  const lines = [
    `Stockmarket Discipline Startup (${context})`,
    `Checked: ${status.checkedAt}`,
    `Desktop ready: ${formatFlag(status.desktopReady)}`,
    `Backend ready: ${formatFlag(status.backendReady)}`,
    `Telegram remote autostart: ${formatFlag(status.remoteAutostartEnabled)}`,
    `Telegram remote running: ${formatFlag(status.remoteStarted)}`,
    `Telegram remote pid: ${status.remotePid ?? 'n/a'}`,
  ]

  if (status.remoteDir) {
    lines.push(`Remote dir: ${status.remoteDir}`)
  }
  if (status.remoteCommand) {
    lines.push(`Remote command: ${status.remoteCommand}`)
  }
  if (status.remoteError) {
    lines.push(`Remote error: ${status.remoteError}`)
  }

  return truncateForTelegram(lines.join('\n'))
}

const sendTelegramTextMessage = async (message: string, config: TelegramConfig): Promise<void> => {
  const endpoint = `${config.apiBaseUrl}/bot${config.botToken}/sendMessage`
  const response = await withTimeout(endpoint, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      chat_id: config.chatId,
      text: truncateForTelegram(message),
      disable_web_page_preview: true,
    }),
  })

  const raw = await response.text()

  if (!response.ok) {
    throw new Error(`Telegram send failed (${response.status}): ${raw || response.statusText}`)
  }

  if (!raw.trim()) {
    return
  }

  try {
    const payload = JSON.parse(raw) as { ok?: boolean; description?: string }
    if (payload.ok !== true) {
      throw new Error(payload.description ?? 'Telegram API returned ok=false')
    }
  } catch (error) {
    if (error instanceof Error) {
      throw error
    }
    throw new Error('Telegram API returned non-JSON response')
  }
}

export const notifyRefreshViaTelegram = async (
  options: RefreshTelegramOptions,
): Promise<boolean> => {
  const config = readTelegramConfig()
  if (!shouldSendForTrigger(config, options.trigger)) {
    return false
  }

  await sendTelegramTextMessage(formatRefreshTelegramMessage(options), config)
  return true
}

export const notifyCodexViaTelegram = async (options: CodexTelegramOptions): Promise<boolean> => {
  const config = readTelegramConfig()
  if (!shouldSendForTrigger(config, options.trigger)) {
    return false
  }

  await sendTelegramTextMessage(formatCodexTelegramMessage(options), config)
  return true
}

export const notifyStartupViaTelegram = async (
  options: StartupTelegramOptions,
): Promise<boolean> => {
  const config = readTelegramConfig()
  if (!shouldSendForTrigger(config, options.trigger)) {
    return false
  }

  await sendTelegramTextMessage(formatStartupTelegramMessage(options), config)
  return true
}

export { parseBooleanFlag }
