// LockDiff — static build:
//   lib/ (npm core + CLI) → sample assertion → dist/ assets, pages, sitemap, robots, vercel.json, API function.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import {
  esc,
  themeBoot,
  themeScript,
  footerHtml,
  writeRoutes,
  writeSitemap,
  writeRobots,
  writeVercel,
  hashFiles,
  buildCss,
  copyIfExists,
  TOKENS_CSS,
  BASE_CSS,
  proPageBody,
  privacyPageBody,
  guideBody,
  ICON,
} from '../_shared/redesign-v2/kit.mjs';
import { buildLib } from './scripts/build-lib.mjs';
import { SITE, UI, GUIDES, SAMPLE, PRICE_LINE, RULES_TABLE, guidePath } from './src/content.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.join(ROOT, 'src');
const DIST = path.join(ROOT, 'dist');
const DOMAIN = SITE.domain;
const THEME_KEY = 'ld_theme';

const LOCK_SVG =
  '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="10.5" width="14" height="10" rx="2.2"/><path d="M8.5 10.5V7.8a3.5 3.5 0 0 1 7 0v2.7"/><circle cx="12" cy="15.5" r="1.3"/></svg>';

/* ------------------------------ lib + sample run --------------------------- */

async function buildAndSample() {
  await buildLib();
  const core = await import(pathToFileURL(path.join(ROOT, 'lib/core/index.js')).href + `?t=${Date.now()}`);
  const { SAMPLE_BASE, SAMPLE_HEAD } = await import(pathToFileURL(path.join(SRC, 'web/sample.ts')).href).catch(() => ({}));
  // sample.ts is TypeScript with plain string exports — read it without a TS loader
  const sampleText = fs.readFileSync(path.join(SRC, 'web/sample.ts'), 'utf8');
  const pick = (name) => {
    const m = sampleText.match(new RegExp(`export const ${name} = (".*");\\n`));
    if (!m) throw new Error(`sample.ts is missing ${name}`);
    return JSON.parse(m[1]);
  };
  const baseText = pick('SAMPLE_BASE');
  const headText = pick('SAMPLE_HEAD');
  const base = core.parseLockfile(baseText, { filename: 'package-lock.json' });
  const head = core.parseLockfile(headText, { filename: 'package-lock.json' });
  const result = core.analyzeLockfiles({ base, head, sources: { base: SAMPLE.baseName, head: SAMPLE.headName } });
  assertSample(core, result);
  return { core, result };
}

function assertSample(core, r) {
  const e = SAMPLE.expect;
  const t = core.flagTotals(r.flags);
  const got = {
    baseCount: r.summary.baseCount,
    headCount: r.summary.headCount,
    added: r.summary.added,
    removed: r.summary.removed,
    updated: r.summary.updated,
    addedDirect: r.summary.addedDirect,
    flags: r.flags.length,
    high: t.high,
    medium: t.medium,
    low: t.low,
    treeRoots: r.tree.length,
  };
  for (const k of Object.keys(e)) {
    if (got[k] !== e[k]) throw new Error(`sample expectation drift: ${k} got ${got[k]}, want ${e[k]}`);
  }
  // the built-in sample must exercise all five rules + deprecated
  const rules = r.flags.map((f) => f.rule).sort().join(',');
  const want = ['deprecated', 'install-script', 'license-change', 'native-build', 'registry-change', 'size-surge'].join(',');
  if (rules !== want) throw new Error(`sample flags drifted: ${rules}`);
}

/* ------------------------------ page chrome -------------------------------- */

function headerHtml({ lang, links, active, otherHref, otherLabel }) {
  const ko = lang === 'ko';
  const item = (l) =>
    `<a href="${l.href}" class="nav-link${active === l.key ? ' is-active' : ''}"${active === l.key ? ' aria-current="page"' : ''}>${esc(l.label)}</a>`;
  return `<header class="site-header">
  <div class="wrap header-inner">
    <a class="brand" href="${ko ? '/ko' : '/'}"><span class="brand-mark" aria-hidden="true">${LOCK_SVG}</span><span class="brand-text">${esc(SITE.brand)}</span></a>
    <nav class="main-nav" id="siteNav" aria-label="${ko ? '주 메뉴' : 'Main'}">
      ${links.map(item).join('\n      ')}
    </nav>
    <div class="header-actions">
      <button type="button" class="nav-toggle" data-nav-toggle aria-expanded="false" aria-controls="siteNav" aria-label="${ko ? '메뉴' : 'Menu'}">☰</button>
      <button type="button" class="icon-btn theme-toggle" data-theme-toggle aria-label="${ko ? '다크 모드로 전환' : 'Switch to dark mode'}" aria-pressed="false">
        <svg data-theme-icon="dark" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5Z"/></svg>
        <svg data-theme-icon="light" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M19.1 4.9l-1.4 1.4M6.3 17.7l-1.4 1.4"/></svg>
      </button>
      <a class="pro-badge" id="proBadge" data-on="0" href="${ko ? '/ko/pro' : '/pro'}">Pro</a>
      <a class="lang-switch" href="${otherHref}" hreflang="${ko ? 'en' : 'ko'}">${esc(otherLabel)}</a>
    </div>
  </div>
</header>`;
}

function pageHtml({ lang, title, desc, urlPath, enPath, koPath, ogImage, cssHref, body, extraLd = [], noIndex = false, active = 'app', scripts = [] }) {
  const ko = lang === 'ko';
  const ui = UI[lang];
  const canonical = DOMAIN + urlPath;
  const alternates = `<link rel="alternate" hreflang="en" href="${DOMAIN}${enPath}">
  <link rel="alternate" hreflang="ko" href="${DOMAIN}${koPath}">
  <link rel="alternate" hreflang="x-default" href="${DOMAIN}${enPath}">`;
  const ld = extraLd.map((o) => `<script type="application/ld+json">${JSON.stringify(o)}</script>`).join('\n  ');
  const nav = [
    { key: 'app', href: ko ? '/ko' : '/', label: ui.nav.app },
    { key: 'guides', href: ko ? '/ko/guides' : '/guides', label: ui.guidesHead },
    { key: 'pro', href: ko ? '/ko/pro' : '/pro', label: ui.nav.pro },
    { key: 'privacy', href: ko ? '/ko/privacy' : '/privacy', label: ui.nav.privacy },
    { key: 'github', href: SITE.githubUrl, label: 'GitHub' },
  ];
  const footerLinks = [
    { href: ko ? '/ko' : '/', label: ui.nav.app },
    { href: ko ? '/ko/guides' : '/guides', label: ui.guidesHead },
    { href: ko ? '/ko/pro' : '/pro', label: ui.nav.pro },
    { href: ko ? '/ko/privacy' : '/privacy', label: ui.nav.privacy },
    { href: SITE.githubUrl, label: 'GitHub' },
  ];
  const otherHref = ko ? enPath : koPath;
  return `<!doctype html>
<html lang="${lang}">
<head>
  ${themeBoot(THEME_KEY)}
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${esc(title)}</title>
  <meta name="description" content="${esc(desc)}">
  <link rel="canonical" href="${canonical}">
  ${alternates}
  ${noIndex ? '<meta name="robots" content="noindex">' : ''}
  <meta property="og:type" content="website">
  <meta property="og:site_name" content="${esc(SITE.brand)}">
  <meta property="og:title" content="${esc(title)}">
  <meta property="og:description" content="${esc(desc)}">
  <meta property="og:url" content="${canonical}">
  <meta property="og:image" content="${DOMAIN}${ogImage || '/og.png'}">
  <meta property="og:image:width" content="1200">
  <meta property="og:image:height" content="630">
  <meta property="og:locale" content="${ko ? 'ko_KR' : 'en_US'}">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="theme-color" content="#F5F6F8" media="(prefers-color-scheme: light)">
  <meta name="theme-color" content="#141414" media="(prefers-color-scheme: dark)">
  <meta name="color-scheme" content="light dark">
  <link rel="icon" href="/favicon.ico" sizes="48x48">
  <link rel="icon" href="/favicon.svg" type="image/svg+xml">
  <link rel="stylesheet" href="${cssHref}">
  <script>(function(){document.addEventListener('click',function(e){var t=e.target&&e.target.closest?e.target.closest('[data-nav-toggle]'):null;if(!t)return;var n=document.getElementById('siteNav');if(!n)return;var open=n.classList.toggle('is-open');t.setAttribute('aria-expanded',String(open));t.setAttribute('aria-label',open?(document.documentElement.lang==='ko'?'메뉴 닫기':'Close menu'):(document.documentElement.lang==='ko'?'메뉴':'Open menu'));});document.addEventListener('keydown',function(e){if(e.key!=='Escape')return;var n=document.getElementById('siteNav');if(n&&n.classList.contains('is-open')){n.classList.remove('is-open');var b=document.querySelector('[data-nav-toggle]');if(b){b.setAttribute('aria-expanded','false');b.setAttribute('aria-label',document.documentElement.lang==='ko'?'메뉴':'Open menu');b.focus();}}});})();</script>
  ${ld}
</head>
<body data-lang="${lang}">
<a class="skip-link" href="#main">${ko ? '본문으로 건너뛰기' : 'Skip to content'}</a>
${headerHtml({ lang, links: nav, active, otherHref, otherLabel: ui.otherLabel })}
<main id="main">
${body}
</main>
${footerHtml({ lang, brand: SITE.brand, note: ui.footer.note, madeIn: ui.footer.madeIn, links: footerLinks, email: SITE.email })}
${scripts.map((s) => `<script type="module" src="${s}"></script>`).join('\n')}
${themeScript(THEME_KEY)}
</body>
</html>`;
}

/* ---------------------------------- app page -------------------------------- */

function appBody(lang, sample) {
  const ko = lang === 'ko';
  const ui = UI[lang];
  const h = ui.hero;
  const tl = ui.tool;
  const rl = ui.result;
  const url = ko ? '/ko' : '/';
  const title = ko
    ? 'LockDiff — lockfile diff를 사람 말로: 설치 스크립트·라이선스·네이티브·출처 변경'
    : 'LockDiff — read a package-lock.json / pnpm / yarn lockfile diff in plain words';
  const desc = ko
    ? 'package-lock.json·pnpm-lock.yaml·yarn.lock 두 파일이나 git diff를 끌어다 놓으면 새 패키지, 설치 스크립트, 라이선스 변경, 네이티브 빌드, 용량 급증, 레지스트리 변경을 근거와 함께 찾아줍니다. 100% 브라우저 로컬, 업로드 0바이트.'
    : 'Drop base and head package-lock.json / pnpm-lock.yaml / yarn.lock (or a git diff) and get new packages, install scripts, licence changes, native builds, size jumps and registry switches with evidence. 100% local.';
  const totals = sample.flags.reduce((a, f) => a, {}) || {};
  const tCounts = { high: 0, medium: 0, low: 0, info: 0 };
  for (const f of sample.flags) tCounts[f.newSeverity]++;
  const fBy = (rule) => sample.flags.find((f) => f.rule === rule)?.count || 0;
  const kpiVals = [String(tCounts.high), String(fBy('install-script')), String(fBy('license-change')), String(fBy('registry-change'))];
  const e = SAMPLE.expect;

  const ld = [
    {
      '@context': 'https://schema.org',
      '@type': 'SoftwareApplication',
      name: SITE.brand,
      applicationCategory: 'DeveloperApplication',
      operatingSystem: 'Any',
      url: DOMAIN + url,
      description: desc,
      offers: [
        { '@type': 'Offer', price: '0', priceCurrency: 'USD', name: 'Free' },
        { '@type': 'Offer', price: '9', priceCurrency: 'USD', name: 'Pro — one-time' },
      ],
      inLanguage: lang,
      keywords: ko
        ? 'lockfile diff, package-lock.json 차이, pnpm-lock.yaml, yarn.lock, 설치 스크립트 탐지, 라이선스 변경, 공급망 보안, GitHub Action'
        : 'lockfile diff, package-lock.json diff, pnpm-lock.yaml, yarn.lock, install script detection, license change, supply chain, github action',
    },
    {
      '@context': 'https://schema.org',
      '@type': 'FAQPage',
      mainEntity: ui.faq.items.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })),
    },
  ];

  const rules = RULES_TABLE[lang];
  const body = `
  <section class="hero-x" id="hero">
    <div class="wrap">
      <div class="hero-grid">
        <div class="hero-copy">
          <p class="kicker-pill">${esc(h.kicker)}</p>
          <h1>${esc(h.h1)}</h1>
          <p class="hero-lead">${esc(h.lead)}</p>
          <div class="hero-cta">
            <button class="btn btn-primary btn-lg" id="sampleBtn" type="button">${esc(h.primary)}</button>
            <button class="btn btn-secondary btn-lg" id="pickBtn" type="button">${esc(h.secondary)}</button>
            <kbd class="kbd" aria-label="S">S</kbd>
          </div>
          <p class="trust-badge"><span class="ico" aria-hidden="true">●</span> ${esc(h.trust)}</p>
          <div class="position-note" id="positionNote">
            <span class="pn-ico" aria-hidden="true">◎</span>
            <span><b>${esc(h.positionLabel)}</b>${esc(h.position)}</span>
          </div>
          <p class="hero-price"><b>${esc(PRICE_LINE[lang])}</b></p>
        </div>
        <div class="hero-side">
          <aside class="hero-proof" id="heroProof" data-proof-high="${tCounts.high}" data-proof-medium="${tCounts.medium}" data-proof-low="${tCounts.low}" data-proof-flags="${sample.flags.length}" data-proof-added="${e.added}" data-proof-base="${e.baseCount}" data-proof-head="${e.headCount}" data-proof-direct="${e.addedDirect}" aria-label="${esc(h.proofHead)}">
            <div class="proof-head">
              <span class="proof-title">${esc(h.proofHead)}</span>
              <span class="badge badge-ok">${esc(h.proofBadge)}</span>
            </div>
            <div class="proof-big"><span class="pct">${esc(h.proofBig)}</span><span class="kb">${esc(h.proofSub)}</span></div>
            <ul class="proof-kpis">
              ${h.proofKpis.map(([n, lab], i) => `<li><b>${esc(kpiVals[i] ?? n)}</b><span>${esc(lab)}</span></li>`).join('\n              ')}
            </ul>
            <div class="proof-foot">${esc(SAMPLE.aha[lang])}</div>
          </aside>
        </div>
      </div>
    </div>
  </section>

  <section class="tool-section" id="app" aria-label="${esc(ko ? 'LockDiff 분석기' : 'LockDiff analyzer')}">
    <div class="step-rail">
      <div class="wrap step-rail-inner">
        <ol class="step-list">
          <li class="step-item" data-step="1" data-state="current"><span class="step-num" aria-hidden="true">1</span><span class="step-name">${esc(tl.step1)}</span><span class="step-state">${esc(tl.stepStateCurrent)}</span></li>
          <li class="step-line" aria-hidden="true"></li>
          <li class="step-item" data-step="2" data-state="todo"><span class="step-num" aria-hidden="true">2</span><span class="step-name">${esc(tl.step2)}</span><span class="step-state">${esc(tl.stepStateTodo)}</span></li>
          <li class="step-line" aria-hidden="true"></li>
          <li class="step-item" data-step="3" data-state="todo"><span class="step-num" aria-hidden="true">3</span><span class="step-name">${esc(tl.step3)}</span><span class="step-state">${esc(tl.stepStateTodo)}</span></li>
        </ol>
        <div class="rail-progress"><span id="railLabel">${esc(tl.railIdle)}</span></div>
      </div>
    </div>

    <div class="wrap app-body">
      <p class="sr-only" id="liveStatus" role="status" aria-live="polite"></p>
      <p class="notice" id="notice" role="alert" hidden></p>

      <div class="tool-grid">
        <div class="tool-pane" id="inputPane">
          <div class="pane-head"><h2 class="pane-title">${esc(tl.step1)}</h2></div>
          <p class="pane-sub">${esc(tl.dropNote)}</p>
          <div class="dropzone" id="drop" role="button" tabindex="0" aria-label="${esc(tl.dropTitle)}">
            <span class="dropzone-title">${esc(tl.dropTitle)}</span>
            <span class="dropzone-hint"><u>${esc(tl.dropHint)}</u></span>
          </div>
          <input type="file" id="fileInput" accept=".json,.yaml,.yml,.lock,.diff,.patch,.txt,application/json,text/plain" multiple hidden>

          <div class="files-head-row">
            <p class="files-head">${esc(tl.filesHead)}</p>
            <button class="btn btn-subtle btn-sm" id="swapBtn" type="button" hidden>${esc(tl.swapBtn)}</button>
          </div>
          <p class="file-empty" id="fileEmpty">${esc(tl.filesEmpty)}</p>
          <ul class="file-list" id="fileList" aria-label="${esc(tl.filesHead)}"></ul>

          <details class="paste-box" id="pasteBox">
            <summary>${esc(tl.pasteSummary)}</summary>
            <div class="paste-grid">
              <div class="paste-field"><label for="pasteBase">${esc(tl.pasteBaseLabel)}</label><textarea id="pasteBase" class="paste-area" spellcheck="false" placeholder="${esc(tl.pastePhBase)}"></textarea></div>
              <div class="paste-field"><label for="pasteHead">${esc(tl.pasteHeadLabel)}</label><textarea id="pasteHead" class="paste-area" spellcheck="false" placeholder="${esc(tl.pastePhHead)}"></textarea></div>
            </div>
            <div class="paste-field" style="margin-top:10px"><label for="pasteDiff">${esc(tl.pasteDiffLabel)}</label><textarea id="pasteDiff" class="paste-area" spellcheck="false" placeholder="${esc(tl.pastePhDiff)}"></textarea></div>
            <div class="paste-actions"><button class="btn btn-secondary btn-sm" id="pasteBtn" type="button">${esc(tl.pasteBtn)}</button></div>
          </details>

          <div class="run-actions">
            <button class="btn btn-primary" id="runBtn" type="button">${esc(tl.runBtn)}</button>
            <button class="btn btn-secondary" id="sampleBtn2" type="button">${esc(tl.sampleBtn)}</button>
            <button class="btn btn-subtle" id="clearBtn" type="button">${esc(tl.clearBtn)}</button>
          </div>
          <p class="run-hint" id="runHint">${esc(tl.runHint)}</p>
          <p class="live-line" id="progress" role="status" aria-live="polite"></p>
        </div>

        <aside class="explain-pane" aria-label="${esc(ko ? '탐지 규칙' : 'Detected rules')}">
          <p class="files-head">${esc(ko ? 'lockfile에서 읽는 것' : 'Read from the lockfile')}</p>
          <ul class="explain-list">
            ${rules.map(([t, k, d]) => `<li class="explain-item"><b>${esc(t)}</b><span>${esc(k)}</span><p>${esc(d)}</p></li>`).join('\n            ')}
          </ul>
        </aside>
      </div>
    </div>
  </section>

  <section class="result-section" id="resultSection" hidden aria-label="${esc(rl.head)}">
    <div class="wrap">
      <div class="result-card" id="resultCard">
        <div class="result-head">
          <h2 id="resultTitle">${esc(rl.head)}</h2>
          <span class="result-meta" id="resultMeta"></span>
        </div>
        <div class="verdict-banner is-ok" id="verdictBanner"></div>
        <ul class="summary-grid" id="summaryGrid" aria-label="${esc(rl.head)}"></ul>
        <p class="obs-line" id="obsLine"></p>
        <p class="obs-note" id="obsNote"></p>
        <p class="baseline-banner" id="baselineBanner" hidden></p>

        <h3 class="res-h3">${esc(rl.flagsHead)}</h3>
        <div class="flag-list" id="flagList"></div>
        <p class="no-flags" id="noFlags" hidden></p>

        <div class="result-toolbar">
          <div class="filter-bar" id="filterBar" role="group" aria-label="${esc(rl.filterAll)}"></div>
          <input id="changeSearch" class="search-input" type="search" placeholder="${esc(rl.searchPh)}" aria-label="${esc(rl.searchPh)}">
        </div>
        <div class="table-wrap">
          <table class="changes-table" id="changesTable"></table>
        </div>
        <p class="table-note" id="tableNote"></p>

        <h3 class="res-h3">${esc(rl.treeHead)}</h3>
        <p class="tree-note" id="treeNote"></p>
        <div class="tree" id="treeBox"></div>

        <div class="btn-row download-row" id="downloadRow" aria-label="${esc(rl.downloadHead)}">
          <button class="btn btn-secondary" id="dlMarkdown" type="button">${esc(rl.dlMarkdown)}</button>
          <button class="btn btn-secondary" id="dlJson" type="button">${esc(rl.dlJson)}</button>
          <button class="btn btn-secondary" id="dlHtml" type="button">${esc(rl.dlHtml)}</button>
          <button class="btn btn-subtle" id="dlCopy" type="button">${esc(rl.dlCopy)}</button>
        </div>

        <p class="pro-status" id="proStatus"></p>
        <div class="pro-tools">
          <div class="pro-box" id="policyBox">
            <div class="pro-box-head"><h3>${esc(ui.proTools.policyTitle)}</h3><span class="lock-tag">Pro</span></div>
            <p>${esc(ui.proTools.policyHint)}</p>
            <div id="policyLocked">
              <p>${esc(ui.proTools.policyLocked)}</p>
              <button class="btn btn-secondary btn-sm" id="unlockPolicyBtn" type="button">${esc(ui.proTools.unlockBtn)}</button>
              <button class="btn btn-subtle btn-sm" id="policyTemplate" type="button">${esc(ui.proTools.policyTemplate)}</button>
            </div>
            <div id="policyEditor" hidden>
              <label class="sr-only" for="policyInput">${esc(ui.proTools.policyEditorLabel)}</label>
              <textarea id="policyInput" class="policy-input" spellcheck="false" aria-label="${esc(ui.proTools.policyEditorLabel)}"></textarea>
              <div class="run-actions">
                <button class="btn btn-primary btn-sm" id="policyApply" type="button">${esc(ui.proTools.policyApply)}</button>
                <button class="btn btn-secondary btn-sm" id="policyReset" type="button">${esc(ui.proTools.policyReset)}</button>
                <button class="btn btn-subtle btn-sm" id="policyTemplate2" type="button">${esc(ui.proTools.policyTemplate)}</button>
              </div>
              <p class="key-msg" id="policyMsg" role="status" aria-live="polite"></p>
            </div>
          </div>

          <div class="pro-box" id="baselineBox">
            <div class="pro-box-head"><h3>${esc(ui.proTools.baselineTitle)}</h3><span class="lock-tag">Pro</span></div>
            <p>${esc(ui.proTools.baselineHint)}</p>
            <input type="file" id="baselineInput" accept=".json,application/json" hidden>
            <button class="btn btn-secondary btn-sm" id="baselineBtn" type="button">${esc(ui.proTools.baselineBtn)} <span class="lock-tag">Pro</span></button>
            <button class="btn btn-subtle btn-sm" id="baselineClear" type="button" hidden>${esc(ui.proTools.baselineClear)}</button>
            <p class="key-msg is-info" id="baselineMsg" role="status" aria-live="polite">${esc(ui.proTools.baselineNone)}</p>
          </div>

          <div class="pro-box" id="reportBox">
            <div class="pro-box-head"><h3>${esc(ui.proTools.reportTitle)}</h3><span class="lock-tag">Pro</span></div>
            <p>${esc(ui.proTools.reportHint)}</p>
            <div class="report-fields">
              <label>${esc(ui.proTools.reportName)}<input id="repTitle" type="text" autocomplete="off" placeholder="${esc(ko ? '예: 4분기 의존성 감사' : 'e.g. Q4 dependency audit')}"></label>
              <label>${esc(ui.proTools.reportFor)}<input id="repFor" type="text" autocomplete="off" placeholder="${esc(ko ? '예: 노스윈드랩스' : 'e.g. Northwind Labs')}"></label>
              <label>${esc(ui.proTools.reportBy)}<input id="repBy" type="text" autocomplete="off" placeholder="${esc(ko ? '예: 홍삼민 보안' : 'e.g. Sangmin Security')}"></label>
              <label>${esc(ui.proTools.reportAccent)}<input id="repAccent" type="color" value="#4F46E5"></label>
              <label class="chk"><input type="checkbox" id="repConfidential"> ${esc(ui.proTools.reportConfidential)}</label>
            </div>
            <button class="btn btn-primary btn-sm" id="repBtn" type="button">${esc(ui.proTools.reportBtn)} <span class="lock-tag">Pro</span></button>
            <p class="key-msg" id="repMsg" role="status" aria-live="polite"></p>
          </div>
        </div>

        <p class="disclaimer" id="disclaimer">${esc(ui.disclaimer)}</p>
        <div class="result-foot"><span>${esc(SITE.brand)} · ${ko ? '0바이트 업로드' : '0 bytes uploaded'}</span><span>${esc(ko ? '100% 로컬 분석' : '100% local analysis')}</span></div>
      </div>
    </div>
  </section>

  <section class="wrap block">
    <div class="pro-band">
      <div>
        <h2>${esc(ko ? '내 규칙·내 베이스라인·고객용 감사 리포트가 필요할 때' : 'Need your own rules, a baseline and a client-ready report?')}</h2>
        <p>${esc(ko ? '한 번 $9 — 구독도 계정도 없어요.' : 'One-time $9 — no subscription, no account.')}</p>
        <p class="price"><b>${esc(PRICE_LINE[lang])}</b></p>
      </div>
      <a class="btn btn-primary btn-lg" href="${ko ? '/ko/pro' : '/pro'}">${esc(ko ? 'Pro 구성 보기' : 'See what Pro adds')}</a>
    </div>
  </section>

  <section class="block" id="how">
    <div class="wrap">
      <h2>${esc(ui.how.head)}</h2>
      <p class="section-sub">${esc(ui.how.sub)}</p>
      <div class="cards">
        ${ui.how.cards.map(([ct, cx], i) => `<div class="card"><div class="num">${i + 1}</div><h3>${esc(ct)}</h3><p>${esc(cx)}</p></div>`).join('\n        ')}
      </div>
    </div>
  </section>

  <section class="block" id="compare">
    <div class="wrap">
      <h2>${esc(ui.compare.head)}</h2>
      <p class="section-sub">${esc(ui.compare.sub)}</p>
      <div class="compare-wrap">
        <table class="compare-table">
          <thead><tr>${ui.compare.tableHead.map((c) => `<th scope="col">${esc(c)}</th>`).join('')}</tr></thead>
          <tbody>${ui.compare.rows.map((row) => `<tr>${row.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody>
        </table>
      </div>
      <h2 style="margin-top:26px">${esc(ui.compare.limitsHead)}</h2>
      <ul class="lim-list">${ui.compare.limits.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>
    </div>
  </section>

  <section class="block" id="faq">
    <div class="wrap">
      <h2>${esc(ui.faq.head)}</h2>
      <div class="faq">
        ${ui.faq.items.map(([q, a]) => `<details><summary>${esc(q)}</summary><p>${esc(a)}</p></details>`).join('\n        ')}
      </div>
    </div>
  </section>`;

  return { title, desc, ld, body, url };
}

function guidesIndexBody(lang) {
  const ko = lang === 'ko';
  const ui = UI[lang];
  const list = GUIDES.filter((g) => g.lang === lang);
  return `<section class="prose wrap">
    <h1>${esc(ui.guidesHead)}</h1>
    <p class="lead">${esc(ui.guidesSub)}</p>
    <ul class="guide-list">
      ${list.map((g) => `<li><a href="${guidePath(g)}">${esc(g.title)}</a><br><span class="hint">${esc(g.desc)}</span></li>`).join('\n      ')}
    </ul>
  </section>`;
}

/* ----------------------------------- build ---------------------------------- */

async function main() {
  const { result: sample } = await buildAndSample();

  fs.rmSync(DIST, { recursive: true, force: true });
  fs.mkdirSync(path.join(DIST, 'assets'), { recursive: true });
  fs.mkdirSync(path.join(DIST, 'api'), { recursive: true });

  const v = hashFiles([
    path.join(SRC, 'web/main.ts'),
    path.join(SRC, 'web/pro-page.ts'),
    path.join(SRC, 'web/sample.ts'),
    path.join(SRC, 'web/styles.css'),
    path.join(SRC, 'content.mjs'),
    path.join(SRC, 'core/index.ts'),
    path.join(SRC, 'core/analyze.ts'),
    path.join(SRC, 'core/diffparse.ts'),
    path.join(SRC, 'core/policy.ts'),
    path.join(SRC, 'core/report.ts'),
  ]);
  const APP_V = `/assets/app.js?v=${v}`;
  const PRO_V = `/assets/pro.js?v=${v}`;
  const cssV = `/assets/styles.css?v=${v}`;

  await build({
    entryPoints: {
      app: path.join(SRC, 'web/main.ts'),
      pro: path.join(SRC, 'web/pro-page.ts'),
    },
    bundle: true,
    format: 'esm',
    splitting: false,
    minify: true,
    target: ['es2020'],
    outdir: path.join(DIST, 'assets'),
    entryNames: '[name]',
    logLevel: 'warning',
    legalComments: 'none',
  });

  buildCss({ tokensCss: TOKENS_CSS, baseCss: BASE_CSS, appCss: path.join(SRC, 'web/styles.css'), out: path.join(DIST, 'assets/styles.css') });

  // /api/verify-license — Vercel Node function (CommonJS), fail-closed.
  fs.writeFileSync(path.join(DIST, 'api/verify-license.js'), fs.readFileSync(path.join(SRC, 'api/verify-license.cjs'), 'utf8'));

  copyIfExists(path.join(SRC, 'favicon.svg'), path.join(DIST, 'favicon.svg'));
  copyIfExists(path.join(SRC, 'favicon.ico'), path.join(DIST, 'favicon.ico'));
  copyIfExists(path.join(SRC, 'og.png'), path.join(DIST, 'og.png'));
  copyIfExists(path.join(SRC, 'og-en.png'), path.join(DIST, 'og-en.png'));
  const ogImage = (lang) => (lang === 'ko' ? '/og.png' : '/og-en.png');

  const routes = [];
  const add = (p, html) => routes.push({ path: p, html });

  for (const lang of ['en', 'ko']) {
    const ko = lang === 'ko';
    const a = appBody(lang, sample);
    add(
      a.url,
      pageHtml({
        lang,
        title: a.title,
        desc: a.desc,
        urlPath: a.url,
        enPath: '/',
        koPath: '/ko',
        ogImage: ogImage(lang),
        cssHref: cssV,
        body: a.body,
        extraLd: a.ld,
        active: 'app',
        scripts: [APP_V],
      })
    );
    add(
      ko ? '/ko/pro' : '/pro',
      pageHtml({
        lang,
        title: `${UI[lang].pro.title} — ${SITE.brand}`,
        desc: UI[lang].pro.metaDesc || UI[lang].pro.lead,
        urlPath: ko ? '/ko/pro' : '/pro',
        enPath: '/pro',
        koPath: '/ko/pro',
        ogImage: ogImage(lang),
        cssHref: cssV,
        body: proPageBody({ lang, ui: UI[lang], site: SITE, extra: `<p class="hint pro-note">${esc(PRICE_LINE[lang])}</p>` }),
        extraLd: [
          {
            '@context': 'https://schema.org',
            '@type': 'Product',
            name: `${SITE.brand} Pro`,
            description: UI[lang].pro.lead,
            brand: { '@type': 'Brand', name: SITE.brand },
            offers: { '@type': 'Offer', price: '9', priceCurrency: 'USD', availability: 'https://schema.org/InStock', url: SITE.gumroadUrl },
          },
        ],
        active: 'pro',
        scripts: [PRO_V],
      })
    );
    add(
      ko ? '/ko/privacy' : '/privacy',
      pageHtml({
        lang,
        title: UI[lang].privacy.title,
        desc: UI[lang].privacy.lead,
        urlPath: ko ? '/ko/privacy' : '/privacy',
        enPath: '/privacy',
        koPath: '/ko/privacy',
        ogImage: ogImage(lang),
        cssHref: cssV,
        body: privacyPageBody({ lang, ui: UI[lang] }),
        active: 'privacy',
      })
    );
    add(
      ko ? '/ko/guides' : '/guides',
      pageHtml({
        lang,
        title: ko ? 'LockDiff 가이드 — lockfile diff 읽기와 공급망 변경 잡기' : 'LockDiff Guides — read lockfile diffs and catch supply-chain changes',
        desc: ko
          ? 'lockfile diff를 사람 말로 읽는 법, 설치 스크립트·라이선스 변경을 PR에서 잡는 GitHub Actions 워크플로, 위험 플래그 5가지 실전 가이드.'
          : 'Practical guides: read a package-lock.json diff, catch install scripts and licence changes in pull requests with GitHub Actions, and the five signals worth stopping for.',
        urlPath: ko ? '/ko/guides' : '/guides',
        enPath: '/guides',
        koPath: '/ko/guides',
        ogImage: ogImage(lang),
        cssHref: cssV,
        body: guidesIndexBody(lang),
        active: 'guides',
      })
    );
  }
  for (const g of GUIDES) {
    add(
      guidePath(g),
      pageHtml({
        lang: g.lang,
        title: g.title,
        desc: g.desc,
        urlPath: guidePath(g),
        enPath: `/guides/${g.slug}`,
        koPath: `/ko/guides/${g.slug}`,
        ogImage: ogImage(g.lang),
        cssHref: cssV,
        body: guideBody({ lang: g.lang, guide: g, ui: UI[g.lang], site: SITE }),
        extraLd: [
          {
            '@context': 'https://schema.org',
            '@type': 'Article',
            headline: g.title,
            description: g.desc,
            datePublished: g.updated,
            dateModified: g.updated,
            inLanguage: g.lang,
            author: { '@type': 'Organization', name: SITE.brand },
            mainEntityOfPage: DOMAIN + guidePath(g),
          },
        ],
        active: 'guides',
      })
    );
  }

  const nf = UI.en;
  fs.writeFileSync(
    path.join(DIST, '404.html'),
    pageHtml({
      lang: 'en',
      title: `${nf.notFoundTitle} — ${SITE.brand}`,
      desc: nf.notFoundBody,
      urlPath: '/404',
      enPath: '/404',
      koPath: '/404',
      cssHref: cssV,
      noIndex: true,
      body: `<section class="prose wrap"><h1>${esc(nf.notFoundTitle)}</h1><p class="lead">${esc(nf.notFoundBody)}</p><p><a class="btn btn-primary" href="/">${esc(nf.guideCta)}</a></p></section>`,
    })
  );

  writeRoutes(DIST, routes);
  writeSitemap({ dist: DIST, domain: DOMAIN, routes: routes.map((r) => ({ path: r.path })) });
  writeRobots({ dist: DIST, domain: DOMAIN });
  writeVercel(DIST);

  // Extra security headers for the deployed site (no third-party scripts or resources are used).
  const vj = JSON.parse(fs.readFileSync(path.join(DIST, 'vercel.json'), 'utf8'));
  vj.headers = vj.headers || [];
  vj.headers.push({
    source: '/(.*)',
    headers: [
      { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
      { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
      { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
    ],
  });
  fs.writeFileSync(path.join(DIST, 'vercel.json'), JSON.stringify(vj, null, 2) + '\n');

  console.log(
    `built ${routes.length} pages (${GUIDES.length} guides) → dist/ · sample: ${sample.summary.baseCount} → ${sample.summary.headCount} packages · ${sample.flags.length} flags (${sample.gate.counts.high} high)`
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
