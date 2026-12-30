// SPDX-ish license classification for the license-change rule.
// Reads a license string as written in a lockfile ("MIT", "(MIT OR Apache-2.0)", "GPL-3.0-only",
// "SEE LICENSE IN LICENSE.md", "UNLICENSED", …) and answers one conservative category.

export type LicenseCategory =
  | 'public-domain'
  | 'permissive'
  | 'weak-copyleft'
  | 'strong-copyleft'
  | 'network-copyleft'
  | 'source-available'
  | 'unknown';

export interface LicenseVerdict {
  raw: string;
  category: LicenseCategory;
  /** the id that decided the category (the most restrictive one) */
  id: string;
  ids: string[];
  /** true when the raw string was empty */
  missing: boolean;
}

const PUBLIC_DOMAIN = new Set(['CC0-1.0', 'Unlicense', 'UNLICENSED-PD', 'WTFPL', '0BSD', 'MIT-0']);
const PERMISSIVE = new Set([
  'MIT',
  'MIT-0',
  'ISC',
  'BSD-2-Clause',
  'BSD-3-Clause',
  'BSD-3-Clause-Clear',
  'BSD-2-Clause-Patent',
  'Apache-2.0',
  'Apache-1.1',
  '0BSD',
  'Unlicense',
  'CC0-1.0',
  'BlueOak-1.0.0',
  'Zlib',
  'zlib-acknowledgement',
  'BSL-1.0',
  'Python-2.0',
  'PSF-2.0',
  'Artistic-2.0',
  'WTFPL',
  'X11',
  'JSON',
  'curl',
  'MIT-CMU',
  'CC-BY-4.0',
  'CC-BY-3.0',
  'OFL-1.1',
  'Ruby',
  'PostgreSQL',
  'OpenSSL',
  'SSLeay',
  'NCSA',
  'libpng-2.0',
  'Libtool',
  'Unicode-DFS-2016',
  'Unicode-3.0',
  'HPND',
  'MITNFA',
  'AFL-3.0',
]);

const WEAK_COPYLEFT = ['LGPL-2.0', 'LGPL-2.1', 'LGPL-3.0', 'MPL-1.1', 'MPL-2.0', 'EPL-1.0', 'EPL-2.0', 'CDDL-1.0', 'CDDL-1.1', 'CPL-1.0', 'MS-RL', 'EUPL-1.2', 'OSL-3.0'];
const STRONG_COPYLEFT = ['GPL-2.0', 'GPL-3.0', 'OSL-1.0', 'OSL-2.0', 'OSL-2.1', 'OSL-3.0', 'RPL-1.5', 'RPL-1.1', 'CC-BY-SA-4.0', 'CC-BY-SA-3.0'];
const NETWORK_COPYLEFT = ['AGPL-1.0', 'AGPL-3.0'];
const SOURCE_AVAILABLE = [
  'BUSL-1.1',
  'BSL-1.1',
  'Elastic-2.0',
  'SSPL-1.0',
  'Commons-Clause',
  'PolyForm-Noncommercial',
  'PolyForm-Small-Business',
  'PolyForm-Strict',
  'PolyForm-Internal-Use',
  'PolyForm-Perimeter',
  'CC-BY-NC',
  'LicenseRef-Proprietary',
];

function normalize(id: string): string {
  return id.trim().replace(/^\(+|\)+$/g, '').replace(/\+$/, '');
}

function familyMatch(id: string, family: string): boolean {
  return id === family || id.startsWith(family + '-');
}

export function categoryOfId(rawId: string): LicenseCategory {
  const id = normalize(rawId);
  if (!id) return 'unknown';
  const up = id.toUpperCase();
  if (up === 'UNLICENSED' || up === 'PROPRIETARY' || up === 'COMMERCIAL' || up === 'SEE LICENSE IN') return 'source-available';
  if (up === 'UNKNOWN' || up === 'NONE') return 'unknown';

  const lower = id.toLowerCase();
  if (PUBLIC_DOMAIN.has(id) || PUBLIC_DOMAIN.has(lower)) return 'public-domain';
  if (PERMISSIVE.has(id) || PERMISSIVE.has(lower)) return 'permissive';
  if (WEAK_COPYLEFT.some((f) => familyMatch(id, f))) return 'weak-copyleft';
  if (STRONG_COPYLEFT.some((f) => familyMatch(id, f))) return 'strong-copyleft';
  if (NETWORK_COPYLEFT.some((f) => familyMatch(id, f))) return 'network-copyleft';
  if (SOURCE_AVAILABLE.some((f) => familyMatch(id, f))) return 'source-available';
  return 'unknown';
}

export function categoryRank(c: LicenseCategory): number {
  switch (c) {
    case 'public-domain':
      return 0;
    case 'permissive':
      return 0;
    case 'weak-copyleft':
      return 1;
    case 'unknown':
      return 2;
    case 'strong-copyleft':
      return 3;
    case 'network-copyleft':
    case 'source-available':
      return 4;
  }
}

interface Token {
  type: 'id' | 'and' | 'or' | 'with' | '(' | ')';
  value: string;
}

function tokenize(expr: string): Token[] {
  const tokens: Token[] = [];
  const re = /\s*(\(|\)|AND\b|OR\b|WITH\b|[A-Za-z0-9.+\-]+)/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(expr))) {
    const v = m[1];
    if (v === '(' || v === ')') tokens.push({ type: v, value: v });
    else if (/^and$/i.test(v)) tokens.push({ type: 'and', value: v });
    else if (/^or$/i.test(v)) tokens.push({ type: 'or', value: v });
    else if (/^with$/i.test(v)) tokens.push({ type: 'with', value: v });
    else tokens.push({ type: 'id', value: v });
  }
  return tokens;
}

/** Evaluates an SPDX-like expression: OR picks the least restrictive operand, AND the strictest. */
export function classifyLicense(rawIn: string | undefined | null): LicenseVerdict {
  const raw = String(rawIn == null ? '' : rawIn).trim();
  if (!raw || /^see license in\b/i.test(raw)) {
    return { raw, category: 'unknown', id: raw || 'UNKNOWN', ids: [], missing: !raw };
  }
  // npm sometimes writes a non-SPDX free-text like "MIT/X11" or "(MIT OR Apache-2.0)".
  const cleaned = raw.replace(/^\(?\s*SEE LICENSE IN.*$/i, 'UNKNOWN');
  const tokens = tokenize(cleaned);
  const ids: string[] = [];
  let pos = 0;

  function parseExpr(): { rank: number; id: string } {
    let left = parseTerm();
    while (pos < tokens.length && tokens[pos].type === 'or') {
      pos++;
      const right = parseTerm();
      left = right.rank < left.rank ? right : left; // OR = least restrictive
    }
    return left;
  }
  function parseTerm(): { rank: number; id: string } {
    let left = parseFactor();
    while (pos < tokens.length && tokens[pos].type === 'and') {
      pos++;
      const right = parseFactor();
      left = right.rank > left.rank ? right : left; // AND = strictest
    }
    return left;
  }
  function parseFactor(): { rank: number; id: string } {
    const t = tokens[pos];
    if (!t) return { rank: 2, id: 'UNKNOWN' };
    if (t.type === '(') {
      pos++;
      const v = parseExpr();
      if (tokens[pos] && tokens[pos].type === ')') pos++;
      return v;
    }
    if (t.type === 'id') {
      pos++;
      if (tokens[pos] && tokens[pos].type === 'with') {
        pos++;
        if (tokens[pos] && tokens[pos].type === 'id') pos++;
      }
      const id = t.value;
      ids.push(id);
      const c = categoryOfId(id);
      // a bare "GPL-3.0" without -only/-or-later is ambiguous; treat as the strict family anyway.
      return { rank: categoryRank(c), id };
    }
    pos++;
    return { rank: 2, id: 'UNKNOWN' };
  }

  const result = parseExpr();
  if (!ids.length) {
    // Unknown free-text license: keep it visible as unknown rather than pretending.
    return { raw, category: 'unknown', id: raw, ids: [raw], missing: false };
  }
  const cat = categoryFromRank(result.rank, result.id);
  return { raw, category: cat, id: result.id, ids, missing: false };
}

function categoryFromRank(rank: number, id: string): LicenseCategory {
  if (rank >= 4) {
    const c = categoryOfId(id);
    return c === 'network-copyleft' || c === 'source-available' ? c : 'strong-copyleft';
  }
  if (rank === 3) return 'strong-copyleft';
  if (rank === 1) return 'weak-copyleft';
  if (rank === 0) {
    const c = categoryOfId(id);
    return c === 'public-domain' ? 'public-domain' : 'permissive';
  }
  return 'unknown';
}

export function isBlockedCategory(c: LicenseCategory): boolean {
  return c === 'strong-copyleft' || c === 'network-copyleft' || c === 'source-available';
}

export function categoryLabel(c: LicenseCategory): string {
  switch (c) {
    case 'public-domain':
      return 'public domain';
    case 'permissive':
      return 'permissive';
    case 'weak-copyleft':
      return 'weak copyleft';
    case 'strong-copyleft':
      return 'strong copyleft';
    case 'network-copyleft':
      return 'network copyleft (AGPL)';
    case 'source-available':
      return 'source-available / non-commercial';
    default:
      return 'unknown';
  }
}
