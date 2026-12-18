/**
 * Area templates and auras (abilityTemplates.ts, vttTemplates.ts, proximityAuras.ts), done with Foundry's Regions.
 *
 * A skill or spell's area (its own, else the published one for its name) is placed from its roll card as a
 * Region: circles, cones, rectangles and lines the user drops and turns with the mouse wheel. An area with an
 * aura or dread becomes an aura the way pf2e does them: a circle aura rides on the caster's token as an
 * emanation, and an "aura" Region behavior hands the item's conditions to the tokens inside that it targets
 * (allies, enemies or everyone, the caster only if it includes them), taking them away again as they leave.
 * A placed area goes when its spell's duration runs out, or with the combat for "end of combat" durations.
 *
 * The caster of an aura or dread carries a marker condition for it (its icon shows on the token and the frames),
 * timed by the spell's Duration. The two go together: when the marker ends or is removed, so is the Region, and
 * removing the Region removes the marker.
 */
import { coversRect, type Rect } from '../rules/area-cover'
import {
  normalizeAbilityTemplate,
  rankAbilityTemplate,
  templateFields,
  withPublishedAbilityTemplates,
  type AbilityTemplate,
  type AbilityTemplateArea,
  type AbilityTemplateFields,
} from '../crawlspace-shared/shared/abilityTemplates'
import { STAT_KEYS, statKeyFromCode } from '../config'
import { effectDuration } from '../import/convert'
import { endTriggers } from './end-triggers'
import { areaConditions, conditionData, useConditions } from './use-conditions'
import { zoneAffects, zoneIncludes } from '../rules/area-zones'
import { isExplosive } from '../rules/explosives'

const STATS = ['STR', 'INT', 'CON', 'DEX', 'CHA'] as const

/** The actor's stat scores, for areas that grow with a stat. */
function statTotals(actor: any) {
  const attributes = actor?.system?.attributes ?? {}
  return Object.fromEntries(
    STATS.map((code) => {
      const key = statKeyFromCode(code) ?? STAT_KEYS.find((stat: string) => stat.toUpperCase().startsWith(code))
      return [code, Math.floor(Number(attributes[key as string]?.total) || 0)]
    }),
  )
}

/**
 * Special ammunition (an explosive round), bombs, and any weapon or consumable whose Damage block has Area ticked
 * have an area of their own: one, with no Rank tiers. Bombs, weapons and consumables have it while the Area box is
 * ticked, a 10 ft circle until edited.
 */
const isAreaGear = (item: any) => isExplosive(item) || (['weapon', 'consumable'].includes(item?.type) && !!item.system?.damage?.area)
const isAreaAmmo = (item: any) => (item?.type === 'ammunition' && !!item.system?.special) || isAreaGear(item)

/** Items that can have an area: skills, spells, special ammunition, bombs, and weapons and consumables with Area ticked. */
export const hasAreas = (item: any) => ['skill', 'spell'].includes(item?.type) || isAreaAmmo(item)

const NEW_AREA: AbilityTemplateArea = { type: 'circle', distance: 10, width: 5, angle: 60 }

/** The item's own template fields, falling back to the published ones for its name (skills and spells). */
export function areaFields(item: any): AbilityTemplateFields {
  if (!hasAreas(item)) return {}
  const own = (item.system?.areas ?? {}) as AbilityTemplateFields
  if (isAreaGear(item) && own.template === undefined) return { ...own, template: { areas: [{ ...NEW_AREA }] } as any }
  if (isAreaAmmo(item)) return { ...own }
  return withPublishedAbilityTemplates({ name: item.name, ...own }, item.type)
}

/** The area this item has at its current Rank, or null. */
export function itemArea(item: any): AbilityTemplate | null {
  if (!hasAreas(item)) return null
  if (isAreaGear(item) && !item.system?.damage?.area && !hasZoneEffects(item)) return null
  const rank = Math.floor(Number(item.system?.rank?.total) || 0)
  return rankAbilityTemplate(areaFields(item), rank, statTotals(item.actor))
}

const COLORS = { aura: '#3fa9f5', dread: '#c0392b', splash: '#ff9e62', area: '#71c9ff' }

/** A Region shape for one area, in canvas pixels. A circle aura on a token is an emanation of that token. */
function shapeFor(area: AbilityTemplateArea, token: any = null) {
  const px = canvas.dimensions.distancePixels
  const length = area.distance * px
  const width = area.width * px
  switch (area.type) {
    case 'circle':
      return token
        ? {
            type: 'emanation',
            base: { type: 'token', x: token.x, y: token.y, width: token.width, height: token.height, shape: token.shape },
            radius: length,
          }
        : { type: 'circle', x: 0, y: 0, radius: length }
    case 'cone':
      return { type: 'cone', x: 0, y: 0, radius: length, angle: area.angle, rotation: 0, curvature: 'round' }
    case 'rectangle':
      return { type: 'rectangle', x: 0, y: 0, width: length, height: width, anchorX: 0.5, anchorY: 0.5, rotation: 0 }
    case 'ray':
      return { type: 'line', x: 0, y: 0, length, width, rotation: 0 }
  }
}

/** When a placed area ends: world time from its duration text, or the end of combat. */
function areaExpiry(item: any) {
  const rank = Math.floor(Number(item.system?.rank?.total) || 0) || null
  // The item's own Duration; without one, its area effects' (Confusing Fog's mist lasts as long as its cover).
  const own = String(item.system?.duration ?? '').trim()
  const texts = own ? [own] : areaConditions(item).map(({ effect }) => String(effect.system?.durationText ?? '').trim()).filter(Boolean)
  if (!texts.length) return {}
  const seconds = texts.map((text) => Number(effectDuration(text, rank)?.value) || 0)
  const longest = Math.max(...seconds)
  if (longest > 0) return { expires: game.time.worldTime + longest }
  return texts.some((text) => endTriggers(text).includes('combatEnd')) ? { combat: true } : {}
}

/** Does the item have effects that work in its area (a smoke bomb's cloud)? */
export const hasZoneEffects = (item: any) => (item?.effects?.contents ?? []).some((effect: any) => zoneAffects(effect, item.name))

/**
 * The item's area effects as they land in its placed Region, grouped by whom they affect. Kept whole on the Region,
 * so the cloud still works after the smoke bomb that made it is used up.
 */
function zoneData(item: any) {
  const groups = new Map<string, any[]>()
  for (const { effect, affects } of areaConditions(item)) {
    const condition = conditionData(effect, { origin: item })
    groups.set(affects, [...(groups.get(affects) ?? []), condition])
  }
  return [...groups].map(([affects, conditions]) => ({ affects, conditions }))
}

/** Is this area a Splash (its label says so, "Splash" or "+5ft Splash")? Splash deals half damage. */
export const isSplashArea = (area: { label?: string } | null | undefined) => /splash/i.test(String(area?.label ?? ''))

/** The Region for one of the item's areas. `placement` ties together the areas placed by one click. */
function regionData(item: any, area: AbilityTemplateArea, token: any = null, caster: any = token, placement = '') {
  const aura = area.aura ?? null
  const color = aura ? COLORS[aura.kind] : isSplashArea(area) ? COLORS.splash : COLORS.area
  return {
    name: area.label ? `${item.name} (${area.label})` : item.name,
    color,
    shapes: [shapeFor(area, token)],
    displayMeasurements: true,
    visibility: CONST.REGION_VISIBILITY.ALWAYS,
    ownership: { default: CONST.DOCUMENT_OWNERSHIP_LEVELS.NONE, [game.user.id]: CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER },
    ...(token ? { attachment: { token: token.id }, hidden: token.hidden, ...(token.level ? { levels: [token.level] } : {}) } : {}),
    flags: {
      crawlspace: {
        area: {
          item: item.uuid,
          source: caster?.uuid ?? '',
          ...(placement ? { placement, placedAt: Date.now(), splash: isSplashArea(area) } : {}),
          aura: aura ? { kind: aura.kind, targets: aura.targets, includeSource: aura.includeSource } : null,
          effects: aura ? useConditions(item).map((effect: any) => effect.uuid) : [],
          // Effects that work in the area itself: whoever is inside carries them (not on a Splash).
          ...(!aura && !isSplashArea(area) ? { zone: zoneData(item) } : {}),
          // An aura on the caster lasts while they keep it; a placed area runs out with the spell.
          ...(token ? {} : areaExpiry(item)),
        },
      },
    },
  }
}

/**
 * The caster's token on the viewed scene. An actor can have several (a linked crawler placed twice): the card's
 * selected one comes first, then the card's speaker, preferring tokens inside the map over ones out in the padding
 * (Foundry picks the speaker as the first token, which can be one left off the map).
 */
function casterToken(item: any, speakerToken = '') {
  const tokens: any[] = (item.actor?.getActiveTokens?.(false, true) ?? []).filter((entry: any) => entry.parent === canvas.scene)
  const rect = canvas.dimensions.sceneRect
  const onMap = (token: any) => {
    const x = token.x + (token.width * canvas.grid.sizeX) / 2
    const y = token.y + (token.height * canvas.grid.sizeY) / 2
    return x >= rect.x && x <= rect.x + rect.width && y >= rect.y && y <= rect.y + rect.height
  }
  const speaker = tokens.find((token) => token.id === speakerToken)
  return (
    tokens.find((token) => token.object?.controlled) ??
    (speaker && onMap(speaker) ? speaker : null) ??
    tokens.find(onMap) ??
    speaker ??
    tokens[0] ??
    null
  )
}

/** Place the item's area from its card: auras go on the caster's token; the rest are placed by hand. */
export async function placeArea(item: any, speakerToken = '') {
  const area = itemArea(item)
  if (!area || !canvas.ready) return
  const token = casterToken(item, speakerToken)
  const onToken = area.areas.filter((entry) => entry.aura && entry.type === 'circle' && token)
  const placed = area.areas.filter((entry) => !onToken.includes(entry))
  if (onToken.length) {
    // Recasting an aura replaces the one already on the token.
    const old = canvas.scene.regions.filter((region: any) => region.attachment?.token?.id === token.id && region.flags?.crawlspace?.area?.item === item.uuid)
    if (old.length) await canvas.scene.deleteEmbeddedDocuments('Region', old.map((region: any) => region.id))
    await canvas.scene.createEmbeddedDocuments('Region', onToken.map((entry) => regionData(item, entry, token)))
  }
  if (placed.length) {
    ui.notifications.info(game.i18n.localize('CRAWLSPACE.Area.PlaceHint'))
    const placement = foundry.utils.randomID()
    // A Splash goes with its main area: only the main ones are placed by hand, and each Splash lands on the first,
    // from the same point and facing the same way (a ring round a blast, a longer cone or line).
    const main = placed.filter((entry) => !isSplashArea(entry))
    const splashes = main.length ? placed.filter((entry) => isSplashArea(entry)) : []
    const regions = await canvas.regions.placeRegions(main.length ? main.map((entry) => regionData(item, entry, null, token, placement)) : placed.map((entry) => regionData(item, entry, null, token, placement)))
    const anchor = regions?.[0]?.shapes?.[0]
    if (anchor && splashes.length) {
      const scene = regions[0].parent
      const data = splashes.map((entry) => {
        const region: any = regionData(item, entry, null, token, placement)
        region.shapes = region.shapes.map((shape: any) => ({ ...shape, x: anchor.x, y: anchor.y, ...('rotation' in shape ? { rotation: anchor.rotation ?? 0 } : {}) }))
        if (regions[0].levels?.size) region.levels = [...regions[0].levels]
        return region
      })
      await scene.createEmbeddedDocuments('Region', data)
    }
  }
}

/**
 * The squares a token stands in, as rectangles in canvas pixels; on a gridless scene, the token's own footprint.
 */
function tokenSquares(token: any): Rect[] {
  const grid = token.parent?.grid ?? canvas.grid
  const offsets: any[] = grid.isGridless ? [] : (token.getOccupiedGridSpaceOffsets?.() ?? [])
  if (offsets.length)
    return offsets.map((offset: any) => {
      const corner = grid.getTopLeftPoint(offset)
      return { x: corner.x, y: corner.y, width: grid.sizeX, height: grid.sizeY }
    })
  return [{ x: token.x, y: token.y, width: token.width * grid.sizeX, height: token.height * grid.sizeY }]
}

/** Whether a placed area reaches any square the token stands in, by any real part of it (not just its center). */
function areaReaches(region: any, token: any) {
  const polygons = (region.polygons ?? []).map((polygon: any) => Array.from(polygon.points ?? []) as number[])
  return tokenSquares(token).some((square) => coversRect(polygons, square))
}

/**
 * Splash damage: the factor for area damage reaching `actor` (1, 0.5 in the splash, 0 outside the area). Looks at the
 * latest placement of the damaging item's areas (else the attacker's latest, for an explosive round), on the token's
 * scene: a token in any square a main area reaches (even partly) takes full damage, one only reached by a Splash takes
 * half, and one outside all of them takes none. With no placed area to go by, it's full.
 */
export function splashMultiplier(actor: any, flags: { area?: boolean; itemId?: string; attacker?: string }) {
  if (!flags?.area || !actor) return 1
  const tokens: any[] = actor.getActiveTokens?.(false, true) ?? []
  if (!tokens.length) return 1
  const attacker = String(flags.attacker ?? '')
  const itemId = String(flags.itemId ?? '')
  const placedBy = (region: any) => region.flags?.crawlspace?.area
  let outside = false
  for (const token of tokens) {
    const regions = (token.parent?.regions?.contents ?? []).filter((region: any) => placedBy(region)?.placement)
    const own = regions.filter((region: any) => itemId && String(placedBy(region).item).endsWith(`.Item.${itemId}`))
    const pool = own.length ? own : regions.filter((region: any) => attacker && String(placedBy(region).item).startsWith(`${attacker}.Item.`))
    if (!pool.length) continue
    const latest = pool.reduce((best: any, region: any) => ((placedBy(region).placedAt ?? 0) > (placedBy(best).placedAt ?? 0) ? region : best))
    const group = pool.filter((region: any) => placedBy(region).placement === placedBy(latest).placement)
    const inside = (region: any) => areaReaches(region, token)
    if (group.some((region: any) => !placedBy(region).splash && inside(region))) return 1
    if (group.some((region: any) => placedBy(region).splash && inside(region))) return 0.5
    outside = true
  }
  return outside ? 0 : 1
}

/** The card's "place area" button, when the item has an area at its Rank. */
export function areaButton(item: any) {
  const area = itemArea(item)
  if (!area) return ''
  const aura = area.areas.find((entry) => entry.aura)?.aura
  const label = game.i18n.localize(aura ? `CRAWLSPACE.Area.Place${aura.kind === 'dread' ? 'Dread' : 'Aura'}` : 'CRAWLSPACE.Area.Place')
  const esc = foundry.utils.escapeHTML
  // A thrown bomb (or any used-up consumable) carries its area on the button: the last one may be gone from the inventory
  // by the time it is clicked.
  const kept = item.type === 'consumable' ? ` data-item-source="${esc(JSON.stringify({ name: item.name, img: item.img, type: item.type, system: { consumableType: item.system.consumableType, damage: item.system.damage, areas: item.system.areas } }))}"` : ''
  return `<div class="card-area"><button type="button" data-crawl-action="place-area" data-item-uuid="${esc(item.uuid)}"${kept}><i class="fa-solid fa-draw-circle"></i> ${esc(label)}</button></div>`
}

/** The item a card's "place area" button is for: the item itself, else (a used-up bomb) a copy from the button. */
export async function areaItemFor(button: HTMLElement, actor: any) {
  const item = await fromUuid(button.dataset.itemUuid ?? '')
  if (item) return item
  const source = button.dataset.itemSource
  if (!source) return null
  try {
    return new (CONFIG.Item.documentClass as any)(JSON.parse(source), { parent: actor ?? null })
  } catch {
    return null
  }
}

/* -------------------------------------------- */
/*  Aura behavior                               */
/* -------------------------------------------- */

type Side = 'party' | 'opposition' | 'neutral'

const sideOf = (token: any): Side => {
  const { FRIENDLY, HOSTILE } = CONST.TOKEN_DISPOSITIONS
  return token?.disposition === FRIENDLY ? 'party' : token?.disposition === HOSTILE ? 'opposition' : 'neutral'
}

const isCorpse = (token: any) => !!token?.actor?.statuses?.has?.(CONFIG.specialStatusEffects.DEFEATED) || Number(token?.actor?.system?.health?.value) <= 0

/** Is this token one the aura works on (proximityAuras.ts)? */
export function auraAffects(aura: { targets: string; includeSource: boolean }, source: any, token: any) {
  if (isCorpse(token)) return false
  // An area effect goes by the token's own disposition, the caster's included.
  if (['friendly', 'hostile', 'neutral', 'all'].includes(aura.targets)) return zoneIncludes(aura.targets, Number(token?.disposition))
  if (source && token.id === source.id) return aura.includeSource
  if (aura.targets === 'everyone') return true
  const own: Side = source ? sideOf(source) : 'opposition'
  const side = sideOf(token)
  if (aura.targets === 'allies') return side !== 'neutral' && side === own
  return side !== 'neutral' && own !== 'neutral' && side !== own
}

const auraMarker = (effect: any) => effect.flags?.crawlspace?.aura

export function createAuraBehavior() {
  const { fields } = foundry.data
  const Base = foundry.data.regionBehaviors.RegionBehaviorType

  return class AuraBehavior extends Base {
    [key: string]: any
    static LOCALIZATION_PREFIXES = ['CRAWLSPACE.Aura']

    static defineSchema() {
      return {
        effects: new fields.SetField(new fields.DocumentUUIDField({ type: 'ActiveEffect', nullable: false })),
        // Conditions kept whole on the behavior (an area effect's, so it outlasts the item that made it).
        conditions: new fields.ArrayField(new fields.ObjectField()),
        kind: new fields.StringField({
          required: true,
          initial: 'aura',
          choices: { aura: 'CRAWLSPACE.Aura.Kind.aura', dread: 'CRAWLSPACE.Aura.Kind.dread', zone: 'CRAWLSPACE.Aura.Kind.zone' },
        }),
        targets: new fields.StringField({
          required: true,
          initial: 'allies',
          choices: {
            allies: 'CRAWLSPACE.Aura.Targets.allies',
            enemies: 'CRAWLSPACE.Aura.Targets.enemies',
            everyone: 'CRAWLSPACE.Aura.Targets.everyone',
            friendly: 'CRAWLSPACE.Aura.Targets.friendly',
            hostile: 'CRAWLSPACE.Aura.Targets.hostile',
            neutral: 'CRAWLSPACE.Aura.Targets.neutral',
            all: 'CRAWLSPACE.Aura.Targets.all',
          },
        }),
        includeSource: new fields.BooleanField(),
        source: new fields.StringField({ required: true, blank: true }),
      }
    }

    /** The token the aura sides with: the one it's attached to, else its caster's. */
    get sourceToken() {
      return this.region?.attachment?.token ?? (this.source ? fromUuidSync(this.source) : null)
    }

    async apply(token: any) {
      const actor = token?.actor
      if (!actor || !auraAffects(this as any, this.sourceToken, token)) return
      const marker = this.behavior.uuid
      const have = new Set(actor.effects.filter((effect: any) => auraMarker(effect)?.behavior === marker).map((effect: any) => auraMarker(effect).effect))
      const effects = (await Promise.all([...this.effects].map((uuid: string) => fromUuid(uuid)))).filter((effect: any) => effect && !have.has(effect.uuid))
      const kept = (this.conditions ?? []).map((condition: any, index: number) => ({ key: `${marker}#${index}`, condition })).filter((entry: any) => !have.has(entry.key))
      if (!effects.length && !kept.length) return
      // Inside the aura it lasts; leaving takes it away.
      const lasting = (condition: any, key: string) => {
        delete condition.duration
        condition.showIcon = CONST.ACTIVE_EFFECT_SHOW_ICON.ALWAYS
        foundry.utils.setProperty(condition, 'flags.crawlspace.aura', { behavior: marker, effect: key })
        return condition
      }
      const data = [
        ...effects.map((effect: any) => lasting(conditionData(effect), effect.uuid)),
        ...kept.map((entry: any) => lasting(foundry.utils.deepClone(entry.condition), entry.key)),
      ]
      await actor.createEmbeddedDocuments('ActiveEffect', data)
    }

    async remove(token: any) {
      const actor = token?.actor
      if (!actor) return
      const ids = actor.effects.filter((effect: any) => auraMarker(effect)?.behavior === this.behavior.uuid).map((effect: any) => effect.id)
      if (ids.length) await actor.deleteEmbeddedDocuments('ActiveEffect', ids)
    }

    static async #onEnter(this: any, event: any) {
      if (game.user.isActiveGM) await this.apply(event.data.token)
    }

    static async #onExit(this: any, event: any) {
      if (game.user.isActiveGM) await this.remove(event.data.token)
    }

    static async #onDeactivated(this: any) {
      if (!game.user.isActiveGM) return
      for (const token of this.region?.tokens ?? []) await this.remove(token)
    }

    static events = {
      [CONST.REGION_EVENTS.TOKEN_ENTER]: this.#onEnter,
      [CONST.REGION_EVENTS.TOKEN_EXIT]: this.#onExit,
      [CONST.REGION_EVENTS.BEHAVIOR_DEACTIVATED]: this.#onDeactivated,
    }
  }
}

/** World actors and the scenes' unlinked token actors (a mob's marker sits on its token). */
function markerActors() {
  const actors = new Map<string, any>()
  for (const actor of game.actors) actors.set(actor.uuid, actor)
  for (const scene of game.scenes) for (const token of scene.tokens) if (!token.actorLink && token.actor) actors.set(token.actor.uuid, token.actor)
  return [...actors.values()]
}

/** The caster gets "<Spell> (Aura)" or "(Dread)" with the spell's icon, lasting the spell's Duration. */
async function addAuraMarker(region: any) {
  const area = region.flags.crawlspace.area
  const caster: any = area.source ? fromUuidSync(area.source) : null
  const actor = caster?.actor ?? (region.attachment?.token?.actor || null)
  if (!actor) return
  const item: any = area.item ? fromUuidSync(area.item) : null
  const kind = game.i18n.localize(`CRAWLSPACE.Aura.Kind.${area.aura.kind}`)
  // An aura riding on the token lasts the spell's Duration; a placed one already ends with its Region.
  const durationText = region.attachment?.token ? String(item?.system?.duration ?? '') : ''
  await actor.createEmbeddedDocuments('ActiveEffect', [
    {
      name: `${item?.name ?? region.name} (${kind})`,
      img: item?.img ?? (area.aura.kind === 'dread' ? 'icons/svg/terror.svg' : 'icons/svg/aura.svg'),
      origin: item?.uuid,
      showIcon: CONST.ACTIVE_EFFECT_SHOW_ICON.ALWAYS,
      system: { conditionType: 'buff', durationText },
      flags: { crawlspace: { auraRegion: region.uuid } },
    },
  ])
}

/** Every aura behavior on the scene. */
const auraBehaviors = (scene: any) =>
  (scene?.regions?.contents ?? []).flatMap((region: any) => region.behaviors.filter((behavior: any) => behavior.type === 'aura' && !behavior.disabled))

export function registerAreas() {
  // A user places the area; the GM gives an aura area its behavior (only GMs may add Region behaviors).
  Hooks.on('createRegion', (region: any) => {
    const area = region.flags?.crawlspace?.area
    if (!game.user.isActiveGM || !area?.aura || region.behaviors.size) return
    region
      .createEmbeddedDocuments('RegionBehavior', [
        {
          type: 'aura',
          name: game.i18n.localize(`CRAWLSPACE.Aura.Kind.${area.aura.kind}`),
          system: { ...area.aura, effects: area.effects ?? [], source: area.source ?? '' },
        },
      ])
      .catch((error: any) => console.error('CrawlSpace | aura behavior', error))
  })

  // An area with effects that work inside it (a smoke cloud): one behavior for each kind of token they affect.
  Hooks.on('createRegion', (region: any) => {
    const area = region.flags?.crawlspace?.area
    if (!game.user.isActiveGM || area?.aura || !area?.zone?.length || region.behaviors.size) return
    region
      .createEmbeddedDocuments(
        'RegionBehavior',
        area.zone.map((group: any) => ({
          type: 'aura',
          name: `${game.i18n.localize('CRAWLSPACE.Aura.Kind.zone')}: ${game.i18n.localize(`CRAWLSPACE.Aura.Targets.${group.affects}`)}`,
          system: { kind: 'zone', targets: group.affects, conditions: group.conditions ?? [], source: area.source ?? '' },
        })),
      )
      .catch((error: any) => console.error('CrawlSpace | area effect behavior', error))
  })
  // A deleted area takes its effects off whoever was inside.
  Hooks.on('deleteRegion', (region: any) => {
    if (!game.user.isActiveGM || !region.flags?.crawlspace?.area?.zone?.length) return
    for (const token of region.parent?.tokens ?? []) {
      const actor = token.actor
      const ids = (actor?.effects ?? []).filter((effect: any) => String(auraMarker(effect)?.behavior ?? '').startsWith(`${region.uuid}.`)).map((effect: any) => effect.id)
      if (ids.length) actor.deleteEmbeddedDocuments('ActiveEffect', ids)
    }
  })

  // The caster's marker for an aura or dread area, and the Region and marker ending together.
  Hooks.on('createRegion', (region: any) => {
    if (game.user.isActiveGM && region.flags?.crawlspace?.area?.aura) void addAuraMarker(region).catch((error: any) => console.error('CrawlSpace | aura marker', error))
  })
  Hooks.on('deleteRegion', (region: any) => {
    if (!game.user.isActiveGM || !region.flags?.crawlspace?.area?.aura) return
    for (const actor of markerActors()) {
      const ids = actor.effects.filter((effect: any) => effect.flags?.crawlspace?.auraRegion === region.uuid).map((effect: any) => effect.id)
      if (ids.length) actor.deleteEmbeddedDocuments('ActiveEffect', ids)
    }
  })
  Hooks.on('deleteActiveEffect', (effect: any) => {
    const uuid = effect.flags?.crawlspace?.auraRegion
    if (!game.user.isActiveGM || !uuid) return
    const region: any = fromUuidSync(uuid)
    if (region) region.delete()
  })

  // Sides change (a mob raised as a minion, a token turned hostile) or a target dies: who's in the aura changes.
  const reconsider = (token: any) => {
    if (!game.user.isActiveGM || !token?.parent) return
    for (const behavior of auraBehaviors(token.parent)) {
      const inside = behavior.region.tokens.has(token)
      const system = behavior.system
      if (inside && auraAffects(system, system.sourceToken, token)) system.apply(token)
      else system.remove(token)
    }
  }
  Hooks.on('updateToken', (token: any, changes: any) => {
    if (!('disposition' in changes)) return
    reconsider(token)
    // The aura's own side changed: everyone inside is weighed again.
    for (const behavior of auraBehaviors(token.parent).filter((entry: any) => entry.system.sourceToken?.id === token.id))
      for (const inside of behavior.region.tokens) reconsider(inside)
  })
  Hooks.on('updateActor', (actor: any) => {
    for (const token of actor.getActiveTokens?.(false, true) ?? []) reconsider(token)
  })

  // Placed areas end with their spell's duration, or with the combat.
  const expire = async (test: (area: any) => boolean) => {
    if (!game.user.isActiveGM) return
    for (const scene of game.scenes) {
      const ids = scene.regions.filter((region: any) => region.flags?.crawlspace?.area && test(region.flags.crawlspace.area)).map((region: any) => region.id)
      if (ids.length) await scene.deleteEmbeddedDocuments('Region', ids)
    }
  }
  Hooks.on('updateWorldTime', (worldTime: number) => expire((area) => Number.isFinite(area.expires) && area.expires <= worldTime))
  Hooks.on('deleteCombat', () => expire((area) => area.combat === true))

  // pf2e shows an aura's ring while its token is hovered, controlled or in combat; otherwise it stays faint.
  const refreshAuras = () => {
    if (!canvas.ready) return
    for (const region of canvas.regions?.placeables ?? []) {
      const area = region.document.flags?.crawlspace?.area
      const token = region.document.attachment?.token?.object
      if (!area?.aura || !token) continue
      const shown = token.hover || token.controlled || !!token.inCombat || canvas.regions.active
      region.alpha = shown ? 1 : 0.25
    }
  }
  for (const hook of ['hoverToken', 'controlToken', 'refreshRegion', 'combatStart', 'deleteCombat', 'canvasReady']) Hooks.on(hook, refreshAuras)
}

/* -------------------------------------------- */
/*  Item sheet editor                           */
/* -------------------------------------------- */

const TIERS = [
  { key: 'template', rank: 0 },
  { key: 'rank5Template', rank: 5 },
  { key: 'rank10Template', rank: 10 },
  { key: 'rank15Template', rank: 15 },
] as const

/** The area editor's rows: each Rank tier with its areas, published ones shown until edited. */
export function areaEditorContext(item: any) {
  const fields = areaFields(item)
  const rank = Math.floor(Number(item.system?.rank?.total) || 0)
  let current = ''
  for (const tier of TIERS) if (rank >= tier.rank && fields[tier.key] !== undefined) current = tier.key
  return {
    enabled: fields.areaTemplatesEnabled !== false,
    // Ammunition has no Rank: just its base area.
    tiers: TIERS.filter((tier) => !isAreaAmmo(item) || tier.rank === 0).map((tier) => ({
      key: tier.key,
      label: tier.rank ? game.i18n.localize(`CRAWLSPACE.Item.Upgrade${tier.rank}`) : game.i18n.localize('CRAWLSPACE.Area.Base'),
      current: tier.key === current,
      areas: (normalizeAbilityTemplate(fields[tier.key])?.areas ?? []).map((area, index) => ({
        index,
        ...area,
        auraKind: area.aura?.kind ?? '',
        auraTargets: area.aura?.targets ?? 'allies',
        auraSelf: !!area.aura?.includeSource,
      })),
    })),
  }
}

/** Read the editor back into template fields and save them on the item. */
async function saveAreas(item: any, root: HTMLElement, change?: (fields: AbilityTemplateFields) => void) {
  const fields: AbilityTemplateFields = foundry.utils.deepClone(areaFields(item))
  for (const tier of TIERS) {
    const rows = root.querySelectorAll<HTMLElement>(`[data-area-tier="${tier.key}"] [data-area-index]`)
    if (!rows.length) continue
    const areas: AbilityTemplateArea[] = [...rows].map((row) => {
      const value = (name: string) => row.querySelector<HTMLInputElement>(`[data-area-field="${name}"]`)
      const number = (name: string, fallback: number) => {
        const parsed = Number(value(name)?.value)
        return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback
      }
      const kind = value('auraKind')?.value
      const label = value('label')?.value?.trim()
      const type = (value('type')?.value ?? 'circle') as AbilityTemplateArea['type']
      // One size per shape: lines are 5 ft wide and cones 60°; only a rectangle has its own width.
      return {
        type,
        distance: number('distance', 5),
        width: type === 'rectangle' ? number('width', 5) : 5,
        angle: 60,
        ...(value('atEnd')?.checked ? { atEnd: true } : {}),
        ...(label ? { label } : {}),
        ...(kind === 'aura' || kind === 'dread'
          ? { aura: { kind, targets: (value('auraTargets')?.value ?? 'allies') as any, includeSource: !!value('auraSelf')?.checked, effects: [] } }
          : {}),
      }
    })
    fields[tier.key] = { ...(fields[tier.key] ?? {}), areas }
  }
  const enabled = root.querySelector<HTMLInputElement>('[data-area-enabled]')
  if (enabled) fields.areaTemplatesEnabled = enabled.checked
  change?.(fields)
  const saved: Record<string, unknown> = {}
  for (const key of templateFields) if (fields[key] !== undefined) saved[key] = fields[key]
  saved.areaTemplatesEnabled = fields.areaTemplatesEnabled ?? true
  await item.update({ 'system.areas': foundry.data.operators.ForcedReplacement.create(saved) })
}

/** Wire the area editor in an item sheet. */
export function bindAreaEditor(root: HTMLElement, item: any, editable: boolean) {
  const editor = root.querySelector<HTMLElement>('.area-editor')
  if (!editor || !editable) return
  editor.addEventListener('change', (event) => {
    const target = event.target as HTMLElement
    if (!target.matches('[data-area-field], [data-area-enabled]')) return
    event.stopPropagation()
    saveAreas(item, editor)
  })
  editor.addEventListener('click', (event) => {
    const button = (event.target as HTMLElement).closest<HTMLElement>('[data-area-op]')
    if (!button) return
    event.preventDefault()
    const tier = button.closest<HTMLElement>('[data-area-tier]')?.dataset.areaTier as keyof AbilityTemplateFields
    const index = Number(button.closest<HTMLElement>('[data-area-index]')?.dataset.areaIndex)
    saveAreas(item, editor, (fields: any) => {
      const areas: AbilityTemplateArea[] = [...(fields[tier]?.areas ?? [])]
      if (button.dataset.areaOp === 'add') areas.push({ ...NEW_AREA })
      else if (button.dataset.areaOp === 'remove') areas.splice(index, 1)
      // An emptied tier has no area (and stops a lower tier's area carrying up).
      fields[tier] = areas.length ? { ...(fields[tier] ?? {}), areas } : button.dataset.areaOp === 'clear' ? undefined : null
    })
  })
}
