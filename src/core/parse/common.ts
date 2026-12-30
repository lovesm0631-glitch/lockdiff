import type { SourceKind } from '../types';

/** Classifies a resolved URL / version spec into a source kind + registry host. */
export function classifyResolved(resolved: string | undefined | null): { sourceKind: SourceKind; registryHost?: string } {
  const r = String(resolved == null ? '' : resolved).trim();
  if (!r) return { sourceKind: 'unknown' };
  if (/^(git\+|git:|git@|github:|gitlab:|bitbucket:)/i.test(r)) return { sourceKind: 'git' };
  if (/^file:/i.test(r)) return { sourceKind: 'file' };
  if (/^workspace:/i.test(r)) return { sourceKind: 'workspace' };
  if (/^link:/i.test(r)) return { sourceKind: 'workspace' };
  if (/^npm:/i.test(r)) return { sourceKind: 'alias' };
  if (/^https?:\/\//i.test(r)) {
    try {
      const u = new URL(r);
      // A GitHub "archive" link or a repo URL is a git source, not a registry tarball.
      if (/(^|\.)github\.com$/i.test(u.hostname) && !/\.tgz(\?|$)/i.test(u.pathname)) return { sourceKind: 'git', registryHost: u.host };
      return { sourceKind: 'registry', registryHost: u.host };
    } catch {
      return { sourceKind: 'unknown' };
    }
  }
  // GitHub shorthand "user/repo" or "user/repo#ref".
  if (/^[\w.-]+\/[\w.-]+(#.+)?$/.test(r) && !/\s/.test(r)) return { sourceKind: 'git' };
  return { sourceKind: 'unknown' };
}

/** Extracts host from a resolved URL, if any. */
export function hostOf(resolved: string | undefined | null): string | undefined {
  const r = String(resolved == null ? '' : resolved).trim();
  if (!/^https?:\/\//i.test(r)) return undefined;
  try {
    return new URL(r).host;
  } catch {
    return undefined;
  }
}

export function licenseString(v: any): string | undefined {
  if (v == null) return undefined;
  if (typeof v === 'string') return v.trim() || undefined;
  if (Array.isArray(v)) {
    const parts = v.map(licenseString).filter(Boolean);
    return parts.length ? parts.join(' OR ') : undefined;
  }
  if (typeof v === 'object') {
    if (typeof v.type === 'string') return v.type.trim() || undefined;
    if (typeof v.name === 'string') return v.name.trim() || undefined;
  }
  return undefined;
}

export function uniqStrings(arr: (string | undefined | null)[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const s of arr) {
    if (!s) continue;
    if (seen.has(s)) continue;
    seen.add(s);
    out.push(s);
  }
  return out;
}
