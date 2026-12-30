"""Live production checks for https://lockdiff.vercel.app (Playwright + urllib).

Run: LD_LIBRARY_PATH=... LOCKDIFF_CHROME=... python3 tests/live_check.py

Covers every route (HTTP 200 + sitemap), the API fail-closed answers, the one-click sample on EN and KO,
the six flag cards, downloads, the locked Pro modal + wrong-key answer on production, the Pro page,
404, mobile 360/390/412 overflow (0), console/page errors (0), failed requests (0), external requests (0),
and saves the first-screen screenshot to /workspace/browser/lockdiff-01-home-2026-12-30.png.
"""
import json
import os
import re
import sys
import urllib.error
import urllib.request
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
BASE = os.environ.get('BASE_URL', 'https://lockdiff.vercel.app').rstrip('/')
CHROME = os.environ.get('LOCKDIFF_CHROME') or None
OUT = ROOT / 'test-out' / 'live'
OUT.mkdir(parents=True, exist_ok=True)
SHOT = Path('/workspace/browser/lockdiff-01-home-2026-12-30.png')

ROUTES = ['/', '/ko', '/pro', '/ko/pro', '/privacy', '/ko/privacy', '/guides', '/ko/guides',
          '/guides/read-package-lock-diff', '/guides/catch-install-scripts-in-prs', '/ko/guides/lockfile-diff-5-flags']

results = []
console_errors = []
page_errors = []
failed_requests = []
bad_responses = []
external_requests = []


def check(cond, name):
    ok = bool(cond)
    results.append((ok, name))
    if not ok:
        print('  FAIL:', name)
    return ok


def http(url, method='GET', data=None, headers=None):
    req = urllib.request.Request(url, method=method, data=data, headers=headers or {})
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            return r.status, dict(r.headers), r.read()
    except urllib.error.HTTPError as e:
        return e.code, dict(e.headers), e.read()


class Guard:
    def __init__(self, page, label):
        self.label = label
        page.on('console', self._console)
        page.on('pageerror', lambda e: page_errors.append(f'{label} pageerror: {e}'))
        page.on('requestfailed', lambda r: failed_requests.append(f'{label} {r.method} {r.url}'))
        page.on('request', self._request)
        page.on('response', self._response)

    def _console(self, msg):
        if msg.type == 'error':
            if re.search(r'Failed to load resource: the server responded with a status of (422|404)', msg.text):
                return  # intentional wrong-key 422 / 404 page check
            console_errors.append(f'{self.label} console: {msg.text}')

    def _request(self, req):
        url = req.url
        if url.startswith(BASE) or url.startswith('data:') or url.startswith('blob:'):
            return
        external_requests.append(f'{self.label} {req.method} {url}')

    def _response(self, res):
        if res.status >= 400:
            if '/api/verify-license' in res.url and res.status in (422, 403):
                return
            if '/no-such-page' in res.url and res.status == 404:
                return
            bad_responses.append(f'{self.label} {res.status} {res.url}')


def overflow(page):
    return page.evaluate('document.documentElement.scrollWidth - document.documentElement.clientWidth')


def main():
    print('## HTTP checks')
    for r in ROUTES:
        status, headers, body = http(BASE + r)
        check(status == 200, f'GET {r} → 200')
        if r == '/':
            h = {k.lower(): v for k, v in headers.items()}
            check(h.get('x-content-type-options') == 'nosniff', 'home X-Content-Type-Options nosniff')
            check(h.get('x-frame-options') == 'SAMEORIGIN', 'home X-Frame-Options SAMEORIGIN')
            check('strict-origin' in (h.get('referrer-policy') or ''), 'home Referrer-Policy')
    sitemap = http(BASE + '/sitemap.xml')[2].decode('utf-8')
    locs = re.findall(r'<loc>([^<]+)</loc>', sitemap)
    check(len(locs) == len(ROUTES), f'sitemap lists {len(ROUTES)} urls (got {len(locs)})')
    for loc in locs:
        check(http(loc)[0] == 200, f'sitemap url 200: {loc.replace(BASE, "")}')
    check(http(BASE + '/robots.txt')[0] == 200 and 'Sitemap: https://lockdiff.vercel.app/sitemap.xml' in http(BASE + '/robots.txt')[2].decode(), 'robots.txt')
    check(http(BASE + '/favicon.ico')[0] == 200, 'favicon.ico 200')
    check(http(BASE + '/favicon.svg')[0] == 200, 'favicon.svg 200')
    st, hd, og = http(BASE + '/og.png')
    check(st == 200 and len(og) > 20000, 'og.png 200')
    st2, hd2, ogen = http(BASE + '/og-en.png')
    check(st2 == 200 and len(ogen) > 20000, 'og-en.png 200')
    st, hd, _ = http(BASE + '/no-such-page')
    check(st == 404, 'unknown path → 404')

    # API fail-closed on production (no Gumroad product configured yet)
    st, hd, body = http(BASE + '/api/verify-license')
    j = json.loads(body)
    check(st == 200 and j.get('ok') is True and j.get('pro') is False and j.get('configured') is False, f'GET /api/verify-license fail-closed: {j}')
    check({k.lower(): v for k, v in hd.items()}.get('cache-control') == 'no-store', 'API Cache-Control no-store')
    st, hd, body = http(BASE + '/api/verify-license', 'POST', json.dumps({'key': 'INVALID-TEST-KEY-CHECK'}).encode(), {'Content-Type': 'application/json', 'Accept-Language': 'en'})
    j2 = json.loads(body)
    check(st == 422 and j2.get('error') == 'not_configured' and j2.get('pro') is False and 'set-cookie' not in {k.lower() for k in hd}, f'POST wrong key → 422 not_configured, no cookie: {j2}')
    st, hd, body = http(BASE + '/api/verify-license', 'POST', json.dumps({'key': ''}).encode(), {'Content-Type': 'application/json'})
    check(st == 400 and json.loads(body).get('error') == 'empty', 'POST empty key → 400 empty')

    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=CHROME, headless=True, args=['--no-sandbox'])

        print('## Desktop EN')
        ctx = browser.new_context(viewport={'width': 1280, 'height': 900}, accept_downloads=True)
        page = ctx.new_page()
        Guard(page, 'live-en')
        page.goto(BASE + '/', wait_until='networkidle')
        check(page.title().startswith('LockDiff — read a package-lock.json'), 'EN title')
        check(page.locator('#heroProof').get_attribute('data-proof-flags') == '6', 'hero proof flags = 6')
        check(overflow(page) == 0, 'EN home desktop overflow 0')
        SHOT.parent.mkdir(parents=True, exist_ok=True)
        page.screenshot(path=str(SHOT))
        check(SHOT.exists() and SHOT.stat().st_size > 30000, f'first-screen screenshot saved: {SHOT}')
        page.screenshot(path=str(OUT / 'live-en-01-home.png'))

        page.click('#sampleBtn')
        page.wait_for_selector('#resultSection:not([hidden])', timeout=15000)
        page.wait_for_timeout(300)
        v = page.inner_text('#verdictBanner')
        check('3 high · 2 medium · 1 low risk flags' in v, 'EN verdict 3 high / 2 medium / 1 low')
        check(page.locator('.flag-card').count() == 6, 'EN six flag cards')
        card_text = page.inner_text('#flagList')
        for token in ['@northwind/pdf-worker', 'MIT → GPL-3.0-only', 'AGPL-3.0-only', 'registry.example-mirror.dev', 'git source', 'node-gyp', 'request-lite']:
            check(token in card_text, f'EN flag evidence: {token}')
        check(page.locator('#treeBox .tree > li').count() == 5, 'EN tree has 5 roots')
        check(page.locator('#filterBar .f-count').all_inner_texts()[:5] == ['58', '16', '44', '7', '7'], 'EN filter counts')
        page.screenshot(path=str(OUT / 'live-en-02-result.png'))
        page.evaluate("document.getElementById('resultSection').scrollIntoView({block:'start'})")
        page.wait_for_timeout(200)
        page.screenshot(path=str(OUT / 'live-en-03-result-top.png'))

        # downloads from production
        with page.expect_download(timeout=15000) as info:
            page.click('#dlMarkdown')
        md_p = OUT / 'live-download.md'
        info.value.save_as(str(md_p))
        md = md_p.read_text(encoding='utf-8')
        check(md.startswith('## 🔒 LockDiff — lockfile change report') and 'MIT → GPL-3.0-only' in md, 'live Markdown download')
        with page.expect_download(timeout=15000) as info:
            page.click('#dlJson')
        js_p = OUT / 'live-download.json'
        info.value.save_as(str(js_p))
        jd = json.loads(js_p.read_text(encoding='utf-8'))
        check(jd['tool'] == 'lockdiff' and jd['summary']['added'] == 44 and len(jd['flags']) == 6, 'live JSON download')
        with page.expect_download(timeout=15000) as info:
            page.click('#dlHtml')
        html_p = OUT / 'live-download.html'
        info.value.save_as(str(html_p))
        html = html_p.read_text(encoding='utf-8')
        check('@media print' in html and '<script' not in html and 'qs' in html, 'live HTML download')

        # locked Pro tool → modal → wrong key on production (fail-closed not_configured)
        page.locator('#unlockPolicyBtn').scroll_into_view_if_needed()
        check(page.locator('#policyEditor').is_hidden(), 'policy editor locked on production')
        page.click('#unlockPolicyBtn')
        page.wait_for_selector('[data-pro-modal]')
        check('$9' in page.inner_text('[data-pro-modal]'), 'live Pro modal shows $9')
        page.fill('#proKeyInput', 'INVALID-TEST-KEY-CHECK')
        page.click('#proKeyGo')
        page.wait_for_timeout(800)
        msg = page.inner_text('#proKeyMsg')
        check(page.locator('#proKeyMsg.is-bad').is_visible() and ('not accepted' in msg or 'not available' in msg), f'live wrong key rejected: {msg[:80]}')
        check(page.evaluate('window.__lockdiff.getState().pro.active') is False, 'still free after rejected key')
        page.screenshot(path=str(OUT / 'live-en-04-pro-modal.png'))
        page.click('[data-pro-modal] [data-close]')
        ctx.close()

        print('## Desktop KO')
        kctx = browser.new_context(viewport={'width': 1280, 'height': 900})
        kp = kctx.new_page()
        Guard(kp, 'live-ko')
        kp.goto(BASE + '/ko', wait_until='networkidle')
        check('lockfile diff' in kp.inner_text('h1'), 'KO hero')
        kp.click('#sampleBtn')
        kp.wait_for_selector('#resultSection:not([hidden])', timeout=15000)
        kp.wait_for_timeout(250)
        check('HIGH 3 · MEDIUM 2 · LOW 1 위험 플래그' in kp.inner_text('#verdictBanner'), 'KO verdict')
        check('설치 스크립트' in kp.locator('.flag-card[data-rule="install-script"] .flag-title').inner_text(), 'KO flag title')
        check(overflow(kp) == 0, 'KO result desktop overflow 0')
        kp.screenshot(path=str(OUT / 'live-ko-01-result.png'))
        kp.locator('.pro-tools').scroll_into_view_if_needed()
        kp.screenshot(path=str(OUT / 'live-ko-02-pro-tools.png'))
        kctx.close()

        print('## Pro page (fresh context)')
        pctx = browser.new_context(viewport={'width': 1280, 'height': 900})
        pp = pctx.new_page()
        Guard(pp, 'live-pro')
        pp.goto(BASE + '/pro', wait_until='networkidle')
        check('https://hongsam0.gumroad.com/l/lockdiff-pro' in pp.content(), 'pro page has the Gumroad buy link')
        check(pp.locator('#proKey').is_visible() and pp.locator('#proGo').is_visible(), 'pro page activation form')
        pp.fill('#proKey', 'WRONG-LIVE-KEY')
        pp.click('#proGo')
        pp.wait_for_timeout(700)
        check(pp.locator('#proMsg.is-bad').is_visible(), 'pro page wrong key rejected live')
        pp.screenshot(path=str(OUT / 'live-pro-page.png'))
        pp.goto(BASE + '/privacy', wait_until='networkidle')
        check('No analytics, no tracking' in pp.inner_text('body'), 'privacy page copy live')
        pp.goto(BASE + '/ko/guides/lockfile-diff-5-flags', wait_until='networkidle')
        check(pp.locator('article h2').count() >= 4, 'KO guide renders sections')
        pp.screenshot(path=str(OUT / 'live-ko-guide.png'))
        resp = pp.goto(BASE + '/no-such-page', wait_until='networkidle')
        check(resp.status == 404 and 'Page not found' in pp.inner_text('body'), 'live 404 page')
        pctx.close()

        print('## Mobile 360 / 390 / 412')
        for w in (360, 390, 412):
            mctx = browser.new_context(viewport={'width': w, 'height': 820}, is_mobile=True, has_touch=True)
            mp = mctx.new_page()
            Guard(mp, f'live-m{w}')
            mp.goto(BASE + '/', wait_until='networkidle')
            check(overflow(mp) == 0, f'{w} live home overflow 0')
            if w == 390:
                mp.screenshot(path=str(OUT / 'live-m390-home.png'))
            mp.click('#sampleBtn')
            mp.wait_for_selector('#resultSection:not([hidden])', timeout=15000)
            mp.wait_for_timeout(300)
            check(overflow(mp) == 0, f'{w} live result overflow 0')
            wide = mp.evaluate('''() => {
              const vw = document.documentElement.clientWidth; const out = [];
              document.querySelectorAll('body *').forEach(el => {
                const r = el.getBoundingClientRect();
                if (r.width > 0 && r.right > vw + 1 && !el.closest('.table-wrap') && !el.closest('.compare-wrap')) {
                  if (getComputedStyle(el).position === 'fixed') return;
                  out.push(el.tagName + '.' + (el.className || '').toString().slice(0, 40) + ' right=' + Math.round(r.right));
                }
              });
              return out.slice(0, 5);
            }''')
            check(len(wide) == 0, f'{w} live no clipped elements outside scroll containers ({wide[:2]})')
            if w == 390:
                mp.evaluate("document.getElementById('resultSection').scrollIntoView({block:'start'})")
                mp.wait_for_timeout(200)
                mp.screenshot(path=str(OUT / 'live-m390-result.png'))
                mp.locator('#unlockPolicyBtn').scroll_into_view_if_needed()
                mp.click('#unlockPolicyBtn')
                mp.wait_for_selector('[data-pro-modal]')
                check(overflow(mp) == 0, '390 live modal overflow 0')
                mp.screenshot(path=str(OUT / 'live-m390-modal.png'))
                mp.click('[data-pro-modal] [data-close]')
            mp.goto(BASE + '/ko', wait_until='networkidle')
            mp.click('#sampleBtn')
            mp.wait_for_selector('#resultSection:not([hidden])', timeout=15000)
            mp.wait_for_timeout(250)
            check(overflow(mp) == 0, f'{w} live ko result overflow 0')
            mctx.close()

        browser.close()

    print('\n' + '=' * 60)
    passed = sum(1 for ok, _ in results if ok)
    failed = [n for ok, n in results if not ok]
    print(f'checks: {passed}/{len(results)} passed')
    print('console_errors:', len(console_errors))
    print('page_errors:', len(page_errors))
    print('failed_requests:', len(failed_requests))
    print('bad_responses:', len(bad_responses))
    print('external_requests:', len(external_requests))
    for label, items in [('console_errors', console_errors), ('page_errors', page_errors), ('failed_requests', failed_requests), ('bad_responses', bad_responses), ('external_requests', external_requests)]:
        for it in items[:10]:
            print(f'  {label}: {it}')
    if failed:
        print('FAILED CHECKS:')
        for f in failed:
            print('  -', f)
    ok = passed == len(results) and not console_errors and not page_errors and not failed_requests and not bad_responses and not external_requests
    sys.exit(0 if ok else 1)


if __name__ == '__main__':
    main()
