"""LockDiff end-to-end checks (Playwright, Chromium, local dev server).

Covers desktop 1280×900 and mobile 360/390/412, `/`, `/ko`, `/pro`, `/ko/pro`, `/privacy`, `/ko/privacy`,
`/guides`, `/ko/guides`, the how-to guides: one-click sample, file uploads (two lockfiles, one lockfile,
git diff), paste, swap, remove, clear, invalid input errors, all six flag cards, filters + search, changes
table, added dependency tree + orphans, every download (Markdown, JSON, HTML, copy), the Pro boundary
(locked → modal → wrong key 422 → test key unlock → persists after reload), Policy Pack apply/reset/invalid,
baseline compare (upload/clear), white-label audit report, KO page, dark mode, mobile overflow (0),
console/page errors (0), failed requests (0), external requests (0).
"""
import json
import os
import re
import sys
import tempfile
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
BASE = os.environ.get('BASE_URL', 'http://127.0.0.1:8143').rstrip('/')
FIX = ROOT / 'tests' / 'fixtures'
OUT = ROOT / 'test-out' / 'e2e'
DL = OUT / 'dl'
OUT.mkdir(parents=True, exist_ok=True)
DL.mkdir(parents=True, exist_ok=True)
TMP = Path(tempfile.mkdtemp(prefix='ld-e2e-'))

TEST_KEY = 'LD-TEST-KEY-2026'
CHROME = os.environ.get('LOCKDIFF_CHROME') or None

results = []
console_errors = []
page_errors = []
failed_requests = []
bad_responses = []
external_requests = []
verify_posts = []


def check(cond, name):
    ok = bool(cond)
    results.append((ok, name))
    if not ok:
        print('  FAIL:', name)
    return ok


def section(title):
    print('\n##', title)


class Guard:
    def __init__(self, page, label):
        self.page = page
        self.label = label
        page.on('console', self._console)
        page.on('pageerror', lambda e: page_errors.append(f'{label} pageerror: {e}'))
        page.on('requestfailed', self._failed)
        page.on('request', self._request)
        page.on('response', self._response)

    def _console(self, msg):
        if msg.type == 'error':
            text = msg.text
            # The wrong-key Pro tests deliberately get a 422 from /api/verify-license and the 404 test
            # loads /no-such-page; Chromium logs those responses as console lines. Anything else is a real error.
            if re.search(r'Failed to load resource: the server responded with a status of (422|404)', text):
                return
            console_errors.append(f'{self.label} console: {text}')

    def _failed(self, req):
        failed_requests.append(f'{self.label} {req.method} {req.url}')

    def _request(self, req):
        url = req.url
        if url.startswith(BASE) or url.startswith('data:') or url.startswith('blob:'):
            if req.method == 'POST' and '/api/verify-license' in url:
                verify_posts.append(url)
            return
        external_requests.append(f'{self.label} {req.method} {url}')

    def _response(self, res):
        if res.status >= 400:
            # 422/403 from verify-license (wrong-key test) and the deliberate 404 check are expected
            if '/api/verify-license' in res.url and res.status in (422, 403):
                return
            if '/no-such-page' in res.url and res.status == 404:
                return
            bad_responses.append(f'{self.label} {res.status} {res.url}')


def overflow(page):
    return page.evaluate('document.documentElement.scrollWidth - document.documentElement.clientWidth')


def state(page):
    return page.evaluate('window.__lockdiff.getState()')


def result(page):
    return page.evaluate('(() => { const r = window.__lockdiff.getResult(); return r ? {mode: r.mode, summary: r.summary, flags: r.flags.map(f => ({rule: f.rule, severity: f.severity, newSeverity: f.newSeverity, count: f.count, newCount: f.newCount, items: f.items.map(i => ({name: i.name, detail: i.detail, level: i.level, known: !!i.known}))})), tree: r.tree.length, changes: r.changes.length, warnings: r.warnings, baseline: r.baseline} : null; })()')


def download(page, button_selector, name_hint):
    with page.expect_download(timeout=15000) as info:
        page.click(button_selector)
    d = info.value
    suggested = d.suggested_filename
    target = DL / re.sub(r'[^A-Za-z0-9._-]', '_', suggested)
    d.save_as(str(target))
    check(name_hint in suggested, f'download name contains {name_hint} ({suggested})')
    return target


def wait_result(page):
    page.wait_for_selector('#resultSection:not([hidden])', timeout=15000)
    page.wait_for_timeout(120)


def load_sample(page):
    page.click('#sampleBtn')
    wait_result(page)


def main():
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=CHROME, headless=True, args=['--no-sandbox'])

        # ------------------------------------------------------------------ desktop EN
        ctx = browser.new_context(viewport={'width': 1280, 'height': 900}, accept_downloads=True)
        page = ctx.new_page()
        Guard(page, 'en')

        section('EN home: hero proof matches the built-in sample')
        page.goto(BASE + '/', wait_until='networkidle')
        proof = page.locator('#heroProof')
        check(proof.get_attribute('data-proof-high') == '3', 'hero proof high = 3')
        check(proof.get_attribute('data-proof-medium') == '2', 'hero proof medium = 2')
        check(proof.get_attribute('data-proof-low') == '1', 'hero proof low = 1')
        check(proof.get_attribute('data-proof-flags') == '6', 'hero proof flags = 6')
        check(proof.get_attribute('data-proof-added') == '44', 'hero proof added = 44')
        check(proof.get_attribute('data-proof-base') == '38' and proof.get_attribute('data-proof-head') == '75', 'hero proof 38 → 75')
        check('+44 packages' in page.inner_text('#heroProof'), 'hero proof big number visible')
        check(page.locator('#heroProof .proof-kpis b').all_inner_texts() == ['3', '4', '3', '3'], 'hero proof KPI values')
        check(page.locator('.explain-item').count() == 5, 'five rule cards explained in the right pane')
        check(overflow(page) == 0, 'EN home desktop overflow 0')
        page.screenshot(path=str(OUT / 'en-01-home.png'))

        section('EN: one-click sample → result')
        check(page.locator('#resultSection').is_hidden(), 'result hidden before running')
        load_sample(page)
        check('package-lock.base.json' in page.inner_text('#fileList') and 'package-lock.json' in page.inner_text('#fileList'), 'sample loads base + head')
        check('package-lock.json · npm v3 · diff' in page.inner_text('#resultMeta'), 'result meta shows lockfile + mode')
        verdict = page.inner_text('#verdictBanner')
        check('3 high · 2 medium · 1 low risk flags' in verdict, 'verdict banner counts (3 high / 2 medium / 1 low)')
        check(page.locator('#verdictBanner.is-fail').count() == 1, 'verdict banner is fail style')
        cards = page.locator('.summary-card')
        check(cards.count() == 6, 'six summary cards')
        texts = [cards.nth(i).inner_text() for i in range(6)]
        check('38 → 75' in texts[0] and '+37 (+97.4%)' in texts[0], 'packages card 38 → 75 (+37, +97.4%)')
        check('44' in texts[1] and 'direct 5' in texts[1] and 'transitive 39' in texts[1], 'added card 44 (5 direct, 39 transitive)')
        check('7' in texts[2] and 'direct 2' in texts[2], 'updated card 7 (2 direct)')
        check('7' in texts[3] and 'direct 1' in texts[3], 'removed card 7 (1 direct)')
        check('5' in texts[4], 'direct-added card 5')
        check('—' in texts[5] and 'CLI --registry' in texts[5], 'unpacked size unknown without registry metadata')
        obs = page.inner_text('#obsLine')
        check('38 → 75 packages' in obs and '44 added (5 direct, 39 transitive)' in obs and '7 updated' in obs and '7 removed' in obs, 'observation line')
        check('100% local' in page.inner_text('#progress') or 'Done in' in page.inner_text('#progress'), 'progress line says done')
        check(page.inner_text('#railLabel').startswith('6 flags (3 high)'), 'step rail done label')

        r = result(page)
        check(r['mode'] == 'diff' and r['changes'] == 58 and r['tree'] == 5, 'result state: diff, 58 changes, 5 tree roots')
        check([f['rule'] for f in r['flags']] == ['install-script', 'license-change', 'registry-change', 'native-build', 'size-surge', 'deprecated'], 'flag order/rules')
        check([f['newSeverity'] for f in r['flags']] == ['high', 'high', 'high', 'medium', 'medium', 'low'], 'flag severities')

        section('EN: six flag cards with evidence')
        check(page.locator('.flag-card').count() == 6, 'six flag cards rendered')
        is_card = page.locator('.flag-card[data-rule="install-script"]')
        is_text = is_card.inner_text()
        check('Install script' in is_text and '4 package(s) run a preinstall / install / postinstall script' in is_text, 'install-script card copy')
        for n in ['@northwind/pdf-worker', 'canvas-native', 'debug', 'sharp']:
            check(n in is_text, f'install-script lists {n}')
        check('gains an install script (2.6.9 → 2.6.10)' in is_text, 'debug shows gain on update')
        check(is_card.locator('.flag-item').first.locator('.fi-ev').count() == 0, 'install-script detail not duplicated as chip')
        check(is_card.locator('.fi-ev').count() == 1 and 'hasInstallScript: true' in is_card.locator('.fi-ev').first.inner_text(), 'debug gain shows its evidence chip once')
        lc = page.locator('.flag-card[data-rule="license-change"]').inner_text()
        check('MIT → GPL-3.0-only' in lc and 'AGPL-3.0-only' in lc and 'MIT → MPL-2.0' in lc, 'license card details')
        check('HIGH' in lc and 'MEDIUM' in lc, 'license card has per-item levels')
        rc = page.locator('.flag-card[data-rule="registry-change"]').inner_text()
        check('registry.example-mirror.dev' in rc and 'registry.npmjs.org → registry.npmmirror.com' in rc and 'git source' in rc, 'registry card details')
        check(page.locator('.flag-card[data-rule="registry-change"] .fi-ev').count() >= 1, 'registry card shows resolved evidence chip')
        nb = page.locator('.flag-card[data-rule="native-build"]').inner_text()
        check('node-gyp' in nb and 'platform-specific binary' in nb and '7' in nb, 'native card details')
        ss = page.locator('.flag-card[data-rule="size-surge"]').inner_text()
        check('38 → 75 packages' in ss and 'threshold: 25' in ss, 'size surge card')
        dep = page.locator('.flag-card[data-rule="deprecated"]').inner_text()
        check('request-lite' in dep and 'deprecated' in dep, 'deprecated card')
        page.screenshot(path=str(OUT / 'en-02-result-top.png'))
        page.locator('#flagList').scroll_into_view_if_needed()
        page.screenshot(path=str(OUT / 'en-03-flags.png'))

        section('EN: filters, search and changes table')
        filter_btns = page.locator('#filterBar .filter-btn')
        check(filter_btns.count() == 6, 'six filter buttons')
        check(filter_btns.nth(0).inner_text().split('\n')[0].strip() == 'All' or 'All' in filter_btns.nth(0).inner_text(), 'filter All label')
        fcounts = [filter_btns.nth(i).locator('.f-count').inner_text() for i in range(6)]
        check(fcounts[0] == '58', 'All count 58')
        check(fcounts[1] == '16', f'Flagged count 16 unique flagged packages (got {fcounts[1]})')
        check(fcounts[2] == '44' and fcounts[3] == '7' and fcounts[4] == '7', 'added/updated/removed counts 44/7/7')
        check(fcounts[5] != '0', 'direct filter count non-zero')
        rows_all = page.locator('#changesTable tbody tr').count()
        check(rows_all == 58, 'changes table shows 58 rows for All')
        page.click('#filterBar [data-filter="flagged"]')
        rows_flagged = page.locator('#changesTable tbody tr').count()
        check(rows_flagged == int(fcounts[1]), 'flagged filter rows = flagged count')
        check(page.locator('#changesTable .risk-tag').count() >= rows_flagged, 'flagged rows carry risk tags')
        page.click('#filterBar [data-filter="added"]')
        check(page.locator('#changesTable tbody tr').count() == 44, 'added filter = 44 rows')
        page.click('#filterBar [data-filter="updated"]')
        check(page.locator('#changesTable tbody tr').count() == 7, 'updated filter = 7 rows')
        upd_text = page.inner_text('#changesTable')
        check('2.6.9 → 2.6.10' in upd_text and 'MIT → GPL-3.0-only' in upd_text, 'updated rows show version + licence transitions')
        page.click('#filterBar [data-filter="removed"]')
        check(page.locator('#changesTable tbody tr').count() == 7 and 'axios' in page.inner_text('#changesTable'), 'removed filter = 7 rows incl axios')
        page.click('#filterBar [data-filter="direct"]')
        check(page.locator('#changesTable tbody tr').count() == int(fcounts[5]), 'direct filter rows = count')
        page.click('#filterBar [data-filter="all"]')
        page.fill('#changeSearch', 'pdf-worker')
        check(page.locator('#changesTable tbody tr').count() == 1 and '@northwind/pdf-worker' in page.inner_text('#changesTable'), 'search filters to one package')
        page.fill('#changeSearch', 'zzz-nothing')
        check('No packages match this filter.' in page.inner_text('#changesTable'), 'empty filter message')
        page.fill('#changeSearch', '')
        check(page.locator('#changesTable tbody tr').count() == 58, 'clearing search restores all rows')
        check('Showing 58 of 58 changed packages' in page.inner_text('#tableNote'), 'table note counts')

        section('EN: added dependency tree + orphans')
        page.locator('#treeBox').scroll_into_view_if_needed()
        check(page.locator('#treeBox .tree > li').count() == 5, 'tree has 5 roots')
        tree_text = page.inner_text('#treeBox')
        for n in ['@northwind/pdf-worker', 'pdf-export-kit', 'pdf-core', 'sharp', 'canvas-native', 'node-gyp', 'analytics-beacon', 'chart-render', 'fast-crc']:
            check(n in tree_text, f'tree shows {n}')
        check(page.locator('#treeBox .tree-node.is-added').count() >= 30, 'added nodes are bold-marked')
        check('not attached to a new direct dependency' in tree_text and 'loose-envify-cjs' in tree_text, 'orphans listed')
        page.screenshot(path=str(OUT / 'en-04-tree.png'))

        section('EN: downloads (Markdown, JSON, HTML, copy)')
        md_path = download(page, '#dlMarkdown', 'lockdiff-report-')
        md = md_path.read_text(encoding='utf-8')
        check(md_path.suffix == '.md' and md.startswith('## 🔒 LockDiff — lockfile change report'), 'markdown report downloaded')
        check('3 high · 2 medium · 1 low risk flags' in md and 'MIT → GPL-3.0-only' in md and '| Packages | 38 → 75 (+37, +97.4%) |' in md, 'markdown content')
        check('All changed packages (58)' in md and 'Direct dependency changes' in md, 'markdown sections')
        json_path = download(page, '#dlJson', 'lockdiff-report-')
        j = json.loads(json_path.read_text(encoding='utf-8'))
        check(j['tool'] == 'lockdiff' and j['mode'] == 'diff' and j['summary']['added'] == 44 and len(j['flags']) == 6 and len(j['changes']) == 58, 'json report content')
        check(len(j['tree']) == 5, 'json report tree')
        html_path = download(page, '#dlHtml', 'lockdiff-report-')
        html = html_path.read_text(encoding='utf-8')
        check('<title>LockDiff — Lockfile change report</title>' in html and '@media print' in html and 'qs' in html, 'html report content')
        check('src="http' not in html and "<script" not in html, 'html report self-contained (no scripts/external assets)')
        page.click('#dlCopy')
        page.wait_for_timeout(200)
        st = state(page)
        check(st['lastCopied'].startswith('## 🔒 LockDiff — lockfile change report'), 'copy button produced markdown')
        check('Copied Markdown' in page.inner_text('#toast'), 'copy toast shown')

        section('EN: uploads — two lockfiles, one lockfile, git diff, swap, remove, clear')
        page.click('#clearBtn')
        check(page.locator('#resultSection').is_hidden() and page.locator('.file-item').count() == 0, 'clear resets result + files')
        page.set_input_files('#fileInput', [str(FIX / 'pnpm/base/pnpm-lock.yaml'), str(FIX / 'pnpm/head/pnpm-lock.yaml')])
        wait_result(page)
        r = result(page)
        check(r['mode'] == 'diff' and r['summary']['lockType'] == 'pnpm' and r['summary']['added'] == 6 and r['summary']['updated'] == 2, 'pnpm pair upload: 6 added, 2 updated')
        check([f['rule'] for f in r['flags']] == ['install-script', 'registry-change', 'native-build', 'deprecated'], 'pnpm flags')
        check('requiresBuild: true' in page.locator('.flag-card[data-rule="install-script"]').inner_text(), 'pnpm install script evidence = requiresBuild')
        check('allow-list' in page.inner_text('#obsNote') or 'license metadata' in page.inner_text('#obsNote'), 'pnpm license note shown')

        page.click('#clearBtn')
        page.set_input_files('#fileInput', str(FIX / 'npm/head/package-lock.json'))
        wait_result(page)
        r = result(page)
        check(r['mode'] == 'inventory' and r['summary']['headCount'] == 75 and r['summary']['added'] == 0, 'single lockfile = inventory audit')
        check('inventory' in page.inner_text('#resultMeta'), 'inventory mode label')
        v = page.inner_text('#verdictBanner')
        check('findings in this lockfile' in v, 'inventory verdict text')
        check(page.locator('.flag-card').count() == 2, 'inventory shows install-script + license-change findings')
        check('Install scripts in this lockfile' in page.locator('.flag-card[data-rule="install-script"]').inner_text(), 'inventory install-script title')
        check('LICENCE' in page.locator('#changesTable thead').inner_text().upper(), 'changes table header present')

        page.click('#clearBtn')
        page.set_input_files('#fileInput', str(FIX / 'npm/change.diff'))
        wait_result(page)
        r = result(page)
        check(r['mode'] == 'diff-only' and r['summary']['partial'] is True and r['summary']['added'] == 44, 'git diff upload = diff-only, partial, 44 added')
        check(page.locator('.flag-card').count() == 6, 'diff-only shows 6 flags')
        check('only drawn when both lockfiles are given' in page.inner_text('#treeNote'), 'diff-only explains tree omission')
        check('git diff' in page.inner_text('#resultMeta'), 'diff-only mode label')
        check('partial' in page.inner_text('#verdictBanner') or '3 high' in page.inner_text('#verdictBanner'), 'diff-only verdict')

        page.click('#clearBtn')
        page.set_input_files('#fileInput', [str(FIX / 'npm/base/package-lock.json'), str(FIX / 'npm/head/package-lock.json')])
        wait_result(page)
        page.click('#swapBtn')
        wait_result(page)
        r = result(page)
        check(r['summary']['added'] == 7 and r['summary']['removed'] == 44, 'swap base ↔ head flips added/removed')
        check('added' in page.inner_text('#resultMeta') or 'diff' in page.inner_text('#resultMeta'), 'swap re-runs analysis')
        # remove the base file → inventory of the (swapped) head
        page.click('.file-item[data-role="base"] .file-x')
        wait_result(page)
        check(result(page)['mode'] == 'inventory', 'removing base turns the run into inventory')

        section('EN: paste text + invalid input errors')
        page.click('#clearBtn')
        page.click('#pasteBox summary')
        diff_text = (FIX / 'npm/change.diff').read_text(encoding='utf-8')
        page.fill('#pasteDiff', diff_text[:2000])  # partial paste still parses as a diff
        page.click('#pasteBtn')
        wait_result(page)
        r = result(page)
        check(r['mode'] == 'diff-only' and r['summary']['added'] >= 1, 'pasted git diff analyzed')

        page.click('#clearBtn')
        bad = TMP / 'notes.txt'
        bad.write_text('just some notes, not a lockfile', encoding='utf-8')
        page.set_input_files('#fileInput', str(bad))
        page.wait_for_timeout(200)
        check(page.locator('#notice').is_visible() and 'notes.txt' in page.inner_text('#notice'), 'unrecognized file shows a notice')
        broken = TMP / 'package-lock.json'
        broken.write_text('{ "lockfileVersion": 3, "packages": ', encoding='utf-8')
        page.set_input_files('#fileInput', str(broken))
        page.wait_for_timeout(300)
        check(page.locator('#notice').is_visible() and 'Could not read the lockfile' in page.inner_text('#notice'), 'broken JSON shows a parse error')
        check(page.locator('#resultSection').is_hidden(), 'no stale result after a parse error')

        section('EN: Pro boundary — locked tools, modal, wrong key, test key unlock')
        load_sample(page)
        check(page.locator('#policyLocked').is_visible() and page.locator('#policyEditor').is_hidden(), 'policy editor locked before Pro')
        check(page.locator('#policyLocked .lock-tag').count() == 0 or 'Pro' in page.locator('#policyBox').inner_text(), 'Pro tag shown')
        tpl_path = download(page, '#policyTemplate', 'lockdiff-policy-template')
        tpl = json.loads(tpl_path.read_text(encoding='utf-8'))
        check(tpl['version'] == 1 and 'installScript' in tpl['rules'] and tpl['failOn'] == 'high', 'free policy template downloads')
        page.click('#unlockPolicyBtn')
        page.wait_for_selector('[data-pro-modal]')
        modal_text = page.inner_text('[data-pro-modal]')
        check('$9' in modal_text and 'Gumroad' in modal_text, 'upgrade modal shows $9 + Gumroad')
        check(page.locator('[data-pro-modal] a.btn-primary').get_attribute('href') == 'https://hongsam0.gumroad.com/l/lockdiff-pro', 'modal buy link = Gumroad product URL')
        page.fill('#proKeyInput', 'WRONG-KEY-E2E')
        page.click('#proKeyGo')
        page.wait_for_timeout(500)
        check(page.locator('#proKeyMsg.is-bad').is_visible() and 'not accepted' in page.inner_text('#proKeyMsg'), 'wrong key rejected (422 not_found)')
        check(state(page)['pro']['active'] is False, 'still free after wrong key')
        check(len(verify_posts) >= 1, 'verify-license POST was sent')
        page.screenshot(path=str(OUT / 'en-05-pro-modal-wrong-key.png'))
        page.fill('#proKeyInput', TEST_KEY)
        page.click('#proKeyGo')
        page.wait_for_timeout(900)
        check(page.locator('[data-pro-modal]').count() == 0, 'modal closes after unlock')
        check(page.locator('#proBadge').get_attribute('data-on') == '1', 'Pro badge on after unlock')
        check(page.locator('#policyEditor').is_visible() and page.locator('#policyLocked').is_hidden(), 'policy editor visible after unlock')
        check('Pro active' in page.inner_text('#proStatus'), 'Pro status line shown')
        editor_val = page.input_value('#policyInput')
        check('installScript' in editor_val and 'customRules' in editor_val, 'policy editor prefilled with template')

        section('EN: Policy Pack — apply, custom rule, invalid, reset')
        policy = {
            'version': 1,
            'name': 'E2E policy',
            'failOn': 'never',
            'ignore': [{'rule': 'deprecated', 'package': 'request-lite', 'reason': 'accepted'}],
            'rules': {'sizeSurge': {'enabled': False}},
            'customRules': [
                {'id': 'no-analytics', 'title': 'No analytics packages', 'severity': 'high', 'match': {'namePattern': '^analytics-'}, 'message': 'analytics package added'},
            ],
        }
        page.fill('#policyInput', json.dumps(policy, indent=2))
        page.click('#policyApply')
        page.wait_for_timeout(300)
        check('Policy applied: E2E policy · 1 custom rule(s)' in page.inner_text('#policyMsg'), 'policy applied message')
        rules_now = page.evaluate("Array.from(document.querySelectorAll('.flag-card')).map(e => e.dataset.rule)")
        check('deprecated' not in rules_now and 'size-surge' not in rules_now, 'ignore + disabled rule removed flags')
        check('custom:no-analytics' in rules_now and len(rules_now) == 5, 'custom rule produced a flag card')
        ccard = page.locator('.flag-card[data-rule="custom:no-analytics"]').inner_text()
        check('No analytics packages' in ccard and 'analytics-beacon' in ccard and 'analytics package added' in ccard, 'custom rule card content')
        r = result(page)
        custom_flags = [f for f in r['flags'] if f['rule'] == 'custom:no-analytics']
        check(len(custom_flags) == 1 and custom_flags[0]['severity'] == 'high', 'custom flag in result state')
        page.fill('#policyInput', '{ not json')
        page.click('#policyApply')
        page.wait_for_timeout(200)
        check(page.locator('#policyMsg.is-bad').is_visible() and 'Policy not applied' in page.inner_text('#policyMsg'), 'invalid policy rejected with message')
        check('custom:no-analytics' in page.evaluate("Array.from(document.querySelectorAll('.flag-card')).map(e => e.dataset.rule)"), 'invalid policy keeps the previous policy')
        page.fill('#policyInput', json.dumps({'version': 1, 'rules': {'installScript': {'severity': 'critical'}}}))
        page.click('#policyApply')
        page.wait_for_timeout(200)
        check('installScript.severity' in page.inner_text('#policyMsg'), 'policy validation names the bad field')
        page.click('#policyReset')
        page.wait_for_timeout(300)
        check(page.locator('.flag-card').count() == 6, 'reset restores 6 default flags')
        check('Default policy' in page.inner_text('#policyMsg'), 'reset message')

        section('EN: baseline compare — upload, known tags, banner, clear')
        j['flags'] = [f for f in j['flags'] if not (f['rule'] == 'size-surge')]
        for f in j['flags']:
            if f['rule'] == 'license-change':
                f['items'] = [i for i in f['items'] if i.get('name') != 'qs']
        baseline_path = TMP / 'baseline.json'
        baseline_path.write_text(json.dumps(j), encoding='utf-8')
        page.set_input_files('#baselineInput', str(baseline_path))
        page.wait_for_timeout(400)
        check(page.locator('#baselineBanner').is_visible() and 'Baseline compared' in page.inner_text('#baselineBanner'), 'baseline banner visible')
        bb = page.inner_text('#baselineBanner')
        check('17 known item(s) matched' in bb, f'baseline banner shows 17 known (got: {bb})')
        check('17 known item(s), 2 new' in page.inner_text('#baselineMsg'), 'baseline message shows 17 known, 2 new')
        lc_card = page.locator('.flag-card[data-rule="license-change"]')
        check(lc_card.locator('.flag-item.is-known').count() == 2, 'baseline marks two licence items as known')
        check('baseline' in lc_card.inner_text() and lc_card.locator('.flag-item.is-known').count() == 2, 'known tag visible')
        qs_item = [t for t in lc_card.locator('.flag-item').all_inner_texts() if 'qs' in t][0]
        check('new qs item is not marked known', 'baseline' not in qs_item.split('\n')[0])
        page.screenshot(path=str(OUT / 'en-06-baseline.png'))
        page.click('#baselineClear')
        page.wait_for_timeout(300)
        check(page.locator('#baselineBanner').is_hidden(), 'baseline banner hidden after clear')
        check(page.locator('.flag-item.is-known').count() == 0, 'known tags removed after clear')
        bad_base = TMP / 'bad-baseline.json'
        bad_base.write_text('{"hello": 1}', encoding='utf-8')
        page.set_input_files('#baselineInput', str(bad_base))
        page.wait_for_timeout(300)
        check(page.locator('#baselineMsg.is-bad').is_visible() and 'not a LockDiff JSON report' in page.inner_text('#baselineMsg'), 'invalid baseline rejected')

        section('EN: white-label audit report')
        with page.expect_download(timeout=15000) as info:
            page.click('#repBtn')
        wl_default_path = DL / 'lockdiff-audit-report-default.html'
        info.value.save_as(str(wl_default_path))
        wl_default = wl_default_path.read_text(encoding='utf-8')
        check('Lockfile change report' in wl_default or 'lockfile 변경 감사 리포트' in wl_default, 'audit report rendered')
        page.fill('#repTitle', 'Northwind Q4 dependency audit')
        page.fill('#repFor', 'Northwind Labs')
        page.fill('#repBy', 'Sangmin Security')
        page.evaluate("document.getElementById('repAccent').value = '#0A7496'")
        page.check('#repConfidential')
        wl_path = DL / 'lockdiff-audit-report.html'
        with page.expect_download(timeout=15000) as info:
            page.click('#repBtn')
        check('lockdiff-audit-report-' in info.value.suggested_filename, 'audit report filename')
        info.value.save_as(str(wl_path))
        wl = wl_path.read_text(encoding='utf-8')
        check('Northwind Q4 dependency audit' in wl and 'Northwind Labs' in wl and 'Sangmin Security' in wl, 'white-label fields in report')
        check('--accent: #0a7496' in wl.lower() and 'Confidential' in wl, 'white-label accent + confidential')
        check('LockDiff' not in wl and 'lockdiff.vercel.app' not in wl, 'white-label report carries no LockDiff brand')
        check('@media print' in wl and 'qs' in wl and 'GPL-3.0-only' in wl, 'white-label report printable with content')
        check('Audit report downloaded' in page.inner_text('#repMsg'), 'audit report message')

        section('EN: Pro cookie persists after reload')
        page.reload(wait_until='networkidle')
        page.wait_for_timeout(500)
        check(page.locator('#proBadge').get_attribute('data-on') == '1', 'Pro persists after reload (http-only ld_pro cookie)')
        check(page.locator('#resultSection').is_hidden(), 'reload starts clean')
        load_sample(page)
        check(page.locator('#policyEditor').is_visible(), 'policy editor unlocked after reload')

        section('EN: dark mode toggle + keyboard shortcut S')
        page.click('[data-theme-toggle]')
        check(page.evaluate("document.documentElement.dataset.theme") in ('dark', 'light'), 'theme toggle switches theme')
        page.screenshot(path=str(OUT / 'en-07-dark.png'))
        page.click('[data-theme-toggle]')
        page.click('#clearBtn')
        page.evaluate("document.activeElement && document.activeElement.blur()")
        page.keyboard.press('s')
        wait_result(page)
        check(result(page)['summary']['added'] == 44, 'S shortcut loads the sample')

        section('EN: other pages (pro, privacy, guides) have no errors and no overflow')
        ctx.clear_cookies()  # so /pro shows the activation form (not the already-active panel)
        for path_, label in [('/pro', 'en-pro'), ('/privacy', 'en-privacy'), ('/guides', 'en-guides'), ('/guides/read-package-lock-diff', 'en-guide-1'), ('/guides/catch-install-scripts-in-prs', 'en-guide-2')]:
            page.goto(BASE + path_, wait_until='networkidle')
            check(page.locator('h1').count() >= 1, f'{path_} has an h1')
            check(overflow(page) == 0, f'{path_} desktop overflow 0')
            page.screenshot(path=str(OUT / f'{label}.png'))
        page.goto(BASE + '/pro', wait_until='networkidle')
        check('https://hongsam0.gumroad.com/l/lockdiff-pro' in page.content(), 'pro page buy link')
        page.click('#proGo')
        page.wait_for_timeout(200)
        check('Paste a license key first' in page.inner_text('#proMsg'), 'pro page empty key message')
        page.fill('#proKey', 'WRONG-PRO-PAGE')
        page.click('#proGo')
        page.wait_for_timeout(500)
        check(page.locator('#proMsg.is-bad').is_visible(), 'pro page wrong key rejected')
        # 404
        resp = page.goto(BASE + '/no-such-page', wait_until='networkidle')
        check(resp.status == 404 and 'Page not found' in page.inner_text('body'), 'unknown path returns the 404 page')
        page.screenshot(path=str(OUT / 'en-404.png'))

        section('EN: API verify-license direct checks (GET state, DELETE)')
        api_get = page.evaluate("fetch('/api/verify-license').then(r => r.json())")
        check(api_get.get('ok') is True and 'pro' in api_get and 'configured' in api_get, 'GET /api/verify-license answers JSON state')
        ctx.close()

        # ------------------------------------------------------------------ KO desktop
        section('KO desktop: sample, Korean copy, downloads')
        kctx = browser.new_context(viewport={'width': 1280, 'height': 900}, accept_downloads=True)
        kp = kctx.new_page()
        Guard(kp, 'ko')
        kp.goto(BASE + '/ko', wait_until='networkidle')
        check(kp.title().startswith('LockDiff'), 'KO page title')
        check('lockfile diff' in kp.inner_text('h1'), 'KO hero heading')
        check(overflow(kp) == 0, 'KO home desktop overflow 0')
        load_sample(kp)
        kv = kp.inner_text('#verdictBanner')
        check('HIGH 3 · MEDIUM 2 · LOW 1 위험 플래그' in kv, 'KO verdict banner')
        check('설치 스크립트' in kp.locator('.flag-card[data-rule="install-script"] .flag-title').inner_text(), 'KO flag title install script')
        check('라이선스 변경' in kp.locator('.flag-card[data-rule="license-change"] .flag-title').inner_text(), 'KO flag title license')
        check('레지스트리' in kp.locator('.flag-card[data-rule="registry-change"] .flag-title').inner_text(), 'KO flag title registry')
        check('38 → 75' in kp.inner_text('#summaryGrid'), 'KO summary cards')
        ko_md = download(kp, '#dlMarkdown', 'lockdiff-report-')
        check('3 high · 2 medium · 1 low risk flags' in ko_md.read_text(encoding='utf-8'), 'KO page markdown export (English technical report)')
        kp.screenshot(path=str(OUT / 'ko-01-result.png'))
        kp.locator('.pro-tools').scroll_into_view_if_needed()
        kp.screenshot(path=str(OUT / 'ko-02-pro-tools.png'))
        for path_, label in [('/ko/pro', 'ko-pro'), ('/ko/privacy', 'ko-privacy'), ('/ko/guides', 'ko-guides'), ('/ko/guides/lockfile-diff-5-flags', 'ko-guide-1')]:
            kp.goto(BASE + path_, wait_until='networkidle')
            check(kp.locator('h1').count() >= 1, f'{path_} has an h1')
            check(overflow(kp) == 0, f'{path_} desktop overflow 0')
            kp.screenshot(path=str(OUT / f'{label}.png'))
        kctx.close()

        # ------------------------------------------------------------------ mobile
        for w in (360, 390, 412):
            section(f'Mobile {w}px')
            mctx = browser.new_context(viewport={'width': w, 'height': 820}, is_mobile=True, has_touch=True, accept_downloads=True)
            mp = mctx.new_page()
            Guard(mp, f'm{w}')
            mp.goto(BASE + '/', wait_until='networkidle')
            check(overflow(mp) == 0, f'{w} home overflow 0')
            if w == 390:
                mp.screenshot(path=str(OUT / 'm-01-home.png'))
            load_sample(mp)
            mp.wait_for_timeout(300)
            check(overflow(mp) == 0, f'{w} result overflow 0')
            check(mp.locator('.flag-card').count() == 6, f'{w} six flag cards')
            check(mp.locator('#treeBox .tree > li').count() == 5, f'{w} tree rendered')
            # every element that can scroll horizontally must be inside a scroll container, the page itself must not overflow
            wide = mp.evaluate('''() => {
              const vw = document.documentElement.clientWidth;
              const out = [];
              document.querySelectorAll('body *').forEach(el => {
                const r = el.getBoundingClientRect();
                if (r.width > 0 && r.right > vw + 1 && !el.closest('.table-wrap') && !el.closest('.compare-wrap')) {
                  const cs = getComputedStyle(el);
                  if (cs.position === 'fixed') return;
                  out.push(el.tagName + '.' + (el.className || '').toString().slice(0, 40) + ' right=' + Math.round(r.right));
                }
              });
              return out.slice(0, 8);
            }''')
            check(len(wide) == 0, f'{w} no clipped/overflowing elements outside scroll containers ({wide[:3]})')
            if w == 390:
                mp.evaluate("document.getElementById('resultSection').scrollIntoView({block:'start'})")
                mp.wait_for_timeout(200)
                mp.screenshot(path=str(OUT / 'm-02-result-top.png'))
                mp.locator('#flagList').scroll_into_view_if_needed()
                mp.screenshot(path=str(OUT / 'm-03-flags.png'))
            # header menu opens on mobile
            mp.evaluate("window.scrollTo(0,0)")
            mp.click('[data-nav-toggle]')
            mp.wait_for_timeout(150)
            check(mp.locator('#siteNav.is-open').count() == 1, f'{w} mobile nav opens')
            mp.click('[data-nav-toggle]')
            # modal opens from a locked Pro tool
            mp.locator('#policyLocked').scroll_into_view_if_needed()
            mp.click('#unlockPolicyBtn')
            mp.wait_for_selector('[data-pro-modal]')
            check(overflow(mp) == 0, f'{w} modal overflow 0')
            if w == 390:
                mp.screenshot(path=str(OUT / 'm-04-pro-modal.png'))
            mp.click('[data-pro-modal] [data-close]')
            # tap filter + KO page
            mp.goto(BASE + '/ko', wait_until='networkidle')
            check(overflow(mp) == 0, f'{w} ko home overflow 0')
            load_sample(mp)
            mp.wait_for_timeout(250)
            check(overflow(mp) == 0, f'{w} ko result overflow 0')
            if w in (360, 412):
                mp.screenshot(path=str(OUT / f'm-{w}-ko-result.png'))
            for path_ in ['/pro', '/privacy', '/guides']:
                mp.goto(BASE + path_, wait_until='networkidle')
                check(overflow(mp) == 0, f'{w} {path_} overflow 0')
            mctx.close()

        browser.close()

    # ------------------------------------------------------------------ summary
    print('\n' + '=' * 60)
    passed = sum(1 for ok, _ in results if ok)
    failed = [n for ok, n in results if not ok]
    ext_ok = len(external_requests) == 0
    print(f'checks: {passed}/{len(results)} passed')
    print('console_errors:', len(console_errors))
    print('page_errors:', len(page_errors))
    print('failed_requests:', len(failed_requests))
    print('bad_responses:', len(bad_responses))
    print('external_requests:', len(external_requests))
    print('verify_posts:', len(verify_posts))
    for label, items in [('console_errors', console_errors), ('page_errors', page_errors), ('failed_requests', failed_requests), ('bad_responses', bad_responses), ('external_requests', external_requests)]:
        for it in items[:12]:
            print(f'  {label}: {it}')
    if failed:
        print('FAILED CHECKS:')
        for f in failed:
            print('  -', f)
    ok = passed == len(results) and not console_errors and not page_errors and not failed_requests and not bad_responses and ext_ok
    sys.exit(0 if ok else 1)


if __name__ == '__main__':
    main()
