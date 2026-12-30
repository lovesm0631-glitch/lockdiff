// Unified-diff input: `git diff` (or a pasted PR diff) → the same analysis as two lockfiles.
// This is a best-effort reconstruction of only the packages the diff touches. Counts are marked
// partial, the dependency tree is omitted, and direct/transitive is not distinguished.

import { parse as parseYaml } from 'yaml';
import type { AnalysisResult, LockPackage, LockType, ParsedLockfile } from './types';
import { analyzeLockfiles } from './analyze';
import { detectLockType } from './parse';
import { parsePnpmLock } from './parse/pnpm';
import { parseYarnLock } from './parse/yarn';
import { npmEntryToPackage } from './parse/npm';
import { classifyResolved, hostOf, licenseString, uniqStrings } from './parse/common';
import { detectNative } from './native';
import { DEFAULT_POLICY, type Policy } from './policy';

export interface DiffLine {
  t: ' ' | '+' | '-';
  text: string;
}
export interface DiffSection {
  file: string;
  hunks: DiffLine[][];
}

export function parseUnifiedDiff(text: string): DiffSection[] {
  const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
  const sections: DiffSection[] = [];
  let cur: DiffSection | null = null;
  let hunk: DiffLine[] | null = null;

  for (const line of lines) {
    if (line.startsWith('diff --git ')) {
      const m = line.match(/ b\/(.+)$/);
      cur = { file: m ? m[1].trim() : 'unknown', hunks: [] };
      sections.push(cur);
      hunk = null;
      continue;
    }
    if (line.startsWith('+++ ')) {
      let f = line.slice(4).trim();
      if (f.startsWith('b/')) f = f.slice(2);
      if (f === '/dev/null') f = 'unknown';
      if (!cur || cur.hunks.length || (cur.file !== 'unknown' && cur.file !== f && line.startsWith('+++ '))) {
        // start a new section when the previous one already has hunks, or names a different file
        if (!cur || cur.hunks.length || (cur.file !== 'unknown' && cur.file !== f)) {
          cur = { file: f, hunks: [] };
          sections.push(cur);
        }
      } else if (cur.file === 'unknown') {
        cur.file = f;
      }
      hunk = null;
      continue;
    }
    if (line.startsWith('--- ')) continue;
    if (line.startsWith('@@')) {
      if (!cur) {
        cur = { file: 'unknown', hunks: [] };
        sections.push(cur);
      }
      hunk = [];
      cur.hunks.push(hunk);
      continue;
    }
    if (!hunk) continue;
    if (line.startsWith('\\')) continue;
    if (line.startsWith('+')) hunk.push({ t: '+', text: line.slice(1) });
    else if (line.startsWith('-')) hunk.push({ t: '-', text: line.slice(1) });
    else if (line.startsWith(' ')) hunk.push({ t: ' ', text: line.slice(1) });
    else if (line === '') hunk.push({ t: ' ', text: '' });
    else hunk = null; // a non-diff line (e.g. commit message) ends the hunk
  }
  return sections.filter((s) => s.hunks.length > 0);
}

const LOCK_FILE_RE = /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|yarn\.lock)$/i;

function countBraces(line: string): number {
  let d = 0;
  let inStr = false;
  let esc = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === '{') d++;
    else if (ch === '}') d--;
  }
  return d;
}

/* --------------------------------- npm JSON --------------------------------- */

const NPM_FIELD_RE = /^\s*"(version|license|resolved|integrity|hasInstallScript|deprecated|gypfile|dev|optional|peer|link|name)"\s*:\s*(.+?),?\s*$/;
const NPM_OPENER_RE = /^\s*"([^"]+)"\s*:\s*\{\s*$/;

function parseJsonValue(raw: string): any {
  const t = raw.trim().replace(/,\s*$/, '');
  try {
    return JSON.parse(t);
  } catch {
    return t.replace(/^"|"$/g, '');
  }
}

interface JsonBlock {
  path: string;
  obj: any;
  end: number;
}

function collectJsonBlock(hunk: DiffLine[], start: number, prefix: '+' | '-'): JsonBlock | null {
  const m = hunk[start].text.match(NPM_OPENER_RE);
  if (!m) return null;
  const path = m[1];
  const parts: string[] = [];
  const other = prefix === '+' ? '-' : '+';
  let depth = 0;
  let end = -1;
  // Reconstruct one side of the entry: lines of the other side are skipped, context lines belong
  // to both sides. Git sometimes interleaves a removed entry with an unrelated added entry, so the
  // block is followed by brace depth rather than by a contiguous run of '+' or '-' lines.
  for (let i = start; i < hunk.length && i < start + 500; i++) {
    const ln = hunk[i];
    if (ln.t === other) continue;
    parts.push(ln.text);
    depth += countBraces(ln.text);
    if (depth <= 0) {
      end = i;
      break;
    }
  }
  if (end < 0) return null;
  const jsonText = parts.join('\n').trim().replace(/,\s*$/, '');
  try {
    const parsed = JSON.parse('{' + jsonText + '}');
    const obj = parsed[path];
    if (obj && typeof obj === 'object' && !Array.isArray(obj) && typeof obj.version === 'string') return { path, obj, end };
  } catch {
    /* unparseable block — fall back to field-level tracking */
  }
  return null;
}

function scanNpmSection(section: DiffSection): { base: LockPackage[]; head: LockPackage[]; warnings: string[] } {
  const preBlocks = new Map<string, any>();
  const postBlocks = new Map<string, any>();
  const preFields = new Map<string, Record<string, any>>();
  const postFields = new Map<string, Record<string, any>>();
  const warnings: string[] = [];

  for (const hunk of section.hunks) {
    let curPath: string | null = null;
    let i = 0;
    while (i < hunk.length) {
      const ln = hunk[i];
      if ((ln.t === '+' || ln.t === '-') && NPM_OPENER_RE.test(ln.text)) {
        const block = collectJsonBlock(hunk, i, ln.t);
        if (block) {
          (ln.t === '+' ? postBlocks : preBlocks).set(block.path, block.obj);
          curPath = block.path;
        }
      }
      const opener = ln.text.match(NPM_OPENER_RE);
      if (opener) {
        curPath = opener[1];
        i++;
        continue;
      }
      if (curPath) {
        const fm = ln.text.match(NPM_FIELD_RE);
        if (fm) {
          const key = fm[1];
          const val = parseJsonValue(fm[2]);
          if (ln.t !== '+') {
            const o = preFields.get(curPath) || {};
            o[key] = val;
            preFields.set(curPath, o);
          }
          if (ln.t !== '-') {
            const o = postFields.get(curPath) || {};
            o[key] = val;
            postFields.set(curPath, o);
          }
        }
      }
      i++;
    }
  }

  const paths = new Set<string>([...preBlocks.keys(), ...postBlocks.keys(), ...preFields.keys(), ...postFields.keys()]);
  const base: LockPackage[] = [];
  const head: LockPackage[] = [];
  for (const path of paths) {
    if (!path || !path.includes('node_modules/')) continue;
    const pre = { ...(preFields.get(path) || {}), ...(preBlocks.get(path) || {}) };
    const post = { ...(postFields.get(path) || {}), ...(postBlocks.get(path) || {}) };
    const prePkg = Object.keys(pre).length ? npmEntryToPackage(path, pre) : null;
    const postPkg = Object.keys(post).length ? npmEntryToPackage(path, post) : null;
    if (prePkg) base.push(prePkg);
    if (postPkg) head.push(postPkg);
  }
  return { base, head, warnings };
}

/* --------------------------- pnpm / yarn block diffs -------------------------- */

function splitPlusRuns(hunk: DiffLine[], prefix: '+' | '-'): DiffLine[][] {
  const runs: DiffLine[][] = [];
  let cur: DiffLine[] | null = null;
  for (const ln of hunk) {
    if (ln.t === prefix) {
      if (!cur) {
        cur = [];
        runs.push(cur);
      }
      cur.push(ln);
    } else {
      cur = null;
    }
  }
  return runs;
}

function pnpmHeaderKey(text: string): string | null {
  // "  foo@1.2.3:" or "  '@scope/foo@1.2.3(peer@1.0.0)':" or "  foo@1.2.3: {}"
  const m = text.match(/^ {2}'?([^\s?'][^']*?)'?:\s*(\{\})?\s*$/);
  if (!m) return null;
  const key = m[1];
  if (!key.includes('@')) return null;
  if (key.startsWith('specifier') || key.startsWith('version')) return null;
  return key;
}

function splitPnpmRun(run: DiffLine[]): { header: string; body: string[] }[] {
  const blocks: { header: string; body: string[] }[] = [];
  let cur: { header: string; body: string[] } | null = null;
  for (const ln of run) {
    const key = pnpmHeaderKey(ln.text);
    if (key) {
      cur = { header: key, body: [] };
      blocks.push(cur);
      continue;
    }
    if (cur && (/^ {4,}/.test(ln.text) || ln.text.trim() === '')) cur.body.push(ln.text);
  }
  return blocks;
}

function pnpmBlocksToPackages(blocks: { header: string; body: string[] }[], warnings: string[]): LockPackage[] {
  const out: LockPackage[] = [];
  for (const b of blocks) {
    const blockText = `  '${b.header}':\n` + b.body.map((l) => (l.trim() === '' ? '' : l)).join('\n');
    const yamlText = "lockfileVersion: '9.0'\npackages:\n" + blockText + '\n';
    try {
      const parsed = parsePnpmLock(yamlText);
      const p = parsed.packages[0];
      if (p) {
        out.push(p);
        continue;
      }
    } catch {
      /* fall through to manual parse */
    }
    // snapshots-only block (dependencies without resolution): parse directly
    try {
      const obj = parseYaml(blockText) as any;
      const entry = (obj && obj[b.header]) || {};
      const at = b.header.lastIndexOf('@');
      if (at <= 0) continue;
      const name = b.header.slice(0, at);
      const version = b.header.slice(at + 1).split('(')[0].split('_')[0];
      const deps = uniqStrings([...Object.keys(entry.dependencies || {}), ...Object.keys(entry.optionalDependencies || {})]);
      out.push({
        name,
        version,
        path: b.header,
        sourceKind: 'registry',
        dependencies: deps.length ? deps : undefined,
      });
    } catch (e) {
      warnings.push(`Could not read one pnpm-lock.yaml hunk: ${(e as Error).message}`);
    }
  }
  return out;
}

function scanPnpmSection(section: DiffSection): { base: LockPackage[]; head: LockPackage[]; warnings: string[] } {
  const warnings: string[] = [];
  const base: LockPackage[] = [];
  const head: LockPackage[] = [];
  for (const hunk of section.hunks) {
    for (const run of splitPlusRuns(hunk, '-')) base.push(...pnpmBlocksToPackages(splitPnpmRun(run), warnings));
    for (const run of splitPlusRuns(hunk, '+')) head.push(...pnpmBlocksToPackages(splitPnpmRun(run), warnings));
  }
  return { base: mergePnpm(base), head: mergePnpm(head), warnings };
}

function mergePnpm(list: LockPackage[]): LockPackage[] {
  const byKey = new Map<string, LockPackage>();
  for (const p of list) {
    const k = `${p.name}@${p.version}`;
    const ex = byKey.get(k);
    if (!ex) {
      byKey.set(k, p);
      continue;
    }
    // a snapshots block adds dependencies to the packages block of the same name@version
    if (!ex.dependencies && p.dependencies) ex.dependencies = p.dependencies;
    if (!ex.hasInstallScript && p.hasInstallScript) ex.hasInstallScript = true;
    if (!ex.resolved && p.resolved) ex.resolved = p.resolved;
    if (!ex.integrity && p.integrity) ex.integrity = p.integrity;
    if (!ex.native && p.native) {
      ex.native = true;
      ex.nativeReasons = p.nativeReasons;
    }
    if (!ex.os && p.os) ex.os = p.os;
    if (!ex.cpu && p.cpu) ex.cpu = p.cpu;
  }
  return Array.from(byKey.values());
}

function yarnHeader(text: string): boolean {
  if (/^\s/.test(text)) return false;
  const t = text.trim();
  if (!t.endsWith(':')) return false;
  if (t === '__metadata:' || t === 'dependencies:' || t === 'optionalDependencies:') return false;
  return /@/.test(t);
}

function splitYarnRun(run: DiffLine[]): string[] {
  const blocks: string[][] = [];
  let cur: string[] | null = null;
  for (const ln of run) {
    if (yarnHeader(ln.text)) {
      cur = [ln.text];
      blocks.push(cur);
      continue;
    }
    if (cur && /^\s/.test(ln.text)) cur.push(ln.text);
  }
  return blocks.map((b) => b.join('\n'));
}

function scanYarnSection(section: DiffSection): { base: LockPackage[]; head: LockPackage[]; warnings: string[] } {
  const warnings: string[] = [];
  const base: LockPackage[] = [];
  const head: LockPackage[] = [];
  const add = (text: string, to: LockPackage[]) => {
    try {
      const parsed = parseYarnLock(text);
      for (const p of parsed.packages) to.push(p);
    } catch {
      /* ignore unparseable block */
    }
  };
  for (const hunk of section.hunks) {
    for (const run of splitPlusRuns(hunk, '-')) for (const b of splitYarnRun(run)) add(b, base);
    for (const run of splitPlusRuns(hunk, '+')) for (const b of splitYarnRun(run)) add(b, head);
  }
  return { base: dedupeByNameVersion(base), head: dedupeByNameVersion(head), warnings };
}

function dedupeByNameVersion(list: LockPackage[]): LockPackage[] {
  const map = new Map<string, LockPackage>();
  for (const p of list) {
    const k = `${p.name}@${p.version}`;
    if (!map.has(k)) map.set(k, p);
  }
  return Array.from(map.values());
}

/* ------------------------------- entry point -------------------------------- */

function sectionType(section: DiffSection): LockType | null {
  if (LOCK_FILE_RE.test(section.file)) return detectLockType(section.file, '');
  const sample = section.hunks
    .flat()
    .slice(0, 120)
    .map((l) => l.text)
    .join('\n');
  try {
    return detectLockType('', sample);
  } catch {
    return null;
  }
}

export interface AnalyzeDiffOptions {
  policy?: Policy;
  baseline?: any;
  name?: string;
}

export function analyzeDiff(text: string, opts: AnalyzeDiffOptions = {}): AnalysisResult {
  const src = String(text || '');
  if (!/^@@/m.test(src)) {
    throw new Error('No git diff hunks found. Paste the output of `git diff -- package-lock.json pnpm-lock.yaml yarn.lock` (it starts with "diff --git" and "@@").');
  }
  const sections = parseUnifiedDiff(src);
  if (!sections.length) throw new Error('The diff has no hunks to analyze.');

  const warnings: string[] = [];
  const base: LockPackage[] = [];
  const head: LockPackage[] = [];
  const types = new Set<LockType>();
  let used = 0;

  for (const sec of sections) {
    const type = sectionType(sec);
    if (!type) continue;
    used++;
    types.add(type);
    let r: { base: LockPackage[]; head: LockPackage[]; warnings: string[] };
    if (type === 'npm') r = scanNpmSection(sec);
    else if (type === 'pnpm') r = scanPnpmSection(sec);
    else r = scanYarnSection(sec);
    // prefix paths with the file name so two lockfiles in one repo do not collide
    const prefix = `${sec.file}::`;
    for (const p of r.base) base.push({ ...p, path: prefix + p.path });
    for (const p of r.head) head.push({ ...p, path: prefix + p.path });
    warnings.push(...r.warnings);
  }

  if (!used) {
    throw new Error('The diff has no package-lock.json, pnpm-lock.yaml or yarn.lock section. LockDiff only reads lockfile diffs.');
  }
  warnings.push('Diff-only analysis: counts cover the packages visible in the diff, not the full lockfile; the dependency tree and direct/transitive split are omitted.');

  const headType: LockType = types.size === 1 ? Array.from(types)[0] : Array.from(types)[0];
  const emptyRoot = { dependencies: [], devDependencies: [], optionalDependencies: [], peerDependencies: [] };
  const headParsed: ParsedLockfile = { type: headType, lockfileVersion: '', packages: dedupeByNameVersion(head), root: emptyRoot, warnings: [] };
  const baseParsed: ParsedLockfile = { type: headType, lockfileVersion: '', packages: dedupeByNameVersion(base), root: emptyRoot, warnings: [] };

  const result = analyzeLockfiles({
    base: baseParsed,
    head: headParsed,
    policy: opts.policy || DEFAULT_POLICY,
    baseline: opts.baseline,
    partial: true,
    sources: { diff: opts.name || 'git diff' },
  });
  result.warnings = uniqStrings([...warnings, ...result.warnings]);
  if (types.size > 1) {
    result.summary.lockType = 'mixed';
    result.summary.lockfileVersion = undefined;
  }
  result.sources.diff = opts.name || result.sources.diff || 'git diff';
  // diff-only mode implies the base may hold packages that were removed before or after; mark mode
  result.mode = 'diff-only';
  return result;
}
