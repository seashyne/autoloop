/**
 * Glyphs for the node icons the server advertises.
 *
 * The server sends Font Awesome class names (`fa-solid-play`). No icon font
 * is allowed (no CDN, no extra request), so the handful of glyphs we ship
 * with are mapped here and anything unknown falls back to the first letter
 * of the icon name.
 */
const NODE_GLYPHS: Record<string, string> = {
  'fa-solid-play': '▶',
  'fa-solid-clock': '◷',
  'fa-solid-bolt': '⚡',
  'fa-solid-reply': '↩',
  'fa-solid-globe': '◎',
  'fa-solid-code': '{ }',
  'fa-solid-code-branch': '⑂',
  'fa-solid-filter': '◆',
  'fa-solid-list': '☰',
  'fa-solid-database': '▤',
  'fa-solid-envelope': '✉',
  'fa-solid-gear': '⚙',
  'fa-solid-circle-info': 'ⓘ',
  'fa-solid-robot': '☺',
  'fa-solid-webhook': '↪',
  'fa-solid-hand': '✋',
  'fa-solid-bullhorn': '📣',
  'fa-solid-font': 'Aa',
  'fa-solid-plug': '⇄',
  'fa-solid-plus': '+',
  'fa-solid-minus': '−',
  'fa-solid-circle': '●',
  'fa-solid-user': '☺',
  'fa-solid-file': '▤',
  'fa-solid-key': '⚿',
  'fa-solid-table': '▦',
  'fa-solid-chart': '▥',
  'fa-solid-cloud': '☁',
  'fa-solid-download': '⇩',
  'fa-solid-upload': '⇧',
};

/** Glyph shown for a node icon (a Font Awesome class name). */
export function nodeGlyph(icon: string | undefined): string {
  if (!icon) return '◆';
  const known = NODE_GLYPHS[icon];
  if (known) return known;
  const tail = icon.split('-').pop() ?? '';
  return tail.charAt(0).toUpperCase() || '◆';
}

/** Glyph shown for a palette group. */
export function groupGlyph(group: string): string {
  switch (group) {
    case 'trigger':
      return '⚡';
    case 'transform':
      return '⇄';
    case 'input':
      return '⇥';
    case 'output':
      return '⇤';
    case 'core':
      return '◈';
    default:
      return '•';
  }
}
