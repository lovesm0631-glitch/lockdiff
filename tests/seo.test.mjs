// Static SEO / content checks over the built dist/ (no browser):
// pages, canonical/hreflang, sitemap, robots, 404, security vercel.json, no external assets, OG/favicon.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const DIST = path.join(ROOT, 'dist');
const DOMAIN = 'https://lockdiff.vercel.app';

const read = (p) => fs.readFileSync(path.join(DIST, p), 'utf8');
const exists = (p) => fs.existsSync(path.join(DIST, p));

const ROUTES = [
  '/',
  '/ko',
  '/pro',
  '/ko/pro',
  '/privacy',
  '/ko/privacy',
  '/guides',
  '/ko/guides',
  '/guides/read-package-lock-diff',
  '/guides/catch-install-scripts-in-prs',
  '/ko/guides/lockfile-diff-5-flags',
];

test('every route is built with a canonical URL, hreflang alternates and one h1-ish hero', () => {
  for (const r of ROUTES) {
    const file = r === '/' ? 'index.html' : path.join(r.slice(1), 'index.html');
    assert.equal(exists(file), true, `${r} built`);
    const html = read(file);
    assert.match(html, /^<!doctype html>/);
    assert.match(html, new RegExp(`<link rel="canonical" href="${DOMAIN}${r.replace(/\/$/, '') || '/'}">`));
    assert.match(html, /hreflang="en"/);
    assert.match(html, /hreflang="ko"/);
    assert.match(html, /hreflang="x-default"/);
    assert.match(html, /<meta name="description" content="[^"]{40,}">/);
    assert.match(html, /<meta property="og:image" content="https:\/\/lockdiff\.vercel\.app\/og(-en)?\.png">/);
    assert.match(html, /<meta name="twitter:card" content="summary_large_image">/);
    assert.match(html, /<html lang="(en|ko)">/);
    assert.equal(/<meta name="robots" content="noindex">/.test(html), false, `${r} is indexable`);
  }
});

test('the two app pages carry the tool markup, JSON-LD and both languages', () => {
  const en = read('index.html');
  const ko = read('ko/index.html');
  for (const id of ['drop', 'fileInput', 'sampleBtn', 'runBtn', 'clearBtn', 'resultSection', 'flagList', 'changesTable', 'treeBox', 'dlMarkdown', 'dlJson', 'dlHtml', 'policyInput', 'baselineInput', 'repBtn']) {
    assert.match(en, new RegExp(`id="${id}"`), `EN has #${id}`);
    assert.match(ko, new RegExp(`id="${id}"`), `KO has #${id}`);
  }
  assert.match(en, /"@type":"SoftwareApplication"/);
  assert.match(en, /"@type":"FAQPage"/);
  assert.match(ko, /"@type":"FAQPage"/);
  assert.match(en, /npx --yes github:lovesm0631-glitch\/lockdiff/); // appears in guides/FAQ copy? we check README instead if absent
});

test('app pages never present an unpublished bare npm name as the install command', () => {
  for (const file of ['index.html', 'ko/index.html', 'pro/index.html', 'ko/pro/index.html']) {
    const html = read(file);
    assert.equal(/npm (i|install) (-g )?lockdiff\b/.test(html), false, `${file} does not tell people to npm install lockdiff`);
    assert.equal(/npx lockdiff\b/.test(html), false, `${file} has no bare npx lockdiff command`);
  }
});

test('no external scripts, styles, fonts or images are referenced (privacy: 0 third-party requests)', () => {
  for (const r of ROUTES) {
    const file = r === '/' ? 'index.html' : path.join(r.slice(1), 'index.html');
    const html = read(file);
    assert.equal(/<(script|img|iframe)[^>]+src=["']https?:/.test(html), false, `${r} has no external script/img/iframe`);
    assert.equal(/<link[^>]+rel=["'](stylesheet|preload|icon|modulepreload)["'][^>]+href=["']https?:/.test(html), false, `${r} has no external stylesheet/icon`);
    assert.equal(/url\(\s*['"]?https?:/.test(html), false, `${r} has no remote CSS url`);
    assert.equal(/<script[^>]+src="\/_vercel\/insights/.test(html), false, `${r} has no analytics script`);
  }
  const home = read('index.html');
  assert.match(home, /<script type="module" src="\/assets\/app\.js\?v=[0-9a-f]{10}"><\/script>/);
  assert.match(home, /<link rel="stylesheet" href="\/assets\/styles\.css\?v=[0-9a-f]{10}">/);
  assert.equal(exists('assets/app.js'), true);
  assert.equal(exists('assets/pro.js'), true);
  assert.equal(exists('assets/styles.css'), true);
});

test('sitemap lists every route and robots points to it', () => {
  const sitemap = read('sitemap.xml');
  const locs = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  for (const r of ROUTES) assert.ok(locs.includes(DOMAIN + r), `${r} in sitemap`);
  assert.equal(locs.length, ROUTES.length);
  assert.match(read('robots.txt'), /Sitemap: https:\/\/lockdiff\.vercel\.app\/sitemap\.xml/);
});

test('404 page, favicon, OG images and the fail-closed API function ship in dist', () => {
  const nf = read('404.html');
  assert.match(nf, /<meta name="robots" content="noindex">/);
  assert.match(nf, /Page not found/);
  for (const f of ['favicon.ico', 'favicon.svg', 'og.png', 'og-en.png', 'api/verify-license.js']) {
    assert.equal(exists(f), true, `${f} exists`);
  }
  const api = read('api/verify-license.js');
  assert.match(api, /ld_pro/);
  assert.match(api, /not_configured/);
  assert.match(api, /GUMROAD_PRODUCT_ID/);
  assert.match(api, /PRO_COOKIE_SECRET/);
  // no hard-coded product id or secret in the function
  assert.equal(/GUMROAD_PRODUCT_ID\s*=\s*['"][^'"]+['"]/.test(api), false);
  const icoSize = fs.statSync(path.join(DIST, 'favicon.ico')).size;
  assert.ok(icoSize > 500);
  const ogSize = fs.statSync(path.join(DIST, 'og.png')).size;
  assert.ok(ogSize > 20000);
});

test('vercel.json carries clean URLs, cache headers, security headers and no-store for the API', () => {
  const vj = JSON.parse(read('vercel.json'));
  assert.equal(vj.cleanUrls, true);
  assert.equal(vj.trailingSlash, false);
  const flat = vj.headers.flatMap((h) => (h.headers || []).map((x) => `${h.source} ${x.key} ${x.value}`));
  assert.ok(flat.some((s) => s.includes('/assets/(.*) Cache-Control public, max-age=31536000, immutable')));
  assert.ok(flat.some((s) => s.includes('/api/(.*) Cache-Control no-store')));
  assert.ok(flat.some((s) => s.includes('X-Content-Type-Options nosniff')));
  assert.ok(flat.some((s) => s.includes('Referrer-Policy strict-origin-when-cross-origin')));
  assert.ok(flat.some((s) => s.includes('X-Frame-Options SAMEORIGIN')));
  assert.ok(flat.some((s) => s.includes('Permissions-Policy camera=(), microphone=(), geolocation=()')));
});

test('Pro page lists the three Pro features and links the Gumroad product URL', () => {
  const pro = read('pro/index.html');
  const kpro = read('ko/pro/index.html');
  for (const html of [pro, kpro]) {
    assert.match(html, /https:\/\/hongsam0\.gumroad\.com\/l\/lockdiff-pro/);
    assert.match(html, /id="proKey"/);
    assert.match(html, /id="proGo"/);
    assert.match(html, /src="\/assets\/pro\.js\?v=[0-9a-f]{10}"/);
  }
  assert.match(pro, /Policy Pack/);
  assert.match(pro, /Baseline compare/);
  assert.match(pro, /White-label audit report/);
  assert.match(kpro, /베이스라인 비교/);
  assert.match(kpro, /화이트라벨 감사 리포트/);
});

test('privacy pages say no upload, no analytics, and describe the single Pro cookie', () => {
  const en = read('privacy/index.html');
  const ko = read('ko/privacy/index.html');
  assert.match(en, /No analytics, no tracking/);
  assert.match(en, /http-only/);
  assert.match(ko, /분석·추적 없음/);
  assert.match(ko, /http-only/);
});

test('the built app bundle and CSS exist, are non-trivial and contain no source maps or remote hosts', () => {
  const js = read('assets/app.js');
  const pro = read('assets/pro.js');
  const css = read('assets/styles.css');
  assert.ok(js.length > 100000);
  assert.ok(pro.length > 5000);
  assert.ok(css.length > 30000);
  assert.equal(/sourceMappingURL/.test(js), false);
  assert.match(js, /hasInstallScript/);
  assert.match(css, /--brand: #4f46e5/);
});
