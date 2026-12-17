export type GrindingState = {
  day: number
  hoursToday: number
  productiveToday: number
  bonusToday: number
  levelHours: number
  unassignedHours: number
  skillHours: Record<string, number>
  attempted: Record<string, number>
  notes: string
}
export type GrindingAction =
  | { type: 'session'; hours: number; aid: 'none' | 'neighborhood' | 'borough' }
  | { type: 'allocate'; skillId: string; hours: number }
  | { type: 'check'; skillId: string }
  | { type: 'day' | 'level' | 'discard' }
  | { type: 'notes'; notes: string }
export function normalizeGrinding(saved?: Partial<GrindingState>): GrindingState {
  const n = (value: unknown) => (Number.isSafeInteger(value) && Number(value) >= 0 ? Number(value) : 0)
  return {
    day: Math.max(1, n(saved?.day)),
    hoursToday: n(saved?.hoursToday),
    productiveToday: n(saved?.productiveToday),
    bonusToday: Math.min(2, n(saved?.bonusToday)),
    levelHours: n(saved?.levelHours),
    unassignedHours: n(saved?.unassignedHours),
    skillHours: Object.fromEntries(Object.entries(saved?.skillHours ?? {}).map(([id, value]) => [id, n(value)])),
    attempted: Object.fromEntries(Object.entries(saved?.attempted ?? {}).map(([id, value]) => [id, n(value)])),
    notes: typeof saved?.notes === 'string' ? saved.notes : '',
  }
}
export function creditGrindingHour(state: GrindingState, productive: boolean): GrindingState {
  return {
    ...state,
    hoursToday: state.hoursToday + 1,
    productiveToday: state.productiveToday + (productive ? 1 : 0),
    levelHours: state.levelHours + (productive ? 1 : 0),
    unassignedHours: state.unassignedHours + (productive ? 1 : 0),
  }
}
export function creditGrindingAid(state: GrindingState, aid: 'none' | 'neighborhood' | 'borough'): GrindingState {
  const bonus = state.hoursToday >= 5 ? (aid === 'borough' ? 2 : aid === 'neighborhood' ? 1 : 0) : 0
  const added = Math.max(0, bonus - state.bonusToday)
  return {
    ...state,
    bonusToday: Math.max(state.bonusToday, bonus),
    levelHours: state.levelHours + added,
    unassignedHours: state.unassignedHours + added,
  }
}
export function allocateGrindingHours(
  state: GrindingState,
  skillId: string,
  rank: number,
  hours: number,
  deferRoll = false,
) {
  if (!Number.isSafeInteger(rank) || rank < 0) throw new Error('Grinding requires a nonnegative skill rank.')
  const requiredHours = Math.max(1, rank)
  if (state.attempted[skillId] === state.day && !deferRoll)
    throw new Error('This skill already had its grinding check today. Choose another skill.')
  const progress = state.skillHours[skillId] ?? 0
  if (!Number.isSafeInteger(hours) || hours < 1 || hours > state.unassignedHours)
    throw new Error('Assign a whole number of available hours.')
  if (progress + hours > requiredHours)
    throw new Error('Assigned and banked hours cannot exceed the skill rank (one hour at Rank 0).')
  const ready = progress + hours >= requiredHours
  return {
    state: {
      ...state,
      unassignedHours: state.unassignedHours - hours,
      skillHours: {
        ...state.skillHours,
        [skillId]: ready && !deferRoll ? progress + hours - requiredHours : progress + hours,
      },
      attempted: ready && !deferRoll ? { ...state.attempted, [skillId]: state.day } : state.attempted,
    },
    ready,
  }
}
export function nextGrindingDay(state: GrindingState): GrindingState {
  return { ...state, day: state.day + 1, hoursToday: 0, productiveToday: 0, bonusToday: 0 }
}
/**
 * The grinding state on a day of the game clock (grinding day = clock day + 1). A new day clears the day's hours and
 * daily checks; banked hours and level progress stay.
 */
export function grindingOnDay(state: GrindingState, clockDay: number): GrindingState {
  const day = Math.max(0, Math.floor(clockDay)) + 1
  return state.day === day ? state : { ...nextGrindingDay(state), day }
}
export function grindingSkillAllowed(skill: {
  name: string
  isAttackSkill?: boolean
  isAttackSpell?: boolean
  combatRelated?: boolean
  checkType?: string
}) {
  return Boolean(skill.name.trim())
}

type Grindable = {
  id: string
  name: string
  unenhancedRank: string
  isAttackSkill?: boolean
  isAttackSpell?: boolean
  combatRelated?: boolean
  checkType?: string
}
export function grindingEntries(skills: Grindable[] = [], spells: Grindable[] = []) {
  return [
    ...skills.map((entry) => ({ ...entry, kind: 'Skill', sourceId: entry.id })),
    ...spells.map((entry) => ({ ...entry, kind: 'Spell', sourceId: entry.id, id: `spell:${entry.id}` })),
  ]
}

/** Only the party's single lowest-level crawler rolls 1d2 levels. Tied crawlers, and a crawler
 * with no other crawler in the party to compare with, receive the ordinary one level. */
export function isUniqueLowestCrawler(level: number, otherLevels: number[]) {
  return otherLevels.length > 0 && otherLevels.every((other) => level < other)
}

/**
 * A hand edit of a crawler's grinding hours (the Grinding Hours window): hours toward the next level, hours ground
 * today, and the hours banked on each skill or spell. Each is a whole number of zero or more; today's hours stop at
 * the day's length, and a skill's bank at what its next check needs (its rank, one hour at Rank 0). Anything left
 * out of the edit keeps its value; the day and its checks stay as they were.
 */
export function editGrindingHours(
  state: GrindingState,
  edits: { levelHours?: unknown; hoursToday?: unknown; skillHours?: Record<string, unknown> },
  limits: { dayHours: number; skillLimits: Record<string, number> },
): GrindingState {
  const whole = (value: unknown, fallback: number, max = Infinity) => {
    const number = Math.floor(Number(value))
    return value === undefined || value === '' || !Number.isFinite(number) ? fallback : Math.min(max, Math.max(0, number))
  }
  const hoursToday = whole(edits.hoursToday, state.hoursToday, limits.dayHours)
  const skillHours = { ...state.skillHours }
  for (const [id, value] of Object.entries(edits.skillHours ?? {}))
    skillHours[id] = whole(value, skillHours[id] ?? 0, Math.max(1, Math.floor(limits.skillLimits[id] ?? Infinity)))
  return {
    ...state,
    levelHours: whole(edits.levelHours, state.levelHours),
    hoursToday,
    // Fewer hours today can't leave more productive (or overtime bonus) hours than were ground.
    productiveToday: Math.min(state.productiveToday, hoursToday),
    bonusToday: hoursToday >= 5 ? state.bonusToday : 0,
    skillHours,
  }
}

/**
 * What a hand edit of the hours (the Grinding Hours window) newly made ready: a level, when the hours toward the next
 * level changed and now reach it (the crawler's level, as grinding counts it), and each skill or spell whose banked
 * hours changed and now reach its rank (one hour at Rank 0), unless it had its check today or is at its rank cap.
 * Hours that were already enough before the edit aren't asked about again.
 */
export function grindingThresholds(
  before: GrindingState,
  after: GrindingState,
  level: number,
  skills: { id: string; rank: number; capped?: boolean }[],
) {
  const needed = Math.max(0, Math.floor(Number(level) || 0))
  return {
    level: after.levelHours !== before.levelHours && after.levelHours >= needed,
    skills: skills
      .filter((skill) => {
        const hours = after.skillHours[skill.id] ?? 0
        return hours !== (before.skillHours[skill.id] ?? 0)
          && hours >= Math.max(1, Math.floor(skill.rank) || 0)
          && after.attempted[skill.id] !== after.day
          && !skill.capped
      })
      .map((skill) => skill.id),
  }
}

/** A skill check made from banked hours: the bank pays its rank (one hour at Rank 0) and the skill is checked today. */
export function spendGrindingCheck(state: GrindingState, skillId: string, rank: number): GrindingState {
  const required = Math.max(1, Math.floor(rank) || 0)
  return {
    ...state,
    skillHours: { ...state.skillHours, [skillId]: Math.max(0, (state.skillHours[skillId] ?? 0) - required) },
    attempted: { ...state.attempted, [skillId]: state.day },
  }
}
