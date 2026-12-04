/**
 * The props this workbench's tab body receives, and the one hook that owns a
 * panel occurrence's Session bridge.
 */
import { useEffect, useState, useSyncExternalStore } from 'react'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
// Slot and standard-prop declarations the right-Sidebar tab seat and the Session kit merge.
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type { SendOutcome, SessionBridge } from '../../../shared/session-bridge.ts'
import type { NS } from './locales.ts'

/** The business face a workbench tab registration injects into its body. */
export interface WorkbenchInjected {
  /** Create this occurrence's bridge to the Session the tab is mounted in. */
  readonly createBridge: () => SessionBridge
}

/** The Session-scoped props a workbench tab body renders from. */
export type WorkbenchTabProps =
  Pick<PropsRuntime<'sidebar.right.pane.tab'>, 'useSession'>
  & InjectFace<WorkbenchInjected>
  & PropsLocale<typeof NS>

/**
 * Own one panel occurrence's bridge for the body's lifetime.
 * @param createBridge - the registration's factory for this occurrence.
 * @returns the bridge, disposed when the body unmounts.
 */
export function useBridge(createBridge: () => SessionBridge): SessionBridge {
  const [bridge] = useState(createBridge)
  useEffect(() => () => { bridge.dispose() }, [bridge])
  return bridge
}

/**
 * Read one of a bridge's snapshot sources during render.
 * @param source - the bridge snapshot to follow.
 * @returns the current value.
 */
export function useBridgeSnapshot<T>(source: { getSnapshot(): T; subscribe(fn: () => void): () => void }): T {
  return useSyncExternalStore(source.subscribe, source.getSnapshot)
}

/**
 * The one line a panel shows when a prompt or cancellation did not reach the
 * Session: the reason's own copy, plus the reported detail when there is one.
 * @param t - the panel's namespace translate.
 * @param outcome - the failed outcome to describe.
 * @returns the line to display.
 */
export function failureLine(t: WorkbenchTabProps['t'], outcome: Extract<SendOutcome, { ok: false }>): string {
  const base = t(`error.${outcome.reason}`)
  return outcome.detail === '' ? base : `${base}: ${outcome.detail}`
}
