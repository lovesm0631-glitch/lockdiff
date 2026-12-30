// package-lock.json (npm v1 / v2 / v3) → ParsedLockfile.
import type { LockPackage, ParsedLockfile, RootDeps } from '../types';
import { detectNative } from '../native';
import { classifyResolved, hostOf, licenseString, uniqStrings } from './common';

const ROOT_KEYS = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'] as const;

function emptyRoot(): RootDeps {
  return { dependencies: [], devDependencies: [], optionalDependencies: [], peerDependencies: [] };
}

function readRoot(entry: any): RootDeps {
  const root = emptyRoot();
  if (!entry || typeof entry !== 'object') return root;
  for (const k of ROOT_KEYS) {
    if (entry[k] && typeof entry[k] === 'object') root[k] = Object.keys(entry[k]);
  }
  return root;
}

function nameFromPath(key: string): string {
  const idx = key.lastIndexOf('node_modules/');
  return idx >= 0 ? key.slice(idx + 'node_modules/'.length) : key;
}

/** Builds one LockPackage from a package-lock v2/v3 `packages` entry (also used by diff-only parsing). */
export function npmEntryToPackage(key: string, raw: any, direct = false): LockPackage | null {
  if (!raw || typeof raw !== 'object') return null;
  if (raw.link === true) return null;
  if (!key.includes('node_modules/')) return null;
  const name = nameFromPath(key);
  if (!name) return null;
  const version = String(raw.version ?? '');
  if (!version) return null;
  const deps = uniqStrings([
    ...Object.keys(raw.dependencies || {}),
    ...Object.keys(raw.optionalDependencies || {}),
    ...Object.keys(raw.peerDependencies || {}),
  ]);
  const hasInstallScript = raw.hasInstallScript === true;
  const os = Array.isArray(raw.os) ? raw.os.map(String) : undefined;
  const cpu = Array.isArray(raw.cpu) ? raw.cpu.map(String) : undefined;
  const optional = raw.optional === true;
  const reasons = detectNative(name, { gypfile: raw.gypfile === true, deps, os, cpu, optional });
  const resolved = typeof raw.resolved === 'string' ? raw.resolved : undefined;
  const src = classifyResolved(resolved);
  return {
    name,
    version,
    path: key,
    resolved,
    integrity: typeof raw.integrity === 'string' ? raw.integrity : undefined,
    license: licenseString(raw.license),
    hasInstallScript: hasInstallScript || undefined,
    native: reasons.length > 0 || undefined,
    nativeReasons: reasons.length ? reasons : undefined,
    dev: raw.dev === true || undefined,
    optional: optional || undefined,
    peer: raw.peer === true || undefined,
    direct: direct || undefined,
    deprecated: typeof raw.deprecated === 'string' ? raw.deprecated : undefined,
    sourceKind: src.sourceKind,
    registryHost: src.registryHost || hostOf(resolved),
    dependencies: deps.length ? deps : undefined,
    os,
    cpu,
  };
}

export function parseNpmLock(text: string): ParsedLockfile {
  let data: any;
  try {
    data = JSON.parse(text);
  } catch (e) {
    throw new Error(`package-lock.json is not valid JSON: ${(e as Error).message}`);
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('package-lock.json must be a JSON object');
  }
  const warnings: string[] = [];
  const version = String(data.lockfileVersion ?? '1');
  const packages: LockPackage[] = [];

  // ---- v2 / v3: flat `packages` map -----------------------------------------
  if (data.packages && typeof data.packages === 'object') {
    const root = readRoot(data.packages['']);
    const rootNames = new Set<string>(uniqStrings([...root.dependencies, ...root.devDependencies, ...root.optionalDependencies, ...root.peerDependencies]));

    for (const [key, raw] of Object.entries<any>(data.packages)) {
      if (key === '' || !raw || typeof raw !== 'object') continue;
      if (raw.link === true) continue; // workspace symlink, not an installed package
      if (!key.includes('node_modules/')) continue; // workspace source directories are not installed copies
      const name = nameFromPath(key);
      if (!name) continue;
      const version = String(raw.version ?? '');
      if (!version) continue; // workspace source directory (packages/app) — not an installed copy

      const deps = uniqStrings([
        ...Object.keys(raw.dependencies || {}),
        ...Object.keys(raw.optionalDependencies || {}),
        ...Object.keys(raw.peerDependencies || {}),
      ]);
      const hasInstallScript = raw.hasInstallScript === true;
      const os = Array.isArray(raw.os) ? raw.os.map(String) : undefined;
      const cpu = Array.isArray(raw.cpu) ? raw.cpu.map(String) : undefined;
      const optional = raw.optional === true;
      const reasons = detectNative(name, {
        gypfile: raw.gypfile === true,
        deps,
        os,
        cpu,
        optional,
      });
      const resolved = typeof raw.resolved === 'string' ? raw.resolved : undefined;
      const src = classifyResolved(resolved);
      const pkg: LockPackage = {
        name,
        version,
        path: key,
        resolved,
        integrity: typeof raw.integrity === 'string' ? raw.integrity : undefined,
        license: licenseString(raw.license),
        hasInstallScript: hasInstallScript || undefined,
        native: reasons.length > 0 || undefined,
        nativeReasons: reasons.length ? reasons : undefined,
        dev: raw.dev === true || undefined,
        optional: optional || undefined,
        peer: raw.peer === true || undefined,
        direct: undefined,
        deprecated: typeof raw.deprecated === 'string' ? raw.deprecated : undefined,
        sourceKind: src.sourceKind,
        registryHost: src.registryHost || hostOf(resolved),
        dependencies: deps.length ? deps : undefined,
        os,
        cpu,
      };
      packages.push(pkg);
    }

    // direct = the top-level install of a name listed in the root manifest. If hoisting placed the
    // only copy elsewhere (rare), fall back to the shallowest path carrying that name.
    const byName = new Map<string, LockPackage[]>();
    for (const p of packages) {
      const arr = byName.get(p.name) || [];
      arr.push(p);
      byName.set(p.name, arr);
    }
    for (const name of rootNames) {
      const list = byName.get(name);
      if (!list || !list.length) continue;
      const top = list.find((p) => p.path === `node_modules/${name}`);
      if (top) top.direct = true;
      else list.sort((a, b) => a.path.split('node_modules/').length - b.path.split('node_modules/').length)[0].direct = true;
    }

    return { type: 'npm', lockfileVersion: version, name: data.name, packages, root, warnings };
  }

  // ---- v1: nested `dependencies` tree ----------------------------------------
  if (data.dependencies && typeof data.dependencies === 'object') {
    const root = emptyRoot();
    root.dependencies = Object.keys(data.dependencies);
    const walk = (deps: Record<string, any>, parentPath: string, depth: number) => {
      for (const [name, raw] of Object.entries<any>(deps || {})) {
        if (!raw || typeof raw !== 'object') continue;
        const path = `${parentPath}node_modules/${name}`;
        const depNames = uniqStrings([...Object.keys(raw.requires || {}), ...Object.keys(raw.dependencies || {})]);
        const version = String(raw.version ?? '');
        const hasInstallScript = raw.hasInstallScript === true;
        const reasons = detectNative(name, { deps: depNames, gypfile: raw.gypfile === true });
        const resolved = typeof raw.resolved === 'string' ? raw.resolved : undefined;
        const src = classifyResolved(resolved);
        packages.push({
          name,
          version,
          path,
          resolved,
          integrity: typeof raw.integrity === 'string' ? raw.integrity : undefined,
          hasInstallScript: hasInstallScript || undefined,
          native: reasons.length > 0 || undefined,
          nativeReasons: reasons.length ? reasons : undefined,
          dev: raw.dev === true || undefined,
          optional: raw.optional === true || undefined,
          direct: depth === 0 || undefined,
          sourceKind: src.sourceKind,
          registryHost: src.registryHost || hostOf(resolved),
          dependencies: depNames.length ? depNames : undefined,
        });
        if (raw.dependencies && typeof raw.dependencies === 'object') walk(raw.dependencies, path + '/', depth + 1);
      }
    };
    walk(data.dependencies, '', 0);
    warnings.push('package-lock.json v1 has no license metadata; license changes cannot be detected from it.');
    return { type: 'npm', lockfileVersion: version, name: data.name, packages, root, warnings };
  }

  throw new Error('package-lock.json has neither "packages" (v2/v3) nor "dependencies" (v1)');
}
