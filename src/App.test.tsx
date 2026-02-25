import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import App from './App'

const mockApi = (statusPayload: unknown): void => {
  vi.restoreAllMocks()

  vi.spyOn(window, 'fetch').mockImplementation(async (input: RequestInfo | URL) => {
    const url = String(input)

    if (url.includes('/api/status')) {
      const payload = statusPayload
      return {
        ok: true,
        text: async () => JSON.stringify(payload),
        json: async () => payload,
      } as Response
    }

    if (url.includes('/api/config')) {
      const payload = {
        ok: true,
        watchlist: { symbols: ['AAPL', 'MSFT'] },
        portfolio: [
          { symbol: 'AAPL', shares: 5, entryPrice: 180 },
          { symbol: 'MSFT', shares: 2, entryPrice: 400 },
        ],
        scheduler: {
          config: {
            enabled: false,
            cron: '15 18 * * 1-5',
            timezone: 'America/New_York',
            runCodexAfterRefresh: true,
            searchEnabled: true,
          },
          isRunning: false,
          lastRunAt: null,
          lastSuccessAt: null,
          lastError: null,
        },
      }

      return {
        ok: true,
        text: async () => JSON.stringify(payload),
        json: async () => payload,
      } as Response
    }

    return {
      ok: false,
      json: async () => ({
        ok: false,
        error: `Unexpected endpoint in test: ${url}`,
      }),
      text: async () =>
        JSON.stringify({
          ok: false,
          error: `Unexpected endpoint in test: ${url}`,
        }),
    } as Response
  })
}

beforeEach(() => {
  mockApi({
    ok: true,
    summary: null,
    latestRefresh: null,
  })
})

describe('App', () => {
  it('renders app heading and initial empty state', async () => {
    render(<App />)

    expect(screen.getByTestId('app-title')).toHaveTextContent(
      /Daily Discipline Signals \+ Codex Intelligence/i,
    )

    expect(await screen.findByTestId('empty-state')).toBeInTheDocument()
    expect(screen.getByTestId('watchlist-input')).toBeInTheDocument()
    expect(screen.getByTestId('refresh-earnings-button')).toBeInTheDocument()
    expect(screen.getByTestId('save-scheduler-button')).toBeInTheDocument()
  })

  it('shows earnings dates and helper section when dataset exists', async () => {
    mockApi({
      ok: true,
      summary: {
        generatedAt: '2026-02-13T17:30:00.000Z',
        symbolsTracked: 3,
        alertsCount: 0,
        topAlerts: [],
        topMovers: [{ symbol: 'AAPL', pct1d: 1.2 }],
        portfolioSummary: {
          totalCostBasis: 1000,
          totalMarketValue: 1100,
          totalUnrealizedPnl: 100,
          totalReturnPct: 10,
        },
      },
      latestRefresh: {
        generatedAt: '2026-02-13T17:30:00.000Z',
        metrics: [
          {
            symbol: 'AAPL',
            latestDate: '2026-02-13',
            nextEarningsDate: '2026-02-20',
            nextEarningsSession: 'after-hours',
            earningsVolatility4qPct: 4.2,
            earningsVolatilitySampleSize: 4,
            earningsDataSource: 'finnhub',
            latestClose: 185.1,
            pct1d: 1.2,
            pct1w: 3.4,
            pct1m: 5.6,
            streakUpDays: 2,
            streakDownDays: 0,
            drawdownFrom30dHigh: -1.1,
            trend: 'up',
            availablePoints: 100,
            sma20: 180,
            sma50: 170,
            rsi14: 57.2,
            macd: 1.1,
            macdSignal: 0.9,
            macdHistogram: 0.2,
            distanceFromSma20Pct: 2.8,
            distanceFromSma50Pct: 8.9,
          },
          {
            symbol: 'MSFT',
            latestDate: '2026-02-13',
            nextEarningsDate: null,
            nextEarningsSession: null,
            earningsVolatility4qPct: null,
            earningsVolatilitySampleSize: 0,
            earningsDataSource: 'none',
            latestClose: 410,
            pct1d: -0.8,
            pct1w: 1.5,
            pct1m: 6.2,
            streakUpDays: 0,
            streakDownDays: 1,
            drawdownFrom30dHigh: -4.3,
            trend: 'mixed',
            availablePoints: 100,
            sma20: 405,
            sma50: 390,
            rsi14: 49.1,
            macd: 0.7,
            macdSignal: 0.8,
            macdHistogram: -0.1,
            distanceFromSma20Pct: 1.2,
            distanceFromSma50Pct: 5.1,
          },
          {
            symbol: 'NVDA',
            latestDate: '2026-02-13',
            nextEarningsDate: '2026-03-01',
            nextEarningsSession: 'pre-market',
            earningsVolatility4qPct: 5.3,
            earningsVolatilitySampleSize: 4,
            earningsDataSource: 'nasdaq',
            latestClose: 750,
            pct1d: 2.4,
            pct1w: 7.1,
            pct1m: 12.4,
            streakUpDays: 4,
            streakDownDays: 0,
            drawdownFrom30dHigh: -2.2,
            trend: 'up',
            availablePoints: 100,
            sma20: 710,
            sma50: 680,
            rsi14: 63,
            macd: 2.4,
            macdSignal: 1.6,
            macdHistogram: 0.8,
            distanceFromSma20Pct: 5.6,
            distanceFromSma50Pct: 10.2,
          },
        ],
        alerts: [],
        news: [],
        portfolio: {
          positions: [
            {
              symbol: 'AAPL',
              shares: 5,
              entryPrice: 180,
              marketPrice: 185.1,
              costBasis: 900,
              marketValue: 925.5,
              unrealizedPnl: 25.5,
              returnPct: 2.83,
            },
          ],
          summary: {
            totalCostBasis: 900,
            totalMarketValue: 925.5,
            totalUnrealizedPnl: 25.5,
            totalReturnPct: 2.83,
          },
        },
        summary: {
          generatedAt: '2026-02-13T17:30:00.000Z',
          symbolsTracked: 3,
          alertsCount: 0,
          topAlerts: [],
          topMovers: [{ symbol: 'AAPL', pct1d: 1.2 }],
          portfolioSummary: {
            totalCostBasis: 900,
            totalMarketValue: 925.5,
            totalUnrealizedPnl: 25.5,
            totalReturnPct: 2.83,
          },
        },
      },
    })

    render(<App />)

    expect(await screen.findByTestId('watchlist-table')).toBeInTheDocument()
    expect(screen.getByText('Next Earnings')).toBeInTheDocument()
    expect(screen.getByTestId('watchlist-earnings-AAPL')).toHaveTextContent('Feb')
    expect(screen.getByTestId('watchlist-earnings-MSFT')).toHaveTextContent('n/a')

    expect(screen.getByTestId('earnings-helper')).toBeInTheDocument()
    expect(screen.getByTestId('earnings-helper-AAPL')).toBeInTheDocument()
    expect(screen.getByTestId('earnings-missing')).toHaveTextContent('MSFT')
    expect(screen.getByTestId('pre-earnings-helper')).toBeInTheDocument()
  })
})
