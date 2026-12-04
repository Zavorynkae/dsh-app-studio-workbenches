/**
 * A workbench panel's connection to the Session it is mounted in.
 *
 * A workbench is a view over the running conversation, never a conversation of
 * its own: its prompts go into that Session's Conversation, and it reads back
 * the assistant text the Session streams. Nothing here creates a Session, an
 * Agent, or a model route, so the panel inherits the conversation's model,
 * tools, and history, and the conversation gains only what the user asked for
 * through the panel.
 */
import type { Context } from '@deepseek-ai/cordis'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { ContentBlock } from '@deepseek-ai/dsh-llm'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { IConversation } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {
  SessionBinding,
  SessionEventLikeEntry,
} from '@deepseek-ai/dsh-api-session-controller/client'
// Service declaration merges: `ctx.sessions` and the Session-scoped `conversation`.
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'

/** Why one prompt or cancellation did not reach the Session's Conversation. */
export type SendFailure = 'no-session' | 'no-conversation' | 'rejected'

/** Outcome of one prompt or cancellation; a rejection carries the reported message. */
export type SendOutcome =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: SendFailure; readonly detail: string }

/** A workbench panel's live connection to one Session. */
export interface SessionBridge {
  /** Assistant text produced since the last durable user message. */
  readonly text: ObservableSnapshot<string>
  /** Whether a retained Session generation is bound right now. */
  readonly bound: ObservableSnapshot<boolean>
  /** Submit one prompt into this Session's Conversation. */
  send(prompt: string): Promise<SendOutcome>
  /** Cancel this Session's running turn. */
  cancel(): Promise<SendOutcome>
  /** Release every subscription this bridge installed. */
  dispose(): void
}

/** A writable snapshot source: the bridge publishes through it and panels read it. */
function mutable<T>(initial: T): { readonly source: ObservableSnapshot<T>; set(next: T): void } {
  let current = initial
  const listeners = new Set<() => void>()
  return {
    source: {
      getSnapshot: () => current,
      subscribe: (listener: () => void) => {
        listeners.add(listener)
        return () => { listeners.delete(listener) }
      },
    },
    set(next: T): void {
      if (Object.is(next, current)) return
      current = next
      for (const listener of [...listeners]) listener()
    },
  }
}

/** Visible text of one committed message: its text blocks in order. */
function textOf(content: readonly ContentBlock[]): string {
  const parts: string[] = []
  for (const block of content) if (block.type === 'text') parts.push(block.text)
  return parts.join('')
}

/**
 * Fold the Session's event window into the assistant text produced since the
 * last durable user message.
 *
 * A durable `assistant/message` settles its `(turn, step)` and replaces any live
 * text accumulated for it; an `assistant/attempt` committed no surface message
 * and is ignored; a live `text-delta` extends a step that has not settled yet.
 * Everything before the last durable `user/message` belongs to an earlier
 * exchange and is dropped, so a new prompt resets the panel.
 * @param entries - the current contiguous event window.
 * @returns the folded assistant text, steps joined in first-seen order.
 */
function foldAssistantText(entries: readonly SessionEventLikeEntry[]): string {
  let start = 0
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index]
    if (entry?.type === 'event' && entry.event.type === 'user/message') { start = index + 1; break }
  }
  const order: string[] = []
  const seen = new Set<string>()
  const settled = new Map<string, string>()
  const live = new Map<string, string>()
  const note = (key: string): void => {
    if (seen.has(key)) return
    seen.add(key)
    order.push(key)
  }
  for (const entry of entries.slice(start)) {
    if (entry.type === 'event') {
      const event = entry.event
      if (event.type !== 'assistant/message') continue
      const key = `${event.data.turn}:${event.data.step}`
      note(key)
      settled.set(key, textOf(event.data.message.content))
      live.delete(key)
      continue
    }
    const { turn, step, chunk } = entry.event.data
    if (chunk.type !== 'text-delta') continue
    const key = `${turn}:${step}`
    if (settled.has(key)) continue
    note(key)
    live.set(key, (live.get(key) ?? '') + chunk.text)
  }
  return order
    .map(key => settled.get(key) ?? live.get(key) ?? '')
    .filter(part => part !== '')
    .join('\n\n')
}

/**
 * Connect one panel occurrence to the Session it is mounted in.
 *
 * The binding is borrowed, never retained: `ctx.sessions.binding` answers only
 * for a generation something else already holds, so the bridge follows
 * `retainInfo` and rebinds when that generation is replaced or released.
 * @param ctx - the browser plugin context.
 * @param sessionId - the Session the tab occurrence belongs to.
 * @returns the bridge; the owner disposes it when the body unmounts.
 */
export function createSessionBridge(ctx: Context, sessionId: SessionId): SessionBridge {
  const text = mutable('')
  const bound = mutable(false)
  let current: SessionBinding | undefined
  let release: (() => void) | undefined
  let disposed = false

  const rebind = (): void => {
    const next = ctx.sessions.binding(sessionId)
    if (next === current) return
    release?.()
    release = undefined
    current = next
    bound.set(next !== undefined)
    if (next === undefined) { text.set(''); return }
    const source = next.eventSource
    release = source.subscribe(() => { text.set(foldAssistantText(source.getSnapshot().entries)) })
    text.set(foldAssistantText(source.getSnapshot().entries))
  }

  rebind()
  const offRetain = ctx.sessions.retainInfo(sessionId).subscribe(() => { if (!disposed) rebind() })

  const resolve = (): { readonly face: IConversation } | { readonly reason: SendFailure } => {
    const scoped = ctx.sessions.scope(sessionId)
    if (scoped === undefined) return { reason: 'no-session' }
    const face = scoped.get('conversation')
    if (face === undefined) return { reason: 'no-conversation' }
    return { face }
  }

  const run = async (action: (face: IConversation) => Promise<void>): Promise<SendOutcome> => {
    const resolved = resolve()
    if ('reason' in resolved) return { ok: false, reason: resolved.reason, detail: '' }
    try {
      await action(resolved.face)
      return { ok: true }
    } catch (error) {
      return { ok: false, reason: 'rejected', detail: error instanceof Error ? error.message : String(error) }
    }
  }

  return {
    text: text.source,
    bound: bound.source,
    send: (prompt) => run(face => face.send(prompt)),
    cancel: () => run(face => face.cancel()),
    dispose(): void {
      if (disposed) return
      disposed = true
      offRetain()
      release?.()
      release = undefined
      current = undefined
    },
  }
}
