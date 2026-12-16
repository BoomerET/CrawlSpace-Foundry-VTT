/**
 * The combat action economy: how many Actions a combatant has this round, which it has used, and the Step and Move
 * distances that come with them. Pure module (combat/economy.ts stores it, canvas/movement-ruler.ts colours the ruler).
 *
 * Every Action carries its 10ft Step; a Move Action adds a Move. The movement pattern for the round is, in order:
 *   1. for each Action already used, its Step (and its Move if it was a Move Action);
 *   2. in the Crawler Action Phase only, a Step and a Move for each Action still left.
 * Outside the Action Phase nothing new is offered: only the Steps that came with Interrupts already taken. The
 * distance moved this round (Foundry's movement history) is used up from the front of the pattern. A move that ends
 * inside an unused Action's Move uses that Action; one that stays inside a Step never does.
 *
 * Mobs (and minions) work differently: they take their Actions as declared attacks and get one Step and one Move a
 * round on top, in any phase. Moving past that free movement spends an Action not yet declared as a Move Action (its
 * own Step and Move), in any phase. Nothing here ever blocks movement or actions: the GM can always adjust.
 */

export type UsedKind = 'action' | 'interrupt' | 'move'
/** One Action used this round. `noStep`: it came without its Step (Staggered). `key`: counts once a round (Evade). */
export type UsedAction = {
  kind: UsedKind
  label?: string
  phase?: string
  key?: string
  noStep?: boolean
  /** Feet of its Step walked by the end of the phase it was taken in; the rest is lost (settleSteps). */
  stepKept?: number
}

/** What conditions and effects do to a combatant's actions and movement. */
export type EconomyLimits = {
  /** Actions gained (+) or lost (−) this round. */
  actionDelta: number
  /** No Actions at all (Paralyzed). */
  noActions: boolean
  noStep: boolean
  noMove: boolean
  /** The next Action has no Step and can't be a Move (Staggered, Sepsis). */
  noStepNextAction: boolean
  /** Prone (Take Down): the first Step is spent standing up. */
  prone: boolean
}

export const NO_LIMITS: EconomyLimits = { actionDelta: 0, noActions: false, noStep: false, noMove: false, noStepNextAction: false, prone: false }

export type SegmentKind = 'step' | 'move'
/** A stretch of the round's movement, from `start` to `end` feet. `pending`: it belongs to an Action not used yet. */
export type Segment = { kind: SegmentKind; start: number; end: number; pending: boolean; action: number }

export type PatternInput = {
  /** Actions this round before limits and adjustments. */
  base: number
  /** The GM's (or owner's) manual adjustment this round. */
  adjust?: number
  used: UsedAction[]
  step: number
  move: number
  /** The Crawler Action Phase: unused Actions offer their Step and Move. */
  actionPhase: boolean
  /**
   * Outside the Action Phase: the next Action's Step alone is offered (no Move), for a crawler that Steps with the
   * Interrupt it is about to take in the Reaction Phase.
   */
  nextStep?: boolean
  /** Mob rules: one free Step and Move a round, in any phase. */
  freeMovement?: boolean
  limits?: Partial<EconomyLimits>
}

export type Pattern = { segments: Segment[]; total: number; usedCount: number; left: number; standing: boolean }

const feet = (value: unknown) => Math.max(0, Math.floor(Number(value) || 0))

/** Actions this round: base, then conditions and effects, then the manual adjustment; never below 0. */
export function actionTotal(base: number, limits: Partial<EconomyLimits> = {}, adjust = 0) {
  if (limits.noActions) return Math.max(0, Math.floor(Number(adjust) || 0))
  return Math.max(0, Math.floor((Number(base) || 0) + (Number(limits.actionDelta) || 0) + (Number(adjust) || 0)))
}

/** The ordered Step and Move segments of the round (see the module comment). */
export function movementPattern(input: PatternInput): Pattern {
  const limits = { ...NO_LIMITS, ...(input.limits ?? {}) }
  const step = limits.noStep ? 0 : feet(input.step)
  const move = limits.noMove ? 0 : feet(input.move)
  const total = actionTotal(input.base, limits, input.adjust)
  const used = input.used ?? []
  const left = Math.max(0, total - used.length)
  const pieces: { kind: SegmentKind; length: number; pending: boolean; action: number }[] = []
  if (input.freeMovement) {
    // Mobs: the free Step and Move first, then each Action already spent moving, then (in any phase) a Step and Move
    // for each Action not yet declared or spent: moving into one of those uses it.
    pieces.push({ kind: 'step', length: step, pending: false, action: -1 }, { kind: 'move', length: move, pending: false, action: -1 })
    used.forEach((entry, index) => {
      if (entry.kind !== 'move') return
      if (!entry.noStep) pieces.push({ kind: 'step', length: step, pending: false, action: index })
      pieces.push({ kind: 'move', length: move, pending: false, action: index })
    })
    for (let index = 0; index < left; index++) {
      if (index === 0 && limits.noStepNextAction) continue
      pieces.push({ kind: 'step', length: step, pending: true, action: used.length + index })
      pieces.push({ kind: 'move', length: move, pending: true, action: used.length + index })
    }
  } else {
    used.forEach((entry, index) => {
      const kept = entry.stepKept === undefined ? step : Math.min(step, feet(entry.stepKept))
      if (!entry.noStep) pieces.push({ kind: 'step', length: kept, pending: false, action: index })
      if (entry.kind === 'move') pieces.push({ kind: 'move', length: move, pending: false, action: index })
    })
    if (input.actionPhase)
      for (let index = 0; index < left; index++) {
        // Staggered: the next Action (the first one left) comes with no Step and can't be a Move.
        if (index === 0 && limits.noStepNextAction) continue
        pieces.push({ kind: 'step', length: step, pending: true, action: used.length + index })
        pieces.push({ kind: 'move', length: move, pending: true, action: used.length + index })
      }
    else if (input.nextStep && left > 0 && !limits.noStepNextAction) pieces.push({ kind: 'step', length: step, pending: true, action: used.length })
  }
  // Prone: the first Step is used standing up, so it offers no distance.
  let standing = false
  if (limits.prone) {
    const first = pieces.find((piece) => piece.kind === 'step' && piece.length > 0)
    if (first) {
      first.length = 0
      standing = true
    }
  }
  const segments: Segment[] = []
  let at = 0
  for (const piece of pieces) {
    if (piece.length <= 0) continue
    segments.push({ kind: piece.kind, start: at, end: at + piece.length, pending: piece.pending, action: piece.action })
    at += piece.length
  }
  return { segments, total, usedCount: used.length, left, standing }
}

/** The furthest a combatant can move this round under its pattern. */
export const reach = (pattern: Pattern) => pattern.segments.at(-1)?.end ?? 0

/** What a point `distance` feet into the round's movement is: Step, Move or over (red). */
export function classify(pattern: Pattern, distance: number): SegmentKind | 'over' {
  const d = Math.max(0, Number(distance) || 0)
  if (d <= 0) return pattern.segments[0]?.kind ?? 'over'
  const segment = pattern.segments.find((entry) => d > entry.start && d <= entry.end + 1e-6)
  return segment?.kind ?? 'over'
}

/** The segment a point is in (null past the end). */
export function segmentAt(pattern: Pattern, distance: number) {
  const d = Math.max(0, Number(distance) || 0)
  return pattern.segments.find((entry) => (d <= 0 ? true : d > entry.start && d <= entry.end + 1e-6)) ?? null
}

/** Step and Move still unwalked after `moved` feet. */
export function remaining(pattern: Pattern, moved: number) {
  const d = Math.max(0, Number(moved) || 0)
  const left = { step: 0, move: 0 }
  for (const segment of pattern.segments) left[segment.kind] += Math.max(0, segment.end - Math.max(segment.start, d))
  return { step: Math.floor(left.step), move: Math.floor(left.move), over: Math.max(0, Math.floor(d - reach(pattern))) }
}

/** How many unused Actions a move to `moved` feet takes as Move Actions: each pending Move segment it enters. */
export function movesUsed(pattern: Pattern, moved: number) {
  const d = Math.max(0, Number(moved) || 0)
  const actions = new Set<number>()
  for (const segment of pattern.segments) if (segment.pending && segment.kind === 'move' && d > segment.start + 1e-6) actions.add(segment.action)
  return actions.size
}

/**
 * Record an Action. Returns the new list, or null when it adds nothing: an entry with a `key` counts once a round
 * (Evade and Shield Block, however many attacks they answer).
 */
export function recordUse(used: UsedAction[], entry: UsedAction, limits: Partial<EconomyLimits> = {}): UsedAction[] | null {
  if (entry.key && used.some((existing) => existing.key === entry.key)) return null
  const record: UsedAction = { kind: entry.kind, ...(entry.label ? { label: entry.label } : {}), ...(entry.phase ? { phase: entry.phase } : {}), ...(entry.key ? { key: entry.key } : {}) }
  if (limits.noStepNextAction) record.noStep = true
  return [...used, record]
}

/**
 * A phase ended: the Step of each Action taken in it can't be walked later (it goes with its Action). Each such
 * Action keeps only the part of its Step walked by then. Returns the new list, or null when nothing changed.
 */
export function settleSteps(used: UsedAction[], pattern: Pattern, moved: number, endingPhase: string): UsedAction[] | null {
  const d = Math.max(0, Number(moved) || 0)
  let changed = false
  const next = used.map((entry, index) => {
    if (entry.phase !== endingPhase || entry.stepKept !== undefined || entry.noStep) return entry
    const segment = pattern.segments.find((candidate) => candidate.action === index && candidate.kind === 'step' && !candidate.pending)
    const walked = segment ? Math.floor(Math.min(segment.end - segment.start, Math.max(0, d - segment.start))) : 0
    changed = true
    return { ...entry, stepKept: walked }
  })
  return changed ? next : null
}

/** Movement and action rules of the standard debuffs, by id (rules/debuffs.ts ids). */
export const DEBUFF_ECONOMY: Record<string, Partial<EconomyLimits>> = {
  'stiff-legs': { noStep: true },
  held: { noStep: true, noMove: true },
  terrified: { noStep: true, noMove: true },
  staggered: { noStepNextAction: true },
  sepsis: { noStepNextAction: true },
  paralyzed: { noActions: true },
  shocked: { actionDelta: -1 },
  'take-down': { prone: true },
}

/** The `crawlspace.movement` effect rule's values. */
export const MOVEMENT_RULES = ['noStep', 'noMove', 'noStepNextAction', 'prone'] as const

/** Combine the limits from a combatant's statuses and its effect rules. */
export function combineLimits(statuses: Iterable<string>, rules: { actions?: number; movement?: string[] } = {}): EconomyLimits {
  const limits: EconomyLimits = { ...NO_LIMITS }
  const apply = (part: Partial<EconomyLimits>) => {
    for (const [key, value] of Object.entries(part)) {
      if (key === 'actionDelta') limits.actionDelta += Number(value) || 0
      else if (value) (limits as any)[key] = true
    }
  }
  for (const id of statuses) if (DEBUFF_ECONOMY[id]) apply(DEBUFF_ECONOMY[id])
  limits.actionDelta += Math.floor(Number(rules.actions) || 0)
  for (const rule of rules.movement ?? []) if ((MOVEMENT_RULES as readonly string[]).includes(rule)) (limits as any)[rule] = true
  return limits
}

/** A follower's or mob's base Actions: crawlers 2, pets 2, mounts 1, bosses/Elites one per crawler, other mobs 1. */
export function baseActions(input: { type: string; kind?: string; followerActions?: number | null; mobActions?: number | null }) {
  if (input.type === 'crawler') return 2
  if (input.type === 'companion') return Math.max(0, Math.floor(Number(input.followerActions) || 0)) || 1
  return Math.max(1, Math.floor(Number(input.mobActions) || 0) || 1)
}

/** Mobs and minions use mob movement: a free Step and Move a round on top of their Actions. */
export const usesMobMovement = (type: string) => type !== 'crawler' && type !== 'companion'

/**
 * Does using this item from a sheet, the HUD or a macro count as an Action in combat? Skills (not Passive ones, which
 * only post their card), spells, and consumables (potions, scrolls). Weapons and thrown explosives count through
 * their attack; tomes, table upgrades, loot boxes and gear don't.
 */
export function useCountsAsAction(item: { type?: string; checkType?: string; explosive?: boolean; tome?: boolean; upgrade?: boolean }) {
  if (item.type === 'spell') return true
  if (item.type === 'skill') return String(item.checkType ?? '').trim() !== 'Passive'
  if (item.type === 'consumable') return !item.explosive && !item.tome && !item.upgrade
  return false
}

/** Pips for display: one per Action, used first (Interrupts marked), then those left; extra used past the total too. */
export function actionPips(used: UsedAction[], total: number) {
  const pips = used.map((entry) => ({ state: entry.kind === 'interrupt' ? 'interrupt' : entry.kind === 'move' ? 'move' : 'used', label: entry.label ?? '', over: false }))
  pips.forEach((pip, index) => (pip.over = index >= total))
  for (let index = used.length; index < total; index++) pips.push({ state: 'free', label: '', over: false })
  return pips
}
