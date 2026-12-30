// LockDiff core types. Everything here is plain JSON-friendly data: the same analysis runs in
// Node (CLI) and in the browser bundle (web analyzer), so no classes, no Set/Map in results.

export type LockType = 'npm' | 'pnpm' | 'yarn';

export type SourceKind = 'registry' | 'git' | 'url' | 'file' | 'workspace' | 'alias' | 'unknown';

export type Severity = 'high' | 'medium' | 'low' | 'info';

export interface LockPackage {
  /** package name (e.g. "@scope/pkg") */
  name: string;
  version: string;
  /** unique key inside the lockfile: npm "node_modules/a/node_modules/b", pnpm "a@1.0.0", yarn "a@^1" */
  path: string;
  resolved?: string;
  integrity?: string;
  license?: string;
  /** npm: hasInstallScript; pnpm: requiresBuild; yarn berry: dependenciesMeta built */
  hasInstallScript?: boolean;
  requiresBuild?: boolean;
  native?: boolean;
  nativeReasons?: string[];
  dev?: boolean;
  optional?: boolean;
  peer?: boolean;
  direct?: boolean;
  deprecated?: string;
  sourceKind: SourceKind;
  registryHost?: string;
  dependencies?: string[];
  os?: string[];
  cpu?: string[];
  /** unpacked size in bytes, only when registry metadata was fetched (CLI --registry) */
  size?: number;
}

export interface RootDeps {
  dependencies: string[];
  devDependencies: string[];
  optionalDependencies: string[];
  peerDependencies: string[];
  /** importer -> direct dependency names (pnpm workspaces) */
  importers?: Record<string, string[]>;
}

export interface ParsedLockfile {
  type: LockType;
  lockfileVersion: string;
  name?: string;
  packages: LockPackage[];
  root: RootDeps;
  warnings: string[];
}

export interface PackageChange {
  name: string;
  kind: 'added' | 'removed' | 'updated';
  from?: string;
  to?: string;
  direct: boolean;
  dev?: boolean;
  optional?: boolean;
  licenseFrom?: string;
  licenseTo?: string;
  installScript?: boolean;
  installScriptAdded?: boolean;
  native?: boolean;
  nativeAdded?: boolean;
  nativeReasons?: string[];
  resolvedFrom?: string;
  resolvedTo?: string;
  registryHostFrom?: string;
  registryHostTo?: string;
  sourceKindFrom?: SourceKind;
  sourceKindTo?: SourceKind;
  deprecated?: string;
  sizeFrom?: number;
  sizeTo?: number;
  /** for tree building: declared dependency names of the head package */
  deps?: string[];
  /** head/base path (debug / identity) */
  pathTo?: string;
  pathFrom?: string;
}

export interface FlagItem {
  name: string;
  version?: string;
  from?: string;
  to?: string;
  kind: 'added' | 'updated' | 'removed';
  direct?: boolean;
  level: Severity;
  detail: string;
  evidence?: string[];
  known?: boolean;
  /** signature used to match a baseline report */
  sig: string;
}

export interface FlagMetrics {
  added?: number;
  removed?: number;
  net?: number;
  percent?: number;
  baseCount?: number;
  headCount?: number;
  addedBytes?: number;
  unpackedMb?: number;
  threshold?: string;
}

export type FlagRule =
  | 'install-script'
  | 'license-change'
  | 'native-build'
  | 'size-surge'
  | 'registry-change'
  | 'deprecated'
  | string; // custom:<id>

export interface Flag {
  id: string;
  rule: FlagRule;
  severity: Severity;
  /** highest severity among items that are NOT in the baseline (equals severity without a baseline) */
  newSeverity: Severity;
  title: string;
  summary: string;
  items: FlagItem[];
  count: number;
  newCount: number;
  source: 'default' | 'policy' | 'custom';
  metrics?: FlagMetrics;
}

export interface TreeNode {
  name: string;
  version: string;
  direct?: boolean;
  optional?: boolean;
  /** true when this package is part of the lockfile diff (added) */
  added?: boolean;
  children: TreeNode[];
}

export interface Summary {
  mode: 'diff' | 'inventory' | 'diff-only';
  lockType: LockType | 'mixed' | 'unknown';
  lockfileVersion?: string;
  baseCount: number | null;
  headCount: number | null;
  added: number;
  removed: number;
  updated: number;
  unchanged: number | null;
  addedDirect: number;
  addedTransitive: number;
  removedDirect: number;
  updatedDirect: number;
  net: number | null;
  addedPercent: number | null;
  /** partial = reconstructed from a git diff; counts cover touched packages only */
  partial: boolean;
  addedBytes?: number;
  baseBytes?: number;
  headBytes?: number;
  unpackedKnown?: boolean;
}

export interface AnalysisResult {
  tool: 'lockdiff';
  version: string;
  generatedAt: string;
  mode: 'diff' | 'inventory' | 'diff-only';
  summary: Summary;
  flags: Flag[];
  changes: PackageChange[];
  tree: TreeNode[];
  treeCapped?: boolean;
  warnings: string[];
  policyName?: string;
  baseline?: { name?: string; generatedAt?: string; matched: number };
  gate: {
    failOn: Severity | 'never';
    passed: boolean;
    triggered: Severity | null;
    counts: Record<Severity, number>;
  };
  /** inputs for the report header */
  sources: { base?: string; head?: string; diff?: string };
}
