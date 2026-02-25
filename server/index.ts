import cors from 'cors'
import express from 'express'
import type { Server } from 'node:http'

import {
  readPortfolioEntries,
  readWatchlist,
  writePortfolioEntries,
  writeWatchlist,
  type SchedulerConfig,
} from './configStore'
import { runCodexRecommendation } from './codexRunner'
import {
  readLatestRefreshResult,
  readLatestSummary,
  refreshEarningsData,
  refreshMarketData,
} from './dataPipeline'
import { buildFallbackRecommendation } from './fallbackRecommendation'
import { getSchedulerState, initScheduler, runSchedulerNow, updateScheduler } from './scheduler'
import {
  isTelegramConfigured,
  notifyCodexViaTelegram,
  notifyRefreshViaTelegram,
  notifyStartupViaTelegram,
  readTelegramConfig,
  type StartupStatus,
} from './telegram'
import { ensureRuntimeFiles } from './runtimeBootstrap'

interface StartServerOptions {
  port?: number
  host?: string
}

const errorMessage = (error: unknown, fallback: string): string =>
  error instanceof Error ? error.message : fallback

const notifyTelegram = (context: string, job: Promise<boolean>): void => {
  void job.catch((error: unknown) => {
    const message = error instanceof Error ? error.message : 'Unknown telegram failure.'
    console.warn(`[telegram:${context}] ${message}`)
  })
}

const DEFAULT_PORT = 8787

let schedulerInitialized = false

const schedulerTask = async (config: SchedulerConfig, trigger: string): Promise<void> => {
  const refreshResult = await refreshMarketData()

  if (!config.runCodexAfterRefresh) {
    notifyTelegram(
      `scheduler:${trigger}`,
      notifyRefreshViaTelegram({
        refreshResult,
        trigger: 'scheduler',
        context: `scheduler ${trigger} refresh`,
      }),
    )
    return
  }

  try {
    const codexResult = await runCodexRecommendation({ searchEnabled: config.searchEnabled })
    notifyTelegram(
      `scheduler:${trigger}`,
      notifyCodexViaTelegram({
        refreshResult,
        recommendation: codexResult.recommendation,
        source: codexResult.source,
        warnings: codexResult.warnings,
        trigger: 'scheduler',
        context: `scheduler ${trigger}`,
      }),
    )
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown scheduler codex failure.'
    const fallback = buildFallbackRecommendation(refreshResult, message)
    console.warn(`[scheduler:${trigger}] Codex failed; fallback generated.`)
    console.warn(fallback.disciplineChecklist.join(' | '))
    notifyTelegram(
      `scheduler:${trigger}`,
      notifyCodexViaTelegram({
        refreshResult,
        recommendation: fallback,
        source: 'fallback',
        warnings: [message],
        trigger: 'scheduler',
        context: `scheduler ${trigger}`,
      }),
    )
  }
}

const ensureScheduler = async (): Promise<void> => {
  if (schedulerInitialized) {
    return
  }
  await initScheduler(schedulerTask)
  schedulerInitialized = true
}

const normalizeStartupStatus = (input: Partial<StartupStatus> | undefined): StartupStatus => ({
  checkedAt:
    typeof input?.checkedAt === 'string' && input.checkedAt.trim()
      ? input.checkedAt
      : new Date().toISOString(),
  desktopReady: input?.desktopReady === true,
  backendReady: input?.backendReady !== false,
  remoteAutostartEnabled: input?.remoteAutostartEnabled === true,
  remoteStarted: input?.remoteStarted === true,
  remotePid: typeof input?.remotePid === 'number' && Number.isFinite(input.remotePid) ? input.remotePid : null,
  remoteDir: typeof input?.remoteDir === 'string' && input.remoteDir.trim() ? input.remoteDir : undefined,
  remoteCommand:
    typeof input?.remoteCommand === 'string' && input.remoteCommand.trim()
      ? input.remoteCommand
      : undefined,
  remoteError:
    typeof input?.remoteError === 'string' && input.remoteError.trim() ? input.remoteError : undefined,
})

const createApiApp = (): express.Express => {
  const app = express()

  app.use(cors())
  app.use(express.json({ limit: '1mb' }))

  app.get('/api/status', async (_request, response) => {
    try {
      const [summary, refreshResult] = await Promise.all([
        readLatestSummary(),
        readLatestRefreshResult(),
      ])

      response.json({
        ok: true,
        summary,
        latestRefresh: refreshResult,
      })
    } catch (error) {
      response.status(500).json({
        ok: false,
        error: errorMessage(error, 'Unknown status read failure.'),
      })
    }
  })

  app.get('/api/config', async (_request, response) => {
    try {
      const [watchlist, portfolio, scheduler] = await Promise.all([
        readWatchlist(),
        readPortfolioEntries(),
        Promise.resolve(getSchedulerState()),
      ])

      response.json({
        ok: true,
        watchlist,
        portfolio,
        scheduler,
      })
    } catch (error) {
      response.status(500).json({
        ok: false,
        error: errorMessage(error, 'Unknown config read failure.'),
      })
    }
  })

  app.put('/api/config/watchlist', async (request, response) => {
    const body = request.body as { symbols?: string[] }

    if (!Array.isArray(body.symbols)) {
      response.status(400).json({
        ok: false,
        error: 'watchlist symbols must be an array.',
      })
      return
    }

    const watchlist = await writeWatchlist(body.symbols)

    response.json({
      ok: true,
      watchlist,
    })
  })

  app.put('/api/config/portfolio', async (request, response) => {
    const body = request.body as {
      entries?: Array<{
        symbol: string
        shares: number
        entryPrice: number
      }>
    }

    if (!Array.isArray(body.entries)) {
      response.status(400).json({
        ok: false,
        error: 'portfolio entries must be an array.',
      })
      return
    }

    const portfolio = await writePortfolioEntries(body.entries)

    response.json({
      ok: true,
      portfolio,
    })
  })

  app.get('/api/scheduler', (_request, response) => {
    response.json({
      ok: true,
      scheduler: getSchedulerState(),
    })
  })

  app.put('/api/scheduler', async (request, response) => {
    const body = request.body as Partial<SchedulerConfig>

    try {
      const scheduler = await updateScheduler(body)
      response.json({
        ok: true,
        scheduler,
      })
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown scheduler update failure.'
      response.status(400).json({
        ok: false,
        error: message,
      })
    }
  })

  app.post('/api/scheduler/run-now', async (_request, response) => {
    try {
      const scheduler = await runSchedulerNow()
      response.json({
        ok: true,
        scheduler,
      })
    } catch (error) {
      response.status(500).json({
        ok: false,
        error: errorMessage(error, 'Unknown scheduler run failure.'),
      })
    }
  })

  app.post('/api/refresh', async (_request, response) => {
    try {
      const refreshResult = await refreshMarketData()

      notifyTelegram(
        'manual-refresh',
        notifyRefreshViaTelegram({
          refreshResult,
          trigger: 'refresh',
          context: 'manual refresh',
        }),
      )

      response.json({
        ok: true,
        refreshResult,
      })
    } catch (error) {
      response.status(500).json({
        ok: false,
        error: errorMessage(error, 'Unknown refresh failure.'),
      })
    }
  })

  app.post('/api/refresh/earnings', async (_request, response) => {
    try {
      const refreshResult = await refreshEarningsData()

      notifyTelegram(
        'earnings-refresh',
        notifyRefreshViaTelegram({
          refreshResult,
          trigger: 'refresh',
          context: 'manual earnings refresh',
        }),
      )

      response.json({
        ok: true,
        refreshResult,
      })
    } catch (error) {
      response.status(500).json({
        ok: false,
        error: errorMessage(error, 'Unknown earnings refresh failure.'),
      })
    }
  })

  app.post('/api/ask-codex', async (request, response) => {
    const body = request.body as {
      refreshFirst?: boolean
      searchEnabled?: boolean
    }

    const refreshFirst = body.refreshFirst ?? false
    const searchEnabled = body.searchEnabled ?? true

    try {
      let refreshResult = refreshFirst ? await refreshMarketData() : await readLatestRefreshResult()

      if (!refreshResult) {
        refreshResult = await refreshMarketData()
      }

      try {
        const codexResult = await runCodexRecommendation({ searchEnabled })

        notifyTelegram(
          'ask-codex',
          notifyCodexViaTelegram({
            refreshResult,
            recommendation: codexResult.recommendation,
            source: codexResult.source,
            warnings: codexResult.warnings,
            trigger: 'ask-codex',
            context: 'manual ask-codex',
          }),
        )

        response.json({
          ok: true,
          refreshResult,
          codexResult,
        })
      } catch (codexError) {
        const message = codexError instanceof Error ? codexError.message : 'Unknown codex failure.'
        const fallback = buildFallbackRecommendation(refreshResult, message)

        notifyTelegram(
          'ask-codex',
          notifyCodexViaTelegram({
            refreshResult,
            recommendation: fallback,
            source: 'fallback',
            warnings: [message],
            trigger: 'ask-codex',
            context: 'manual ask-codex',
          }),
        )

        response.json({
          ok: true,
          refreshResult,
          codexResult: {
            recommendation: fallback,
            raw: JSON.stringify(fallback, null, 2),
            source: 'fallback',
            warnings: [message],
          },
        })
      }
    } catch (error) {
      response.status(500).json({
        ok: false,
        error: errorMessage(error, 'Unknown ask-codex failure.'),
      })
    }
  })

  app.get('/api/telegram/status', (_request, response) => {
    const config = readTelegramConfig()
    response.json({
      ok: true,
      telegram: {
        enabled: config.enabled,
        configured: isTelegramConfigured(config),
        chatIdConfigured: Boolean(config.chatId),
        botTokenConfigured: Boolean(config.botToken),
        sendOnStartup: config.sendOnStartup,
        sendOnRefresh: config.sendOnRefresh,
        sendOnAskCodex: config.sendOnAskCodex,
        sendOnScheduler: config.sendOnScheduler,
        apiBaseUrl: config.apiBaseUrl,
      },
    })
  })

  app.post('/api/telegram/status-check', async (request, response) => {
    const body = request.body as {
      context?: string
      startup?: Partial<StartupStatus>
    }

    const context =
      typeof body.context === 'string' && body.context.trim() ? body.context.trim() : 'desktop startup'
    const status = normalizeStartupStatus(body.startup)

    try {
      const sent = await notifyStartupViaTelegram({
        status,
        trigger: 'startup',
        context,
      })

      response.json({
        ok: true,
        sent,
        status,
      })
    } catch (error) {
      response.status(500).json({
        ok: false,
        error: errorMessage(error, 'Unknown telegram status-check failure.'),
      })
    }
  })

  app.get('/api/health', (_request, response) => {
    response.json({
      ok: true,
      service: 'stockmarket-discipline-app',
    })
  })

  app.use((error: unknown, _request: express.Request, response: express.Response): void => {
    if (response.headersSent) {
      return
    }

    const statusCode =
      typeof error === 'object' &&
      error !== null &&
      'status' in error &&
      typeof (error as { status?: unknown }).status === 'number'
        ? Number((error as { status: number }).status)
        : 500

    response.status(statusCode >= 400 ? statusCode : 500).json({
      ok: false,
      error: errorMessage(error, 'Unexpected server failure.'),
    })
  })

  return app
}

export const startServer = async (
  options: StartServerOptions = {},
): Promise<{ app: express.Express; server: Server; port: number; host?: string }> => {
  await ensureRuntimeFiles()
  await ensureScheduler()

  const app = createApiApp()
  const port = Number(options.port ?? process.env.PORT ?? DEFAULT_PORT)
  const host = typeof options.host === 'string' && options.host.trim() ? options.host.trim() : undefined

  const server = await new Promise<Server>((resolve, reject) => {
    const listener = app.listen(port, host, () => {
      const address = listener.address()
      const actualPort =
        typeof address === 'object' && address !== null && 'port' in address ? address.port : port
      const hostLabel =
        typeof address === 'object' && address !== null && 'address' in address
          ? address.address
          : host ?? 'localhost'
      console.log(`API listening on http://${hostLabel}:${String(actualPort)}`)
      resolve(listener)
    })

    listener.once('error', (error: unknown) => {
      reject(error)
    })
  })

  const address = server.address()
  const actualPort =
    typeof address === 'object' && address !== null && 'port' in address ? address.port : port

  return { app, server, port: actualPort, host }
}

if (process.env.STOCK_DISCIPLINE_SKIP_AUTOSTART !== '1') {
  void startServer().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : 'Unknown startup failure.'
    console.error(`Startup failed: ${message}`)
    process.exit(1)
  })
}
