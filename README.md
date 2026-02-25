# Stockmarket Discipline App

Local-first stock discipline tracker with:

- daily watchlist refresh (prices + news)
- tunable alerts across 1D/1W/1M + streaks
- technical indicators (`RSI14`, `SMA20`, `SMA50`, `MACD`)
- portfolio P/L tracking from your entries
- in-app watchlist + portfolio editor
- scheduler support (cron + timezone)
- an **Ask Codex** action that runs the local Codex CLI with web search enabled by default
- fallback recommendation mode if Codex output is empty/unavailable

## What this app does

1. Reads config and portfolio:

- `config/watchlist.json`
- `config/alerts.json`
- `config/scheduler.json`
- `data/portfolio.csv`

2. Generates fresh outputs in `data/output/`:

- `market_matrix.csv` (Excel-friendly)
- `portfolio_snapshot.csv`
- `alerts.csv` + `alerts.json`
- `news_today.json`
- `refresh_result.json`
- `codex_last_message.json`

3. Runs Codex CLI for recommendations using those local files.

Privacy note:

- `data/output/` is intentionally ignored in Git because it can contain private portfolio snapshots,
  generated recommendations, and market/news context from your local runs.
- The packaged desktop app writes runtime config/data under your Windows user profile app-data folder
  (`%APPDATA%\\stockmarket-discipline-app\\runtime`), not back into the repo.

## Requirements

- Node.js 20+
- Codex CLI installed and authenticated (`codex login`)

## Quick start

```bash
npm install
npm run dev
```

This starts:

- frontend: `http://localhost:5173`
- backend API: `http://localhost:8787`

## Key scripts

```bash
npm run refresh:data     # fetch data and recompute matrix/alerts/indicators
npm run refresh:earnings # refresh earnings fields + earnings risk alerts only
npm run ask:codex        # run Codex recommendation from latest files
npm run test:unit:ci     # run unit tests once
npm run lint             # eslint
npm run format:check     # prettier check
npm run build            # typecheck + frontend build
npm run package:win      # build Windows installer .exe (NSIS)
```

## Windows desktop `.exe` packaging

This repo can be packaged as an Electron desktop app while keeping API + Codex features.

```bash
npm install
npm run package:win
```

Output artifacts are written to:

- `release/Stockmarket-Discipline-App-Setup-<version>.exe`

Runtime behavior in packaged app:

- Local API runs inside the desktop app on `http://127.0.0.1:8787`
- Writable files live under your Windows user profile app-data runtime folder
- Seed `config/`, `data/`, and `schemas/` are bundled from this repo
- `Ask Codex` still requires Codex CLI installed/authenticated on the target machine (`codex login`)

Optional environment keys for broader earnings coverage:

- `FINNHUB_API_KEY`
- `POLYGON_API_KEY`

Optional environment keys for Telegram notifications:

- `TELEGRAM_BOT_TOKEN` (required for Telegram delivery)
- `TELEGRAM_CHAT_ID` (required for Telegram delivery)
  - fallback supported: `TELEGRAM_ALLOWED_CHAT_ID` (for compatibility with existing codex-telegram bridge setups)
- `TELEGRAM_ENABLED` (`true`/`false`, default: `true`)
- `TELEGRAM_SEND_ON_STARTUP` (`true`/`false`, default: `true`)
- `TELEGRAM_SEND_ON_REFRESH` (`true`/`false`, default: `false`)
- `TELEGRAM_SEND_ON_ASK_CODEX` (`true`/`false`, default: `true`)
- `TELEGRAM_SEND_ON_SCHEDULER` (`true`/`false`, default: `true`)
- `TELEGRAM_API_BASE_URL` (optional override, default: `https://api.telegram.org`)

Telegram behavior:

- desktop startup can push a status-check message when `TELEGRAM_SEND_ON_STARTUP=true`.
- `POST /api/refresh` and `POST /api/refresh/earnings` can push summary updates when
  `TELEGRAM_SEND_ON_REFRESH=true`.
- `POST /api/ask-codex` can push recommendation summaries when
  `TELEGRAM_SEND_ON_ASK_CODEX=true`.
- scheduler runs can push refresh/codex summaries when `TELEGRAM_SEND_ON_SCHEDULER=true`.

Desktop auto-launch for Telegram remote (`C:\codex-telegram\bridge.py`):

- `STOCK_TELEGRAM_REMOTE_AUTOSTART` (`true`/`false`, default: `true`, Windows desktop only)
- `STOCK_TELEGRAM_REMOTE_DIR` (default: `C:\codex-telegram`)
- `STOCK_TELEGRAM_REMOTE_SCRIPT` (default: `bridge.py`)
- `STOCK_TELEGRAM_REMOTE_PYTHON` (default: `py -3`)

If bridge autostart succeeds, the desktop app sends a startup status check through
`POST /api/telegram/status-check`.

Detailed setup (bot creation + Windows env vars + bridge + screenshots):

- `docs/telegram-bot-setup.md`

## App workflow

1. Open app and add/remove symbols in **Manage Watchlist**.
2. Add positions in **Portfolio Entries** and save.
3. Click **Refresh Data** to regenerate matrix + alerts.
4. Click **Ask Codex** to get recommendations.
5. Optional: enable **Automation Scheduler** for daily runs.

## Codex integration details

Primary call pattern:

```bash
codex --search exec --cd <project-root> --sandbox read-only --output-schema schemas/codex-recommendation.schema.json ...
```

If schema-mode output is empty/unparsable, backend retries via stdout-mode.
If Codex still fails, backend returns deterministic fallback guidance from local metrics.

## API endpoints

- `GET /api/status`
- `GET /api/telegram/status`
- `POST /api/telegram/status-check`
- `POST /api/refresh`
- `POST /api/refresh/earnings`
- `POST /api/ask-codex`
- `GET /api/config`
- `PUT /api/config/watchlist`
- `PUT /api/config/portfolio`
- `GET /api/scheduler`
- `PUT /api/scheduler`
- `POST /api/scheduler/run-now`

## Free-data caveats

- Price data uses Stooq daily candles.
- News uses Google News RSS.
- These are suitable for daily discipline workflows, not guaranteed real-time trading precision.

## Not financial advice

This app provides data summaries and discipline suggestions. Final trade decisions and risk management remain your responsibility.
