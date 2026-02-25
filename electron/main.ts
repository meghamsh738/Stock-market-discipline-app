import { app, BrowserWindow, dialog, shell } from 'electron'
import { spawn, type ChildProcess } from 'node:child_process'
import { createRequire } from 'node:module'
import fs from 'node:fs/promises'
import type { Server } from 'node:http'
import net from 'node:net'
import path from 'node:path'

const DEFAULT_API_PORT = 8787
const API_HOST = '127.0.0.1'
const API_PORT_CANDIDATE_COUNT = 25
const HEALTH_TIMEOUT_MS = 30000
const HEALTH_RETRY_DELAY_MS = 500
const TRUE_VALUES = new Set(['1', 'true', 'yes', 'on'])
const FALSE_VALUES = new Set(['0', 'false', 'no', 'off'])

const requireFromMain = createRequire(import.meta.url)

let server: Server | null = null
let desktopLogPath: string | null = null
let telegramRemoteProcess: ChildProcess | null = null
let activeApiPort = DEFAULT_API_PORT

interface TelegramRemoteStatus {
  autostartEnabled: boolean
  started: boolean
  pid: number | null
  remoteDir: string
  command: string
  error?: string
}

const writeDesktopLog = async (message: string): Promise<void> => {
  if (!desktopLogPath) {
    return
  }

  try {
    await fs.mkdir(path.dirname(desktopLogPath), { recursive: true })
    await fs.appendFile(desktopLogPath, `[${new Date().toISOString()}] ${message}\n`, 'utf8')
  } catch {
    // Never crash the app because logging failed.
  }
}

const logInfo = (message: string): void => {
  console.log(message)
  void writeDesktopLog(`[info] ${message}`)
}

const logError = (message: string): void => {
  console.error(message)
  void writeDesktopLog(`[error] ${message}`)
}

const parseBooleanFlag = (raw: string | undefined, fallback: boolean): boolean => {
  if (!raw) {
    return fallback
  }

  const normalized = raw.trim().toLowerCase()
  if (TRUE_VALUES.has(normalized)) {
    return true
  }
  if (FALSE_VALUES.has(normalized)) {
    return false
  }
  return fallback
}

const sleep = async (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms)
  })

const toWslPath = (inputPath: string): string | null => {
  if (process.platform !== 'win32') {
    return null
  }

  const normalized = inputPath.replace(/\//g, '\\')
  const driveMatch = /^([A-Za-z]):\\(.*)$/.exec(normalized)
  if (!driveMatch) {
    return null
  }

  const drive = driveMatch[1].toLowerCase()
  const tail = driveMatch[2].replace(/\\/g, '/')
  return `/mnt/${drive}/${tail}`
}

const getApiBaseUrl = (): string => `http://${API_HOST}:${String(activeApiPort)}`

const getApiHealthUrl = (): string => `${getApiBaseUrl()}/api/health`

const getApiTelegramStatusCheckUrl = (): string => `${getApiBaseUrl()}/api/telegram/status-check`

const parsePreferredApiPort = (raw: string | undefined): number => {
  const parsed = Number.parseInt(raw?.trim() ?? '', 10)
  if (!Number.isFinite(parsed) || parsed < 1 || parsed > 65_535) {
    return DEFAULT_API_PORT
  }
  return parsed
}

const isLoopbackPortAvailable = async (port: number): Promise<boolean> =>
  await new Promise<boolean>((resolve) => {
    const tester = net.createServer()
    let settled = false

    const finish = (value: boolean): void => {
      if (settled) {
        return
      }
      settled = true
      resolve(value)
    }

    tester.once('error', () => {
      finish(false)
    })

    tester.once('listening', () => {
      tester.close(() => {
        finish(true)
      })
    })

    try {
      tester.listen({
        host: API_HOST,
        port,
        exclusive: true,
      })
    } catch {
      finish(false)
    }
  })

const selectApiPort = async (): Promise<number> => {
  const preferredPort = parsePreferredApiPort(process.env.STOCK_DISCIPLINE_API_PORT)

  for (let offset = 0; offset < API_PORT_CANDIDATE_COUNT; offset += 1) {
    const candidate = preferredPort + offset
    if (candidate > 65_535) {
      break
    }

    const available = await isLoopbackPortAvailable(candidate)
    if (available) {
      if (candidate !== preferredPort) {
        logInfo(
          `[backend] Preferred port ${String(preferredPort)} is busy. Using ${String(candidate)} instead.`,
        )
      }
      return candidate
    }
  }

  throw new Error(
    `Unable to find an available loopback port near ${String(preferredPort)} ` +
      `(checked ${String(API_PORT_CANDIDATE_COUNT)} ports).`,
  )
}

const isPortInUseError = (error: unknown): boolean =>
  typeof error === 'object' &&
  error !== null &&
  'code' in error &&
  (error as { code?: unknown }).code === 'EADDRINUSE'

const waitForServerHealth = async (): Promise<void> => {
  const startedAt = Date.now()

  while (Date.now() - startedAt < HEALTH_TIMEOUT_MS) {
    if (!server) {
      throw new Error('Backend server handle was not initialized.')
    }

    try {
      const response = await fetch(getApiHealthUrl())
      if (response.ok) {
        const payload = (await response.json().catch(() => null)) as
          | { ok?: boolean; service?: string }
          | null

        if (payload?.ok === true && payload.service === 'stockmarket-discipline-app') {
          return
        }
      }
    } catch {
      // Retry until timeout.
    }

    await sleep(HEALTH_RETRY_DELAY_MS)
  }

  throw new Error(`Backend did not become healthy within ${String(HEALTH_TIMEOUT_MS)}ms.`)
}

const getServerEntry = (): string => path.join(app.getAppPath(), 'build', 'server', 'index.cjs')

const getTelegramRemoteConfig = (): { enabled: boolean; remoteDir: string; script: string; command: string } => {
  const enabled = process.platform === 'win32' && parseBooleanFlag(process.env.STOCK_TELEGRAM_REMOTE_AUTOSTART, true)
  const remoteDir = process.env.STOCK_TELEGRAM_REMOTE_DIR?.trim() || 'C:\\codex-telegram'
  const script = process.env.STOCK_TELEGRAM_REMOTE_SCRIPT?.trim() || 'bridge.py'
  const pythonCommand = process.env.STOCK_TELEGRAM_REMOTE_PYTHON?.trim() || 'py -3'
  const command = `${pythonCommand} ${script}`

  return {
    enabled,
    remoteDir,
    script,
    command,
  }
}

const detectExistingTelegramRemotePid = async (): Promise<number | null> => {
  if (process.platform !== 'win32') {
    return null
  }

  return await new Promise<number | null>((resolve) => {
    const child = spawn(
      'powershell.exe',
      [
        '-NoProfile',
        '-Command',
        "$process = Get-CimInstance Win32_Process | Where-Object { $_.Name -match 'python|py' -and $_.CommandLine -match 'codex-telegram\\\\bridge\\.py' } | Select-Object -First 1; if ($process) { $process.ProcessId }",
      ],
      {
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'ignore'],
      },
    )

    let output = ''
    child.stdout?.on('data', (chunk: Buffer | string) => {
      output += String(chunk)
    })
    child.on('error', () => {
      resolve(null)
    })
    child.on('exit', () => {
      const pid = Number.parseInt(output.trim(), 10)
      resolve(Number.isFinite(pid) && pid > 0 ? pid : null)
    })
  })
}

const startTelegramRemote = async (): Promise<TelegramRemoteStatus> => {
  const config = getTelegramRemoteConfig()
  if (!config.enabled) {
    return {
      autostartEnabled: false,
      started: false,
      pid: null,
      remoteDir: config.remoteDir,
      command: config.command,
      error: 'Autostart disabled or unsupported platform.',
    }
  }

  if (telegramRemoteProcess && telegramRemoteProcess.exitCode === null) {
    return {
      autostartEnabled: true,
      started: true,
      pid: telegramRemoteProcess.pid ?? null,
      remoteDir: config.remoteDir,
      command: config.command,
      error: undefined,
    }
  }

  const existingPid = await detectExistingTelegramRemotePid()
  if (existingPid !== null) {
    logInfo(`[telegram-remote] already running (pid=${String(existingPid)}); skipping autostart.`)
    return {
      autostartEnabled: true,
      started: true,
      pid: existingPid,
      remoteDir: config.remoteDir,
      command: config.command,
      error: undefined,
    }
  }

  const scriptPath = path.join(config.remoteDir, config.script)
  try {
    await fs.access(scriptPath)
  } catch {
    const message = `Telegram remote script not found: ${scriptPath}`
    logError(message)
    return {
      autostartEnabled: true,
      started: false,
      pid: null,
      remoteDir: config.remoteDir,
      command: config.command,
      error: message,
    }
  }

  try {
    const runtimeRootWindows = path.join(app.getPath('userData'), 'runtime')
    const runtimeRootWsl = toWslPath(runtimeRootWindows)
    const telegramRemoteEnv: NodeJS.ProcessEnv = {
      ...process.env,
      STOCK_DISCIPLINE_RUNTIME_ROOT_WINDOWS: runtimeRootWindows,
    }
    if (runtimeRootWsl) {
      telegramRemoteEnv.STOCK_APP_RUNTIME_WSL_ROOT = runtimeRootWsl
    } else {
      logError(`[telegram-remote] Unable to convert runtime path to WSL format: ${runtimeRootWindows}`)
    }

    const child = spawn(config.command, {
      cwd: config.remoteDir,
      env: telegramRemoteEnv,
      shell: true,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    })

    child.stdout?.on('data', (chunk: Buffer | string) => {
      const message = String(chunk).trim()
      if (message) {
        logInfo(`[telegram-remote] ${message}`)
      }
    })
    child.stderr?.on('data', (chunk: Buffer | string) => {
      const message = String(chunk).trim()
      if (message) {
        logError(`[telegram-remote] ${message}`)
      }
    })
    child.on('error', (error: Error) => {
      logError(`[telegram-remote] process error: ${error.message}`)
    })
    child.on('exit', (code: number | null, signal: NodeJS.Signals | null) => {
      logInfo(`[telegram-remote] exited (code=${String(code)} signal=${String(signal)}).`)
      if (telegramRemoteProcess?.pid === child.pid) {
        telegramRemoteProcess = null
      }
    })

    telegramRemoteProcess = child
    const pid = child.pid ?? null
    if (pid === null) {
      const message = 'Telegram remote process started without a PID.'
      logError(message)
      return {
        autostartEnabled: true,
        started: false,
        pid: null,
        remoteDir: config.remoteDir,
        command: config.command,
        error: message,
      }
    }

    logInfo(`[telegram-remote] started (pid=${String(pid)}) in ${config.remoteDir}.`)
    return {
      autostartEnabled: true,
      started: true,
      pid,
      remoteDir: config.remoteDir,
      command: config.command,
      error: undefined,
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown telegram remote launch failure.'
    logError(`[telegram-remote] failed to start: ${message}`)
    return {
      autostartEnabled: true,
      started: false,
      pid: null,
      remoteDir: config.remoteDir,
      command: config.command,
      error: message,
    }
  }
}

const stopTelegramRemote = async (): Promise<void> => {
  const child = telegramRemoteProcess
  telegramRemoteProcess = null
  if (!child || child.exitCode !== null) {
    return
  }

  await new Promise<void>((resolve) => {
    let settled = false
    const finish = (): void => {
      if (settled) {
        return
      }
      settled = true
      resolve()
    }

    child.once('exit', () => {
      finish()
    })

    try {
      child.kill()
    } catch {
      finish()
      return
    }

    setTimeout(() => {
      if (child.exitCode === null) {
        try {
          child.kill('SIGKILL')
        } catch {
          // ignore
        }
      }
      finish()
    }, 3000)
  })
}

const sendStartupStatusCheck = async (remoteStatus: TelegramRemoteStatus): Promise<void> => {
  try {
    const response = await fetch(getApiTelegramStatusCheckUrl(), {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        context: 'desktop startup',
        startup: {
          checkedAt: new Date().toISOString(),
          desktopReady: true,
          backendReady: true,
          remoteAutostartEnabled: remoteStatus.autostartEnabled,
          remoteStarted: remoteStatus.started,
          remotePid: remoteStatus.pid,
          remoteDir: remoteStatus.remoteDir,
          remoteCommand: remoteStatus.command,
          remoteError: remoteStatus.error,
        },
      }),
    })

    if (!response.ok) {
      const body = await response.text()
      logError(`[startup-status] request failed (${response.status}): ${body}`)
      return
    }

    const payload = (await response.json()) as { sent?: boolean }
    logInfo(`[startup-status] completed. Telegram sent: ${String(payload.sent === true)}.`)
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown startup status failure.'
    logError(`[startup-status] failed: ${message}`)
  }
}

const startBackend = async (): Promise<void> => {
  if (server) {
    return
  }

  const runtimeRoot = path.join(app.getPath('userData'), 'runtime')
  const serverEntry = getServerEntry()

  await fs.access(serverEntry)

  activeApiPort = await selectApiPort()

  process.env.PORT = String(activeApiPort)
  process.env.STOCK_DISCIPLINE_RUNTIME_ROOT = runtimeRoot
  process.env.STOCK_DISCIPLINE_RESOURCES_DIR = process.resourcesPath
  process.env.STOCK_DISCIPLINE_SKIP_AUTOSTART = '1'

  const moduleExports = requireFromMain(serverEntry) as {
    startServer?: (options?: {
      port?: number
      host?: string
    }) => Promise<{ server: Server; port: number; host?: string }>
  }

  const startServer = moduleExports.startServer
  if (typeof startServer !== 'function') {
    throw new Error(`Invalid backend module export in ${serverEntry}.`)
  }

  let lastError: unknown = null

  for (let offset = 0; offset < API_PORT_CANDIDATE_COUNT; offset += 1) {
    const candidatePort = activeApiPort + offset
    if (candidatePort > 65_535) {
      break
    }

    try {
      const started = await startServer({ port: candidatePort, host: API_HOST })
      activeApiPort = started.port
      server = started.server
      if (candidatePort !== parsePreferredApiPort(process.env.STOCK_DISCIPLINE_API_PORT)) {
        logInfo(`[backend] Retried on port ${String(candidatePort)} after bind conflict.`)
      }
      logInfo(`Backend started on ${getApiBaseUrl()}.`)
      lastError = null
      break
    } catch (error) {
      lastError = error
      if (!isPortInUseError(error)) {
        throw error
      }
    }
  }

  if (!server) {
    if (lastError instanceof Error) {
      throw lastError
    }
    throw new Error('Unable to bind backend server to an available port.')
  }

  await waitForServerHealth()
}

const stopBackend = async (): Promise<void> => {
  if (!server) {
    return
  }

  await new Promise<void>((resolve) => {
    server?.close(() => {
      resolve()
    })
  })
  logInfo('Backend stopped.')
  server = null
}

const createMainWindow = async (): Promise<void> => {
  const win = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1080,
    minHeight: 720,
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      preload: path.join(app.getAppPath(), 'build', 'electron', 'preload.js'),
    },
  })

  const devRendererUrl = process.env.ELECTRON_RENDERER_URL?.trim()
  if (devRendererUrl) {
    const rendererUrl = new URL(devRendererUrl)
    rendererUrl.searchParams.set('apiPort', String(activeApiPort))
    await win.loadURL(rendererUrl.toString())
  } else {
    await win.loadFile(path.join(app.getAppPath(), 'dist', 'index.html'), {
      query: {
        apiPort: String(activeApiPort),
      },
    })
  }

  win.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url)
    return { action: 'deny' }
  })
}

const startDesktop = async (): Promise<void> => {
  desktopLogPath = path.join(app.getPath('userData'), 'logs', 'desktop.log')
  logInfo(`Desktop startup initiated. Log path: ${desktopLogPath}`)

  const remoteStatus = await startTelegramRemote()
  await startBackend()
  await createMainWindow()
  await sendStartupStatusCheck(remoteStatus)
}

app.whenReady().then(() => {
  void startDesktop().catch(async (error: unknown) => {
    const message = error instanceof Error ? error.message : 'Unknown startup failure.'
    logError(`Desktop startup failed: ${message}`)
    await dialog.showMessageBox({
      type: 'error',
      title: 'Startup failed',
      message: `${message}\n\nLog: ${desktopLogPath ?? '(not initialized)'}`,
    })
    app.quit()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})

app.on('before-quit', () => {
  void Promise.all([stopBackend(), stopTelegramRemote()])
})
