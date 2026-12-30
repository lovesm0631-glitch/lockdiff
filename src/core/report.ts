// Report renderers: terminal, Markdown (PR comment), JSON, and a self-contained HTML report.
// Markdown and terminal output are English (developer/CI audience). The HTML report supports
// English and Korean, plus the Pro white-label cover (client name, preparer, accent, confidential).

import type { AnalysisResult, Flag, FlagItem, PackageChange, Severity } from './types';
import { flagTotals } from './analyze';

export interface HtmlReportOptions {
  lang?: 'en' | 'ko';
  /** Pro: replace LockDiff branding with the caller's report title / client / company */
  whitelabel?: boolean;
  title?: string;
  preparedFor?: string;
  preparedBy?: string;
  accent?: string;
  confidential?: boolean;
  siteUrl?: string;
}

const SEV_EMOJI: Record<Severity, string> = { high: '🔴', medium: '🟠', low: '🟡', info: '⚪' };

function esc(s: any): string {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fmtBytes(bytes: number | undefined | null): string {
  if (bytes == null || !isFinite(bytes)) return '—';
  const sign = bytes > 0 ? '+' : bytes < 0 ? '−' : '';
  const a = Math.abs(bytes);
  if (a < 1024) return `${sign}${a} B`;
  if (a < 1024 * 1024) return `${sign}${(a / 1024).toFixed(a < 10240 ? 1 : 0)} KB`;
  return `${sign}${(a / 1024 / 1024).toFixed(1)} MB`;
}

function fmtNum(n: number | null | undefined): string {
  if (n == null) return '—';
  return n.toLocaleString('en-US');
}

function signed(n: number | null | undefined): string {
  if (n == null) return '—';
  return (n > 0 ? '+' : n < 0 ? '−' : '') + Math.abs(n).toLocaleString('en-US');
}

function pct(n: number | null | undefined): string {
  if (n == null) return '';
  return `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n).toFixed(1)}%`;
}

function lockLabel(r: AnalysisResult): string {
  const t = r.summary.lockType;
  const v = r.summary.lockfileVersion;
  const name = t === 'npm' ? 'package-lock.json' : t === 'pnpm' ? 'pnpm-lock.yaml' : t === 'yarn' ? 'yarn.lock' : 'lockfile';
  const ver = v ? ` · ${t} ${t === 'npm' ? 'v' : ''}${v}` : '';
  return `${t === 'mixed' ? 'multiple lockfiles' : name}${ver}`;
}

function verdictLine(r: AnalysisResult): { kind: 'fail' | 'warn' | 'ok'; text: string } {
  const t = flagTotals(r.flags);
  const total = t.high + t.medium + t.low + t.info;
  if (r.mode === 'inventory') {
    return total
      ? { kind: t.high ? 'warn' : 'ok', text: `${t.high} high · ${t.medium} medium · ${t.low} low findings in this lockfile` }
      : { kind: 'ok', text: 'No install scripts or restrictive licenses found' };
  }
  if (total === 0) return { kind: 'ok', text: 'No new risk flags' };
  const parts = (['high', 'medium', 'low', 'info'] as Severity[]).filter((s) => t[s] > 0).map((s) => `${t[s]} ${s}`);
  return { kind: t.high > 0 ? 'fail' : 'warn', text: `${parts.join(' · ')} risk flag${total === 1 ? '' : 's'}` };
}

function itemVersion(it: FlagItem): string {
  if (it.kind === 'updated' && it.from && it.to && it.from !== it.to) return `${it.from} → ${it.to}`;
  return it.version || it.to || it.from || '';
}

function evidenceText(it: FlagItem): string {
  if (it.evidence && it.evidence.length) return it.evidence.join('; ');
  return it.detail;
}

/* -------------------------------- Markdown --------------------------------- */

function mdInline(s: string): string {
  return String(s).replace(/\|/g, '\\|').replace(/\n/g, ' ');
}

export function renderMarkdown(r: AnalysisResult): string {
  const s = r.summary;
  const v = verdictLine(r);
  const icon = v.kind === 'fail' ? '⚠️' : v.kind === 'warn' ? '⚠️' : '✅';
  const out: string[] = [];
  out.push(`## 🔒 LockDiff — lockfile change report`);
  out.push('');
  out.push(`**${icon} ${mdInline(v.text)}**${v.kind === 'fail' ? ' — review before merge.' : '.'}`);
  out.push('');
  out.push('| | |');
  out.push('| --- | --- |');
  out.push(`| Lockfile | ${mdInline(lockLabel(r))} |`);
  out.push(
    `| Mode | ${
      s.mode === 'inventory' ? 'inventory (single lockfile)' : s.mode === 'diff-only' ? 'diff from a git diff (partial)' : 'diff (base → head)'
    } |`
  );
  if (s.mode === 'inventory') {
    out.push(`| Packages | ${fmtNum(s.headCount)} |`);
    out.push(`| Install scripts | ${fmtNum(r.flags.find((f) => f.rule === 'install-script')?.count || 0)} |`);
  } else if (s.partial) {
    out.push(`| Added / updated / removed | ${s.added} / ${s.updated} / ${s.removed} (packages visible in the diff) |`);
  } else {
    out.push(`| Packages | ${fmtNum(s.baseCount)} → ${fmtNum(s.headCount)} (${signed(s.net)}${s.addedPercent != null ? ', ' + pct(s.addedPercent) : ''}) |`);
    out.push(`| Added | ${s.added} (${s.addedDirect} direct · ${s.addedTransitive} transitive) |`);
    out.push(`| Updated | ${s.updated}${s.updatedDirect ? ` (${s.updatedDirect} direct)` : ''} |`);
    out.push(`| Removed | ${s.removed}${s.removedDirect ? ` (${s.removedDirect} direct)` : ''} |`);
  }
  if (s.unpackedKnown && s.addedBytes != null) out.push(`| Unpacked size | ${fmtBytes(s.addedBytes)} (registry metadata) |`);
  if (r.baseline) out.push(`| Baseline | ${r.baseline.matched} known item(s) matched — only new items count |`);
  out.push('');

  if (r.flags.length) {
    out.push('### Risk flags');
    out.push('');
    out.push('| Severity | Rule | Summary | Packages |');
    out.push('| --- | --- | --- | --- |');
    for (const f of r.flags) {
      const items = f.rule === 'size-surge' ? [] : f.items;
      const names = items
        .slice(0, 6)
        .map((it) => `\`${it.name}@${itemVersion(it)}\`${it.known ? ' (known)' : ''}`)
        .join(', ');
      const more = items.length > 6 ? ` +${items.length - 6} more` : '';
      const sev = `${SEV_EMOJI[f.newSeverity]} ${f.newSeverity.toUpperCase()}`;
      out.push(`| ${sev} | ${mdInline(f.title)} | ${mdInline(f.summary)} | ${mdInline(names + more) || '—'} |`);
    }
    out.push('');
    for (const f of r.flags) {
      if (f.rule === 'size-surge') continue;
      out.push(`<details><summary><b>${esc(f.title)}</b> — ${f.count} item(s)</summary>`);
      out.push('');
      out.push('| Package | Version | Detail | Evidence |');
      out.push('| --- | --- | --- | --- |');
      for (const it of f.items.slice(0, 60)) {
        out.push(
          `| \`${mdInline(it.name)}\` | ${mdInline(itemVersion(it))} | ${mdInline(it.detail)}${it.known ? ' _(baseline)_' : ''} | ${mdInline(
            evidenceText(it)
          )} |`
        );
      }
      if (f.items.length > 60) out.push(`| … | | +${f.items.length - 60} more | |`);
      out.push('');
      out.push('</details>');
      out.push('');
    }
  } else {
    out.push('### Risk flags');
    out.push('');
    out.push('None — no install scripts, license changes, native builds, size jumps or registry switches were flagged.');
    out.push('');
  }

  const direct = r.changes.filter((c) => c.direct);
  if (direct.length) {
    out.push('### Direct dependency changes');
    out.push('');
    out.push('| | Package | Version | License |');
    out.push('| --- | --- | --- | --- |');
    const mark = (c: PackageChange) => (c.kind === 'added' ? '🟢 added' : c.kind === 'removed' ? '🔴 removed' : '🔵 updated');
    for (const c of direct.slice(0, 30)) {
      const ver = c.kind === 'updated' ? `${c.from} → ${c.to}` : c.to || c.from || '';
      const lic = c.kind === 'updated' && c.licenseFrom !== c.licenseTo ? `${c.licenseFrom || '—'} → ${c.licenseTo || '—'}` : c.licenseTo || c.licenseFrom || '—';
      out.push(`| ${mark(c)} | \`${mdInline(c.name)}\` | ${mdInline(ver)} | ${mdInline(lic)} |`);
    }
    if (direct.length > 30) out.push(`| | … | +${direct.length - 30} more | |`);
    out.push('');
  }

  if (r.changes.length) {
    out.push(`<details><summary>All changed packages (${r.changes.length})</summary>`);
    out.push('');
    out.push('| Change | Package | Version | Direct |');
    out.push('| --- | --- | --- | --- |');
    for (const c of r.changes.slice(0, 150)) {
      const ver = c.kind === 'updated' ? `${c.from} → ${c.to}` : c.to || c.from || '';
      out.push(`| ${c.kind} | \`${mdInline(c.name)}\` | ${mdInline(ver)} | ${c.direct ? 'yes' : ''} |`);
    }
    if (r.changes.length > 150) out.push(`| … | +${r.changes.length - 150} more — see the JSON report | | |`);
    out.push('');
    out.push('</details>');
    out.push('');
  }

  if (r.warnings.length) {
    out.push('### Notes');
    out.push('');
    for (const w of r.warnings) out.push(`- ${mdInline(w)}`);
    out.push('');
  }
  out.push('---');
  out.push(
    `Generated by **LockDiff** v${r.version} · deterministic lockfile rules, **not** a vulnerability scanner · [lockdiff.vercel.app](https://lockdiff.vercel.app)`
  );
  return out.join('\n') + '\n';
}

/* -------------------------------- Terminal --------------------------------- */

export function renderTerminal(r: AnalysisResult, opts: { color?: boolean } = {}): string {
  const color = opts.color !== false;
  const c = (code: string, s: string) => (color ? `\x1b[${code}m${s}\x1b[0m` : s);
  const bold = (s: string) => c('1', s);
  const dim = (s: string) => c('2', s);
  const sevColor: Record<Severity, string> = { high: '31;1', medium: '33;1', low: '36', info: '2' };
  const sevDot: Record<Severity, string> = { high: '●', medium: '●', low: '●', info: '○' };
  const s = r.summary;
  const v = verdictLine(r);
  const lines: string[] = [];

  lines.push(`${bold('LockDiff')} ${dim('v' + r.version)} — ${lockLabel(r)} ${dim(
    s.mode === 'inventory' ? '· inventory' : s.mode === 'diff-only' ? '· diff (partial)' : '· diff'
  )}`);
  if (s.mode === 'inventory' && r.sources.head) {
    lines.push(dim(`  file: ${r.sources.head}`));
  } else if (r.sources.base || r.sources.head) {
    lines.push(dim(`  base: ${r.sources.base || '—'}  →  head: ${r.sources.head || '—'}`));
  } else if (r.sources.diff) lines.push(dim(`  diff: ${r.sources.diff}`));

  if (s.mode === 'inventory') {
    lines.push(`  Packages   ${fmtNum(s.headCount)}`);
  } else if (s.partial) {
    lines.push(`  Changes    +${s.added} added   ~${s.updated} updated   −${s.removed} removed   ${dim('(packages visible in the diff)')}`);
  } else {
    lines.push(`  Packages   ${fmtNum(s.baseCount)} → ${fmtNum(s.headCount)}   ${signed(s.net)}${s.addedPercent != null ? ` (${pct(s.addedPercent)})` : ''}`);
    lines.push(`  Added      ${s.added}  ${dim(`(${s.addedDirect} direct, ${s.addedTransitive} transitive)`)}`);
    lines.push(`  Updated    ${s.updated}${s.updatedDirect ? dim(` (${s.updatedDirect} direct)`) : ''}     Removed    ${s.removed}`);
  }
  if (s.mode === 'diff' && s.unchanged != null) lines.push(dim(`  Unchanged  ${fmtNum(s.unchanged)}`));
  if (s.unpackedKnown && s.addedBytes != null) lines.push(`  Unpacked   ${fmtBytes(s.addedBytes)} ${dim('(registry metadata)')}`);
  if (r.baseline) lines.push(dim(`  Baseline   ${r.baseline.matched} known item(s) matched — only new items count`));
  lines.push('');

  if (!r.flags.length) {
    lines.push(c('32;1', '✓ No risk flags') + (s.mode === 'inventory' ? '' : ' — no install scripts, license changes, native builds, size jumps or registry switches'));
  } else {
    const t = flagTotals(r.flags);
    const newTotal = t.high + t.medium + t.low + t.info;
    lines.push(bold(`RISK FLAGS`) + `  ${dim(`(${newTotal} flag${newTotal === 1 ? '' : 's'}${r.baseline ? ' — new items only' : ''})`)}`);
    for (const f of r.flags) {
      const sev = f.newCount > 0 ? f.newSeverity : f.severity;
      const tag = `${sevDot[sev]} ${sev.toUpperCase().padEnd(6)}`;
      const known = r.baseline && f.newCount < f.count ? dim(` (${f.count - f.newCount} known)`) : '';
      lines.push(`  ${c(sevColor[sev], tag)} ${bold(f.title + ':')} ${f.summary}${known}`);
      if (f.rule === 'size-surge') continue;
      const shown = f.items.slice(0, 8);
      for (const it of shown) {
        const ver = itemVersion(it);
        lines.push(`         ${c('2', '•')} ${it.name}${ver ? '@' + ver : ''} — ${it.detail}${it.known ? dim(' [baseline]') : ''}`);
      }
      if (f.items.length > shown.length) lines.push(dim(`         … and ${f.items.length - shown.length} more (see the HTML/JSON report)`));
    }
  }
  lines.push('');
  if (r.mode === 'inventory') {
    lines.push(dim('Inventory mode: this is a single lockfile snapshot — the CI gate is not evaluated.'));
  } else {
    const t = flagTotals(r.flags);
    const detail = (['high', 'medium', 'low', 'info'] as Severity[])
      .filter((x) => t[x] > 0)
      .map((x) => `${t[x]} ${x}`)
      .join(', ');
    lines.push(
      r.gate.passed
        ? c('32;1', 'Gate: PASS') + dim(` (fail-on ${r.gate.failOn}${detail ? ' · ' + detail : ''})`)
        : c('31;1', 'Gate: FAIL') + dim(` — ${detail} (fail-on ${r.gate.failOn})`)
    );
  }
  if (r.warnings.length) {
    lines.push('');
    lines.push(dim('Notes:'));
    for (const w of r.warnings) lines.push(dim(`  - ${w}`));
  }
  lines.push(dim('Deterministic lockfile rules — not a vulnerability scanner. https://lockdiff.vercel.app'));
  return lines.join('\n') + '\n';
}

/* ---------------------------------- HTML ------------------------------------ */

const HT: Record<'en' | 'ko', Record<string, any>> = {
  en: {
    reportTitle: 'Lockfile change report',
    summary: 'Summary',
    flags: 'Risk flags',
    changes: 'Changed packages',
    direct: 'Direct dependency changes',
    notes: 'Notes',
    noFlags: 'No risk flags.',
    packages: 'Packages',
    added: 'Added',
    updated: 'Updated',
    removed: 'Removed',
    unpacked: 'Unpacked size',
    lockfile: 'Lockfile',
    mode: 'Mode',
    modeDiff: 'diff (base → head)',
    modeInventory: 'inventory (single lockfile)',
    modeDiffOnly: 'diff from a git diff (partial)',
    package: 'Package',
    version: 'Version',
    detail: 'Detail',
    evidence: 'Evidence',
    change: 'Change',
    license: 'License',
    directCol: 'Direct',
    known: 'known',
    newBaseline: 'new',
    preparedFor: 'Prepared for',
    preparedBy: 'Prepared by',
    date: 'Date',
    confidential: 'Confidential',
    baselineNote: (n: number) => `Baseline: ${n} known item(s) matched — only new items count.`,
    methodNote:
      'Method: deterministic rules over lockfile metadata only (no CVE database, no network calls, no LLM). This report explains what a lockfile diff changed; it is not a vulnerability scanner.',
    generated: 'Generated with LockDiff',
    print: 'Print / Save as PDF',
  },
  ko: {
    reportTitle: 'lockfile 변경 감사 리포트',
    summary: '요약',
    flags: '위험 플래그',
    changes: '변경된 패키지',
    direct: '직접 의존성 변경',
    notes: '참고',
    noFlags: '위험 플래그가 없습니다.',
    packages: '패키지 수',
    added: '추가',
    updated: '업데이트',
    removed: '삭제',
    unpacked: '압축 전 크기',
    lockfile: '락파일',
    mode: '분석 모드',
    modeDiff: 'diff (base → head)',
    modeInventory: '인벤토리 (단일 락파일)',
    modeDiffOnly: 'git diff 입력 (부분 분석)',
    package: '패키지',
    version: '버전',
    detail: '내용',
    evidence: '근거',
    change: '변경',
    license: '라이선스',
    directCol: '직접',
    known: '기존',
    newBaseline: '신규',
    preparedFor: '제출 대상',
    preparedBy: '작성',
    date: '날짜',
    confidential: '대외비',
    baselineNote: (n: number) => `베이스라인: 기존 항목 ${n}건은 알려진 것으로 처리 — 신규 항목만 집계합니다.`,
    methodNote:
      '분석 방법: 락파일 메타데이터만으로 결정적 규칙을 적용합니다(CVE DB·외부 조회·LLM 없음). 이 리포트는 lockfile diff가 무엇을 바꿨는지 설명하는 문서이며 취약점 스캐너가 아닙니다.',
    generated: 'LockDiff로 생성',
    print: '인쇄 / PDF로 저장',
  },
};

function safeAccent(hex: string | undefined): string {
  const h = String(hex || '').trim();
  return /^#[0-9a-fA-F]{3,8}$/.test(h) ? h : '#4F46E5';
}

export function renderHtmlReport(r: AnalysisResult, opts: HtmlReportOptions = {}): string {
  const lang: 'en' | 'ko' = opts.lang === 'ko' ? 'ko' : 'en';
  const t = HT[lang];
  const accent = safeAccent(opts.accent);
  const wl = !!opts.whitelabel;
  const s = r.summary;
  const v = verdictLine(r);
  const title = wl ? opts.title || t.reportTitle : `LockDiff — ${t.reportTitle}`;
  const brandName = wl ? '' : 'LockDiff';
  const date = (r.generatedAt || new Date().toISOString()).slice(0, 10);

  const sevClass: Record<Severity, string> = { high: 'sev-high', medium: 'sev-medium', low: 'sev-low', info: 'sev-info' };

  const flagHtml = r.flags
    .map((f) => {
      const sev = f.newCount > 0 ? f.newSeverity : f.severity;
      const items =
        f.rule === 'size-surge'
          ? ''
          : `<table class="tbl"><thead><tr><th>${esc(t.package)}</th><th>${esc(t.version)}</th><th>${esc(t.detail)}</th><th>${esc(
              t.evidence
            )}</th></tr></thead><tbody>${f.items
              .map(
                (it) =>
                  `<tr><td><code>${esc(it.name)}</code>${it.known ? ` <span class="tag">${esc(t.known)}</span>` : ''}</td><td>${esc(
                    itemVersion(it)
                  )}</td><td>${esc(it.detail)}</td><td>${esc(evidenceText(it))}</td></tr>`
              )
              .join('')}</tbody></table>`;
      return `<section class="flag ${sevClass[sev]}">
      <div class="flag-head"><span class="badge ${sevClass[sev]}">${sev.toUpperCase()}</span><h3>${esc(f.title)}</h3><span class="count">${
        f.count
      }</span></div>
      <p class="flag-sum">${esc(f.summary)}</p>
      ${items}
    </section>`;
    })
    .join('\n');

  const direct = r.changes.filter((c) => c.direct);
  const changeRows = (list: PackageChange[]) =>
    list
      .map((c) => {
        const ver = c.kind === 'updated' ? `${c.from} → ${c.to}` : c.to || c.from || '';
        const lic =
          c.kind === 'updated' && c.licenseFrom !== c.licenseTo ? `${c.licenseFrom || '—'} → ${c.licenseTo || '—'}` : c.licenseTo || c.licenseFrom || '—';
        return `<tr><td><span class="kind kind-${c.kind}">${esc(c.kind)}</span></td><td><code>${esc(c.name)}</code></td><td>${esc(ver)}</td><td>${esc(
          lic
        )}</td><td>${c.direct ? '●' : ''}</td></tr>`;
      })
      .join('');

  const changeTable = (list: PackageChange[]) =>
    `<table class="tbl"><thead><tr><th>${esc(t.change)}</th><th>${esc(t.package)}</th><th>${esc(t.version)}</th><th>${esc(
      t.license
    )}</th><th>${esc(t.directCol)}</th></tr></thead><tbody>${changeRows(list)}</tbody></table>`;

  const summaryCells: [string, string][] = [];
  summaryCells.push([t.lockfile, lockLabel(r)]);
  summaryCells.push([t.mode, s.mode === 'inventory' ? t.modeInventory : s.mode === 'diff-only' ? t.modeDiffOnly : t.modeDiff]);
  if (s.mode === 'inventory') {
    summaryCells.push([t.packages, fmtNum(s.headCount)]);
    summaryCells.push([t.added, String(r.flags.find((f) => f.rule === 'install-script')?.count || 0) + ' install script(s)']);
  } else if (s.partial) {
    summaryCells.push([t.added, String(s.added)]);
    summaryCells.push([t.updated, String(s.updated)]);
    summaryCells.push([t.removed, String(s.removed)]);
  } else {
    summaryCells.push([t.packages, `${fmtNum(s.baseCount)} → ${fmtNum(s.headCount)} (${signed(s.net)}${s.addedPercent != null ? ', ' + pct(s.addedPercent) : ''})`]);
    summaryCells.push([t.added, `${s.added} (${s.addedDirect} direct · ${s.addedTransitive} transitive)`]);
    summaryCells.push([t.updated, String(s.updated)]);
    summaryCells.push([t.removed, String(s.removed)]);
  }
  if (s.unpackedKnown && s.addedBytes != null) summaryCells.push([t.unpacked, fmtBytes(s.addedBytes)]);

  const verdictClass = v.kind === 'fail' ? 'verdict-fail' : v.kind === 'warn' ? 'verdict-warn' : 'verdict-ok';

  const coverMeta = [
    wl && opts.preparedFor ? `<div><span>${esc(t.preparedFor)}</span><b>${esc(opts.preparedFor)}</b></div>` : '',
    wl && opts.preparedBy ? `<div><span>${esc(t.preparedBy)}</span><b>${esc(opts.preparedBy)}</b></div>` : '',
    `<div><span>${esc(t.date)}</span><b>${esc(date)}</b></div>`,
  ]
    .filter(Boolean)
    .join('');

  return `<!doctype html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<style>
  :root { --accent: ${accent}; --ink: #1b1a19; --ink2: #484644; --muted: #6b6966; --line: #e3e1df; --bg: #f5f6f8; --surface: #fff;
    --high: #c42b1c; --high-bg: #fde7e9; --med: #8a5300; --med-bg: #fff4ce; --low: #0f548c; --low-bg: #ebf3fc; --ok: #0e700e; --ok-bg: #e8f5e8; }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--bg); color: var(--ink); font: 14px/1.5 'Segoe UI', Pretendard, -apple-system, 'Apple SD Gothic Neo', 'Malgun Gothic', system-ui, sans-serif; }
  .page { max-width: 980px; margin: 0 auto; padding: 28px 20px 48px; }
  .cover { background: var(--surface); border: 1px solid var(--line); border-top: 6px solid var(--accent); border-radius: 12px; padding: 26px 28px; box-shadow: 0 2px 8px rgba(0,0,0,.05); }
  .cover .kicker { font-size: 12px; letter-spacing: .08em; text-transform: uppercase; color: var(--accent); font-weight: 700; }
  .cover h1 { font-size: 28px; margin: 6px 0 14px; letter-spacing: -.02em; }
  .cover-meta { display: flex; flex-wrap: wrap; gap: 18px 32px; }
  .cover-meta div span { display: block; font-size: 11px; color: var(--muted); text-transform: uppercase; letter-spacing: .05em; }
  .cover-meta div b { font-size: 14px; }
  .conf { display: inline-block; margin-top: 14px; padding: 3px 9px; border-radius: 999px; background: var(--high-bg); color: var(--high); font-size: 11px; font-weight: 700; letter-spacing: .05em; }
  .verdict { margin: 16px 0; padding: 12px 16px; border-radius: 10px; font-weight: 700; font-size: 15px; }
  .verdict-fail { background: var(--high-bg); color: var(--high); border: 1px solid #f1bbbb; }
  .verdict-warn { background: var(--med-bg); color: var(--med); border: 1px solid #efc75e; }
  .verdict-ok { background: var(--ok-bg); color: var(--ok); border: 1px solid #a7d8a7; }
  h2 { font-size: 17px; margin: 26px 0 10px; }
  .sumgrid { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 8px; }
  .sumgrid div { background: var(--surface); border: 1px solid var(--line); border-radius: 8px; padding: 9px 12px; }
  .sumgrid span { display: block; font-size: 11px; color: var(--muted); text-transform: uppercase; letter-spacing: .04em; }
  .sumgrid b { font-size: 14px; }
  .flag { background: var(--surface); border: 1px solid var(--line); border-left: 4px solid var(--line); border-radius: 10px; padding: 14px 16px; margin: 10px 0; }
  .flag.sev-high { border-left-color: var(--high); } .flag.sev-medium { border-left-color: var(--med); } .flag.sev-low { border-left-color: var(--low); } .flag.sev-info { border-left-color: var(--muted); }
  .flag-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .flag-head h3 { margin: 0; font-size: 15px; }
  .flag-head .count { margin-left: auto; font-weight: 700; color: var(--muted); font-variant-numeric: tabular-nums; }
  .badge { padding: 2px 8px; border-radius: 999px; font-size: 10.5px; font-weight: 800; letter-spacing: .04em; }
  .badge.sev-high { background: var(--high-bg); color: var(--high); } .badge.sev-medium { background: var(--med-bg); color: var(--med); } .badge.sev-low { background: var(--low-bg); color: var(--low); } .badge.sev-info { background: #eee; color: var(--muted); }
  .flag-sum { margin: 6px 0 8px; color: var(--ink2); }
  .tbl { width: 100%; border-collapse: collapse; font-size: 12.5px; background: var(--surface); margin-top: 6px; table-layout: fixed; }
  .tbl th { text-align: left; font-size: 11px; color: var(--muted); text-transform: uppercase; letter-spacing: .04em; border-bottom: 1px solid var(--line); padding: 6px 8px; }
  .tbl td { border-bottom: 1px solid var(--line); padding: 6px 8px; vertical-align: top; word-break: break-word; }
  .tbl th:nth-child(1), .tbl td:nth-child(1) { width: 22%; } .tbl th:nth-child(2), .tbl td:nth-child(2) { width: 18%; }
  code { font-family: 'Cascadia Code', Consolas, Menlo, monospace; font-size: 12px; }
  .tag { display: inline-block; font-size: 10px; padding: 1px 6px; border-radius: 999px; background: #eee; color: var(--muted); margin-left: 4px; }
  .kind { font-weight: 700; font-size: 11px; text-transform: uppercase; }
  .kind-added { color: var(--ok); } .kind-updated { color: var(--low); } .kind-removed { color: var(--high); }
  .notes { font-size: 12px; color: var(--muted); } .notes li { margin-bottom: 3px; }
  .foot { margin-top: 26px; padding-top: 12px; border-top: 1px solid var(--line); font-size: 11.5px; color: var(--muted); }
  .foot a { color: var(--accent); }
  .printbtn { float: right; }
  .printbtn button { background: var(--accent); color: #fff; border: 0; border-radius: 8px; padding: 7px 14px; font-weight: 700; cursor: pointer; }
  @media print {
    body { background: #fff; }
    .page { max-width: none; padding: 0; }
    .cover, .flag, .tbl, .sumgrid div { box-shadow: none; }
    .printbtn { display: none; }
    .flag, .tbl tr { break-inside: avoid; }
    a { color: inherit; text-decoration: none; }
  }
</style>
</head>
<body>
<div class="page">
  <div class="printbtn"><button type="button" onclick="window.print()">${esc(t.print)}</button></div>
  <header class="cover">
    <p class="kicker">${wl ? esc(opts.preparedBy || title) : 'LockDiff · ' + esc(t.reportTitle)}</p>
    <h1>${esc(wl ? title : t.reportTitle)}</h1>
    <div class="cover-meta">${coverMeta}</div>
    ${opts.confidential ? `<span class="conf">${esc(t.confidential)}</span>` : ''}
  </header>

  <div class="verdict ${verdictClass}">${v.kind === 'ok' ? '✓' : '⚠'} ${esc(v.text)}</div>

  <h2>${esc(t.summary)}</h2>
  <div class="sumgrid">${summaryCells.map(([k, val]) => `<div><span>${esc(k)}</span><b>${esc(val)}</b></div>`).join('')}</div>
  ${r.baseline ? `<p class="notes">${esc(t.baselineNote(r.baseline.matched))}</p>` : ''}

  <h2>${esc(t.flags)}</h2>
  ${flagHtml || `<p class="notes">${esc(t.noFlags)}</p>`}

  ${direct.length ? `<h2>${esc(t.direct)}</h2>${changeTable(direct.slice(0, 60))}` : ''}
  ${r.changes.length ? `<h2>${esc(t.changes)} (${r.changes.length})</h2>${changeTable(r.changes.slice(0, 400))}` : ''}

  ${r.warnings.length ? `<h2>${esc(t.notes)}</h2><ul class="notes">${r.warnings.map((w) => `<li>${esc(w)}</li>`).join('')}</ul>` : ''}

  <footer class="foot">
    <p>${esc(t.methodNote)}</p>
    <p>${wl ? `${esc(opts.preparedBy || title)} · ${esc(date)}` : `${esc(t.generated)} v${esc(r.version)} · <a href="${esc(opts.siteUrl || 'https://lockdiff.vercel.app')}">lockdiff.vercel.app</a>`} · ${esc(r.generatedAt.slice(0, 19).replace('T', ' '))} UTC</p>
  </footer>
</div>
</body>
</html>
`;
}

export function renderJson(r: AnalysisResult): string {
  return JSON.stringify(r, null, 2) + '\n';
}
