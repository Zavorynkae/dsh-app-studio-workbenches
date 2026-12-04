/**
 * HTTP plumbing shared by the two workbench host halves: body reading, JSON
 * responses, and the wrapper that turns a thrown failure into a JSON error.
 *
 * Each workbench owns its own route base, so nothing here names one.
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import { HarnessError } from '@deepseek-ai/dsh-llm'

/** Largest request body a data route reads; a larger body is refused, never truncated. */
const MAX_BODY_BYTES = 2_000_000

/** Report one workbench event on the host console. */
export function log(level: 'info' | 'warn' | 'error', source: string, message: string): void {
  const line = `[app-studio] ${source}: ${message}`
  if (level === 'error') console.error(line)
  else if (level === 'warn') console.warn(line)
  else console.log(line)
}

/**
 * Read one request body, refusing a body over the cap instead of silently
 * truncating it.
 * @param req - the incoming request.
 * @returns the body text.
 * @throws HarnessError `BODY_TOO_LARGE` when the body exceeds the cap.
 */
function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > MAX_BODY_BYTES) {
        reject(new HarnessError(`request body exceeds ${MAX_BODY_BYTES} bytes`, 'BODY_TOO_LARGE'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

/**
 * Read one JSON object request body; a malformed or non-object body is a caller
 * error, never a silently empty object.
 * @param req - the incoming request.
 * @returns the parsed object, or `{}` for an empty body.
 * @throws HarnessError `INVALID_BODY` when the body is not a JSON object.
 */
export async function jsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const text = await readBody(req)
  if (text.trim() === '') return {}
  let parsed: unknown
  try { parsed = JSON.parse(text) }
  catch (error) { throw new HarnessError(`request body is not JSON: ${(error as Error).message}`, 'INVALID_BODY', { cause: error }) }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new HarnessError('request body must be a JSON object', 'INVALID_BODY')
  }
  return parsed as Record<string, unknown>
}

/**
 * Read one query parameter.
 * @param req - the incoming request.
 * @param key - the parameter name.
 * @returns the value, or undefined when absent.
 */
export function query(req: IncomingMessage, key: string): string | undefined {
  return new URL(String(req.url ?? ''), 'http://localhost').searchParams.get(key) ?? undefined
}

/**
 * Answer one request with a JSON body, never cached.
 * @param res - the response to write.
 * @param status - the HTTP status code.
 * @param value - the JSON-serializable body.
 */
export function sendJson(res: ServerResponse, status: number, value: unknown): void {
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(JSON.stringify(value, null, 2))
}

/**
 * Wrap one data route so a thrown failure becomes a JSON error response: a
 * `HarnessError` is the caller's fault (400), anything else is ours (500).
 * @param handler - the route body.
 * @returns the handler the webServer registers.
 */
export function route(handler: (req: IncomingMessage, res: ServerResponse) => void | Promise<void>): (req: IncomingMessage, res: ServerResponse) => void {
  return (req, res) => {
    void (async () => {
      try { await handler(req, res) }
      catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        if (res.headersSent) { log('error', 'route', `${req.url ?? ''}: ${message}`); return }
        sendJson(res, error instanceof HarnessError ? 400 : 500, { error: message })
      }
    })()
  }
}
