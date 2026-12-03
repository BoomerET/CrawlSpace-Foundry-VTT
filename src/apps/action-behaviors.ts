/**
 * Action behaviors that live elsewhere in the system (Bump Fists: apps/messenger.ts). They register here so the
 * actions code (apps/actions-config.ts runAction) can run them without importing their modules, which would
 * make an import loop.
 */
type Behavior = (actor: any, action: any) => unknown

const BEHAVIORS = new Map<string, Behavior>()

export const registerActionBehavior = (name: string, run: Behavior) => void BEHAVIORS.set(name, run)

export const actionBehavior = (name: unknown) => (typeof name === 'string' && name ? BEHAVIORS.get(name) : undefined)
