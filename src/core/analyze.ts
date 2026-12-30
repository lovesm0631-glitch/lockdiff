// The analyzer: base vs head lockfile → changes, risk flags, summary, added-dependency tree.
// Deterministic rules only. No network, no CVE database, no LLM.

import type {
  AnalysisResult,
  Flag,
  FlagItem,
  FlagRule,
  LockPackage,
  LockType,
  PackageChange,
  ParsedLockfile,
  Severity,
  Summary,
  TreeNode,
} from './types';
import {
  DEFAULT_POLICY,
  isIgnored,
  matchGlob,
  matchesAny,
  maxSeverity,
  minSeverity,
  severityRank,
  type CustomRule,
  type LicenseChangeRule,
  type Policy,
  type RegistryChangeRule,
} from './policy';
import { categoryLabel, classifyLicense, isBlockedCategory, type LicenseVerdict } from './licenses';
import { isPlatformBinaryOnly } from './native';

export const VERSION = '0.1.0';
export const TOOL_NAME = 'LockDiff';

function uniq(arr: string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const s of arr) {
    if (!s || seen.has(s)) continue;
    seen.add(s);
    out.push(s);
  }
  return out;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

export function shortUrl(u: string | undefined | null, max = 72): string {
  const s = String(u || '');
  if (s.length <= max) return s;
  return s.slice(0, max - 1) + '…';
}

function samePackage(b: LockPackage, h: LockPackage): boolean {
  return (
    b.version === h.version &&
    (b.resolved || '') === (h.resolved || '') &&
    (b.integrity || '') === (h.integrity || '') &&
    (b.license || '') === (h.license || '') &&
    !!b.hasInstallScript === !!h.hasInstallScript &&
    !!b.native === !!h.native &&
    (b.deprecated || '') === (h.deprecated || '')
  );
}

function makeChange(kind: PackageChange['kind'], b: LockPackage | undefined, h: LockPackage | undefined): PackageChange {
  const ref = (h || b) as LockPackage;
  const c: PackageChange = {
    name: ref.name,
    kind,
    from: b?.version,
    to: h?.version,
    direct: h ? !!h.direct : !!b?.direct,
    dev: h ? h.dev : b?.dev,
    optional: h ? h.optional : b?.optional,
    licenseFrom: b?.license,
    licenseTo: h?.license,
    installScript: h?.hasInstallScript || undefined,
    installScriptAdded: !!(h?.hasInstallScript && !b?.hasInstallScript),
    native: h?.native || undefined,
    nativeAdded: !!(h?.native && !b?.native),
    nativeReasons: h?.nativeReasons,
    resolvedFrom: b?.resolved,
    resolvedTo: h?.resolved,
    registryHostFrom: b?.registryHost,
    registryHostTo: h?.registryHost,
    sourceKindFrom: b?.sourceKind,
    sourceKindTo: h?.sourceKind,
    deprecated: h?.deprecated,
    sizeFrom: b?.size,
    sizeTo: h?.size,
    deps: h?.dependencies,
    pathTo: h?.path,
    pathFrom: b?.path,
  };
  return c;
}

function diffPackages(base: ParsedLockfile | null, head: ParsedLockfile, changes: PackageChange[]): number {
  const baseList = base ? base.packages : [];
  const headList = head.packages;
  const usedBase = new Set<number>();
  const usedHead = new Set<number>();
  let unchanged = 0;

  const baseByPath = new Map<string, number>();
  baseList.forEach((p, i) => baseByPath.set(p.path, i));

  // 1) same path → compare
  for (let hi = 0; hi < headList.length; hi++) {
    const h = headList[hi];
    const bi = baseByPath.get(h.path);
    if (bi === undefined || usedBase.has(bi)) continue;
    usedBase.add(bi);
    usedHead.add(hi);
    const b = baseList[bi];
    if (samePackage(b, h)) unchanged++;
    else changes.push(makeChange(b.version === h.version ? 'updated' : 'updated', b, h));
  }
  // 2) leftover: same name + version (moved by hoisting) → unchanged / metadata-only update
  for (let hi = 0; hi < headList.length; hi++) {
    if (usedHead.has(hi)) continue;
    const h = headList[hi];
    const bi = baseList.findIndex((b, i) => !usedBase.has(i) && b.name === h.name && b.version === h.version);
    if (bi < 0) continue;
    usedBase.add(bi);
    usedHead.add(hi);
    const b = baseList[bi];
    if (samePackage(b, h)) unchanged++;
    else changes.push(makeChange('updated', b, h));
  }
  // 3) leftover: same name → version update
  for (let hi = 0; hi < headList.length; hi++) {
    if (usedHead.has(hi)) continue;
    const h = headList[hi];
    const bi = baseList.findIndex((b, i) => !usedBase.has(i) && b.name === h.name);
    if (bi < 0) continue;
    usedBase.add(bi);
    usedHead.add(hi);
    changes.push(makeChange('updated', baseList[bi], h));
  }
  // 4) remaining head → added, remaining base → removed
  for (let hi = 0; hi < headList.length; hi++) {
    if (usedHead.has(hi)) continue;
    changes.push(makeChange('added', undefined, headList[hi]));
  }
  for (let bi = 0; bi < baseList.length; bi++) {
    if (usedBase.has(bi)) continue;
    changes.push(makeChange('removed', baseList[bi], undefined));
  }
  changes.sort((a, b) => a.name.localeCompare(b.name) || String(a.to || a.from || '').localeCompare(String(b.to || b.from || '')));
  return unchanged;
}

function sigOf(rule: string, name: string, version: string): string {
  return `${rule}|${name}@${version || '?'}`;
}

function makeFlag(
  rule: FlagRule,
  title: string,
  summary: string,
  items: FlagItem[],
  source: Flag['source'] = 'default',
  metrics?: Flag['metrics']
): Flag {
  const sev = items.reduce((m, it) => maxSeverity(m, it.level), 'info' as Severity);
  return {
    id: rule,
    rule,
    severity: sev,
    newSeverity: sev,
    title,
    summary,
    items,
    count: items.length,
    newCount: items.length,
    source,
    metrics,
  };
}

/* ------------------------------ rule evaluators ------------------------------ */

function scriptEvidence(p: LockPackage, headType: LockType): string[] {
  if (p.requiresBuild) return ['requiresBuild: true'];
  if (headType === 'yarn') return ['dependenciesMeta.*.built: true'];
  return ['hasInstallScript: true'];
}

function licenseCheck(
  change: PackageChange,
  cfg: LicenseChangeRule,
  hasLicenseData: boolean
): { level: Severity; detail: string; evidence: string[]; verdict: LicenseVerdict } | null {
  if (!hasLicenseData) return null;
  const to = change.licenseTo;
  const from = change.licenseFrom;
  if (change.kind === 'removed') return null;
  if (change.kind === 'added' && !cfg.flagNew) return null;
  if ((from || '') === (to || '')) return null;
  if (to && (matchesAny(cfg.allow, to) || classifyLicense(to).ids.some((id) => matchesAny(cfg.allow, id)))) return null;

  const verdict = classifyLicense(to);
  const blocked = verdict.ids.some((id) => matchesAny(cfg.blocked, id)) || matchesAny(cfg.blocked, to);
  const warn = verdict.ids.some((id) => matchesAny(cfg.warn, id)) || matchesAny(cfg.warn, to);
  const cat = verdict.category;
  let level: Severity | null = null;
  if (blocked || isBlockedCategory(cat)) level = 'high';
  else if (warn || cat === 'weak-copyleft') level = 'medium';
  else if (cat === 'unknown') {
    if (!cfg.flagUnknown) return null;
    if (change.kind === 'added' && !to) {
      // A new dependency with no license field in a lockfile that records licenses.
      level = 'medium';
    } else {
      level = 'medium';
    }
  }
  if (!level) return null;
  level = minSeverity(level, cfg.severity);

  let detail: string;
  if (change.kind === 'added') {
    detail = to ? `new dependency under ${to} (${categoryLabel(cat)})` : 'new dependency with no license recorded';
  } else {
    detail = `${from || 'not recorded'} → ${to || 'not recorded'} (${categoryLabel(cat)})`;
  }
  return { level, detail, evidence: [`license: ${from || '—'} → ${to || '—'}`], verdict };
}

function registryCheck(
  change: PackageChange,
  cfg: RegistryChangeRule,
  headPkg: LockPackage | undefined
): { level: Severity; detail: string; evidence: string[] } | null {
  if (!headPkg) return null;
  if (headPkg.sourceKind === 'workspace' || headPkg.sourceKind === 'alias') return null;
  const res = headPkg.resolved || '';
  const issues: { level: Severity; text: string }[] = [];

  if (headPkg.sourceKind === 'git') {
    issues.push({ level: 'high', text: `git source: ${shortUrl(res || 'git dependency')}` });
  } else if (/^http:\/\//i.test(res)) {
    issues.push({ level: 'high', text: `insecure http URL: ${shortUrl(res)}` });
  } else if (headPkg.sourceKind === 'file') {
    issues.push({ level: 'low', text: `local file dependency: ${shortUrl(res)}` });
  } else if (headPkg.sourceKind === 'registry' && headPkg.registryHost) {
    const host = headPkg.registryHost;
    const allowed = cfg.allowedHosts.some((p) => matchGlob(p, host));
    if (!allowed) issues.push({ level: 'medium', text: `tarball from a non-default registry: ${host}` });
    if (change.registryHostFrom && change.registryHostFrom !== host) {
      const baseAllowed = cfg.allowedHosts.some((p) => matchGlob(p, change.registryHostFrom as string));
      if (!allowed || !baseAllowed) issues.push({ level: 'medium', text: `registry host changed: ${change.registryHostFrom} → ${host}` });
    }
    if (change.kind === 'added' && !headPkg.integrity) {
      issues.push({ level: 'medium', text: 'tarball has no integrity hash' });
    }
  } else if (headPkg.sourceKind === 'unknown' && res) {
    issues.push({ level: 'medium', text: `unrecognized source: ${shortUrl(res)}` });
  }
  if (!issues.length) return null;
  const level = issues.reduce((m, i) => maxSeverity(m, i.level), 'low' as Severity);
  return {
    level: minSeverity(level, cfg.severity),
    detail: issues.map((i) => i.text).join('; '),
    evidence: res ? [`resolved: ${shortUrl(res, 96)}`] : [],
  };
}

function isLicenseMetadataPresent(base: ParsedLockfile | null, head: ParsedLockfile): boolean {
  if (head.packages.some((p) => !!p.license)) return true;
  if (base && base.packages.some((p) => !!p.license)) return true;
  return false;
}

function matchCustomRule(rule: CustomRule, c: PackageChange): boolean {
  const m = rule.match;
  if (m.kind && !m.kind.includes(c.kind)) return false;
  if (m.name !== undefined && !matchGlob(m.name, c.name)) return false;
  if (m.namePattern !== undefined && !new RegExp(m.namePattern).test(c.name)) return false;
  const ver = c.to || c.from || '';
  if (m.versionPattern !== undefined && !new RegExp(m.versionPattern).test(ver)) return false;
  const lic = c.licenseTo || c.licenseFrom || '';
  if (m.licensePattern !== undefined && !matchGlob(m.licensePattern, lic)) return false;
  if (m.sourceKind && !m.sourceKind.includes(c.sourceKindTo || c.sourceKindFrom || 'unknown')) return false;
  if (m.direct !== undefined && !!c.direct !== m.direct) return false;
  if (m.hasInstallScript !== undefined && !!c.installScript !== m.hasInstallScript) return false;
  if (m.native !== undefined && !!c.native !== m.native) return false;
  return true;
}

/* ---------------------------------- tree ------------------------------------ */

function buildAddedTree(changes: PackageChange[], head: ParsedLockfile): { tree: TreeNode[]; capped: boolean } {
  const addedDirect = changes.filter((c) => c.kind === 'added' && c.direct);
  if (!addedDirect.length) return { tree: [], capped: false };

  const headByPath = new Map<string, LockPackage>();
  const headByName = new Map<string, LockPackage[]>();
  for (const p of head.packages) {
    headByPath.set(p.path, p);
    const arr = headByName.get(p.name) || [];
    arr.push(p);
    headByName.set(p.name, arr);
  }
  const addedSet = new Set(changes.filter((c) => c.kind === 'added').map((c) => `${c.name}@${c.to}`));

  const MAX_NODES = 600;
  const MAX_DEPTH = 8;
  let nodes = 0;
  let capped = false;

  function findChild(parent: LockPackage | null, dep: string): LockPackage | undefined {
    if (parent) {
      const nested = headByPath.get(`${parent.path}/node_modules/${dep}`);
      if (nested) return nested;
      const nested2 = headByPath.get(`${parent.path}/${dep}`);
      if (nested2) return nested2;
    }
    const top = headByPath.get(`node_modules/${dep}`);
    if (top) return top;
    const list = headByName.get(dep);
    if (!list || !list.length) return undefined;
    // pnpm: prefer a version whose path/version shares the parent's version suffix, else the first
    return list.find((p) => p.path.includes(dep + '@')) || list[0];
  }

  function expandPkg(pkg: LockPackage, depth: number, ancestors: Set<string>): TreeNode {
    const node: TreeNode = {
      name: pkg.name,
      version: pkg.version,
      added: addedSet.has(`${pkg.name}@${pkg.version}`),
      optional: pkg.optional || undefined,
      children: [],
    };
    nodes++;
    if (depth >= MAX_DEPTH || !pkg.dependencies || !pkg.dependencies.length) return node;
    const nextAnc = new Set(ancestors);
    nextAnc.add(`${pkg.name}@${pkg.version}`);
    for (const dep of pkg.dependencies) {
      if (nextAnc.has(dep)) continue;
      if (nodes >= MAX_NODES) {
        capped = true;
        break;
      }
      const child = findChild(pkg, dep);
      if (!child) continue;
      if (child.dependencies && nextAnc.has(`${child.name}@${child.version}`)) continue;
      node.children.push(expandPkg(child, depth + 1, nextAnc));
    }
    return node;
  }

  const tree: TreeNode[] = [];
  for (const c of addedDirect) {
    if (nodes >= MAX_NODES) {
      capped = true;
      break;
    }
    const pkg = headByPath.get(c.pathTo || '') || (c.pathTo ? undefined : headByName.get(c.name)?.[0]);
    if (pkg) {
      const node = expandPkg(pkg, 0, new Set());
      node.direct = true;
      tree.push(node);
    } else {
      tree.push({ name: c.name, version: c.to || '', direct: true, added: true, children: [] });
    }
  }
  return { tree, capped };
}

/* -------------------------------- main entry -------------------------------- */

export interface AnalyzeOptions {
  base?: ParsedLockfile | null;
  head: ParsedLockfile;
  policy?: Policy;
  /** a previous LockDiff JSON report — flags already present there are marked "known" */
  baseline?: any;
  /** true when base/head were reconstructed from a unified diff (counts are partial) */
  partial?: boolean;
  sources?: { base?: string; head?: string; diff?: string };
}

function baselineSignatures(baseline: any): { sigs: Set<string>; meta?: { name?: string; generatedAt?: string } } {
  const sigs = new Set<string>();
  if (!baseline || typeof baseline !== 'object') return { sigs };
  const flags = Array.isArray(baseline.flags) ? baseline.flags : [];
  for (const f of flags) {
    if (!f || typeof f !== 'object') continue;
    const rule = f.rule || f.id;
    const items = Array.isArray(f.items) ? f.items : [];
    for (const it of items) {
      if (it && it.sig) sigs.add(String(it.sig));
      else if (it && it.name) sigs.add(sigOf(String(rule), String(it.name), String(it.version ?? it.to ?? it.from ?? '')));
    }
  }
  return { sigs, meta: { name: baseline.policyName, generatedAt: baseline.generatedAt } };
}

export function analyzeLockfiles(opts: AnalyzeOptions): AnalysisResult {
  const policy = opts.policy || DEFAULT_POLICY;
  const head = opts.head;
  const base = opts.base || null;
  const partial = !!opts.partial;
  const mode: Summary['mode'] = partial ? 'diff-only' : base ? 'diff' : 'inventory';
  const warnings = uniq([...(base?.warnings || []), ...(head.warnings || [])]);

  const changes: PackageChange[] = [];
  let unchanged: number | null = null;
  if (mode !== 'inventory') {
    unchanged = diffPackages(base, head, changes) as number;
    if (partial) unchanged = null;
  }

  const added = changes.filter((c) => c.kind === 'added').length;
  const removed = changes.filter((c) => c.kind === 'removed').length;
  const updated = changes.filter((c) => c.kind === 'updated').length;
  const addedDirect = changes.filter((c) => c.kind === 'added' && c.direct).length;
  const removedDirect = changes.filter((c) => c.kind === 'removed' && c.direct).length;
  const updatedDirect = changes.filter((c) => c.kind === 'updated' && c.direct).length;

  const headCount = head.packages.length;
  const baseCount = base ? base.packages.length : null;
  const summary: Summary = {
    mode,
    lockType: head.type,
    lockfileVersion: head.lockfileVersion,
    baseCount: mode === 'inventory' || partial ? null : baseCount,
    headCount: mode === 'inventory' ? headCount : partial ? null : headCount,
    added: mode === 'inventory' ? 0 : added,
    removed: mode === 'inventory' ? 0 : removed,
    updated: mode === 'inventory' ? 0 : updated,
    unchanged: mode === 'inventory' ? headCount : partial ? null : unchanged,
    addedDirect: mode === 'inventory' ? 0 : addedDirect,
    addedTransitive: mode === 'inventory' ? 0 : added - addedDirect,
    removedDirect: mode === 'inventory' ? 0 : removedDirect,
    updatedDirect: mode === 'inventory' ? 0 : updatedDirect,
    net: mode === 'inventory' || partial ? null : headCount - (baseCount as number),
    addedPercent:
      mode === 'inventory' || partial || !baseCount ? null : round1(((headCount - baseCount) / baseCount) * 100),
    partial,
  };

  // Unpacked sizes (only when registry metadata was fetched by the CLI).
  let addedBytes = 0;
  let unpackedKnown = false;
  for (const c of changes) {
    if (c.sizeTo != null) {
      unpackedKnown = true;
    }
    if (c.kind === 'added' && c.sizeTo != null) addedBytes += c.sizeTo;
    else if (c.kind === 'updated' && (c.sizeTo != null || c.sizeFrom != null)) addedBytes += (c.sizeTo || 0) - (c.sizeFrom || 0);
    else if (c.kind === 'removed' && c.sizeFrom != null) addedBytes -= c.sizeFrom;
  }
  if (unpackedKnown) {
    summary.addedBytes = addedBytes;
    summary.unpackedKnown = true;
  }

  // ------------------------------ risk flags ------------------------------
  const flags: Flag[] = [];
  const headByPath = new Map<string, LockPackage>();
  for (const p of head.packages) headByPath.set(p.path, p);
  const headByNameVer = new Map<string, LockPackage>();
  for (const p of head.packages) headByNameVer.set(`${p.name}@${p.version}`, p);
  const hasLicenseData = isLicenseMetadataPresent(base, head);
  if (!hasLicenseData && mode !== 'inventory') {
    warnings.push(`The ${head.type} lockfile does not record license metadata — license changes were not checked.`);
  }

  if (mode === 'inventory') {
    // Inventory audit: list what is in the lockfile right now (never fails the gate).
    const is = policy.rules.installScript;
    if (is.enabled) {
      const items: FlagItem[] = [];
      for (const p of head.packages) {
        if (!p.hasInstallScript) continue;
        if (isIgnored(policy, 'install-script', p.name) || matchesAny(is.allow, p.name)) continue;
        items.push({
          name: p.name,
          version: p.version,
          kind: 'added',
          direct: !!p.direct,
          level: 'low',
          detail: scriptEvidence(p, head.type)[0],
          evidence: scriptEvidence(p, head.type),
          sig: sigOf('install-script', p.name, p.version),
        });
      }
      if (items.length) {
        flags.push(makeFlag('install-script', 'Install scripts in this lockfile', `${items.length} package(s) run an install script when installed`, items));
      }
    }
    const lc = policy.rules.licenseChange;
    if (lc.enabled && hasLicenseData) {
      const items: FlagItem[] = [];
      for (const p of head.packages) {
        if (!p.license) continue;
        if (matchesAny(lc.allow, p.license)) continue;
        if (isIgnored(policy, 'license-change', p.name)) continue;
        const v = classifyLicense(p.license);
        const blocked = v.ids.some((id) => matchesAny(lc.blocked, id)) || matchesAny(lc.blocked, p.license);
        const warn = v.ids.some((id) => matchesAny(lc.warn, id)) || matchesAny(lc.warn, p.license);
        let level: Severity | null = null;
        if (blocked || isBlockedCategory(v.category)) level = 'high';
        else if (warn || v.category === 'weak-copyleft') level = 'medium';
        if (!level) continue;
        level = minSeverity(level, lc.severity);
        items.push({
          name: p.name,
          version: p.version,
          kind: 'added',
          direct: !!p.direct,
          level,
          detail: `${p.license} (${categoryLabel(v.category)})`,
          evidence: [`license: ${p.license}`],
          sig: sigOf('license-change', p.name, p.version),
        });
      }
      if (items.length) {
        flags.push(makeFlag('license-change', 'License findings in this lockfile', `${items.length} package(s) under a restrictive or non-commercial license`, items));
      }
    }
  } else {
    // ---- 1) install-script ----
    const is = policy.rules.installScript;
    if (is.enabled) {
      const items: FlagItem[] = [];
      for (const c of changes) {
        if (c.kind === 'removed' || !c.installScriptAdded) continue;
        if (isIgnored(policy, 'install-script', c.name) || matchesAny(is.allow, c.name)) continue;
        const hp = (c.pathTo ? headByPath.get(c.pathTo) : undefined) || headByNameVer.get(`${c.name}@${c.to}`);
        const ev = hp ? scriptEvidence(hp, head.type) : ['hasInstallScript: true'];
        const detail = c.kind === 'added' ? `runs an install script (${ev[0]})` : `gains an install script (${c.from} → ${c.to})`;
        items.push({
          name: c.name,
          version: c.to,
          from: c.from,
          to: c.to,
          kind: c.kind,
          direct: c.direct,
          level: is.severity,
          detail,
          evidence: ev,
          sig: sigOf('install-script', c.name, c.to || c.from || ''),
        });
      }
      if (items.length) {
        flags.push(
          makeFlag(
            'install-script',
            'Install script',
            `${items.length} package(s) run a preinstall / install / postinstall script`,
            items
          )
        );
      }
    }

    // ---- 2) license-change ----
    const lc = policy.rules.licenseChange;
    if (lc.enabled && hasLicenseData) {
      const items: FlagItem[] = [];
      for (const c of changes) {
        if (isIgnored(policy, 'license-change', c.name)) continue;
        const res = licenseCheck(c, lc, hasLicenseData);
        if (!res) continue;
        items.push({
          name: c.name,
          version: c.to,
          from: c.from,
          to: c.to,
          kind: c.kind,
          direct: c.direct,
          level: res.level,
          detail: res.detail,
          evidence: res.evidence,
          sig: sigOf('license-change', c.name, c.to || c.from || ''),
        });
      }
      if (items.length) {
        const high = items.filter((i) => i.level === 'high').length;
        const mid = items.filter((i) => i.level === 'medium').length;
        flags.push(
          makeFlag(
            'license-change',
            'License change',
            `${items.length} package(s) changed license or arrived under a restrictive one (${high} high, ${mid} medium)`,
            items
          )
        );
      }
    }

    // ---- 3) native-build ----
    const nb = policy.rules.nativeBuild;
    if (nb.enabled) {
      const items: FlagItem[] = [];
      for (const c of changes) {
        if (c.kind === 'removed' || !c.nativeAdded) continue;
        if (isIgnored(policy, 'native-build', c.name) || matchesAny(nb.allow, c.name)) continue;
        const reasons = c.nativeReasons || [];
        const platformOnly = isPlatformBinaryOnly(reasons);
        const level = minSeverity(platformOnly ? 'low' : nb.severity, nb.severity);
        items.push({
          name: c.name,
          version: c.to,
          from: c.from,
          to: c.to,
          kind: c.kind,
          direct: c.direct,
          level,
          detail: `native build: ${reasons.join('; ') || 'native package'}`,
          evidence: reasons,
          sig: sigOf('native-build', c.name, c.to || c.from || ''),
        });
      }
      if (items.length) {
        flags.push(
          makeFlag(
            'native-build',
            'Native build',
            `${items.length} package(s) add a native build or platform-specific binary`,
            items
          )
        );
      }
    }

    // ---- 4) size-surge ----
    const ss = policy.rules.sizeSurge;
    if (ss.enabled) {
      let triggered = false;
      let why = '';
      if (partial) {
        if (summary.added >= ss.maxAdded) {
          triggered = true;
          why = `${summary.added} packages added in the diff (threshold: ${ss.maxAdded})`;
        }
      } else {
        const net = summary.net as number;
        if (summary.added >= ss.maxAdded) {
          triggered = true;
          why = `${summary.added} packages added (threshold: ${ss.maxAdded})`;
        } else if (net >= 10 && summary.addedPercent != null && summary.addedPercent >= ss.maxNetPercent && summary.added >= 10) {
          triggered = true;
          why = `net +${net} packages (+${summary.addedPercent}%), threshold +${ss.maxNetPercent}%`;
        }
        if (summary.unpackedKnown && (summary.addedBytes || 0) >= ss.maxUnpackedMb * 1024 * 1024) {
          triggered = true;
          why = `+${((summary.addedBytes || 0) / 1024 / 1024).toFixed(1)} MB unpacked (threshold ${ss.maxUnpackedMb} MB)`;
        }
      }
      if (triggered) {
        const metrics: Flag['metrics'] = {
          added: summary.added,
          removed: summary.removed,
          net: summary.net ?? undefined,
          percent: summary.addedPercent ?? undefined,
          baseCount: summary.baseCount ?? undefined,
          headCount: summary.headCount ?? undefined,
          addedBytes: summary.unpackedKnown ? summary.addedBytes : undefined,
          unpackedMb: summary.unpackedKnown && summary.addedBytes != null ? round1(summary.addedBytes / 1024 / 1024) : undefined,
          threshold: why,
        };
        const detail = partial
          ? `${why} (diff-only: counts cover packages visible in the diff)`
          : `${summary.baseCount} → ${summary.headCount} packages (+${summary.added} / −${summary.removed}): ${why}`;
        flags.push(
          makeFlag('size-surge', 'Size surge', detail, [
            {
              name: '(lockfile size)',
              kind: 'added',
              level: ss.severity,
              detail,
              sig: `size-surge|${summary.added}:${summary.removed}:${summary.headCount ?? ''}`,
            },
          ], 'default', metrics)
        );
      }
    }

    // ---- 5) registry-change ----
    const rc = policy.rules.registryChange;
    if (rc.enabled) {
      const items: FlagItem[] = [];
      for (const c of changes) {
        if (c.kind === 'removed') continue;
        if (isIgnored(policy, 'registry-change', c.name)) continue;
        const hp = (c.pathTo ? headByPath.get(c.pathTo) : undefined) || headByNameVer.get(`${c.name}@${c.to}`);
        const res = registryCheck(c, rc, hp);
        if (!res) continue;
        items.push({
          name: c.name,
          version: c.to,
          from: c.from,
          to: c.to,
          kind: c.kind,
          direct: c.direct,
          level: res.level,
          detail: res.detail,
          evidence: res.evidence,
          sig: sigOf('registry-change', c.name, c.to || c.from || ''),
        });
      }
      if (items.length) {
        flags.push(
          makeFlag(
            'registry-change',
            'Registry / source change',
            `${items.length} package(s) resolve to an unexpected registry, git or URL source`,
            items
          )
        );
      }
    }

    // ---- 6) deprecated ----
    const dep = policy.rules.deprecated;
    if (dep.enabled) {
      const items: FlagItem[] = [];
      for (const c of changes) {
        if (c.kind === 'removed' || !c.deprecated) continue;
        if (isIgnored(policy, 'deprecated', c.name)) continue;
        items.push({
          name: c.name,
          version: c.to,
          to: c.to,
          kind: c.kind,
          direct: c.direct,
          level: dep.severity,
          detail: `deprecated: ${shortUrl(c.deprecated, 120)}`,
          sig: sigOf('deprecated', c.name, c.to || c.from || ''),
        });
      }
      if (items.length) {
        flags.push(makeFlag('deprecated', 'Deprecated package', `${items.length} newly added or updated package(s) are marked deprecated`, items));
      }
    }

    // ---- 7) custom policy rules ----
    for (const rule of policy.customRules) {
      const items: FlagItem[] = [];
      for (const c of changes) {
        if (!matchCustomRule(rule, c)) continue;
        if (isIgnored(policy, `custom:${rule.id}`, c.name)) continue;
        const ver = c.to || c.from || '';
        const ev: string[] = [];
        if (c.from || c.to) ev.push(c.from && c.to && c.from !== c.to ? `${c.from} → ${c.to}` : `version ${ver}`);
        if (c.direct) ev.push('direct dependency');
        if (c.licenseTo) ev.push(`license ${c.licenseTo}`);
        items.push({
          name: c.name,
          version: ver,
          from: c.from,
          to: c.to,
          kind: c.kind,
          direct: c.direct,
          level: rule.severity,
          detail: rule.message || `${rule.title || rule.id}: ${c.kind} ${c.name}@${ver}`,
          evidence: ev,
          sig: sigOf(`custom:${rule.id}`, c.name, ver),
        });
      }
      if (items.length) {
        flags.push(
          makeFlag(
            `custom:${rule.id}`,
            rule.title || `Custom rule: ${rule.id}`,
            rule.description || rule.message || `${items.length} change(s) matched custom rule "${rule.id}"`,
            items,
            'custom'
          )
        );
      }
    }
  }

  // ------------------------------ baseline ------------------------------
  const bl = baselineSignatures(opts.baseline);
  let baselineInfo: AnalysisResult['baseline'];
  if (opts.baseline && bl.sigs.size) {
    let matched = 0;
    for (const f of flags) {
      for (const it of f.items) {
        if (bl.sigs.has(it.sig)) {
          it.known = true;
          matched++;
        }
      }
    }
    baselineInfo = { name: bl.meta?.name, generatedAt: bl.meta?.generatedAt, matched };
  } else if (opts.baseline) {
    baselineInfo = { name: bl.meta?.name || (opts.baseline && opts.baseline.policyName), generatedAt: bl.meta?.generatedAt, matched: 0 };
  }

  for (const f of flags) {
    f.count = f.items.length;
    f.newCount = f.items.filter((i) => !i.known).length;
    const knownSeverity = f.items.reduce((m, it) => maxSeverity(m, it.level), 'info' as Severity);
    const freshItems = f.items.filter((i) => !i.known);
    const freshSeverity = freshItems.reduce((m, it) => maxSeverity(m, it.level), 'info' as Severity);
    f.severity = knownSeverity;
    f.newSeverity = freshItems.length ? freshSeverity : 'info';
  }
  flags.sort((a, b) => severityRank(b.newSeverity) - severityRank(a.newSeverity) || b.newCount - a.newCount || a.rule.localeCompare(b.rule));

  // ------------------------------ gate ------------------------------
  const counts: Record<Severity, number> = { high: 0, medium: 0, low: 0, info: 0 };
  for (const f of flags) {
    if (f.newCount > 0) counts[f.newSeverity]++;
  }
  let triggered: Severity | null = null;
  if (mode !== 'inventory' && policy.failOn !== 'never') {
    for (const s of ['high', 'medium', 'low', 'info'] as Severity[]) {
      if (counts[s] > 0 && severityRank(s) >= severityRank(policy.failOn)) {
        triggered = s;
        break;
      }
    }
  }

  // ------------------------------ tree ------------------------------
  const treeInfo = mode === 'inventory' || partial ? { tree: [] as TreeNode[], capped: false } : buildAddedTree(changes, head);

  return {
    tool: 'lockdiff',
    version: VERSION,
    generatedAt: new Date().toISOString(),
    mode,
    summary,
    flags,
    changes,
    tree: treeInfo.tree,
    treeCapped: treeInfo.capped || undefined,
    warnings,
    policyName: policy.name,
    baseline: baselineInfo,
    gate: {
      failOn: policy.failOn,
      passed: !triggered,
      triggered,
      counts,
    },
    sources: opts.sources || {},
  };
}

/** Names of every package present in the added-dependency tree (to find orphans). */
export function treeNames(tree: TreeNode[]): Set<string> {
  const out = new Set<string>();
  const walk = (n: TreeNode) => {
    if (n.added) out.add(`${n.name}@${n.version}`);
    for (const c of n.children) walk(c);
  };
  for (const n of tree) walk(n);
  return out;
}

export function flagTotals(flags: Flag[]): Record<Severity, number> {
  const c: Record<Severity, number> = { high: 0, medium: 0, low: 0, info: 0 };
  for (const f of flags) if (f.newCount > 0) c[f.newSeverity]++;
  return c;
}
