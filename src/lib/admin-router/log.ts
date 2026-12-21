import crypto from 'crypto'
import { rawQuery } from '@/lib/db'

export type RequestSource = 'admin_chat' | 'mcp'
export type RequestStatus = 'success' | 'error' | 'refused' | 'aborted'

export interface RequestLog {
  userId: string
  source: RequestSource
  conversationId: string | null
  provider: string
  model: string
  task: string
  reason: string
  inputTokens: number
  outputTokens: number
  tokensEstimated: boolean
  costUsd: number
  latencyMs: number
  status: RequestStatus
  errorMessage: string | null
}

export async function logRequest(log: RequestLog): Promise<void> {
  try {
    await rawQuery(
      `INSERT INTO ai_request_logs (id, user_id, source, conversation_id, provider, model, task_type, route_reason,
         input_tokens, output_tokens, tokens_estimated, cost_usd, latency_ms, status, error_message)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [crypto.randomUUID(), log.userId, log.source, log.conversationId, log.provider, log.model, log.task, log.reason,
       log.inputTokens, log.outputTokens, log.tokensEstimated ? 1 : 0, log.costUsd.toFixed(8), log.latencyMs, log.status,
       log.errorMessage?.slice(0, 255) ?? null]
    )
  } catch (error) {
    // The answer has already been paid for; losing it because logging failed would be worse
    console.error('Failed to log AI request:', error)
  }
}

export async function getUsage(userId: string, days: number) {
  const window = Math.max(1, Math.min(Math.trunc(days) || 30, 365))
  const where = `user_id = ? AND created_at >= DATE_SUB(NOW(), INTERVAL ${window} DAY)`
  const [byModel, recent] = await Promise.all([
    rawQuery(
      `SELECT model, COUNT(*) AS requests, SUM(input_tokens) AS input_tokens, SUM(output_tokens) AS output_tokens, SUM(cost_usd) AS cost_usd
       FROM ai_request_logs WHERE ${where} GROUP BY model ORDER BY cost_usd DESC`, [userId]),
    rawQuery(
      `SELECT id, source, model, task_type, route_reason, input_tokens, output_tokens, tokens_estimated, cost_usd, latency_ms, status, error_message, created_at
       FROM ai_request_logs WHERE ${where} ORDER BY created_at DESC LIMIT 100`, [userId]),
  ])
  // MySQL returns SUM and DECIMAL as strings
  const models = byModel.map((r: any) => ({
    model: r.model as string,
    requests: Number(r.requests),
    inputTokens: Number(r.input_tokens),
    outputTokens: Number(r.output_tokens),
    costUsd: Number(r.cost_usd),
  }))
  const sum = (key: 'requests' | 'inputTokens' | 'outputTokens' | 'costUsd') => models.reduce((total, m) => total + m[key], 0)
  return {
    days: window,
    totals: { requests: sum('requests'), inputTokens: sum('inputTokens'), outputTokens: sum('outputTokens'), costUsd: sum('costUsd') },
    models,
    recent: recent.map((r: any) => ({ ...r, cost_usd: Number(r.cost_usd), tokens_estimated: !!r.tokens_estimated })),
  }
}
