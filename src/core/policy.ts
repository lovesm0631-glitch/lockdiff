// Policy Pack: the deterministic rule set LockDiff evaluates. The defaults live here; a Pro
// Policy Pack JSON overrides any rule, adds ignore entries and custom match rules.

import type { Severity } from './types';

export interface InstallScriptRule {
  enabled: boolean;
  severity: Severity;
  allow: string[];
}
export interface LicenseChangeRule {
  enabled: boolean;
  severity: Severity;
  blocked: string[];
  warn: string[];
  allow: string[];
  flagNew: boolean;
  flagUnknown: boolean;
}
export interface NativeBuildRule {
  enabled: boolean;
  severity: Severity;
  allow: string[];
}
export interface SizeSurgeRule {
  enabled: boolean;
  severity: Severity;
  maxAdded: number;
  maxNetPercent: number;
  maxUnpackedMb: number;
}
export interface RegistryChangeRule {
  enabled: boolean;
  severity: Severity;
  allowedHosts: string[];
}
export interface DeprecatedRule {
  enabled: boolean;
  severity: Severity;
}
export interface CustomRuleMatch {
  name?: string;
  namePattern?: string;
  versionPattern?: string;
  licensePattern?: string;
  kind?: string[];
  sourceKind?: string[];
  direct?: boolean;
  hasInstallScript?: boolean;
  native?: boolean;
}
export interface CustomRule {
  id: string;
  title?: string;
  description?: string;
  severity: Severity;
  match: CustomRuleMatch;
  message?: string;
}
export interface IgnoreEntry {
  rule: string;
  package: string;
  reason?: string;
}
export interface Policy {
  version: 1;
  name?: string;
  failOn: Severity | 'never';
  rules: {
    installScript: InstallScriptRule;
    licenseChange: LicenseChangeRule;
    nativeBuild: NativeBuildRule;
    sizeSurge: SizeSurgeRule;
    registryChange: RegistryChangeRule;
    deprecated: DeprecatedRule;
  };
  ignore: IgnoreEntry[];
  customRules: CustomRule[];
}

export const DEFAULT_POLICY: Policy = {
  version: 1,
  name: 'LockDiff default policy',
  failOn: 'high',
  rules: {
    installScript: { enabled: true, severity: 'high', allow: [] },
    licenseChange: {
      enabled: true,
      severity: 'high',
      blocked: ['AGPL-*', 'GPL-*', 'SSPL-*', 'BUSL-*', 'BSL-1.1', 'Elastic-*', 'CC-BY-NC*', 'PolyForm-*', 'Commons-Clause', 'UNLICENSED'],
      warn: ['LGPL-*', 'MPL-*', 'EPL-*', 'CDDL-*', 'EUPL-*', 'OSL-*', 'CC-BY-SA*'],
      allow: [],
      flagNew: true,
      flagUnknown: true,
    },
    nativeBuild: { enabled: true, severity: 'medium', allow: [] },
    sizeSurge: { enabled: true, severity: 'medium', maxAdded: 25, maxNetPercent: 20, maxUnpackedMb: 10 },
    registryChange: { enabled: true, severity: 'high', allowedHosts: ['registry.npmjs.org', 'registry.yarnpkg.com'] },
    deprecated: { enabled: true, severity: 'low' },
  },
  ignore: [],
  customRules: [],
};

export const SEVERITIES: Severity[] = ['high', 'medium', 'low', 'info'];

/** higher number = more severe */
export function severityRank(s: Severity | 'never'): number {
  if (s === 'never') return -1;
  return { info: 0, low: 1, medium: 2, high: 3 }[s] ?? 0;
}

export function maxSeverity(a: Severity, b: Severity): Severity {
  return severityRank(a) >= severityRank(b) ? a : b;
}

export function minSeverity(a: Severity, b: Severity): Severity {
  return severityRank(a) <= severityRank(b) ? a : b;
}

/** Glob with * and ? only; case-insensitive. */
export function matchGlob(pattern: string, value: string): boolean {
  const re = new RegExp(
    '^' +
      String(pattern)
        .split('')
        .map((c) => (c === '*' ? '.*' : c === '?' ? '.' : c.replace(/[.+^${}()|[\]\\]/g, '\\$&')))
        .join('') +
      '$',
    'i'
  );
  return re.test(String(value));
}

export function matchesAny(patterns: string[] | undefined, value: string | undefined | null): boolean {
  if (!value || !patterns || !patterns.length) return false;
  return patterns.some((p) => matchGlob(p, value));
}

export function isIgnored(policy: Policy, rule: string, name: string): boolean {
  return policy.ignore.some((e) => e && (e.rule === rule || e.rule === '*') && matchGlob(e.package, name));
}

function clone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v));
}

function bad(path: string, want: string): never {
  throw new Error(`Policy Pack: "${path}" must be ${want}`);
}

function checkBool(v: any, path: string, fallback: boolean): boolean {
  if (v === undefined) return fallback;
  if (typeof v !== 'boolean') bad(path, 'true or false');
  return v;
}
function checkNum(v: any, path: string, fallback: number): number {
  if (v === undefined) return fallback;
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) bad(path, 'a non-negative number');
  return v;
}
function checkStrArr(v: any, path: string, fallback: string[]): string[] {
  if (v === undefined) return fallback;
  if (!Array.isArray(v) || v.some((x) => typeof x !== 'string')) bad(path, 'an array of strings');
  return v.slice();
}
function checkSeverity(v: any, path: string, fallback: Severity): Severity {
  if (v === undefined) return fallback;
  if (!SEVERITIES.includes(v)) bad(path, `one of ${SEVERITIES.join(', ')}`);
  return v;
}

/**
 * Merges a Policy Pack JSON object over the defaults. Throws a readable Error for invalid shapes
 * so the web editor and CLI can show exactly what is wrong.
 */
export function normalizePolicy(raw: any): Policy {
  if (raw === undefined || raw === null) return clone(DEFAULT_POLICY);
  if (typeof raw !== 'object' || Array.isArray(raw)) bad('policy', 'a JSON object');
  if (raw.version !== undefined && raw.version !== 1) bad('version', '1');
  const p: Policy = clone(DEFAULT_POLICY);
  if (raw.name !== undefined) {
    if (typeof raw.name !== 'string') bad('name', 'a string');
    p.name = raw.name;
  }
  if (raw.failOn !== undefined) {
    if (raw.failOn !== 'never' && !SEVERITIES.includes(raw.failOn)) bad('failOn', `one of ${SEVERITIES.join(', ')}, never`);
    p.failOn = raw.failOn;
  }
  const rules = raw.rules === undefined ? {} : raw.rules;
  if (typeof rules !== 'object' || rules === null || Array.isArray(rules)) bad('rules', 'an object');

  const knownRules = ['installScript', 'licenseChange', 'nativeBuild', 'sizeSurge', 'registryChange', 'deprecated'];
  for (const k of Object.keys(rules)) {
    if (!knownRules.includes(k)) bad(`rules.${k}`, `one of ${knownRules.join(', ')}`);
  }
  const r = rules;
  if (r.installScript !== undefined) {
    if (typeof r.installScript !== 'object' || r.installScript === null) bad('rules.installScript', 'an object');
    p.rules.installScript = {
      enabled: checkBool(r.installScript.enabled, 'rules.installScript.enabled', p.rules.installScript.enabled),
      severity: checkSeverity(r.installScript.severity, 'rules.installScript.severity', p.rules.installScript.severity),
      allow: checkStrArr(r.installScript.allow, 'rules.installScript.allow', p.rules.installScript.allow),
    };
  }
  if (r.licenseChange !== undefined) {
    if (typeof r.licenseChange !== 'object' || r.licenseChange === null) bad('rules.licenseChange', 'an object');
    const lc = r.licenseChange;
    p.rules.licenseChange = {
      enabled: checkBool(lc.enabled, 'rules.licenseChange.enabled', p.rules.licenseChange.enabled),
      severity: checkSeverity(lc.severity, 'rules.licenseChange.severity', p.rules.licenseChange.severity),
      blocked: checkStrArr(lc.blocked, 'rules.licenseChange.blocked', p.rules.licenseChange.blocked),
      warn: checkStrArr(lc.warn, 'rules.licenseChange.warn', p.rules.licenseChange.warn),
      allow: checkStrArr(lc.allow, 'rules.licenseChange.allow', p.rules.licenseChange.allow),
      flagNew: checkBool(lc.flagNew, 'rules.licenseChange.flagNew', p.rules.licenseChange.flagNew),
      flagUnknown: checkBool(lc.flagUnknown, 'rules.licenseChange.flagUnknown', p.rules.licenseChange.flagUnknown),
    };
  }
  if (r.nativeBuild !== undefined) {
    if (typeof r.nativeBuild !== 'object' || r.nativeBuild === null) bad('rules.nativeBuild', 'an object');
    p.rules.nativeBuild = {
      enabled: checkBool(r.nativeBuild.enabled, 'rules.nativeBuild.enabled', p.rules.nativeBuild.enabled),
      severity: checkSeverity(r.nativeBuild.severity, 'rules.nativeBuild.severity', p.rules.nativeBuild.severity),
      allow: checkStrArr(r.nativeBuild.allow, 'rules.nativeBuild.allow', p.rules.nativeBuild.allow),
    };
  }
  if (r.sizeSurge !== undefined) {
    if (typeof r.sizeSurge !== 'object' || r.sizeSurge === null) bad('rules.sizeSurge', 'an object');
    const ss = r.sizeSurge;
    p.rules.sizeSurge = {
      enabled: checkBool(ss.enabled, 'rules.sizeSurge.enabled', p.rules.sizeSurge.enabled),
      severity: checkSeverity(ss.severity, 'rules.sizeSurge.severity', p.rules.sizeSurge.severity),
      maxAdded: checkNum(ss.maxAdded, 'rules.sizeSurge.maxAdded', p.rules.sizeSurge.maxAdded),
      maxNetPercent: checkNum(ss.maxNetPercent, 'rules.sizeSurge.maxNetPercent', p.rules.sizeSurge.maxNetPercent),
      maxUnpackedMb: checkNum(ss.maxUnpackedMb, 'rules.sizeSurge.maxUnpackedMb', p.rules.sizeSurge.maxUnpackedMb),
    };
  }
  if (r.registryChange !== undefined) {
    if (typeof r.registryChange !== 'object' || r.registryChange === null) bad('rules.registryChange', 'an object');
    p.rules.registryChange = {
      enabled: checkBool(r.registryChange.enabled, 'rules.registryChange.enabled', p.rules.registryChange.enabled),
      severity: checkSeverity(r.registryChange.severity, 'rules.registryChange.severity', p.rules.registryChange.severity),
      allowedHosts: checkStrArr(r.registryChange.allowedHosts, 'rules.registryChange.allowedHosts', p.rules.registryChange.allowedHosts),
    };
  }
  if (r.deprecated !== undefined) {
    if (typeof r.deprecated !== 'object' || r.deprecated === null) bad('rules.deprecated', 'an object');
    p.rules.deprecated = {
      enabled: checkBool(r.deprecated.enabled, 'rules.deprecated.enabled', p.rules.deprecated.enabled),
      severity: checkSeverity(r.deprecated.severity, 'rules.deprecated.severity', p.rules.deprecated.severity),
    };
  }

  if (raw.ignore !== undefined) {
    if (!Array.isArray(raw.ignore)) bad('ignore', 'an array');
    p.ignore = raw.ignore.map((e: any, i: number) => {
      if (!e || typeof e !== 'object') bad(`ignore[${i}]`, 'an object { "rule": "...", "package": "..." }');
      if (typeof e.rule !== 'string' || !e.rule) bad(`ignore[${i}].rule`, 'a rule id or "*"');
      if (typeof e.package !== 'string' || !e.package) bad(`ignore[${i}].package`, 'a package name or glob');
      return { rule: e.rule, package: e.package, reason: typeof e.reason === 'string' ? e.reason : undefined };
    });
  }

  if (raw.customRules !== undefined) {
    if (!Array.isArray(raw.customRules)) bad('customRules', 'an array');
    const seen = new Set<string>();
    p.customRules = raw.customRules.map((c: any, i: number) => {
      if (!c || typeof c !== 'object') bad(`customRules[${i}]`, 'an object');
      if (typeof c.id !== 'string' || !/^[a-z0-9][a-z0-9_-]{1,39}$/i.test(c.id)) bad(`customRules[${i}].id`, 'a short id (letters, digits, _ or -)');
      if (seen.has(c.id)) bad(`customRules[${i}].id`, 'unique');
      seen.add(c.id);
      const sev = c.severity === undefined ? 'medium' : c.severity;
      if (!SEVERITIES.includes(sev)) bad(`customRules[${i}].severity`, `one of ${SEVERITIES.join(', ')}`);
      const m = c.match;
      if (!m || typeof m !== 'object' || Array.isArray(m)) bad(`customRules[${i}].match`, 'an object');
      const allowedMatch = ['name', 'namePattern', 'versionPattern', 'licensePattern', 'kind', 'sourceKind', 'direct', 'hasInstallScript', 'native'];
      for (const k of Object.keys(m)) {
        if (!allowedMatch.includes(k)) bad(`customRules[${i}].match.${k}`, `one of ${allowedMatch.join(', ')}`);
      }
      if (m.namePattern !== undefined) {
        try {
          new RegExp(m.namePattern);
        } catch {
          bad(`customRules[${i}].match.namePattern`, 'a valid regular expression');
        }
      }
      if (m.versionPattern !== undefined) {
        try {
          new RegExp(m.versionPattern);
        } catch {
          bad(`customRules[${i}].match.versionPattern`, 'a valid regular expression');
        }
      }
      if (m.kind !== undefined && (!Array.isArray(m.kind) || m.kind.some((k: any) => !['added', 'updated', 'removed'].includes(k)))) {
        bad(`customRules[${i}].match.kind`, 'an array of added/updated/removed');
      }
      if (m.sourceKind !== undefined && (!Array.isArray(m.sourceKind) || m.sourceKind.some((k: any) => typeof k !== 'string'))) {
        bad(`customRules[${i}].match.sourceKind`, 'an array of source kinds (registry, git, url, file, alias…)');
      }
      const out: CustomRule = {
        id: c.id,
        title: typeof c.title === 'string' ? c.title : undefined,
        description: typeof c.description === 'string' ? c.description : undefined,
        severity: sev,
        match: {
          name: typeof m.name === 'string' ? m.name : undefined,
          namePattern: typeof m.namePattern === 'string' ? m.namePattern : undefined,
          versionPattern: typeof m.versionPattern === 'string' ? m.versionPattern : undefined,
          licensePattern: typeof m.licensePattern === 'string' ? m.licensePattern : undefined,
          kind: m.kind ? m.kind.slice() : undefined,
          sourceKind: m.sourceKind ? m.sourceKind.slice() : undefined,
          direct: typeof m.direct === 'boolean' ? m.direct : undefined,
          hasInstallScript: typeof m.hasInstallScript === 'boolean' ? m.hasInstallScript : undefined,
          native: typeof m.native === 'boolean' ? m.native : undefined,
        },
        message: typeof c.message === 'string' ? c.message : undefined,
      };
      if (!Object.values(out.match).some((v) => v !== undefined)) bad(`customRules[${i}].match`, 'at least one matcher');
      return out;
    });
  }
  return p;
}

/** A copy of the default policy with short comments for the web editor / CLI template. */
export function policyTemplate(): string {
  const t = clone(DEFAULT_POLICY);
  return JSON.stringify(
    {
      ...t,
      _readme: [
        'LockDiff Policy Pack (Pro). Save as lockdiff.policy.json and pass --policy lockdiff.policy.json.',
        'Rules: installScript, licenseChange, nativeBuild, sizeSurge, registryChange, deprecated.',
        'ignore: [{ "rule": "install-script", "package": "esbuild", "reason": "reviewed" }]',
        'customRules: [{ "id": "no-internal-scope", "severity": "high", "match": { "name": "acme-*" }, "message": "internal package in public lockfile" }]',
      ],
    },
    null,
    2
  );
}
