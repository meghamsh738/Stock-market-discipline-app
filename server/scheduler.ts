import cron, { type ScheduledTask } from 'node-cron'

import { readSchedulerConfig, type SchedulerConfig, writeSchedulerConfig } from './configStore'

type SchedulerTrigger = 'startup' | 'scheduled' | 'manual'

type SchedulerAction = (config: SchedulerConfig, trigger: SchedulerTrigger) => Promise<void>

export interface SchedulerState {
  config: SchedulerConfig
  isRunning: boolean
  lastRunAt: string | null
  lastSuccessAt: string | null
  lastError: string | null
}

let scheduledTask: ScheduledTask | null = null
let currentConfig: SchedulerConfig | null = null
let schedulerAction: SchedulerAction | null = null

const state: SchedulerState = {
  config: {
    enabled: false,
    cron: '15 18 * * 1-5',
    timezone: 'America/New_York',
    runCodexAfterRefresh: true,
    searchEnabled: true,
  },
  isRunning: false,
  lastRunAt: null,
  lastSuccessAt: null,
  lastError: null,
}

const teardownTask = (): void => {
  if (!scheduledTask) {
    return
  }
  scheduledTask.stop()
  scheduledTask.destroy()
  scheduledTask = null
}

const applySchedule = (config: SchedulerConfig): void => {
  teardownTask()

  if (!config.enabled) {
    return
  }

  if (!cron.validate(config.cron)) {
    throw new Error(`Invalid cron expression: ${config.cron}`)
  }

  scheduledTask = cron.schedule(
    config.cron,
    () => {
      void executeRun('scheduled')
    },
    {
      timezone: config.timezone,
    },
  )

  scheduledTask.start()
}

const executeRun = async (trigger: SchedulerTrigger): Promise<void> => {
  if (!schedulerAction || !currentConfig) {
    return
  }

  if (state.isRunning) {
    return
  }

  state.isRunning = true
  state.lastRunAt = new Date().toISOString()
  state.lastError = null

  try {
    await schedulerAction(currentConfig, trigger)
    state.lastSuccessAt = new Date().toISOString()
  } catch (error) {
    state.lastError = error instanceof Error ? error.message : 'Unknown scheduler failure.'
  } finally {
    state.isRunning = false
  }
}

export const initScheduler = async (action: SchedulerAction): Promise<SchedulerState> => {
  schedulerAction = action

  const config = await readSchedulerConfig()
  currentConfig = config
  state.config = config

  applySchedule(config)

  if (config.enabled) {
    void executeRun('startup')
  }

  return getSchedulerState()
}

export const updateScheduler = async (patch: Partial<SchedulerConfig>): Promise<SchedulerState> => {
  const nextConfig = await writeSchedulerConfig(patch)
  currentConfig = nextConfig
  state.config = nextConfig

  applySchedule(nextConfig)

  return getSchedulerState()
}

export const runSchedulerNow = async (): Promise<SchedulerState> => {
  await executeRun('manual')
  return getSchedulerState()
}

export const getSchedulerState = (): SchedulerState => ({
  config: { ...state.config },
  isRunning: state.isRunning,
  lastRunAt: state.lastRunAt,
  lastSuccessAt: state.lastSuccessAt,
  lastError: state.lastError,
})
