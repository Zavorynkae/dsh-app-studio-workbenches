/**
 * App Studio assembly workbench, browser half: one right-Sidebar tab type over
 * the current Session.
 *
 * The workbench is a view onto the Session it is mounted in, never a
 * conversation of its own, so it registers the way every other right-Sidebar
 * type does — the static type into `ctx.sidebarRightTabs`, the body into the
 * keyed `sidebar.right.pane.tab` seat under that type's `id`, and one guide
 * capsule so the tab can be opened from the guide page. The framework hands the
 * body its `sessionId`; the body reaches the Session's Conversation through the
 * bridge it builds from that id. Registration is effect-based, so it unwinds on
 * unload, and nothing here reads a service that may be absent.
 */
import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { SidebarRightTabDefinition } from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
// Service declaration merges: the tab registry, the slot registry, copy, and `ctx.sessions`.
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type {} from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import { AssemblyTab } from './AssemblyTab.tsx'
import { StudioGlyph } from './glyph.tsx'
import type { WorkbenchInjected } from './workbench-props.ts'
import { createSessionBridge } from '../../../shared/session-bridge.ts'
import { ensureWorkbenchStyle } from '../../../shared/workbench-style.ts'
import { NS, de, en, es, fr, ja, pt, ru, zh, type AssemblyKey } from './locales.ts'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** App Studio assembly workbench tab copy. */
    assemblyWorkbench: AssemblyKey
  }
}

/** Tab-type identity of this workbench; also the key its body registers under. */
const TAB_ID = '@zavorynkae/dsh-assembly-workbench/assembly'

/** Required browser services: the tab-type registry, the slot registry, copy, and the Session controller. */
export const inject = ['slots', 'locale', 'sidebarRightTabs', 'sessions']

/**
 * Contribute the assembly workbench as a right-Sidebar tab type: its
 * definition, its dictionary, and its Session-scoped body.
 * @param ctx - the browser plugin context.
 */
export function apply(ctx: ClientContext): void {
  ensureWorkbenchStyle()
  const t = ctx.locale.bind(NS)
  ctx.effect(() => ctx.locale.register(NS, { zh, en, ja, es, fr, de, ru, pt }), 'assembly-workbench: dictionaries')

  const definition: SidebarRightTabDefinition = {
    id: TAB_ID,
    kind: 'app-studio-assembly',
    keepMounted: true,
    title: () => t('assembly.tab'),
    guide: [{
      id: 'assembly',
      order: 70,
      title: () => t('assembly.guide.title'),
      description: () => t('assembly.guide.description'),
      icon: StudioGlyph,
    }],
  }
  ctx.effect(() => ctx.sidebarRightTabs.register(definition), `assembly-workbench: ${definition.kind} type`)

  const injected = (sessionId: SessionId): WorkbenchInjected => ({
    createBridge: () => createSessionBridge(ctx, sessionId),
  })
  ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
    name: 'sidebar.right.pane.tab',
    key: TAB_ID,
    locale: NS,
    inject: injected,
  }, AssemblyTab)), 'assembly-workbench: tab body')
}
