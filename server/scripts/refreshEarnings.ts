import { refreshEarningsData } from '../dataPipeline'

const main = async (): Promise<void> => {
  const result = await refreshEarningsData()

  console.log('Earnings refresh complete')
  console.log(`Generated at: ${result.generatedAt}`)
  console.log(`Symbols tracked: ${result.summary.symbolsTracked}`)
  console.log(`Alerts: ${result.summary.alertsCount}`)
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : 'Unknown error'
  console.error(`Earnings refresh failed: ${message}`)
  process.exit(1)
})
