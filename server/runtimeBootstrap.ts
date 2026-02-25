import fs from 'node:fs/promises'
import path from 'node:path'

import {
  ALERTS_FILE,
  BUNDLED_ALERTS_FILE,
  BUNDLED_PORTFOLIO_FILE,
  BUNDLED_SCHEDULER_FILE,
  BUNDLED_WATCHLIST_FILE,
  CONFIG_DIR,
  DATA_DIR,
  OUTPUT_DIR,
  PORTFOLIO_FILE,
  PROJECT_ROOT,
  SCHEDULER_FILE,
  WATCHLIST_FILE,
} from './paths'

const readSeedOrFallback = async (seedPath: string, fallback: string): Promise<string> => {
  try {
    const content = await fs.readFile(seedPath, 'utf8')
    return content.trim() ? content : fallback
  } catch {
    return fallback
  }
}

const writeIfMissing = async (
  targetPath: string,
  seedPath: string,
  fallback: string,
): Promise<void> => {
  try {
    await fs.access(targetPath)
    return
  } catch {
    const content = await readSeedOrFallback(seedPath, fallback)
    await fs.mkdir(path.dirname(targetPath), { recursive: true })
    await fs.writeFile(targetPath, content.endsWith('\n') ? content : `${content}\n`, 'utf8')
  }
}

export const ensureRuntimeFiles = async (): Promise<void> => {
  await fs.mkdir(PROJECT_ROOT, { recursive: true })
  await fs.mkdir(CONFIG_DIR, { recursive: true })
  await fs.mkdir(DATA_DIR, { recursive: true })
  await fs.mkdir(OUTPUT_DIR, { recursive: true })

  await Promise.all([
    writeIfMissing(WATCHLIST_FILE, BUNDLED_WATCHLIST_FILE, JSON.stringify({ symbols: [] }, null, 2)),
    writeIfMissing(
      ALERTS_FILE,
      BUNDLED_ALERTS_FILE,
      JSON.stringify(
        {
          suddenDrop: { day: 4, week: 8, month: 12 },
          sustainedRise: { day: 2, week: 5, month: 10 },
          sustainedDrop: { day: 2, week: 5, month: 9 },
          streak: { upDays: 3, downDays: 3 },
        },
        null,
        2,
      ),
    ),
    writeIfMissing(
      SCHEDULER_FILE,
      BUNDLED_SCHEDULER_FILE,
      JSON.stringify(
        {
          enabled: false,
          cron: '15 18 * * 1-5',
          timezone: 'America/New_York',
          runCodexAfterRefresh: true,
          searchEnabled: true,
        },
        null,
        2,
      ),
    ),
    writeIfMissing(PORTFOLIO_FILE, BUNDLED_PORTFOLIO_FILE, 'symbol,shares,entry_price'),
  ])
}
