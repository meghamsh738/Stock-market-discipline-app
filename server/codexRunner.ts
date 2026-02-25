import fs from 'node:fs/promises'
import path from 'node:path'
import { spawn } from 'node:child_process'

import { CODEX_SCHEMA_FILE, OUTPUT_FILES, PROJECT_ROOT } from './paths'

export interface CodexRecommendation {
  generatedAt: string
  highPriorityActions: Array<{
    symbol: string
    action: string
    rationale: string
    confidence: 'low' | 'medium' | 'high'
  }>
  profitTakingCandidates: Array<{
    symbol: string
    reason: string
    suggestedDiscipline: string
  }>
  dipEntryCandidates: Array<{
    symbol: string
    reason: string
    invalidator: string
  }>
  riskFlags: Array<{
    symbol: string
    risk: string
    severity: 'low' | 'medium' | 'high'
  }>
  macroView: string
  disciplineChecklist: string[]
  disclaimer: string
}

interface RunCodexOptions {
  searchEnabled: boolean
}

interface ProcessResult {
  stdout: string
  stderr: string
}

export interface CodexRunResult {
  recommendation: CodexRecommendation
  raw: string
  source: 'schema' | 'stdout'
  warnings: string[]
}

const buildPrompt = (): string => {
  return [
    'Read the following local files and produce disciplined portfolio guidance:',
    '- data/output/market_matrix.csv',
    '- data/output/portfolio_snapshot.csv',
    '- data/output/alerts.json',
    '- data/output/news_today.json',
    '- config/alerts.json',
    '',
    'Rules:',
    '1) Prioritize risk management over aggressive entries.',
    '2) Use RSI, SMA distance, and MACD to support momentum or mean-reversion claims when available.',
    '3) If a stock has strong multi-day upward momentum, evaluate partial profit-taking discipline.',
    '4) If a stock dropped hard, only suggest dip entries if there is evidence from alerts/news context.',
    '5) Keep suggestions concrete and tied to the actual data values.',
    '6) Do not fabricate prices, catalysts, or positions not present in the files.',
    '7) Return JSON that matches the provided output schema exactly when schema is supplied.',
  ].join('\n')
}

const parseCodexOutput = (content: string): CodexRecommendation => {
  const trimmed = content.trim()

  if (!trimmed) {
    throw new Error('Codex returned empty output.')
  }

  try {
    return JSON.parse(trimmed) as CodexRecommendation
  } catch {
    const fencedMatch = trimmed.match(/```(?:json)?\s*([\s\S]+?)\s*```/i)
    if (!fencedMatch) {
      throw new Error('Codex response is not valid JSON.')
    }
    return JSON.parse(fencedMatch[1]) as CodexRecommendation
  }
}

const runProcess = (command: string, args: string[]): Promise<ProcessResult> => {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: PROJECT_ROOT,
      env: process.env,
      stdio: ['ignore', 'pipe', 'pipe'],
    })

    let stdout = ''
    let stderr = ''

    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString()
    })

    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString()
    })

    child.on('error', (error) => {
      reject(error)
    })

    child.on('close', (code) => {
      if (code === 0) {
        resolve({ stdout, stderr })
        return
      }
      reject(new Error(`Codex exited with code ${String(code)}. ${stderr || stdout}`))
    })
  })
}

const readFileIfExists = async (filePath: string): Promise<string> => {
  try {
    return await fs.readFile(filePath, 'utf8')
  } catch {
    return ''
  }
}

const runWithSchema = async (
  codexBin: string,
  searchEnabled: boolean,
  prompt: string,
): Promise<{ parsed: CodexRecommendation; raw: string } | null> => {
  const args: string[] = []

  if (searchEnabled) {
    args.push('--search')
  }

  args.push(
    'exec',
    '--cd',
    PROJECT_ROOT,
    '--skip-git-repo-check',
    '--sandbox',
    'read-only',
    '--output-schema',
    CODEX_SCHEMA_FILE,
    '--output-last-message',
    OUTPUT_FILES.codexLastMessage,
    prompt,
  )

  const processResult = await runProcess(codexBin, args)
  const fileOutput = await readFileIfExists(OUTPUT_FILES.codexLastMessage)
  const candidate = fileOutput.trim() ? fileOutput : processResult.stdout

  if (!candidate.trim()) {
    return null
  }

  try {
    const parsed = parseCodexOutput(candidate)
    return {
      parsed,
      raw: candidate,
    }
  } catch {
    return null
  }
}

const runWithoutSchema = async (
  codexBin: string,
  searchEnabled: boolean,
  prompt: string,
): Promise<{ parsed: CodexRecommendation; raw: string }> => {
  const args: string[] = []

  if (searchEnabled) {
    args.push('--search')
  }

  args.push(
    'exec',
    '--cd',
    PROJECT_ROOT,
    '--skip-git-repo-check',
    '--sandbox',
    'read-only',
    `${prompt}\nReturn strict JSON only.`,
  )

  const processResult = await runProcess(codexBin, args)
  const parsed = parseCodexOutput(processResult.stdout)

  return {
    parsed,
    raw: processResult.stdout,
  }
}

export const runCodexRecommendation = async (options: RunCodexOptions): Promise<CodexRunResult> => {
  const codexBin = process.env.CODEX_BIN ?? 'codex'
  const prompt = buildPrompt()

  await fs.mkdir(path.dirname(OUTPUT_FILES.codexLastMessage), { recursive: true })

  const warnings: string[] = []

  const schemaRun = await runWithSchema(codexBin, options.searchEnabled, prompt)

  if (schemaRun) {
    await fs.writeFile(OUTPUT_FILES.codexRawText, schemaRun.raw, 'utf8')
    return {
      recommendation: schemaRun.parsed,
      raw: schemaRun.raw,
      source: 'schema',
      warnings,
    }
  }

  warnings.push('Schema-based Codex output was empty or unparsable. Retried via stdout mode.')

  const stdoutRun = await runWithoutSchema(codexBin, options.searchEnabled, prompt)
  await fs.writeFile(OUTPUT_FILES.codexLastMessage, stdoutRun.raw, 'utf8')
  await fs.writeFile(OUTPUT_FILES.codexRawText, stdoutRun.raw, 'utf8')

  return {
    recommendation: stdoutRun.parsed,
    raw: stdoutRun.raw,
    source: 'stdout',
    warnings,
  }
}
