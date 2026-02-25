import { runCodexRecommendation } from '../codexRunner'

const main = async (): Promise<void> => {
  const result = await runCodexRecommendation({ searchEnabled: true })

  console.log('Codex recommendation generated')
  console.log(result.recommendation)
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : 'Unknown error'
  console.error(`Codex run failed: ${message}`)
  process.exit(1)
})
