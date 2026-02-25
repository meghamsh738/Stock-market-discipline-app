import { describe, expect, it } from 'vitest'
import {
  buildPortfolioSnapshots,
  buildSymbolMetrics,
  evaluateAlerts,
  type AlertThresholdConfig,
  summarizePortfolio,
} from './discipline'

describe('discipline metrics and alerts', () => {
  const thresholds: AlertThresholdConfig = {
    suddenDrop: { day: 4, week: 8, month: 12 },
    sustainedRise: { day: 2, week: 5, month: 10 },
    sustainedDrop: { day: 2, week: 5, month: 9 },
    streak: { upDays: 3, downDays: 3 },
  }

  it('computes percentage changes and streaks', () => {
    const metrics = buildSymbolMetrics('TEST', [
      { date: '2026-02-01', close: 100 },
      { date: '2026-02-02', close: 104 },
      { date: '2026-02-03', close: 108 },
      { date: '2026-02-04', close: 112 },
      { date: '2026-02-05', close: 115 },
      { date: '2026-02-06', close: 118 },
    ])

    expect(metrics.latestClose).toBe(118)
    expect(metrics.pct1d).toBe(2.61)
    expect(metrics.pct1w).toBe(18)
    expect(metrics.streakUpDays).toBe(5)
    expect(metrics.streakDownDays).toBe(0)
    expect(metrics.trend).toBe('up')
    expect(metrics.rsi14).toBeNull()
  })

  it('raises alerts for sudden drops and streak weakness', () => {
    const metrics = buildSymbolMetrics('DROP', [
      { date: '2026-02-01', close: 125 },
      { date: '2026-02-02', close: 121 },
      { date: '2026-02-03', close: 116 },
      { date: '2026-02-04', close: 112 },
      { date: '2026-02-05', close: 107 },
      { date: '2026-02-06', close: 100 },
    ])

    const alerts = evaluateAlerts(metrics, thresholds)

    expect(alerts.some((alert) => alert.window === '1D' && alert.direction === 'down')).toBe(true)
    expect(alerts.some((alert) => alert.window === 'STREAK' && alert.direction === 'down')).toBe(
      true,
    )
  })

  it('computes indicators when enough history is present', () => {
    const history = Array.from({ length: 80 }, (_, index) => ({
      date: `2026-01-${String((index % 28) + 1).padStart(2, '0')}`,
      close: 100 + index * 0.8 + (index % 5 === 0 ? -1.2 : 0.9),
    }))

    const metrics = buildSymbolMetrics('IND', history)

    expect(metrics.sma20).not.toBeNull()
    expect(metrics.sma50).not.toBeNull()
    expect(metrics.rsi14).not.toBeNull()
    expect(metrics.macd).not.toBeNull()
    expect(metrics.macdSignal).not.toBeNull()
    expect(metrics.macdHistogram).not.toBeNull()

    expect(metrics.rsi14!).toBeGreaterThan(45)
    expect(metrics.distanceFromSma20Pct).not.toBeNull()
    expect(metrics.distanceFromSma50Pct).not.toBeNull()
  })

  it('keeps the next earnings date when it is provided', () => {
    const metrics = buildSymbolMetrics(
      'EARN',
      [
        { date: '2026-02-01', close: 50 },
        { date: '2026-02-02', close: 51 },
      ],
      {
        nextEarningsDate: '2026-03-05',
      },
    )

    expect(metrics.nextEarningsDate).toBe('2026-03-05')
  })

  it('summarizes portfolio values against market metrics', () => {
    const metricMap = new Map([
      [
        'AAPL',
        buildSymbolMetrics('AAPL', [
          { date: '2026-02-01', close: 180 },
          { date: '2026-02-02', close: 181 },
        ]),
      ],
      [
        'MSFT',
        buildSymbolMetrics('MSFT', [
          { date: '2026-02-01', close: 405 },
          { date: '2026-02-02', close: 400 },
        ]),
      ],
    ])

    const snapshots = buildPortfolioSnapshots(
      [
        { symbol: 'AAPL', shares: 10, entryPrice: 170 },
        { symbol: 'MSFT', shares: 5, entryPrice: 410 },
      ],
      metricMap,
    )

    const summary = summarizePortfolio(snapshots)

    expect(summary.totalCostBasis).toBe(3750)
    expect(summary.totalMarketValue).toBe(3810)
    expect(summary.totalUnrealizedPnl).toBe(60)
    expect(summary.totalReturnPct).toBe(1.6)
  })
})
