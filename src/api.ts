import type {
  AskCodexResponse,
  ConfigResponse,
  PortfolioEntry,
  PortfolioUpdateResponse,
  RefreshResponse,
  SchedulerResponse,
  StatusResponse,
  WatchlistUpdateResponse,
} from './types'

const normalizeBaseUrl = (value: string): string => value.replace(/\/+$/, '')
const DEFAULT_DESKTOP_API_PORT = 8787

const resolveDesktopApiPort = (desktopApiPortRaw: string | undefined): number => {
  const parsed = Number.parseInt(desktopApiPortRaw?.trim() ?? '', 10)
  if (!Number.isFinite(parsed) || parsed < 1 || parsed > 65_535) {
    return DEFAULT_DESKTOP_API_PORT
  }
  return parsed
}

export const resolveApiBaseUrlForProtocol = (
  protocol: string | undefined,
  configuredBaseUrlRaw: string | undefined,
  desktopApiPortRaw?: string,
): string => {
  const configuredBaseUrl = configuredBaseUrlRaw?.trim()
  if (configuredBaseUrl) {
    return normalizeBaseUrl(configuredBaseUrl)
  }

  if (protocol === 'file:') {
    return `http://127.0.0.1:${String(resolveDesktopApiPort(desktopApiPortRaw))}`
  }

  return ''
}

const resolveApiBaseUrl = (): string =>
  resolveApiBaseUrlForProtocol(
    typeof window !== 'undefined' ? window.location.protocol : undefined,
    import.meta.env.VITE_API_BASE_URL,
    typeof window !== 'undefined' && window.location.protocol === 'file:'
      ? new URLSearchParams(window.location.search).get('apiPort') ?? undefined
      : undefined,
  )

const API_BASE_URL = resolveApiBaseUrl()

const resolveEndpoint = (path: string): string => (API_BASE_URL ? `${API_BASE_URL}${path}` : path)

const parseResponsePayload = async (
  response: Response,
): Promise<{ payload: { ok?: boolean; error?: string }; raw: string }> => {
  const raw = await response.text()

  if (!raw.trim()) {
    return {
      payload: {},
      raw,
    }
  }

  try {
    return {
      payload: JSON.parse(raw) as { ok?: boolean; error?: string },
      raw,
    }
  } catch {
    throw new Error(
      `Server returned non-JSON response (${response.status} ${response.statusText}). ` +
        `Check backend logs and API availability.`,
    )
  }
}

const jsonRequest = async <T>(path: string, init?: RequestInit): Promise<T> => {
  let response: Response
  const endpoint = resolveEndpoint(path)

  try {
    response = await fetch(endpoint, {
      ...init,
      headers: {
        'content-type': 'application/json',
        ...(init?.headers ?? {}),
      },
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown network failure.'
    throw new Error(
      `Unable to reach backend for ${endpoint}. Verify API server is running ` +
        `(desktop default: http://127.0.0.1:${String(DEFAULT_DESKTOP_API_PORT)}). ` +
        `Original error: ${message}`,
    )
  }

  const { payload, raw } = await parseResponsePayload(response)

  if (!raw.trim()) {
    throw new Error(
      `Empty response from ${endpoint} (${response.status} ${response.statusText}). ` +
        `Backend may have timed out or crashed.`,
    )
  }

  if (!response.ok || payload.ok === false) {
    throw new Error(
      payload.error ?? `Request failed for ${endpoint} (${response.status} ${response.statusText}).`,
    )
  }

  return payload as T
}

export const fetchStatus = (): Promise<StatusResponse> => jsonRequest<StatusResponse>('/api/status')

export const fetchConfig = (): Promise<ConfigResponse> => jsonRequest<ConfigResponse>('/api/config')

export const refreshData = (): Promise<RefreshResponse> =>
  jsonRequest<RefreshResponse>('/api/refresh', {
    method: 'POST',
    body: JSON.stringify({}),
  })

export const refreshEarningsData = (): Promise<RefreshResponse> =>
  jsonRequest<RefreshResponse>('/api/refresh/earnings', {
    method: 'POST',
    body: JSON.stringify({}),
  })

export const askCodex = (params: {
  refreshFirst: boolean
  searchEnabled: boolean
}): Promise<AskCodexResponse> =>
  jsonRequest<AskCodexResponse>('/api/ask-codex', {
    method: 'POST',
    body: JSON.stringify(params),
  })

export const updateWatchlist = (symbols: string[]): Promise<WatchlistUpdateResponse> =>
  jsonRequest<WatchlistUpdateResponse>('/api/config/watchlist', {
    method: 'PUT',
    body: JSON.stringify({ symbols }),
  })

export const updatePortfolio = (entries: PortfolioEntry[]): Promise<PortfolioUpdateResponse> =>
  jsonRequest<PortfolioUpdateResponse>('/api/config/portfolio', {
    method: 'PUT',
    body: JSON.stringify({ entries }),
  })

export const updateScheduler = (schedulerPatch: {
  enabled?: boolean
  cron?: string
  timezone?: string
  runCodexAfterRefresh?: boolean
  searchEnabled?: boolean
}): Promise<SchedulerResponse> =>
  jsonRequest<SchedulerResponse>('/api/scheduler', {
    method: 'PUT',
    body: JSON.stringify(schedulerPatch),
  })

export const runSchedulerNow = (): Promise<SchedulerResponse> =>
  jsonRequest<SchedulerResponse>('/api/scheduler/run-now', {
    method: 'POST',
    body: JSON.stringify({}),
  })
