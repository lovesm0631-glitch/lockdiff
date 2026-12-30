// pnpm-lock.yaml (lockfile v5 / v6 / v9) → ParsedLockfile.
import { parse as parseYaml } from 'yaml';
import type { LockPackage, ParsedLockfile, RootDeps } from '../types';
import { detectNative } from '../native';
import { classifyResolved, hostOf, licenseString, uniqStrings } from './common';

function splitPnpmKey(rawKey: string): { name: string; rest: string } | null {
  let key = String(rawKey || '').trim().replace(/^\/+/, '');
  if (!key) return null;
  if (key.startsWith('@')) {
    const at = key.indexOf('@', 1);
    if (at > 0) return { name: key.slice(0, at), rest: key.slice(at + 1) };
    // v5: @scope/name/1.2.3
    const parts = key.split('/');
    if (parts.length >= 3) return { name: `${parts[0]}/${parts[1]}`, rest: parts.slice(2).join('/') };
    return null;
  }
  const at = key.indexOf('@');
  if (at > 0) return { name: key.slice(0, at), rest: key.slice(at + 1) };
  // v5: name/1.2.3
  const slash = key.indexOf('/');
  if (slash > 0) return { name: key.slice(0, slash), rest: key.slice(slash + 1) };
  return null;
}

function cleanVersion(rest: string): { version: string; sourceHint?: string; aliasReal?: string } {
  let v = rest;
  // alias: npm:real-name@1.2.3
  if (/^npm:/i.test(v)) {
    const after = v.slice(4);
    const at = after.lastIndexOf('@');
    if (at > 0) return { version: after.slice(at + 1).split('(')[0].split('_')[0], aliasReal: after.slice(0, at), sourceHint: 'alias' };
    return { version: after, sourceHint: 'alias' };
  }
  if (/^(git\+|git:|github:|https?:\/\/|file:|link:|workspace:)/i.test(v)) {
    return { version: v, sourceHint: classifyResolved(v).sourceKind };
  }
  v = v.split('(')[0];
  // older peer suffix style: 1.2.3_react@18.2.0
  if (/^[^_]+_[a-z@]/.test(v)) v = v.split('_')[0];
  return { version: v };
}

export function parsePnpmLock(text: string): ParsedLockfile {
  let data: any;
  try {
    data = parseYaml(text);
  } catch (e) {
    throw new Error(`pnpm-lock.yaml is not valid YAML: ${(e as Error).message}`);
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('pnpm-lock.yaml did not parse into an object');
  }
  const warnings: string[] = [];
  const version = String(data.lockfileVersion ?? '');
  const root: RootDeps = { dependencies: [], devDependencies: [], optionalDependencies: [], peerDependencies: [], importers: {} };

  // ---- direct dependencies (importers in v6/v9, top level in v5) -------------
  const devOnly = new Set<string>();
  const prodNames = new Set<string>();
  const devNames = new Set<string>();
  const optNames = new Set<string>();
  const importerMap: Record<string, string[]> = {};

  function readImporter(sec: any, key: string) {
    if (!sec || typeof sec !== 'object') return;
    const all: string[] = [];
    const grab = (obj: any, kind: 'prod' | 'dev' | 'opt') => {
      if (!obj || typeof obj !== 'object') return;
      for (const name of Object.keys(obj)) {
        all.push(name);
        if (kind === 'prod') prodNames.add(name);
        if (kind === 'dev') {
          devNames.add(name);
          devOnly.add(name);
        }
        if (kind === 'opt') optNames.add(name);
      }
    };
    grab(sec.dependencies, 'prod');
    grab(sec.devDependencies, 'dev');
    grab(sec.optionalDependencies, 'opt');
    importerMap[key] = uniqStrings(all);
  }

  if (data.importers && typeof data.importers === 'object') {
    for (const [imp, sec] of Object.entries<any>(data.importers)) readImporter(sec, imp);
  } else {
    readImporter(data, '.');
  }
  // a name that is also a prod dependency somewhere is not dev-only
  for (const n of prodNames) {
    devOnly.delete(n);
  }
  for (const n of optNames) devOnly.delete(n);
  root.dependencies = Array.from(prodNames);
  root.devDependencies = Array.from(devNames);
  root.optionalDependencies = Array.from(optNames);
  root.importers = importerMap;
  const directNames = new Set<string>(uniqStrings([...root.dependencies, ...root.devDependencies, ...root.optionalDependencies]));

  const packagesObj = data.packages && typeof data.packages === 'object' ? data.packages : {};
  const snapshotsObj = data.snapshots && typeof data.snapshots === 'object' ? data.snapshots : null;
  const packages: LockPackage[] = [];

  for (const [rawKey, rawEntry] of Object.entries<any>(packagesObj)) {
    const parsedKey = splitPnpmKey(rawKey);
    if (!parsedKey) continue;
    const entry = rawEntry && typeof rawEntry === 'object' ? rawEntry : {};
    const cv = cleanVersion(parsedKey.rest);
    const name = parsedKey.name;
    const ver = cv.version || '';

    const snap = snapshotsObj ? snapshotsObj[rawKey] : undefined;
    const depSrc = (snap && snap.dependencies) || entry.dependencies || {};
    const optSrc = (snap && snap.optionalDependencies) || entry.optionalDependencies || {};
    const deps = uniqStrings([...Object.keys(depSrc), ...Object.keys(optSrc)]);

    const res = entry.resolution && typeof entry.resolution === 'object' ? entry.resolution : {};
    const tarball = typeof res.tarball === 'string' ? res.tarball : undefined;
    const isGit = res.type === 'git' || (typeof res.repo === 'string' && !tarball) || (typeof res.commit === 'string' && !res.integrity && !tarball);
    let sourceKind: LockPackage['sourceKind'] = 'registry';
    let registryHost: string | undefined;
    if (isGit) sourceKind = 'git';
    else if (cv.sourceHint === 'alias') sourceKind = 'alias';
    else if (cv.sourceHint && cv.sourceHint !== 'registry') sourceKind = cv.sourceHint as LockPackage['sourceKind'];
    else if (tarball) {
      const c = classifyResolved(tarball);
      sourceKind = c.sourceKind;
      registryHost = c.registryHost || hostOf(tarball);
    }

    const os = Array.isArray(entry.os) ? entry.os.map(String) : undefined;
    const cpu = Array.isArray(entry.cpu) ? entry.cpu.map(String) : undefined;
    const requiresBuild = entry.requiresBuild === true;
    const reasons = detectNative(name, { deps, os, cpu, optional: false });

    packages.push({
      name,
      version: ver,
      path: rawKey,
      resolved: tarball || (typeof res.repo === 'string' ? res.repo : undefined),
      integrity: typeof res.integrity === 'string' ? res.integrity : undefined,
      license: licenseString(entry.license),
      hasInstallScript: requiresBuild || undefined,
      requiresBuild: requiresBuild || undefined,
      native: reasons.length > 0 || undefined,
      nativeReasons: reasons.length ? reasons : undefined,
      dev: devOnly.has(name) || undefined,
      optional: entry.optional === true || undefined,
      direct: directNames.has(name) || undefined,
      deprecated: typeof entry.deprecated === 'string' ? entry.deprecated : undefined,
      sourceKind,
      registryHost,
      dependencies: deps.length ? deps : undefined,
      os,
      cpu,
    });
  }

  warnings.push('pnpm-lock.yaml does not record licenses; license checks need `--registry` metadata (CLI) or npm lockfiles.');
  return { type: 'pnpm', lockfileVersion: version, packages, root, warnings };
}
