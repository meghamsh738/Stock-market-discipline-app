import { refreshMarketData } from '../dataPipeline'

const main = async (): Promise<void> => {
  const result = await refreshMarketData()

  console.log('Refresh complete')
  console.log(`Generated at: ${result.generatedAt}`)
  console.log(`Symbols tracked: ${result.summary.symbolsTracked}`)
  console.log(`Alerts: ${result.summary.alertsCount}`)
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : 'Unknown error'
  console.error(`Refresh failed: ${message}`)
  process.exit(1)
})
