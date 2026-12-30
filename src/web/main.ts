// LockDiff — browser app (static, 0 uploads):
// drop base + head lockfiles / one lockfile / a git diff (or paste, or the built-in sample) →
// parse → diff → five risk rules + deprecated → flags with evidence, changes table, added tree,
// Markdown/JSON/HTML downloads; Pro: Policy Pack, baseline compare, white-label audit report.

import { SITE, UI, SAMPLE } from '../content.mjs';
import { SAMPLE_BASE, SAMPLE_HEAD } from './sample';
import {
  analyzeDiff,
  analyzeLockfiles,
  detectLockType,
  flagTotals,
  normalizePolicy,
  parseLockfile,
  policyTemplate,
  renderHtmlReport,
  renderJson,
  renderMarkdown,
  treeNames,
  type AnalysisResult,
  type Flag,
  type PackageChange,
  type Policy,
  type Severity,
  type TreeNode,
} from '../core/index';
import * as shared from '../../../_shared/redesign-v2/client-v2.js';
const { createPro, downloadBytes, initShortcuts, openUpgradeModal, stamp, toast } = shared as any;

const lang: 'en' | 'ko' = document.documentElement.lang === 'ko' ? 'ko' : 'en';
const ui: any = UI[lang];
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

interface LoadedFile {
  name: string;
  text: string;
}

let baseFile: LoadedFile | null = null;
let headFile: LoadedFile | null = null;
let diffFile: LoadedFile | null = null;
let result: AnalysisResult | null = null;
let activePolicy: Policy = normalizePolicy(null);
let policyIsDefault = true;
let baselineData: any = null;
let filter: 'all' | 'flagged' | 'added' | 'updated' | 'removed' | 'direct' = 'all';
let search = '';
let lastCopied = '';
let policyEditorTouched = false;

const MAX_FILE_BYTES = 40 * 1024 * 1024;

const pro = createPro({
  ui,
  site: SITE,
  onUnlocked: () => {
    paintPro();
    syncPolicyEditor();
    if (result) runAnalysis();
  },
});

/* --------------------------------- helpers --------------------------------- */

function esc(s: any): string {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fmtNum(n: number | null | undefined): string {
  return n == null ? '—' : n.toLocaleString('en-US');
}

function fmtBytes(bytes: number | null | undefined): string {
  if (bytes == null || !isFinite(bytes)) return '—';
  const sign = bytes > 0 ? '+' : bytes < 0 ? '−' : '';
  const a = Math.abs(bytes);
  if (a < 1024) return `${sign}${a} B`;
  if (a < 1024 * 1024) return `${sign}${(a / 1024).toFixed(a < 10240 ? 1 : 0)} KB`;
  return `${sign}${(a / 1024 / 1024).toFixed(1)} MB`;
}

function lockLabel(r: AnalysisResult): string {
  const t = r.summary.lockType;
  const v = r.summary.lockfileVersion;
  const name = t === 'npm' ? 'package-lock.json' : t === 'pnpm' ? 'pnpm-lock.yaml' : t === 'yarn' ? 'yarn.lock' : t === 'mixed' ? (lang === 'ko' ? '여러 lockfile' : 'multiple lockfiles') : 'lockfile';
  const ver = v ? ` · ${t} ${t === 'npm' ? 'v' : ''}${v}` : '';
  return `${name}${ver}`;
}

function flagTitle(f: Flag, r: AnalysisResult): string {
  if (r.mode === 'inventory' && ui.result.invTitles[f.rule]) return ui.result.invTitles[f.rule];
  return ui.result.ruleTitles[f.rule] || f.title;
}

function flagSummary(f: Flag, r: AnalysisResult): string {
  if (f.rule === 'size-surge') {
    if (lang === 'en') return f.summary;
    const m = f.metrics || {};
    if (r.summary.partial) return `diff에서 패키지 ${m.added ?? f.count}개 추가 — 기준 초과`;
    return `패키지 ${m.baseCount} → ${m.headCount}개 (+${m.added} / −${m.removed}) — 기준 초과${m.unpackedMb != null ? ` · 압축 전 +${m.unpackedMb} MB` : ''}`;
  }
  const dict = r.mode === 'inventory' ? ui.result.invSummaries : ui.result.summaries;
  const fn = dict[f.rule];
  if (fn) return fn(f);
  return f.summary;
}

function flagDetail(f: Flag): string {
  if (f.rule === 'size-surge' && lang === 'ko') {
    const m = f.metrics || {};
    if (m.baseCount != null) return `패키지 ${m.baseCount} → ${m.headCount}개 · 추가 ${m.added} · 삭제 ${m.removed}${m.unpackedMb != null ? ` · 압축 전 ${m.unpackedMb} MB` : ''}`;
    return f.summary;
  }
  return f.summary;
}

function itemVersion(it: { kind: string; from?: string; to?: string; version?: string }): string {
  if (it.kind === 'updated' && it.from && it.to && it.from !== it.to) return `${it.from} → ${it.to}`;
  return it.version || it.to || it.from || '';
}

function looksLikeDiff(text: string): boolean {
  return /^(diff --git |--- )/m.test(text) && /^@@/m.test(text);
}

function changeKindLabel(kind: string): string {
  if (lang === 'ko') return kind === 'added' ? '추가' : kind === 'updated' ? '업데이트' : '삭제';
  return kind;
}

function setNotice(msg?: string): void {
  const el = $('notice');
  if (!msg) {
    el.hidden = true;
    el.textContent = '';
    return;
  }
  el.textContent = msg;
  el.hidden = false;
}

/* --------------------------------- files UI -------------------------------- */

function paintFiles(): void {
  const list = $('fileList');
  const items: { role: 'base' | 'head' | 'diff'; file: LoadedFile }[] = [];
  if (baseFile) items.push({ role: 'base', file: baseFile });
  if (headFile) items.push({ role: 'head', file: headFile });
  if (diffFile) items.push({ role: 'diff', file: diffFile });
  list.innerHTML = items
    .map(({ role, file }) => {
      const label = role === 'base' ? ui.tool.roleBase : role === 'head' ? ui.tool.roleHead : ui.tool.roleDiff;
      return `<li class="file-item" data-role="${role}"><span class="file-role role-${role}">${esc(label)}</span><code class="file-name">${esc(file.name)}</code><span class="file-size">${fmtNum(Math.round(file.text.length / 1024))} KB</span><button type="button" class="file-x" data-remove="${role}" aria-label="${esc(ui.tool.remove)} ${esc(file.name)}">×</button></li>`;
    })
    .join('');
  $('fileEmpty').hidden = items.length > 0;
  const swap = $<HTMLButtonElement>('swapBtn');
  swap.hidden = !(baseFile && headFile);
  const railReady = $('railLabel');
  if (!result && items.length && railReady) railReady.textContent = ui.tool.railReady;
}

function removeRole(role: string): void {
  if (role === 'base') baseFile = null;
  else if (role === 'head') headFile = null;
  else if (role === 'diff') diffFile = null;
  paintFiles();
  if (diffFile || headFile) runAnalysis();
  else {
    result = null;
    $('resultSection').hidden = true;
    $('railLabel').textContent = ui.tool.railIdle;
  }
}

function assignLockfiles(files: LoadedFile[]): void {
  const sorted = [...files].sort((a, b) => {
    const ab = /base|before|old/i.test(a.name) ? 0 : 1;
    const bb = /base|before|old/i.test(b.name) ? 0 : 1;
    return ab - bb;
  });
  if (sorted.length >= 2) {
    baseFile = sorted[0];
    headFile = sorted[1];
    diffFile = null;
    if (sorted.length > 2) setNotice(ui.tool.filesLimit);
  } else if (sorted.length === 1) {
    const only = sorted[0];
    if (baseFile && !headFile) {
      headFile = only;
    } else {
      headFile = only;
      baseFile = null;
    }
    diffFile = null;
  }
}

async function handleFiles(fileList: FileList | File[]): Promise<void> {
  setNotice();
  const files = Array.from(fileList || []);
  if (!files.length) return;
  const lockFiles: LoadedFile[] = [];
  let diff: LoadedFile | null = null;
  for (const f of files) {
    if (f.size > MAX_FILE_BYTES) {
      setNotice(ui.tool.binary);
      continue;
    }
    let text = '';
    try {
      text = await f.text();
    } catch {
      setNotice(ui.tool.binary);
      continue;
    }
    if (looksLikeDiff(text) || /\.(diff|patch)$/i.test(f.name)) {
      diff = { name: f.name, text };
      continue;
    }
    try {
      detectLockType(f.name, text);
      lockFiles.push({ name: f.name, text });
    } catch {
      setNotice(ui.tool.unreadable(f.name));
    }
  }
  if (diff) {
    diffFile = diff;
    baseFile = null;
    headFile = null;
  }
  if (lockFiles.length) assignLockfiles(lockFiles);
  paintFiles();
  if (diffFile || headFile) runAnalysis();
}

function loadSample(): void {
  setNotice();
  baseFile = { name: SAMPLE.baseName, text: SAMPLE_BASE };
  headFile = { name: SAMPLE.headName, text: SAMPLE_HEAD };
  diffFile = null;
  paintFiles();
  runAnalysis();
}

function clearAll(): void {
  baseFile = null;
  headFile = null;
  diffFile = null;
  result = null;
  baselineData = null;
  filter = 'all';
  search = '';
  const s = $<HTMLInputElement>('changeSearch');
  if (s) s.value = '';
  ($<HTMLInputElement>('pasteBase')).value = '';
  ($<HTMLInputElement>('pasteHead')).value = '';
  ($<HTMLInputElement>('pasteDiff')).value = '';
  $('resultSection').hidden = true;
  $('railLabel').textContent = ui.tool.railIdle;
  $('progress').textContent = '';
  setNotice();
  paintFiles();
  paintPro();
}

/* -------------------------------- analysis ---------------------------------- */

function runAnalysis(): void {
  if (!diffFile && !headFile) {
    setNotice(ui.tool.needInput);
    return;
  }
  setNotice();
  const t0 = performance.now();
  $('progress').textContent = ui.tool.analyzing;
  try {
    let r: AnalysisResult;
    if (diffFile) {
      r = analyzeDiff(diffFile.text, { policy: activePolicy, baseline: baselineData, name: diffFile.name });
    } else {
      const hf = headFile as LoadedFile;
      const headParsed = parseLockfile(hf.text, { filename: hf.name });
      let baseParsed = null;
      if (baseFile) baseParsed = parseLockfile(baseFile.text, { filename: baseFile.name, type: headParsed.type });
      r = analyzeLockfiles({
        base: baseParsed,
        head: headParsed,
        policy: activePolicy,
        baseline: baselineData,
        sources: { base: baseFile?.name, head: hf.name },
      });
    }
    result = r;
    renderResult(r);
    const ms = Math.max(1, Math.round(performance.now() - t0));
    $('progress').textContent = ui.tool.done(ms);
  } catch (err) {
    result = null;
    $('resultSection').hidden = true;
    $('progress').textContent = '';
    $('railLabel').textContent = ui.tool.railIdle;
    setNotice(ui.tool.parseError((err as Error).message));
  }
}

function setRail(done: boolean): void {
  document.querySelectorAll('.step-item').forEach((node) => {
    const el = node as HTMLElement;
    const step = Number(el.dataset.step);
    if (done) {
      el.dataset.state = step === 3 ? 'current' : 'done';
      const state = el.querySelector('.step-state');
      if (state) state.textContent = step === 3 ? ui.tool.stepStateCurrent : ui.tool.stepStateDone;
    } else {
      el.dataset.state = step === 1 ? 'current' : 'todo';
      const state = el.querySelector('.step-state');
      if (state) state.textContent = step === 1 ? ui.tool.stepStateCurrent : ui.tool.stepStateTodo;
    }
  });
}

/* -------------------------------- rendering --------------------------------- */

function renderResult(r: AnalysisResult): void {
  const wasHidden = $('resultSection').hidden;
  $('resultSection').hidden = false;
  setRail(true);
  if (wasHidden) {
    const reduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    try {
      $('resultSection').scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
    } catch {
      /* older browsers */
    }
  }
  const totals = flagTotals(r.flags);
  const newTotal = totals.high + totals.medium + totals.low + totals.info;
  $('railLabel').textContent = ui.tool.railDone(newTotal, totals.high);

  // header meta + verdict
  $('resultTitle').textContent = ui.result.head;
  $('resultMeta').textContent = `${lockLabel(r)} · ${ui.result.modeLabels[r.mode] || r.mode} · ${lang === 'ko' ? '0바이트 업로드' : '0 bytes uploaded'}`;
  const banner = $('verdictBanner');
  let kind: 'ok' | 'warn' | 'fail' = 'ok';
  let text = '';
  if (r.mode === 'inventory') {
    if (totals.high || totals.medium || totals.low) {
      kind = totals.high ? 'warn' : 'ok';
      text = ui.result.verdict.invFindings(totals.high, totals.medium, totals.low);
    } else text = ui.result.verdict.okInventory;
  } else if (newTotal === 0) {
    text = ui.result.verdict.ok;
  } else {
    kind = totals.high ? 'fail' : 'warn';
    text = (totals.high ? ui.result.verdict.fail : ui.result.verdict.warn)(totals.high, totals.medium, totals.low);
  }
  banner.className = `verdict-banner is-${kind}`;
  banner.textContent = `${kind === 'ok' ? '✓' : '⚠'} ${text}`;

  // summary cards
  const s = r.summary;
  const cards: [string, string, string][] = [];
  if (s.mode === 'inventory') {
    cards.push([ui.result.kpi.packages, fmtNum(s.headCount), '']);
    cards.push([ui.result.kpi.added, String(r.flags.find((f) => f.rule === 'install-script')?.count || 0), lang === 'ko' ? '설치 스크립트' : 'install scripts']);
    cards.push([ui.result.kpi.updated, String(r.flags.find((f) => f.rule === 'license-change')?.count || 0), lang === 'ko' ? '라이선스 검토' : 'licence findings']);
    cards.push([ui.result.kpi.removed, fmtNum(s.unchanged), lang === 'ko' ? '패키지' : 'packages']);
  } else if (s.mode === 'diff-only') {
    cards.push([ui.result.kpi.packages, '—', lang === 'ko' ? '부분 분석' : 'partial']);
    cards.push([ui.result.kpi.added, String(s.added), '']);
    cards.push([ui.result.kpi.updated, String(s.updated), '']);
    cards.push([ui.result.kpi.removed, String(s.removed), '']);
    cards.push([ui.result.kpi.direct, '—', '']);
  } else {
    cards.push([ui.result.kpi.packages, `${fmtNum(s.baseCount)} → ${fmtNum(s.headCount)}`, `${s.net! >= 0 ? '+' : '−'}${Math.abs(s.net as number)}${s.addedPercent != null ? ` (${s.addedPercent >= 0 ? '+' : '−'}${Math.abs(s.addedPercent).toFixed(1)}%)` : ''}`]);
    cards.push([ui.result.kpi.added, String(s.added), `${lang === 'ko' ? '직접' : 'direct'} ${s.addedDirect} · ${lang === 'ko' ? '간접' : 'transitive'} ${s.addedTransitive}`]);
    cards.push([ui.result.kpi.updated, String(s.updated), s.updatedDirect ? `${lang === 'ko' ? '직접' : 'direct'} ${s.updatedDirect}` : '']);
    cards.push([ui.result.kpi.removed, String(s.removed), s.removedDirect ? `${lang === 'ko' ? '직접' : 'direct'} ${s.removedDirect}` : '']);
    cards.push([ui.result.kpi.direct, String(s.addedDirect), `/${s.added}`]);
  }
  cards.push([ui.result.kpi.unpacked, s.unpackedKnown && s.addedBytes != null ? fmtBytes(s.addedBytes) : '—', s.unpackedKnown ? '' : lang === 'ko' ? 'CLI --registry' : 'CLI --registry']);
  $('summaryGrid').innerHTML = cards
    .map(([k, v, sub]) => `<li class="summary-card"><span class="sc-label">${esc(k)}</span><b class="sc-num">${esc(v)}</b>${sub ? `<span class="sc-sub">${esc(sub)}</span>` : ''}</li>`)
    .join('');

  // observation line
  const label = lockLabel(r);
  if (s.mode === 'inventory') $('obsLine').textContent = ui.result.obs.inventory(label, fmtNum(s.headCount));
  else if (s.mode === 'diff-only') $('obsLine').textContent = ui.result.obs.diffOnly(label, s.added, s.updated, s.removed);
  else $('obsLine').textContent = ui.result.obs.diff(label, fmtNum(s.baseCount), fmtNum(s.headCount), s.added, s.addedDirect, s.updated, s.removed);

  const notes: string[] = [...r.warnings];
  $('obsNote').textContent = notes.join(' · ');

  // baseline banner
  const bb = $('baselineBanner');
  if (r.baseline) {
    bb.hidden = false;
    bb.textContent = r.baseline.matched > 0 ? ui.result.baselineMatched(r.baseline.matched, r.flags.reduce((n, f) => n + f.newCount, 0)) : ui.result.baselineZero;
  } else {
    bb.hidden = true;
    bb.textContent = '';
  }
  $('baselineMsg').textContent = r.baseline ? (r.baseline.matched > 0 ? ui.proTools.baselineLoaded(r.baseline.matched, r.flags.reduce((n, f) => n + f.newCount, 0)) : ui.result.baselineZero) : baselineData ? '' : ui.proTools.baselineNone;
  $('baselineMsg').className = 'key-msg is-info';
  $('baselineClear').hidden = !baselineData;

  renderFlags(r);
  renderFilterBar(r);
  renderTable(r);
  renderTree(r);
  paintPro();
}

function renderFlags(r: AnalysisResult): void {
  const box = $('flagList');
  const none = $('noFlags');
  if (!r.flags.length) {
    box.innerHTML = '';
    none.hidden = false;
    none.textContent = ui.result.noFlags;
    return;
  }
  none.hidden = true;
  box.innerHTML = r.flags
    .map((f) => {
      const sev: Severity = f.newCount > 0 ? f.newSeverity : f.severity;
      const items = f.items;
      const shown = items.slice(0, 12);
      const itemHtml =
        f.rule === 'size-surge'
          ? `<p class="flag-detail">${esc(flagDetail(f))}</p>`
          : `<ul class="flag-items">${shown
              .map((it) => {
                const ver = itemVersion(it);
                const ev = it.evidence && it.evidence.length ? it.evidence[0] : '';
                const evCore = ev.replace(/^(license|resolved):\s*/i, '');
                const showEv = !!ev && evCore.length > 0 && !it.detail.toLowerCase().includes(evCore.toLowerCase());
                return `<li class="flag-item${it.known ? ' is-known' : ''}">
                  <div class="fi-main"><code class="fi-name">${esc(it.name)}</code>${ver ? `<span class="fi-ver">@${esc(ver)}</span>` : ''}${it.direct ? `<span class="fi-tag">${lang === 'ko' ? '직접' : 'direct'}</span>` : ''}${it.known ? `<span class="fi-tag is-known">${esc(ui.result.known)}</span>` : ''}<span class="fi-level lv-${it.level}">${esc((ui.result.severity as any)[it.level] || it.level)}</span></div>
                  <div class="fi-detail">${esc(it.detail)}${showEv ? `<code class="fi-ev">${esc(ev)}</code>` : ''}</div>
                </li>`;
              })
              .join('')}</ul>${items.length > shown.length ? `<p class="flag-more">${esc(ui.result.itemsMore(items.length - shown.length))}</p>` : ''}`;
      return `<article class="flag-card sev-${sev}" data-rule="${esc(f.rule)}" data-severity="${esc(sev)}">
        <header class="flag-head">
          <span class="sev-badge sev-${sev}">${esc((ui.result.severity as any)[sev] || sev)}</span>
          <h4 class="flag-title">${esc(flagTitle(f, r))}</h4>
          <span class="flag-count">${f.count}</span>
        </header>
        <p class="flag-summary">${esc(flagSummary(f, r))}</p>
        ${itemHtml}
      </article>`;
    })
    .join('');
}

function flaggedSet(r: AnalysisResult): Map<string, string[]> {
  const map = new Map<string, string[]>();
  for (const f of r.flags) {
    if (f.rule === 'size-surge') continue;
    for (const it of f.items) {
      const key = `${it.name}@${it.version || it.to || it.from || ''}`;
      const arr = map.get(key) || [];
      arr.push(flagTitle(f, r));
      map.set(key, arr);
    }
  }
  return map;
}

function matchesFilter(c: PackageChange, r: AnalysisResult, flagged: Map<string, string[]>, f: typeof filter = filter): boolean {
  if (f === 'flagged') {
    const key = `${c.name}@${c.to || c.from || ''}`;
    return flagged.has(key);
  }
  if (f === 'added') return c.kind === 'added';
  if (f === 'updated') return c.kind === 'updated';
  if (f === 'removed') return c.kind === 'removed';
  if (f === 'direct') return !!c.direct;
  return true;
}

function filteredChanges(r: AnalysisResult): PackageChange[] {
  const flagged = flaggedSet(r);
  const q = search.trim().toLowerCase();
  return r.changes.filter((c) => matchesFilter(c, r, flagged) && (!q || c.name.toLowerCase().includes(q)));
}

function renderFilterBar(r: AnalysisResult): void {
  const bar = $('filterBar');
  const flagged = flaggedSet(r);
  const counts: Record<string, number> = {
    all: r.changes.length,
    flagged: r.changes.filter((c) => matchesFilter(c, r, flagged, 'flagged')).length,
    added: r.changes.filter((c) => c.kind === 'added').length,
    updated: r.changes.filter((c) => c.kind === 'updated').length,
    removed: r.changes.filter((c) => c.kind === 'removed').length,
    direct: r.changes.filter((c) => c.direct).length,
  };
  const labels: [string, string][] = [
    ['all', ui.result.filterAll],
    ['flagged', ui.result.filterFlagged],
    ['added', ui.result.filterAdded],
    ['updated', ui.result.filterUpdated],
    ['removed', ui.result.filterRemoved],
    ['direct', ui.result.filterDirect],
  ];
  bar.innerHTML = labels
    .map(([k, lab]) => `<button type="button" class="filter-btn${filter === k ? ' is-active' : ''}" data-filter="${k}" aria-pressed="${filter === k}"><span>${esc(lab)}</span><span class="f-count">${counts[k]}</span></button>`)
    .join('');
}

function renderTable(r: AnalysisResult): void {
  const flagged = flaggedSet(r);
  const list = filteredChanges(r);
  const shown = list.slice(0, 300);
  const t = ui.result.tableHead;
  const head = `<thead><tr><th>${esc(t.change)}</th><th>${esc(t.pkg)}</th><th>${esc(t.version)}</th><th>${esc(t.licence)}</th><th>${esc(t.direct)}</th></tr></thead>`;
  if (!shown.length) {
    $('changesTable').innerHTML = `${head}<tbody><tr><td colspan="5" class="table-empty">${esc(ui.result.tableEmpty)}</td></tr></tbody>`;
  } else {
    const rows = shown
      .map((c) => {
        const ver = c.kind === 'updated' ? `${c.from} → ${c.to}` : c.to || c.from || '';
        const lic = c.kind === 'updated' && c.licenseFrom !== c.licenseTo ? `${c.licenseFrom || '—'} → ${c.licenseTo || '—'}` : c.licenseTo || c.licenseFrom || '—';
        const key = `${c.name}@${c.to || c.from || ''}`;
        const tags = (flagged.get(key) || []).map((rule) => `<span class="risk-tag">${esc(rule)}</span>`).join('');
        return `<tr class="change-row kind-${c.kind}"><td><span class="kind-badge kind-${c.kind}">${esc(changeKindLabel(c.kind))}</span></td><td><code class="chg-name">${esc(c.name)}</code>${tags}</td><td class="chg-ver">${esc(ver)}</td><td class="chg-lic">${esc(lic)}</td><td>${c.direct ? '●' : ''}</td></tr>`;
      })
      .join('');
    $('changesTable').innerHTML = `${head}<tbody>${rows}</tbody>`;
  }
  $('tableNote').textContent = r.changes.length ? ui.result.tableNote(shown.length, list.length) : '';
}

function renderTree(r: AnalysisResult): void {
  const box = $('treeBox');
  const note = $('treeNote');
  box.innerHTML = '';
  if (r.mode === 'diff-only') {
    note.textContent = ui.result.treePartial;
    return;
  }
  if (!r.tree.length) {
    note.textContent = ui.result.treeEmpty;
    return;
  }
  note.textContent = ui.result.treeNote;

  const nodeHtml = (n: TreeNode): string => {
    const cls = n.added ? 'tree-node is-added' : 'tree-node is-existing';
    const tag = n.added ? '' : `<span class="tree-tag">${esc(ui.result.treeExisting)}</span>`;
    const kids = n.children.length ? `<ul class="tree-children">${n.children.map(nodeHtml).join('')}</ul>` : '';
    return `<li><div class="${cls}"><code>${esc(n.name)}</code><span class="tree-ver">@${esc(n.version)}</span>${n.optional ? `<span class="tree-tag">${lang === 'ko' ? '선택' : 'optional'}</span>` : ''}${tag}</div>${kids}</li>`;
  };
  let html = `<ul class="tree" aria-label="${esc(ui.result.treeHead)}">${r.tree.map(nodeHtml).join('')}</ul>`;
  if (r.treeCapped) html += `<p class="tree-note-inline">${esc(ui.result.treeCapped)}</p>`;

  // added packages not reachable from a new direct dependency
  const inTree = treeNames(r.tree);
  const orphans = r.changes.filter((c) => c.kind === 'added' && !inTree.has(`${c.name}@${c.to}`));
  if (orphans.length) {
    html += `<p class="tree-note-inline">${esc(ui.result.treeOrphans(orphans.length))}</p><div class="orphan-chips">${orphans
      .slice(0, 60)
      .map((c) => `<code class="orphan-chip">${esc(c.name)}@${esc(c.to || '')}</code>`)
      .join('')}${orphans.length > 60 ? `<span class="orphan-more">+${orphans.length - 60}</span>` : ''}</div>`;
  }
  box.innerHTML = html;
}

/* ------------------------------- Pro tools ---------------------------------- */

function openModal(reason: string): void {
  openUpgradeModal({
    ui,
    site: SITE,
    pro,
    reason,
    onUnlocked: () => {
      paintPro();
      syncPolicyEditor();
      if (result) runAnalysis();
    },
  });
}

function syncPolicyEditor(): void {
  const ta = $<HTMLTextAreaElement>('policyInput');
  if (!ta) return;
  if (policyIsDefault) ta.value = policyTemplate();
  else if (!policyEditorTouched) ta.value = JSON.stringify(activePolicy, null, 2);
}

function paintPro(): void {
  const active = !!pro.state.active;
  const badge = $('proBadge');
  if (badge) badge.dataset.on = active ? '1' : '0';
  $('policyLocked').hidden = active;
  $('policyEditor').hidden = !active;
  const status = $('proStatus');
  if (status) status.textContent = active ? ui.proTools.unlocked(pro.state.email) : '';
  const bBtn = $('baselineBtn');
  const rBtn = $('repBtn');
  if (!active) {
    bBtn.querySelector('.lock-tag')?.removeAttribute('hidden');
    rBtn.querySelector('.lock-tag')?.removeAttribute('hidden');
  } else {
    bBtn.querySelector('.lock-tag')?.remove();
    rBtn.querySelector('.lock-tag')?.remove();
  }
  syncPolicyEditor();
  $('baselineClear').hidden = !baselineData;
}

function applyPolicyFromEditor(): void {
  const ta = $<HTMLTextAreaElement>('policyInput');
  const msg = $('policyMsg');
  try {
    const raw = JSON.parse(ta.value);
    const policy = normalizePolicy(raw);
    activePolicy = policy;
    policyIsDefault = false;
    policyEditorTouched = true;
    msg.textContent = ui.proTools.policyApplied(policy.name || ui.proTools.policyDefault, policy.customRules.length);
    msg.className = 'key-msg is-ok';
    if (result) runAnalysis();
  } catch (e) {
    msg.textContent = ui.proTools.policyError((e as Error).message);
    msg.className = 'key-msg is-bad';
  }
}

function resetPolicy(): void {
  activePolicy = normalizePolicy(null);
  policyIsDefault = true;
  policyEditorTouched = false;
  const ta = $<HTMLTextAreaElement>('policyInput');
  ta.value = policyTemplate();
  const msg = $('policyMsg');
  msg.textContent = ui.proTools.policyApplied(ui.proTools.policyDefault, 0);
  msg.className = 'key-msg is-ok';
  if (result) runAnalysis();
}

async function handleBaselineFile(file: File | undefined): Promise<void> {
  const msg = $('baselineMsg');
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    if (!data || typeof data !== 'object' || !Array.isArray(data.flags)) throw new Error('bad');
    baselineData = data;
    if (result) runAnalysis();
    $('baselineClear').hidden = false;
  } catch {
    msg.textContent = ui.proTools.baselineError;
    msg.className = 'key-msg is-bad';
  }
}

function generateAuditReport(): void {
  const msg = $('repMsg');
  if (!pro.state.active) {
    openModal('report');
    return;
  }
  if (!result) {
    msg.textContent = ui.tool.needInput;
    msg.className = 'key-msg is-bad';
    return;
  }
  const html = renderHtmlReport(result, {
    lang,
    whitelabel: true,
    title: ($<HTMLInputElement>('repTitle').value || '').trim() || undefined,
    preparedFor: ($<HTMLInputElement>('repFor').value || '').trim() || undefined,
    preparedBy: ($<HTMLInputElement>('repBy').value || '').trim() || undefined,
    accent: $<HTMLInputElement>('repAccent').value || '#4F46E5',
    confidential: $<HTMLInputElement>('repConfidential').checked,
  });
  downloadBytes(`lockdiff-audit-report-${stamp()}.html`, html, 'text/html;charset=utf-8');
  msg.textContent = ui.proTools.reportMsg;
  msg.className = 'key-msg is-ok';
}

/* --------------------------------- downloads -------------------------------- */

async function copyMarkdown(): Promise<void> {
  if (!result) return;
  const md = renderMarkdown(result);
  lastCopied = md;
  try {
    await navigator.clipboard.writeText(md);
    toast(ui.result.dlCopyOk);
    return;
  } catch {
    /* fall through to the textarea fallback */
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = md;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    toast(ok ? ui.result.dlCopyOk : ui.result.dlCopyFail);
  } catch {
    toast(ui.result.dlCopyFail);
  }
}

/* ----------------------------------- boot ----------------------------------- */

function boot(): void {
  // dropzone + picker
  const drop = $('drop');
  const input = $<HTMLInputElement>('fileInput');
  drop.addEventListener('click', () => input.click());
  drop.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      input.click();
    }
  });
  input.addEventListener('change', () => {
    if (input.files) void handleFiles(input.files);
    input.value = '';
  });
  ['dragenter', 'dragover'].forEach((ev) =>
    drop.addEventListener(ev, (e) => {
      e.preventDefault();
      drop.classList.add('is-drag');
    })
  );
  ['dragleave', 'dragend'].forEach((ev) =>
    drop.addEventListener(ev, (e) => {
      e.preventDefault();
      drop.classList.remove('is-drag');
    })
  );
  drop.addEventListener('drop', (e) => {
    e.preventDefault();
    drop.classList.remove('is-drag');
    const dt = (e as DragEvent).dataTransfer;
    if (dt && dt.files && dt.files.length) void handleFiles(dt.files);
  });
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', (e) => e.preventDefault());

  $('fileList').addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest('[data-remove]') as HTMLElement | null;
    if (btn) removeRole(btn.dataset.remove as string);
  });
  $('swapBtn').addEventListener('click', () => {
    const tmp = baseFile;
    baseFile = headFile;
    headFile = tmp;
    paintFiles();
    if (headFile) runAnalysis();
  });

  $('sampleBtn').addEventListener('click', loadSample);
  $('sampleBtn2').addEventListener('click', loadSample);
  $('runBtn').addEventListener('click', () => runAnalysis());
  $('clearBtn').addEventListener('click', clearAll);

  $('pasteBtn').addEventListener('click', () => {
    const baseText = $<HTMLTextAreaElement>('pasteBase').value;
    const headText = $<HTMLTextAreaElement>('pasteHead').value;
    const diffText = $<HTMLTextAreaElement>('pasteDiff').value;
    setNotice();
    if (looksLikeDiff(diffText)) {
      diffFile = { name: 'pasted.diff', text: diffText };
      baseFile = null;
      headFile = null;
    } else if (baseText.trim() || headText.trim()) {
      diffFile = null;
      if (baseText.trim() && headText.trim()) {
        baseFile = { name: 'pasted-base.lock', text: baseText };
        headFile = { name: 'pasted-head.lock', text: headText };
      } else if (headText.trim()) {
        baseFile = null;
        headFile = { name: 'pasted-head.lock', text: headText };
      } else {
        baseFile = null;
        headFile = { name: 'pasted-base.lock', text: baseText };
      }
    } else {
      setNotice(ui.tool.needInput);
      return;
    }
    paintFiles();
    runAnalysis();
  });

  // filters + search
  $('filterBar').addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest('[data-filter]') as HTMLElement | null;
    if (!btn || !result) return;
    filter = btn.dataset.filter as typeof filter;
    renderFilterBar(result);
    renderTable(result);
  });
  $('changeSearch').addEventListener('input', () => {
    search = $<HTMLInputElement>('changeSearch').value || '';
    if (result) renderTable(result);
  });

  // downloads
  const needResult = () => {
    if (!result) {
      setNotice(ui.tool.needInput);
      return false;
    }
    return true;
  };
  $('dlMarkdown').addEventListener('click', () => {
    if (needResult()) downloadBytes(`lockdiff-report-${stamp()}.md`, renderMarkdown(result as AnalysisResult), 'text/markdown;charset=utf-8');
  });
  $('dlJson').addEventListener('click', () => {
    if (needResult()) downloadBytes(`lockdiff-report-${stamp()}.json`, renderJson(result as AnalysisResult), 'application/json;charset=utf-8');
  });
  $('dlHtml').addEventListener('click', () => {
    if (needResult()) downloadBytes(`lockdiff-report-${stamp()}.html`, renderHtmlReport(result as AnalysisResult, { lang }), 'text/html;charset=utf-8');
  });
  $('dlCopy').addEventListener('click', () => void copyMarkdown());

  // Pro tools
  $('policyLocked').addEventListener('click', (e) => {
    const t = e.target as HTMLElement;
    if (t.closest('#policyTemplate')) {
      downloadBytes('lockdiff-policy-template.json', policyTemplate() + '\n', 'application/json;charset=utf-8');
      return;
    }
    openModal('policy');
  });
  $('policyApply').addEventListener('click', applyPolicyFromEditor);
  $('policyReset').addEventListener('click', resetPolicy);
  $('policyTemplate2').addEventListener('click', () => downloadBytes('lockdiff-policy-template.json', policyTemplate() + '\n', 'application/json;charset=utf-8'));
  $('policyInput').addEventListener('input', () => {
    policyEditorTouched = true;
  });

  $('baselineBtn').addEventListener('click', () => {
    if (!pro.state.active) {
      openModal('baseline');
      return;
    }
    $<HTMLInputElement>('baselineInput').click();
  });
  $<HTMLInputElement>('baselineInput').addEventListener('change', () => {
    const inp = $<HTMLInputElement>('baselineInput');
    const f = inp.files && inp.files[0];
    void handleBaselineFile(f);
    inp.value = '';
  });
  $('baselineClear').addEventListener('click', () => {
    baselineData = null;
    $('baselineClear').hidden = true;
    $('baselineMsg').textContent = ui.proTools.baselineNone;
    $('baselineMsg').className = 'key-msg is-info';
    if (result) runAnalysis();
  });
  $('repBtn').addEventListener('click', generateAuditReport);

  initShortcuts({
    onSample: loadSample,
    onRun: () => {
      if (diffFile || headFile) runAnalysis();
    },
    onDownload: () => {
      if (result) downloadBytes(`lockdiff-report-${stamp()}.md`, renderMarkdown(result), 'text/markdown;charset=utf-8');
    },
    onHelp: () =>
      toast(lang === 'ko' ? 'S 샘플 · Ctrl/⌘+Enter 분석 · D Markdown 내려받기 · Esc 닫기' : 'S sample · Ctrl/⌘+Enter analyze · D download Markdown · Esc close'),
  });

  paintFiles();
  paintPro();
  pro.refresh().then(() => {
    paintPro();
  });

  (window as any).__lockdiff = {
    loadSample,
    runAnalysis,
    clearAll,
    getResult: () => result,
    getState: () => ({
      base: baseFile?.name || null,
      head: headFile?.name || null,
      diff: diffFile?.name || null,
      pro: pro.state,
      policy: activePolicy.name,
      baseline: !!baselineData,
      filter,
      lastCopied,
    }),
  };
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
else boot();
