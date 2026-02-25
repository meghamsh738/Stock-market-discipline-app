import path from 'node:path'

const sourceRootOverride = process.env.STOCK_DISCIPLINE_SOURCE_ROOT?.trim()
const sourceRoot = path.resolve(sourceRootOverride || process.cwd())
const runtimeRootOverride = process.env.STOCK_DISCIPLINE_RUNTIME_ROOT?.trim()
const resourcesRoot = process.env.STOCK_DISCIPLINE_RESOURCES_DIR?.trim()

export const PROJECT_ROOT = runtimeRootOverride ? path.resolve(runtimeRootOverride) : sourceRoot

const bundledDataRoot = resourcesRoot ? path.join(path.resolve(resourcesRoot), 'app-data') : sourceRoot

export const CONFIG_DIR = path.join(PROJECT_ROOT, 'config')
export const DATA_DIR = path.join(PROJECT_ROOT, 'data')
export const OUTPUT_DIR = path.join(DATA_DIR, 'output')
export const SCHEMA_DIR = resourcesRoot
  ? path.join(bundledDataRoot, 'schemas')
  : path.join(PROJECT_ROOT, 'schemas')

export const BUNDLED_CONFIG_DIR = path.join(bundledDataRoot, 'config')
export const BUNDLED_DATA_DIR = path.join(bundledDataRoot, 'data')

export const WATCHLIST_FILE = path.join(CONFIG_DIR, 'watchlist.json')
export const ALERTS_FILE = path.join(CONFIG_DIR, 'alerts.json')
export const SCHEDULER_FILE = path.join(CONFIG_DIR, 'scheduler.json')
export const PORTFOLIO_FILE = path.join(DATA_DIR, 'portfolio.csv')

export const OUTPUT_FILES = {
  marketMatrixCsv: path.join(OUTPUT_DIR, 'market_matrix.csv'),
  portfolioSnapshotCsv: path.join(OUTPUT_DIR, 'portfolio_snapshot.csv'),
  alertsJson: path.join(OUTPUT_DIR, 'alerts.json'),
  alertsCsv: path.join(OUTPUT_DIR, 'alerts.csv'),
  newsJson: path.join(OUTPUT_DIR, 'news_today.json'),
  refreshJson: path.join(OUTPUT_DIR, 'refresh_result.json'),
  dailySummaryJson: path.join(OUTPUT_DIR, 'daily_summary.json'),
  codexLastMessage: path.join(OUTPUT_DIR, 'codex_last_message.json'),
  codexRawText: path.join(OUTPUT_DIR, 'codex_last_message_raw.txt'),
}

export const CODEX_SCHEMA_FILE = path.join(SCHEMA_DIR, 'codex-recommendation.schema.json')

export const BUNDLED_WATCHLIST_FILE = path.join(BUNDLED_CONFIG_DIR, 'watchlist.json')
export const BUNDLED_ALERTS_FILE = path.join(BUNDLED_CONFIG_DIR, 'alerts.json')
export const BUNDLED_SCHEDULER_FILE = path.join(BUNDLED_CONFIG_DIR, 'scheduler.json')
export const BUNDLED_PORTFOLIO_FILE = path.join(BUNDLED_DATA_DIR, 'portfolio.csv')
