/**
 * Token effect icons as round badges around the token (rules/token-badges.ts), instead of Foundry's square grid down
 * the left side: each icon is clipped to a circle on a dark-blue disc with a light rim. The overlay effect (a big
 * icon over the whole token, such as Dead) stays as Foundry draws it. A stacked condition (Poisoned ×3) shows its
 * stack count at the badge's lower right.
 */
import { badgeLayout, badgeSize } from '../rules/token-badges'
import { isStackable } from '../effects/stacks'
import { viewerVisionSource } from './viewer-vision'
import { LootWindow, lootsOnDoubleClick } from '../apps/looting'

const DISC = 0x0b2a4e
const RIM = 0xd8ecff
/** The icon's share of the badge. */
const ICON = 0.78

type Badge = { crawlBadge: { disc: any; icon: any; mask: any; stacks?: any } } & Record<string, any>

/** The effects Foundry draws as icons, in its order: a badge's zIndex is its effect's index here. */
function iconEffects(actor: any): any[] {
  const SHOW_ICON = CONST.ACTIVE_EFFECT_SHOW_ICON
  return (
    actor?.appliedEffects.filter((effect: any) => effect.showIcon === SHOW_ICON.ALWAYS || (effect.showIcon === SHOW_ICON.CONDITIONAL && effect.isTemporary)) ?? []
  )
}

export function createCrawlToken(Base: any) {
  return class CrawlToken extends Base {
    /** A party viewer sees through the watched party's tokens (canvas/viewer-vision.ts). */
    _isVisionSource() {
      return super._isVisionSource() || viewerVisionSource(this)
    }

    /** Anyone may double-click a visible merchant's token to shop, even with no rights to the NPC (apps/shop.ts). */
    _canView(user: any, event: any) {
      if (super._canView(user, event)) return true
      const actor = this.actor
      const merchant = actor?.type === 'npc' && actor.getFlag('crawlspace', 'merchant')?.enabled
      // A dead body a player's crawler can loot (apps/looting.ts).
      return (!!merchant || lootsOnDoubleClick(actor, user)) && this.layer.active && !this.document.hidden && !this.layer._draggedToken
    }

    /** A dead body the player doesn't own opens its loot window instead of its sheet (apps/looting.ts). */
    _onClickLeft2(event: any) {
      if (!lootsOnDoubleClick(this.actor, game.user)) return super._onClickLeft2(event)
      if (!this._propagateLeftClick(event)) event.stopPropagation()
      return LootWindow.open(this.actor)
    }

    /** One badge: the disc, the icon and the circle it's clipped to. */
    async _drawEffect(src: string, tint: any) {
      if (!src) return
      const texture = await foundry.canvas.loadTexture(src, { fallback: 'icons/svg/hazard.svg' })
      if (!texture) return
      const badge: any = new PIXI.Container()
      const disc = new PIXI.Graphics()
      const icon = new PIXI.Sprite(texture)
      icon.anchor.set(0.5, 0.5)
      icon.tint = tint ?? 0xffffff
      const mask = new PIXI.Graphics()
      icon.mask = mask
      badge.addChild(disc, icon, mask)
      badge.crawlBadge = { disc, icon, mask }
      return this.effects.addChild(badge)
    }

    /** After the badges are drawn, a stacked condition gets its count. */
    async _drawEffects() {
      await super._drawEffects()
      const effects = iconEffects(this.actor)
      for (const child of this.effects.children as Badge[]) {
        if (!child.crawlBadge) continue
        const effect = effects[child.zIndex]
        const stacks = Math.max(1, Number(effect?.system?.stacks) || 1)
        if (!effect || !isStackable(effect) || stacks < 2) continue
        const text = new PIXI.Text(String(stacks), {
          fontFamily: 'Signika, sans-serif',
          fontWeight: '700',
          fill: 0xffffff,
          stroke: 0x000000,
          strokeThickness: 4,
          align: 'center',
        })
        text.anchor.set(0.5, 0.5)
        child.crawlBadge.stacks = child.addChild(text)
      }
      this.renderFlags.set({ refreshEffects: true })
    }

    /** The overlay is still Foundry's plain sprite over the token. */
    async _drawOverlay(src: string, tint: any) {
      const icon = await Base.prototype._drawEffect.call(this, src, tint)
      if (icon) icon.alpha = 0.8
      this.effects.overlay = icon ?? null
      return icon
    }

    _refreshEffects() {
      const { width, height } = this.document.getSize()
      const badges = this.effects.children.filter((child: any) => (child as Badge).crawlBadge) as Badge[]
      this.effects.bg?.clear()
      const size = badgeSize(width, height, 14 * (canvas.dimensions.uiScale ?? 1))
      const spots = badgeLayout(badges.length, width, height, size)
      const line = Math.max(1, size * 0.07)
      badges.forEach((badge, index) => {
        const { disc, icon, mask } = badge.crawlBadge
        badge.position.set(spots[index].x, spots[index].y)
        disc.clear().beginFill(DISC, 0.95).lineStyle(line, RIM, 1).drawCircle(0, 0, size / 2 - line / 2).endFill()
        const inner = size * ICON
        icon.width = icon.height = inner
        mask.clear().beginFill(0xffffff).drawCircle(0, 0, inner / 2).endFill()
        // The stack count: readable at the lower right, a little under half the badge's height.
        const stacks = badge.crawlBadge.stacks
        if (stacks) {
          stacks.style.fontSize = Math.max(10, Math.round(size * 0.45))
          stacks.style.strokeThickness = Math.max(2, Math.round(size * 0.1))
          stacks.position.set(size * 0.36, size * 0.3)
        }
      })
      const overlay = this.effects.overlay
      if (overlay) {
        const edge = Math.min(width * 0.6, height * 0.6)
        overlay.width = overlay.height = edge
        overlay.position = this.document.getCenterPoint({ x: 0, y: 0 })
        overlay.anchor.set(0.5, 0.5)
      }
    }
  }
}
