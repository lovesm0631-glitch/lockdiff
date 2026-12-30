import type { LockType, ParsedLockfile } from '../types';
import { parseNpmLock } from './npm';
import { parsePnpmLock } from './pnpm';
import { parseYarnLock } from './yarn';

export function detectLockType(filename: string | undefined, text: string): LockType {
  const f = String(filename || '').toLowerCase();
  if (f.includes('pnpm-lock')) return 'pnpm';
  if (f.includes('yarn.lock')) return 'yarn';
  if (f.includes('package-lock') || f === 'npm-shrinkwrap.json') return 'npm';
  const head = text.slice(0, 4000);
  if (/^\s*\{/.test(text)) return 'npm';
  if (/^# yarn lockfile v1/m.test(head) || /^__metadata:\s*$/m.test(text)) return 'yarn';
  if (/^lockfileVersion:/m.test(head) || /^importers:/m.test(head) || /^packages:\s*$/m.test(text)) return 'pnpm';
  if (/"lockfileVersion"/.test(head)) return 'npm';
  throw new Error('Could not tell which lockfile type this is. Name the file package-lock.json, pnpm-lock.yaml or yarn.lock, or pass the type explicitly.');
}

export interface ParseOptions {
  filename?: string;
  type?: LockType;
  /** package.json text (yarn.lock has no root dependency list) */
  packageJson?: string;
}

export function parseLockfile(text: string, opts: ParseOptions = {}): ParsedLockfile {
  const src = String(text || '').replace(/^\uFEFF/, '');
  if (!src.trim()) throw new Error('Lockfile is empty');
  const type = opts.type || detectLockType(opts.filename, src);
  if (type === 'npm') return parseNpmLock(src);
  if (type === 'pnpm') return parsePnpmLock(src);
  if (type === 'yarn') return parseYarnLock(src, opts.packageJson);
  throw new Error(`Unsupported lockfile type: ${type}`);
}
