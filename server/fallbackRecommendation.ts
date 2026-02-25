import type { CodexRecommendation } from './codexRunner'
import type { RefreshResult } from './dataPipeline'

const topByMagnitude = (
  values: Array<{ symbol: string; score: number }>,
  limit: number,
): string[] => {
  return values
    .sort((left, right) => Math.abs(right.score) - Math.abs(left.score))
    .slice(0, limit)
    .map((item) => item.symbol)
}

export const buildFallbackRecommendation = (
  refreshResult: RefreshResult,
  reason: string,
): CodexRecommendation => {
  const generatedAt = new Date().toISOString()
  const metricsBySymbol = new Map(refreshResult.metrics.map((metric) => [metric.symbol, metric]))

  const criticalDown = refreshResult.alerts.filter(
    (alert) => alert.severity === 'critical' && alert.direction === 'down',
  )
  const riskSymbols = [...new Set(criticalDown.map((alert) => alert.symbol))]

  const profitCandidates = refreshResult.portfolio.positions
    .filter((position) => (position.returnPct ?? -999) >= 20)
    .map((position) => {
      const metric = metricsBySymbol.get(position.symbol)
      const reasonParts = [
        `Unrealized return ${position.returnPct?.toFixed(2) ?? 'n/a'}%`,
        metric ? `1W ${metric.pct1w ?? 0}%` : '1W n/a',
      ]

      return {
        symbol: position.symbol,
        reason: reasonParts.join(', '),
        suggestedDiscipline: 'Trim 10-20% in strength and keep a trailing stop on the remainder.',
      }
    })

  const dipCandidates = refreshResult.metrics
    .filter((metric) => (metric.pct1w ?? 0) <= -8 && (metric.rsi14 ?? 100) <= 38)
    .slice(0, 3)
    .map((metric) => ({
      symbol: metric.symbol,
      reason: `1W drop ${metric.pct1w ?? 0}% with RSI ${metric.rsi14 ?? 'n/a'}.`,
      invalidator: 'Avoid entry if fresh critical down alerts continue for 2+ sessions.',
    }))

  const highPriorityActions: CodexRecommendation['highPriorityActions'] = []

  for (const symbol of riskSymbols.slice(0, 3)) {
    const metric = metricsBySymbol.get(symbol)
    highPriorityActions.push({
      symbol,
      action: 'Reduce risk and avoid averaging down aggressively.',
      rationale: `Critical downside alerts active. 1W ${metric?.pct1w ?? 'n/a'}%, 1M ${metric?.pct1m ?? 'n/a'}%.`,
      confidence: 'medium',
    })
  }

  for (const candidate of profitCandidates.slice(0, 2)) {
    highPriorityActions.push({
      symbol: candidate.symbol,
      action: 'Take partial profits into momentum.',
      rationale: candidate.reason,
      confidence: 'medium',
    })
  }

  if (highPriorityActions.length === 0) {
    const movers = topByMagnitude(
      refreshResult.metrics
        .filter((metric) => metric.pct1d !== null)
        .map((metric) => ({ symbol: metric.symbol, score: metric.pct1d ?? 0 })),
      2,
    )

    for (const symbol of movers) {
      const metric = metricsBySymbol.get(symbol)
      highPriorityActions.push({
        symbol,
        action: 'Hold discipline; wait for clearer setup before sizing up.',
        rationale: `Current move is ${metric?.pct1d ?? 0}% in 1D with mixed portfolio-level signals.`,
        confidence: 'low',
      })
    }
  }

  const riskFlags = refreshResult.metrics
    .filter((metric) => (metric.pct1m ?? 0) <= -10 || metric.streakDownDays >= 3)
    .slice(0, 4)
    .map((metric) => ({
      symbol: metric.symbol,
      risk: `1M ${metric.pct1m ?? 0}% and streakDownDays ${metric.streakDownDays}.`,
      severity: ((metric.pct1m ?? 0) <= -12 ? 'high' : 'medium') as 'low' | 'medium' | 'high',
    }))

  return {
    generatedAt,
    highPriorityActions,
    profitTakingCandidates: profitCandidates,
    dipEntryCandidates: dipCandidates,
    riskFlags,
    macroView:
      'Fallback mode used: recommendations are rule-based from your latest matrix, alerts, and portfolio snapshot.',
    disciplineChecklist: [
      'Keep position sizing fixed for new entries until critical alerts decline.',
      'Take partial profits on extended winners rather than full exits.',
      'Avoid averaging down unless downside momentum weakens.',
      'Re-run refresh and Codex after major market-moving news.',
      `Fallback reason: ${reason}`,
    ],
    disclaimer:
      'This fallback recommendation is deterministic and informational, not financial advice.',
  }
}
