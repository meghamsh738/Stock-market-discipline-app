import { describe, expect, it } from 'vitest'

import type { CodexRecommendation } from './codexRunner'
import type { RefreshResult } from './dataPipeline'
import {
  formatCodexTelegramMessage,
  formatRefreshTelegramMessage,
  formatStartupTelegramMessage,
  parseBooleanFlag,
  truncateForTelegram,
} from './telegram'

const refreshFixture = (): RefreshResult => ({
  generatedAt: '2026-02-18T17:30:00.000Z',
  metrics: [],
  alerts: [],
  news: [],
  portfolio: {
    positions: [],
    summary: {
      totalCostBasis: 1000,
      totalMarketValue: 1120,
      totalUnrealizedPnl: 120,
      totalReturnPct: 12,
    },
  },
  summary: {
    generatedAt: '2026-02-18T17:30:00.000Z',
    symbolsTracked: 3,
    alertsCount: 2,
    topAlerts: [
      {
        id: 'alert-1',
        symbol: 'AAPL',
        window: '1D',
        direction: 'down',
        severity: 'warning',
        value: -3.2,
        threshold: -3,
        message: 'AAPL dropped hard.',
      },
    ],
    topMovers: [
      { symbol: 'AAPL', pct1d: 1.2 },
      { symbol: 'MSFT', pct1d: -0.7 },
    ],
    portfolioSummary: {
      totalCostBasis: 1000,
      totalMarketValue: 1120,
      totalUnrealizedPnl: 120,
      totalReturnPct: 12,
    },
  },
})

const recommendationFixture = (): CodexRecommendation => ({
  generatedAt: '2026-02-18T17:40:00.000Z',
  highPriorityActions: [
    {
      symbol: 'AAPL',
      action: 'Trim 10% into strength',
      rationale: 'Momentum stretched above SMA20.',
      confidence: 'high',
    },
  ],
  profitTakingCandidates: [],
  dipEntryCandidates: [],
  riskFlags: [
    {
      symbol: 'MSFT',
      risk: 'Weakening momentum',
      severity: 'medium',
    },
  ],
  macroView: 'Mixed but manageable.',
  disciplineChecklist: ['Respect position sizing', 'Avoid revenge trades'],
  disclaimer: 'Not financial advice.',
})

describe('telegram helpers', () => {
  it('parses boolean env-style flags', () => {
    expect(parseBooleanFlag('true', false)).toBe(true)
    expect(parseBooleanFlag('0', true)).toBe(false)
    expect(parseBooleanFlag(undefined, true)).toBe(true)
    expect(parseBooleanFlag('not-a-bool', false)).toBe(false)
  })

  it('formats refresh notifications', () => {
    const message = formatRefreshTelegramMessage({
      refreshResult: refreshFixture(),
      trigger: 'refresh',
      context: 'manual refresh',
    })

    expect(message).toContain('Stockmarket Discipline Update (manual refresh)')
    expect(message).toContain('Symbols tracked: 3')
    expect(message).toContain('Top movers: AAPL +1.20%, MSFT -0.70%')
    expect(message).toContain('Top alerts: AAPL 1D warning')
  })

  it('formats codex notifications with source and warnings', () => {
    const message = formatCodexTelegramMessage({
      refreshResult: refreshFixture(),
      recommendation: recommendationFixture(),
      source: 'fallback',
      warnings: ['Codex command timed out'],
      trigger: 'ask-codex',
      context: 'manual ask-codex',
    })

    expect(message).toContain('Codex Recommendation (manual ask-codex)')
    expect(message).toContain('Source: fallback')
    expect(message).toContain('Warnings: Codex command timed out')
    expect(message).toContain('High-priority actions: AAPL: Trim 10% into strength (high)')
  })

  it('formats startup status notifications', () => {
    const message = formatStartupTelegramMessage({
      trigger: 'startup',
      context: 'desktop startup',
      status: {
        checkedAt: '2026-02-18T17:45:00.000Z',
        desktopReady: true,
        backendReady: true,
        remoteAutostartEnabled: true,
        remoteStarted: true,
        remotePid: 43210,
        remoteDir: 'C:\\codex-telegram',
        remoteCommand: 'py -3 bridge.py',
      },
    })

    expect(message).toContain('Stockmarket Discipline Startup (desktop startup)')
    expect(message).toContain('Desktop ready: yes')
    expect(message).toContain('Telegram remote running: yes')
    expect(message).toContain('Remote command: py -3 bridge.py')
  })

  it('truncates oversized telegram messages', () => {
    const oversized = 'x'.repeat(5000)
    const truncated = truncateForTelegram(oversized, 200)

    expect(truncated.length).toBeLessThanOrEqual(200)
    expect(truncated).toContain('(truncated)')
  })
})
