// Native-build heuristics. A lockfile does not run anything, so the only evidence available is
// metadata: gypfile, a dependency on node-gyp/prebuild-install, a known native package, or a
// platform-specific binary (os/cpu restricted). Every reason is recorded and shown in the report.

const NATIVE_DEPS = new Set([
  'node-gyp',
  'node-gyp-build',
  'prebuild-install',
  'prebuild',
  'node-pre-gyp',
  '@mapbox/node-pre-gyp',
  'cmake-js',
  'napi-build-utils',
  'node-addon-api',
  'nan',
  'bindings',
]);

const NATIVE_NAMES = new Set([
  'sharp',
  'bcrypt',
  'sqlite3',
  'better-sqlite3',
  'canvas',
  'node-sass',
  'esbuild',
  'fsevents',
  'bufferutil',
  'utf-8-validate',
  'kerberos',
  'argon2',
  're2',
  'leveldown',
  'zeromq',
  'node-pty',
  'cpu-features',
  'onnxruntime-node',
  'puppeteer',
  'electron',
  'node-gyp',
  'prebuild-install',
  'node-pre-gyp',
  '@swc/core',
  'lightningcss',
  'dprint',
  '@parcel/watcher',
  'lmdb',
  'msgpackr-extract',
  'hnswlib-node',
  '@napi-rs/canvas',
  'node-rsa-native',
  'farmhash',
  'murmurhash3js-revisited',
  'xxhashjs',
  'sse4_crc32',
]);

const NATIVE_PATTERNS: RegExp[] = [
  /^@napi-rs\//,
  /^@img\/sharp-/,
  /^@rollup\/rollup-/,
  /^@swc\/core-/,
  /^@esbuild\//,
  /^@parcel\/watcher-/,
  /^@biomejs\/cli-/,
  /^@resvg\/resvg-js-/,
  /^@oxc-parser\//,
  /^@node-rs\//,
  /^@lydell\//,
  /^@img\/sharp-/,
];

export interface NativeInput {
  gypfile?: boolean;
  deps?: string[];
  os?: string[];
  cpu?: string[];
  optional?: boolean;
}

/**
 * Returns human-readable reasons why a package is treated as a native build.
 * An empty array means "no native evidence".
 */
export function detectNative(name: string, input: NativeInput): string[] {
  const reasons: string[] = [];
  if (input.gypfile) reasons.push('gypfile (binding.gyp)');
  const depHit = (input.deps || []).filter((d) => NATIVE_DEPS.has(d));
  if (depHit.length) reasons.push(`depends on ${depHit.slice(0, 3).join(', ')}`);
  if (NATIVE_NAMES.has(name)) reasons.push('known native package');
  else if (NATIVE_PATTERNS.some((re) => re.test(name))) reasons.push('known platform package');
  if ((input.os && input.os.length) || (input.cpu && input.cpu.length)) {
    const bits = [];
    if (input.os && input.os.length) bits.push(`os: ${input.os.join('/')}`);
    if (input.cpu && input.cpu.length) bits.push(`cpu: ${input.cpu.join('/')}`);
    reasons.push(`platform-specific binary (${bits.join(', ')})`);
  }
  return reasons;
}

/** True when only platform-binary signals are present (an optional prebuilt binary, no build). */
export function isPlatformBinaryOnly(reasons: string[]): boolean {
  if (!reasons.length) return false;
  return reasons.every((r) => r.startsWith('platform-specific binary') || r === 'known platform package');
}

export function isOptionalPlatformBinary(name: string, os?: string[], cpu?: string[], optional?: boolean): boolean {
  if (!optional) return false;
  if (os && os.length) return true;
  if (cpu && cpu.length) return true;
  return /^@(esbuild|rollup|swc|img\/sharp|parcel\/watcher|biomejs|resvg|oxc-parser|napi-rs|node-rs)\//.test(name);
}
