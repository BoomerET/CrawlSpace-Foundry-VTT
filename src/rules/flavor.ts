/**
 * An actor's flavor text, shown when someone Shift-hovers its token (the app's token flavor tooltip). Its own
 * Flavor field, or else the plain text of its description (where mobs and NPCs keep the database's flavor).
 */
export const FLAVOR_LIMIT = 600

export function plainText(html: string) {
  return String(html ?? '')
    .replace(/<(br|\/p|\/div|\/li|\/h\d)\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .trim()
}

export function flavorText(system: { flavor?: string; description?: string } | null | undefined) {
  const text = String(system?.flavor ?? '').trim() || plainText(system?.description ?? '')
  return text.length > FLAVOR_LIMIT ? `${text.slice(0, FLAVOR_LIMIT - 1).trimEnd()}…` : text
}

/** A crawler's number as the card writes it, with thousands separators: "8,915,804" ('' when it has none). */
export function crawlerNumber(details: Record<string, unknown> | null | undefined) {
  const digits = String(details?.crawlerNumber ?? '').trim().replace(/^#/, '')
  const plain = digits.replaceAll(',', '')
  return /^\d+$/.test(plain) ? Number(plain).toLocaleString('en-US') : digits
}

/** A crawler's card (crawlerTooltip.ts): number, name, level, race and class, nothing more. */
export function crawlerFlavorText(details: Record<string, unknown> | null | undefined, name: string) {
  const field = (key: string) => String(details?.[key] ?? '').trim()
  const number = crawlerNumber(details)
  const label = name.trim()
  const lines = [
    `Crawler #${number || '???'}${label ? ` “${label}”` : ''}`,
    `Level ${field('level') || '???'}`,
    `Race: ${field('race') || 'Not yet assigned'}`,
    `Class: ${field('className') || 'Not yet assigned'}`,
  ]
  return lines.join('\n')
}
