// LockDiff core — browser-safe. Bundled to lib/core/index.js (npm main) and into the web app.
export * from './types';
export { parseLockfile, detectLockType } from './parse';
export { parseNpmLock, npmEntryToPackage } from './parse/npm';
export { parsePnpmLock } from './parse/pnpm';
export { parseYarnLock } from './parse/yarn';
export {
  DEFAULT_POLICY,
  SEVERITIES,
  normalizePolicy,
  policyTemplate,
  matchGlob,
  matchesAny,
  severityRank,
  maxSeverity,
  minSeverity,
  type Policy,
  type CustomRule,
  type IgnoreEntry,
} from './policy';
export {
  analyzeLockfiles,
  flagTotals,
  treeNames,
  shortUrl,
  VERSION,
  TOOL_NAME,
  type AnalyzeOptions,
} from './analyze';
export { parseUnifiedDiff, analyzeDiff, type AnalyzeDiffOptions } from './diffparse';
export {
  classifyLicense,
  categoryOfId,
  categoryLabel,
  isBlockedCategory,
  type LicenseCategory,
  type LicenseVerdict,
} from './licenses';
export { detectNative, isPlatformBinaryOnly } from './native';
export {
  renderMarkdown,
  renderTerminal,
  renderHtmlReport,
  renderJson,
  type HtmlReportOptions,
} from './report';
