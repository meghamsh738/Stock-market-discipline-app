# Telegram Bot Setup (Windows + WSL)

This guide covers the full Telegram setup for this project:

- creating a Telegram bot with BotFather
- getting your chat ID safely
- configuring Windows environment variables
- running the `C:\codex-telegram\bridge.py` helper (Telegram buttons/menu)
- verifying the desktop app and Telegram use the same runtime data

The screenshots in this guide are **redacted examples** (synthetic values) so you can copy the steps
without exposing private portfolio data or bot credentials.

## Before You Start

You need:

- Windows (for the desktop app + Telegram bridge)
- WSL installed and working (`wsl`)
- Python 3.11+ on Windows (`python --version`)
- Node.js 20+ in WSL
- This repo cloned in WSL (recommended path used in examples):
  - `E:\coding projects\Stock-market-discipline-app`
  - WSL path: `/mnt/e/coding projects/Stock-market-discipline-app`

## Privacy / Safety Checklist

Do this before pushing to GitHub:

- Never commit bot tokens or chat IDs into source files.
- Do not commit local generated outputs from `data/output/` (already ignored in `.gitignore`).
- Do not commit personal portfolio entries in `data/portfolio.csv` unless intentionally sharing sample data.
- Keep runtime data in the desktop app runtime folder:
  - `%APPDATA%\stockmarket-discipline-app\runtime`
- Treat screenshots as sensitive if they contain:
  - bot token
  - chat ID
  - portfolio holdings/entry prices
  - generated recommendations

## Architecture (What Sends What)

There are two Telegram-related parts:

1. **App backend notifications** (inside this repo)
- Sends startup / refresh / ask-codex summaries directly to Telegram using `TELEGRAM_*` env vars.
- This is why you can receive a startup message even if buttons do not work.

2. **Telegram bridge (`C:\codex-telegram\bridge.py`)**
- Handles Telegram button/menu actions (`Run Analysis`, `Refresh Data`, `Dashboard`, etc.).
- Runs on Windows Python and calls the app workflows in WSL.
- Reads the desktop runtime data so Telegram reflects the same values shown in the app.

## 1) Create the Telegram Bot (BotFather)

In Telegram:

1. Open **@BotFather**
2. Send `/newbot`
3. Choose a bot name
4. Choose a bot username (must end with `bot`)
5. Copy the bot token (looks like `123456789:AA...`)

Optional (recommended):

1. Send `/setdescription` and `/setabouttext`
2. Send `/setuserpic`
3. For a private bot used only in your chat, keep access restricted to your chat ID in the bridge

Redacted example screenshot:

![BotFather setup (redacted)](assets/telegram-setup/01-botfather-create-bot.svg)

## 2) Get Your Telegram Chat ID

Use PowerShell (replace `<BOT_TOKEN>` with the real token only in your local shell):

```powershell
Invoke-RestMethod "https://api.telegram.org/bot<BOT_TOKEN>/getUpdates"
```

How to get a result:

1. Start a chat with your bot
2. Send any message (for example: `hello`)
3. Re-run `getUpdates`
4. Copy `message.chat.id`

Notes:

- For one-to-one chats, the ID is usually a positive number.
- For groups, the chat ID is often negative (for example `-100...`).

## 3) Set Windows Environment Variables (Telegram + Bridge)

Use **Windows PowerShell** (user-scoped env vars):

```powershell
# Required Telegram credentials (used by app notifications and bridge)
[Environment]::SetEnvironmentVariable('TELEGRAM_BOT_TOKEN', '<YOUR_BOT_TOKEN>', 'User')
[Environment]::SetEnvironmentVariable('TELEGRAM_CHAT_ID', '<YOUR_CHAT_ID>', 'User')

# Bridge-compatible fallback (optional, but useful if your bridge expects this)
[Environment]::SetEnvironmentVariable('TELEGRAM_ALLOWED_CHAT_ID', '<YOUR_CHAT_ID>', 'User')

# Windows Python command used by desktop bridge autostart
# Use "python" if "py -3" is not recognized in packaged app logs.
[Environment]::SetEnvironmentVariable('STOCK_TELEGRAM_REMOTE_PYTHON', 'python', 'User')

# WSL repo path used by the Telegram bridge
[Environment]::SetEnvironmentVariable('STOCK_APP_WSL_CWD', '/mnt/e/coding projects/Stock-market-discipline-app', 'User')

# Optional explicit runtime root (desktop app now passes this automatically on bridge launch)
[Environment]::SetEnvironmentVariable('STOCK_APP_RUNTIME_WSL_ROOT', '/mnt/c/Users/<WindowsUser>/AppData/Roaming/stockmarket-discipline-app/runtime', 'User')
```

Verify (without printing secrets):

```powershell
[pscustomobject]@{
  TELEGRAM_BOT_TOKEN_PRESENT       = -not [string]::IsNullOrWhiteSpace([Environment]::GetEnvironmentVariable('TELEGRAM_BOT_TOKEN','User'))
  TELEGRAM_CHAT_ID_PRESENT         = -not [string]::IsNullOrWhiteSpace([Environment]::GetEnvironmentVariable('TELEGRAM_CHAT_ID','User'))
  TELEGRAM_ALLOWED_CHAT_ID_PRESENT = -not [string]::IsNullOrWhiteSpace([Environment]::GetEnvironmentVariable('TELEGRAM_ALLOWED_CHAT_ID','User'))
  STOCK_TELEGRAM_REMOTE_PYTHON     = [Environment]::GetEnvironmentVariable('STOCK_TELEGRAM_REMOTE_PYTHON','User')
  STOCK_APP_WSL_CWD                = [Environment]::GetEnvironmentVariable('STOCK_APP_WSL_CWD','User')
  STOCK_APP_RUNTIME_WSL_ROOT       = [Environment]::GetEnvironmentVariable('STOCK_APP_RUNTIME_WSL_ROOT','User')
} | Format-List
```

Redacted example screenshot:

![Windows env vars (redacted)](assets/telegram-setup/02-windows-env-vars.svg)

## 4) Set Up the Telegram Bridge (`C:\codex-telegram`)

The bridge is a separate local helper project and is **not** stored in this repo.

Expected path (default used by the desktop app autostart):

- `C:\codex-telegram\bridge.py`

Install dependency (Windows Python):

```powershell
cd C:\codex-telegram
python -m pip install "python-telegram-bot>=21,<22"
```

Optional validation:

```powershell
cd C:\codex-telegram
python -m py_compile bridge.py
```

Manual bridge test (recommended before relying on autostart):

```powershell
cd C:\codex-telegram
python bridge.py
```

What to expect:

- Process stays running
- You can message the bot and use the menu/buttons
- `/start` should show the configured WSL workdir and runtime data root

## 5) Launch the Desktop App and Verify Telegram Integration

1. Close all existing Stockmarket Discipline App windows/processes
2. Launch the app (desktop shortcut or installed app)
3. Wait for the startup Telegram status message
4. In Telegram, send `/start`
5. Confirm the bridge reports the correct paths

You should see something like:

- `Stock app workdir: /mnt/e/coding projects/Stock-market-discipline-app`
- `Runtime data root: /mnt/c/Users/<WindowsUser>/AppData/Roaming/stockmarket-discipline-app/runtime`

Redacted example screenshot:

![Telegram bridge /start response (redacted)](assets/telegram-setup/03-bridge-start-response.svg)

## 6) Make Telegram and App Show the Same Values

The desktop app UI reads/writes runtime files in:

- `%APPDATA%\stockmarket-discipline-app\runtime`

Telegram bridge actions (Dashboard / Top Alerts / Top Movers / Portfolio / Run Analysis) should read the
same runtime files.

If the values differ:

1. Confirm `/start` shows the runtime path above
2. Click **Refresh Data** in the app (or use Telegram `Refresh Data`)
3. Re-check Telegram `Dashboard` / `Portfolio`

Important:

- Telegram dashboard-style buttons read the latest generated `refresh_result.json`
- If you change watchlist/portfolio in the app UI but do not refresh yet, Telegram may still show older
  generated output

## Troubleshooting

### Startup Telegram message arrives, but Telegram buttons do nothing

Likely cause:

- App notifications work, but the bridge (`bridge.py`) is not running

Check desktop log:

- `%APPDATA%\stockmarket-discipline-app\logs\desktop.log`

Common fix:

- Set `STOCK_TELEGRAM_REMOTE_PYTHON=python` (user env var)
- Restart the desktop app

Error you may see:

- `[telegram-remote] 'py' is not recognized as an internal or external command`

### Telegram values do not match the app UI

Likely cause:

- Bridge is reading repo `config/data` instead of the desktop runtime folder

Check:

- Telegram `/start` output shows the runtime data root
- Desktop app log shows bridge startup succeeded

### Bot replies “Not authorized.”

Cause:

- `TELEGRAM_ALLOWED_CHAT_ID` (or `TELEGRAM_CHAT_ID`) does not match your current chat ID

Fix:

- Re-check `getUpdates`
- Update the env vars
- Restart the bridge (or restart the desktop app)

### Tailscale note (multiple apps on one machine)

If you run multiple local apps (for example Codrex, EasyLabSuite/LabNotebook, and this app):

- Use **unique local ports** for each app
- Use separate Tailscale `serve` mappings / hostnames / paths
- Avoid reusing the same port unless bind addresses are intentionally separated and you understand the impact

## Files and Code References

- App-side Telegram notification helpers: `server/telegram.ts`
- App-side Telegram routes: `server/index.ts`
- Desktop bridge autostart logic: `electron/main.ts`
- Desktop runtime path logic: `server/paths.ts`
- External bridge (local machine, not in this repo): `C:\codex-telegram\bridge.py`
