/**
 * An achievement's linked rewards (AchievementData.rewards): items and loot boxes it gives. When a crawler receives
 * the achievement (the Awards window, a quest, or dropping it on their sheet) they receive copies of those too, each
 * flagged with the achievement it came from so undoing an award takes them back.
 */
const esc = (value: unknown) => foundry.utils.escapeHTML(String(value ?? ''))

/** Kinds of item an achievement can give: gear, consumables, loot and loot boxes. */
export const REWARD_TYPES = ['weapon', 'equipment', 'consumable', 'ammunition', 'tattoo', 'loot', 'material', 'lootBox']

/** Give a crawler the rewards linked to an achievement they just received. */
export async function grantAchievementRewards(actor: any, achievement: any) {
  const rewards: { uuid: string; name: string; quantity: number }[] = achievement.system.rewards ?? []
  if (!rewards.length) return []
  const data: any[] = []
  const missing: string[] = []
  for (const reward of rewards) {
    const source: any = reward.uuid ? await fromUuid(reward.uuid) : null
    if (source?.documentName !== 'Item' || !REWARD_TYPES.includes(source.type)) {
      missing.push(reward.name || reward.uuid)
      continue
    }
    const copy = source.toObject()
    delete copy._id
    if ('quantity' in (copy.system ?? {})) copy.system.quantity = Math.max(1, Math.floor(Number(reward.quantity)) || 1)
    if (copy.type === 'lootBox') copy.system.sealed = true
    copy._stats = { ...(copy._stats ?? {}), compendiumSource: source.pack ? source.uuid : (copy._stats?.compendiumSource ?? null) }
    foundry.utils.setProperty(copy, 'flags.crawlspace.rewardOf', achievement.id)
    data.push(copy)
  }
  const created = data.length ? await actor.createEmbeddedDocuments('Item', data) : []
  const lines = created.map((item: any) => `<li>${esc(item.name)}${Number(item.system.quantity) > 1 ? ` ×${item.system.quantity}` : ''}</li>`)
  if (missing.length) lines.push(...missing.map((name) => `<li class="hint">${esc(game.i18n.format('CRAWLSPACE.Achievement.RewardMissing', { name }))}</li>`))
  if (lines.length)
    await ChatMessage.create({
      speaker: { alias: game.i18n.localize('CRAWLSPACE.Awards.SystemAI') },
      content: `<div class="crawl-card award-card"><h4 class="card-title"><i class="fa-solid fa-gift"></i> ${esc(game.i18n.format('CRAWLSPACE.Achievement.RewardsFor', { name: actor.name, achievement: achievement.name }))}</h4><ul>${lines.join('')}</ul></div>`,
    })
  return created
}

export function registerAchievementRewards() {
  Hooks.on('createItem', (item: any, options: any, userId: string) => {
    if (userId !== game.user.id || item.type !== 'achievement' || item.parent?.type !== 'crawler') return
    if (options?.crawlspaceRewards === false) return
    grantAchievementRewards(item.parent, item).catch((error) => console.error('CrawlSpace | achievement rewards', error))
  })
}
