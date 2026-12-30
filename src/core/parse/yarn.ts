// yarn.lock (Yarn Classic v1 and Yarn Berry v2+) → ParsedLockfile.
// Yarn locks carry no license field. Yarn v1 carries no script flags either; Berry records
// `dependenciesMeta.<pkg>.built: true` when a package is allowed to run build scripts.
import type { LockPackage, ParsedLockfile, RootDeps } from '../types';
import { detectNative } from '../native';
import { classifyResolved, hostOf, uniqStrings } from './common';

function splitHeaderPatterns(header: string): string[] {
  const s = header.trim().replace(/:$/, '');
  const out: string[] = [];
  let cur = '';
  let quote = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '"') quote = !quote;
    if (ch === ',' && !quote) {
      if (cur.trim()) out.push(cur.trim());
      cur = '';
      continue;
    }
    cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out.map((p) => p.replace(/^"|"$/g, '').trim()).filter(Boolean);
}

function patternName(pattern: string): { name: string; descriptor: string } {
  const p = pattern.trim();
  let idx: number;
  if (p.startsWith('@')) idx = p.indexOf('@', 1);
  else idx = p.indexOf('@');
  if (idx <= 0) return { name: p, descriptor: '' };
  return { name: p.slice(0, idx), descriptor: p.slice(idx + 1) };
}

function unquote(v: string): string {
  return v.trim().replace(/^"|"$/g, '');
}

interface RawBlock {
  patterns: string[];
  lines: string[];
}

function splitBlocks(text: string): { blocks: RawBlock[]; berry: boolean } {
  const lines = text.split(/\r?\n/);
  const berry = /^__metadata:\s*$/m.test(text);
  const blocks: RawBlock[] = [];
  let cur: RawBlock | null = null;
  for (const line of lines) {
    if (!line.trim() || /^\s*#/.test(line)) continue;
    if (!/^\s/.test(line)) {
      const t = line.trim();
      if (t === '__metadata:') {
        cur = null;
        continue;
      }
      if (t.endsWith(':')) {
        cur = { patterns: splitHeaderPatterns(t), lines: [] };
        if (cur.patterns.length) blocks.push(cur);
        continue;
      }
      cur = null;
      continue;
    }
    if (cur) cur.lines.push(line);
  }
  return { blocks, berry };
}

function parseBlock(block: RawBlock, berry: boolean): LockPackage | null {
  const first = patternName(block.patterns[0]);
  const name = first.name;
  if (!name) return null;

  let version = '';
  let resolved = '';
  let integrity = '';
  let built = false;
  const deps: string[] = [];
  let section = '';
  let inDependenciesMeta = false;
  let metaDepth = 0;

  for (const raw of block.lines) {
    const indent = (raw.match(/^\s*/) || [''])[0].length;
    const line = raw.trim();
    if (!line) continue;

    if (indent <= 2) {
      inDependenciesMeta = false;
      section = '';
      if (line.endsWith(':')) {
        section = line.slice(0, -1).trim();
        if (section === 'dependenciesMeta') inDependenciesMeta = true;
        continue;
      }
      // Yarn v1 writes `key "value"` (values may contain colons, e.g. URLs); Berry writes `key: value`.
      let key = '';
      let val = '';
      const sp = line.search(/\s/);
      const first = sp >= 0 ? line.slice(0, sp) : line;
      if (first.endsWith(':')) {
        key = first.slice(0, -1).trim();
        val = unquote(sp >= 0 ? line.slice(sp + 1) : '');
      } else if (sp >= 0) {
        key = first;
        val = unquote(line.slice(sp + 1));
      }
      if (key === 'version') version = val;
      else if (key === 'resolved') resolved = val;
      else if (key === 'resolution') resolved = val;
      else if (key === 'integrity' || key === 'checksum') integrity = val;
      continue;
    }

    // indented lines: entries inside dependencies / optionalDependencies / dependenciesMeta
    if (inDependenciesMeta) {
      if (/^built:\s*true\b/.test(line)) built = true;
      continue;
    }
    if (section === 'dependencies' || section === 'optionalDependencies') {
      if (indent >= 4) {
        const tok = line.split(/\s+/)[0].replace(/:$/, '');
        const dep = unquote(tok);
        if (dep) deps.push(dep);
      }
    }
  }

  // Berry: version can come from `resolution: "foo@npm:1.2.3"`
  if (!version && resolved) {
    const at = resolved.lastIndexOf('@');
    if (at > 0) version = resolved.slice(at + 1);
  }

  // Workspace / link entries are local packages, not installed dependencies.
  const desc = first.descriptor || '';
  if (/^(workspace|link|portal):/i.test(desc)) return null;

  let sourceKind: LockPackage['sourceKind'] = 'registry';
  let registryHost: string | undefined;
  if (berry) {
    if (/^npm:/i.test(desc)) sourceKind = 'registry';
    else if (/^patch:/i.test(desc)) sourceKind = /git|https?:/i.test(desc) ? 'git' : 'registry';
    else if (/^(git|github|gitlab|bitbucket)/i.test(desc)) sourceKind = 'git';
    else if (/^https?:/i.test(desc)) {
      const c = classifyResolved(desc);
      sourceKind = c.sourceKind;
      registryHost = c.registryHost;
    } else if (/^file:/i.test(desc)) sourceKind = 'file';
    else if (/^exec:/i.test(desc)) sourceKind = 'unknown';
  } else if (resolved) {
    const c = classifyResolved(resolved);
    sourceKind = c.sourceKind;
    registryHost = c.registryHost || hostOf(resolved);
  }

  const uniqDeps = uniqStrings(deps);
  const reasons = detectNative(name, { deps: uniqDeps });

  return {
    name,
    version: version || '0.0.0',
    path: block.patterns[0],
    resolved: resolved || undefined,
    integrity: integrity || undefined,
    hasInstallScript: built || undefined,
    requiresBuild: built || undefined,
    native: reasons.length > 0 || undefined,
    nativeReasons: reasons.length ? reasons : undefined,
    sourceKind,
    registryHost,
    dependencies: uniqDeps.length ? uniqDeps : undefined,
  };
}

export function parseYarnLock(text: string, packageJsonText?: string): ParsedLockfile {
  const warnings: string[] = [];
  const { blocks, berry } = splitBlocks(text);
  const packages: LockPackage[] = [];
  const seen = new Set<string>();
  for (const b of blocks) {
    const pkg = parseBlock(b, berry);
    if (!pkg) continue;
    // The same name@version can be described by several pattern blocks (e.g. foo@^1 and foo@~1.2).
    // Merge duplicates by name@version so the diff does not count one install twice.
    const key = `${pkg.name}@${pkg.version}`;
    if (seen.has(key)) continue;
    seen.add(key);
    packages.push(pkg);
  }

  const root: RootDeps = { dependencies: [], devDependencies: [], optionalDependencies: [], peerDependencies: [] };
  if (packageJsonText) {
    try {
      const pj = JSON.parse(packageJsonText);
      for (const k of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'] as const) {
        if (pj && pj[k] && typeof pj[k] === 'object') root[k] = Object.keys(pj[k]);
      }
      const direct = new Set(uniqStrings([...root.dependencies, ...root.devDependencies, ...root.optionalDependencies]));
      for (const p of packages) if (direct.has(p.name)) p.direct = true;
    } catch {
      warnings.push('package.json next to yarn.lock could not be parsed; direct dependencies are unknown.');
    }
  } else {
    warnings.push('yarn.lock does not list root dependencies; direct vs transitive is not distinguished (pass package.json to resolve it).');
  }
  warnings.push(
    berry
      ? 'yarn.lock (Berry) does not record licenses; license changes cannot be detected from it.'
      : 'yarn.lock (v1) does not record licenses or install scripts; those checks are skipped for yarn v1.'
  );
  return { type: 'yarn', lockfileVersion: berry ? 'berry' : '1', packages, root, warnings };
}
