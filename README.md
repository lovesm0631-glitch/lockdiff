# LockDiff

**Read the lockfile, not the 4,000 lines.** LockDiff reads a `package-lock.json` / `pnpm-lock.yaml` / `yarn.lock` diff and tells you in plain words what it actually added — new packages, install scripts, licence changes, native builds, size jumps and registry switches — with the exact evidence for every flag.

- **Web analyzer (100% local):** https://lockdiff.vercel.app — drop two lockfiles, one lockfile or a `git diff`; nothing is uploaded.
- **CLI + GitHub Action:** this repository, MIT licensed. Run straight from GitHub — the npm registry package is **not published yet**, so the working command is `npx --yes github:lovesm0631-glitch/lockdiff`.
- **Deterministic rules, not a vulnerability scanner:** no CVE database, no LLM, no network calls for the analysis itself.

```
$ npx --yes github:lovesm0631-glitch/lockdiff package-lock.base.json package-lock.json

LockDiff v0.1.0 — package-lock.json · npm v3 · diff
  Packages   38 → 75   +37 (+97.4%)
  Added      44  (5 direct, 39 transitive)
  Updated    7 (2 direct)     Removed    7

RISK FLAGS  (6 flags)
  ● HIGH   Install script: 4 package(s) run a preinstall / install / postinstall script
         • @northwind/pdf-worker@1.2.6 — runs an install script (hasInstallScript: true)
         • debug@2.6.9 → 2.6.10 — gains an install script (2.6.9 → 2.6.10)
         • sharp@0.33.2 — runs an install script (hasInstallScript: true)
  ● HIGH   License change: 3 package(s) changed licence or arrived under a restrictive one
         • qs@6.11.0 → 6.11.2 — MIT → GPL-3.0-only (strong copyleft)
         • chart-render@3.0.1 — new dependency under AGPL-3.0-only (network copyleft (AGPL))
         • side-channel@1.0.4 → 1.0.5 — MIT → MPL-2.0 (weak copyleft)
  ● HIGH   Registry / source change: 3 package(s) resolve to an unexpected registry, git or URL source
         • fast-crc@1.0.0 — git source: git+https://github.com/someone/fast-crc.git#3f2a1c9d…
         • cookie@0.5.0 → 0.5.1 — tarball from a non-default registry: registry.npmmirror.com; registry host changed…
         • analytics-beacon@0.9.1 — tarball from a non-default registry: registry.example-mirror.dev
  ● MEDIUM Native build: 7 package(s) add a native build or platform-specific binary
  ● MEDIUM Size surge: 38 → 75 packages (+44 / −7): 44 packages added (threshold: 25)
  ● LOW    Deprecated package: 1 newly added or updated package(s) are marked deprecated
         • request-lite@0.2.0 — deprecated: request-lite is deprecated — use the built-in fetch API.

Gate: FAIL — 3 high, 2 medium, 1 low (fail-on high)
```

---

## What LockDiff checks

| Rule | What it looks for | Evidence it reads | Default severity |
| --- | --- | --- | --- |
| **Install script** | A new package, or an updated package that gained an install script | npm `hasInstallScript: true`, pnpm `requiresBuild: true`, Yarn Berry `dependenciesMeta.*.built: true` | high |
| **License change** | Licence moved to copyleft / source-available / unknown, or a new dependency under one | The `license` field (npm lockfiles); SPDX expressions: `OR` = least restrictive, `AND` = strictest | high (weak copyleft = medium) |
| **Native build** | A new native addon or platform-specific binary | `gypfile`, a dependency on `node-gyp` / `prebuild-install` / `node-pre-gyp` / `cmake-js`, os/cpu-restricted binaries, known native packages | medium (platform binary only = low) |
| **Size surge** | Package count or unpacked size jumps | Default: ≥ 25 packages added, or ≥ +20% net with ≥ 10 added; unpacked size only with CLI `--registry` | medium |
| **Registry / source change** | Tarball from a non-default registry, git or raw URL, plain http, or a changed registry host | `resolved` URL host (allow-list default: `registry.npmjs.org`, `registry.yarnpkg.com`); missing integrity on a new tarball | high / medium |
| Deprecated | A newly added or updated package marked deprecated | `deprecated` field | low |

Plus, for every diff: package counts, direct vs transitive additions, updates and removals, licence transitions per package, and the **added dependency tree** (roots = new direct dependencies; children resolved from the head lockfile).

### Supported lockfiles

- `package-lock.json` — npm v1, v2 and v3 (`packages` map or the v1 `dependencies` tree)
- `pnpm-lock.yaml` — lockfile v5, v6 and v9 (importers, packages, snapshots)
- `yarn.lock` — Yarn Classic v1 and Yarn Berry (with `package.json` next to it to tell direct from transitive)
- A unified diff (`git diff -- package-lock.json pnpm-lock.yaml yarn.lock`) — best-effort: covers the packages visible in the diff, counts are marked partial and no tree is drawn

What each format records (and LockDiff says so instead of guessing):

| | npm v2/v3 | pnpm | yarn v1 | yarn Berry |
| --- | --- | --- | --- | --- |
| licence | yes | no (`--registry` fetches it) | no | no |
| install scripts | yes | `requiresBuild` | no | `built` metadata |
| resolved host | yes | only for tarball deps | yes | protocol only |
| direct / transitive | yes | yes (importers) | with `package.json` | with `package.json` |

---

## Quick start

### 1. Web analyzer

Open https://lockdiff.vercel.app (한국어: https://lockdiff.vercel.app/ko), press **Try the built-in sample diff**, or drop your own files. Everything runs in the browser tab; there is no analysis endpoint.

### 2. CLI — run from GitHub (no install)

```bash
# compare two lockfiles
npx --yes github:lovesm0631-glitch/lockdiff package-lock.base.json package-lock.json

# inventory audit of one lockfile (install scripts + restrictive licences)
npx --yes github:lovesm0631-glitch/lockdiff package-lock.json

# analyze a saved git diff
npx --yes github:lovesm0631-glitch/lockdiff --diff change.diff

# compare the lockfile at two git refs (head defaults to the working tree)
npx --yes github:lovesm0631-glitch/lockdiff --base-ref origin/main --head-ref HEAD

# pipe a diff straight from git
git diff -- package-lock.json pnpm-lock.yaml yarn.lock | npx --yes github:lovesm0631-glitch/lockdiff
```

Inside a clone after `npm install`, `npx lockdiff …` also works (`package.json` has a `prepare` script that builds `lib/`).

### 3. GitHub Action

`.github/workflows/lockdiff.yml`:

```yaml
name: LockDiff

on:
  pull_request:

permissions:
  contents: read
  pull-requests: write

jobs:
  lockdiff:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0
      - uses: lovesm0631-glitch/lockdiff@main
        with:
          base-ref: ${{ github.event.pull_request.base.sha }}
          head-ref: ${{ github.event.pull_request.head.sha }}
          fail-on: high          # high | medium | low | info | never
          # policy: lockdiff.policy.json     # Pro
          # baseline: .lockdiff-baseline.json # Pro
          # license: ${{ secrets.LOCKDIFF_LICENSE }}  # Pro
```

The Action runs LockDiff, appends the Markdown table to the job summary, posts (or updates) one PR comment, uploads `lockdiff-out/` (Markdown + JSON + HTML report) as an artifact, and fails the job when the gate does not pass. Monorepo: pass `lockfile: apps/web/package-lock.json` (and `base-ref`/`head-ref` as usual).

---

## CLI reference

```
lockdiff [options] <base-lockfile> <head-lockfile>
lockdiff [options] <lockfile>                     inventory audit
lockdiff --diff <file|-> [options]                unified diff input
lockdiff --base-ref <ref> [--head-ref <ref>]      git refs (git show)
```

| Option | Meaning |
| --- | --- |
| `--format terminal\|markdown\|json\|html` | What is printed to stdout (default `terminal`) |
| `--out <dir>` | Also writes `<dir>/lockdiff-report.md`, `.json` and `.html` |
| `--fail-on high\|medium\|low\|info\|never` | CI gate (default: policy `failOn` = `high`). Exit code 1 when a new flag at or above this level exists |
| `--package-json <file>` | `package.json` for `yarn.lock` (direct vs transitive) |
| `--type npm\|pnpm\|yarn` | Force the lockfile type when the file name is unusual |
| `--registry` | Fetch npm registry metadata for changed packages (licence when the lockfile has none, unpacked size for the size rule). Up to 150 packages, 5 s timeout each |
| `--no-color` | Plain terminal output (`NO_COLOR` is respected too) |
| `--template` | Print a Policy Pack template (free) and exit |
| `--policy <file.json>` | **Pro** — Policy Pack |
| `--baseline <report.json>` | **Pro** — mark items from a previous JSON report as known |
| `--title`, `--for`, `--by`, `--accent`, `--confidential`, `--lang en\|ko` | **Pro** — white-label HTML audit report options |
| `--license <key>` | **Pro** licence key (or `LOCKDIFF_LICENSE` env) |

Exit codes: `0` pass · `1` gate failed · `2` usage error, unreadable lockfile or rejected Pro licence. Inventory mode (one lockfile) never fails the gate.

### Markdown output (PR comment)

`--format markdown` (and `lockdiff-report.md`) is a compact GitHub-flavoured summary: a verdict line, a metrics table, a risk-flag table, a direct-dependency table and a collapsible list of every changed package — ready for `gh pr comment --body-file`.

### JSON output

`--format json` is the full `AnalysisResult`: `summary`, `flags` (each with `items` and their evidence + stable `sig`), `changes`, `tree`, `warnings`, `gate`, `baseline`. The same JSON is the baseline input for the next run.

---

## Pro — Policy Pack, baseline, white-label report ($9 once)

The CLI, GitHub Action and web analyzer are free (MIT). Pro adds three things on the web page and in the CLI. Licence keys are Gumroad keys, verified fail-closed, limited to 3 devices per key. Pro checkout: https://lockdiff.vercel.app/pro

### Policy Pack (`--policy` / web Policy Pack box)

```json
{
  "version": 1,
  "name": "Acme frontend policy",
  "failOn": "high",
  "rules": {
    "installScript": { "enabled": true, "severity": "high", "allow": ["esbuild", "@swc/*"] },
    "licenseChange": {
      "enabled": true,
      "severity": "high",
      "blocked": ["AGPL-*", "GPL-*", "SSPL-*", "BUSL-*", "Elastic-*", "CC-BY-NC*", "UNLICENSED"],
      "warn": ["LGPL-*", "MPL-*", "EPL-*", "CDDL-*"],
      "allow": ["GPL-2.0-only"],
      "flagNew": true,
      "flagUnknown": true
    },
    "nativeBuild": { "enabled": true, "severity": "medium", "allow": [] },
    "sizeSurge": { "enabled": true, "severity": "medium", "maxAdded": 25, "maxNetPercent": 20, "maxUnpackedMb": 10 },
    "registryChange": { "enabled": true, "severity": "high", "allowedHosts": ["registry.npmjs.org", "registry.yarnpkg.com", "npm.acme.internal"] },
    "deprecated": { "enabled": true, "severity": "low" }
  },
  "ignore": [{ "rule": "install-script", "package": "sharp", "reason": "reviewed 2026-12" }],
  "customRules": [
    { "id": "no-analytics", "title": "No analytics packages", "severity": "high", "match": { "namePattern": "^analytics-" }, "message": "analytics package added" },
    { "id": "no-git-sources", "severity": "high", "match": { "sourceKind": ["git"] } }
  ]
}
```

- Glob patterns (`*`, `?`) in `allow`, `ignore[].package`, `blocked`, `warn`, `allowedHosts`.
- `customRules[].match`: `name` (glob), `namePattern` (regex), `versionPattern` (regex), `licensePattern` (glob), `kind` (`added`/`updated`/`removed`), `sourceKind` (`registry`, `git`, `url`, `file`, `alias`, `workspace`), `direct`, `hasInstallScript`, `native`.
- Invalid packs are rejected with the exact field path (CLI exit 2, web shows the message and keeps the previous policy).

### Baseline (`--baseline` / web Baseline box)

Save a JSON report (`lockdiff-report.json` or the web **JSON report** download) and pass it next time. Items whose signature (`rule|name@version`) is already in that report are marked **known** and stop counting toward the verdict and the gate — only new items do. In the web page the baseline file is uploaded from the Baseline box and known items get a `baseline` tag.

### White-label audit report (`--title --for --by --accent --confidential --lang` / web Audit report box)

A self-contained, printable HTML report with your title, client ("Prepared for"), preparer, accent colour and optional confidential badge — no LockDiff branding, print CSS for “Save as PDF”. Without those flags the HTML report carries the normal LockDiff header.

### Activating Pro in the CLI

```bash
LOCKDIFF_LICENSE=YOUR-KEY npx --yes github:lovesm0631-glitch/lockdiff base.json head.json \
  --policy lockdiff.policy.json --out lockdiff-out
```

CLI licence checking is fail-closed: it calls Gumroad `/v2/licenses/verify` with the product id in `LOCKDIFF_GUMROAD_PRODUCT_ID` (never built into the package) and refuses `--policy` / `--baseline` / white-label flags without a valid key.

---

## Limitations — read this before trusting a flag

- **Not a vulnerability scanner.** LockDiff never queries CVE/advisory databases and assigns no vulnerability score. Run `npm audit` or OSV alongside it.
- **Lockfile metadata only.** If a lockfile does not record something (yarn licences and scripts, pnpm licences), LockDiff says so instead of guessing. Use `--registry` to fetch npm registry metadata for the changed packages.
- **Install-script flags know that a script exists, not what it does.**
- **Native build detection is a heuristic** (gypfile, node-gyp/prebuild-install dependency, platform binary, known native package names).
- **Size surge defaults to package count**; unpacked size is only used when registry metadata was fetched.
- **Diff-only (`git diff`) analysis is partial:** git aligns similar lockfile lines in surprising ways; counts cover the packages visible in the diff, direct/transitive is not split, and no tree is drawn. Prefer the two-file or `--base-ref` mode in CI.
- **A flag is a reason to look, not a verdict on safety.**

## Privacy

- Web: all parsing and analysis happen in the browser tab; files are never uploaded and the page loads no analytics or third-party resource. The only cookie is the optional http-only `ld_pro` cookie set by `/api/verify-license` after a successful Pro activation (purchase e-mail + purchase id, never the licence key).
- CLI: runs locally; it contacts npm only with `--registry`, and Gumroad only when you pass a Pro licence key.
- Action: runs in your runner with your token.

## Development

```bash
npm install                 # also builds lib/ (prepare → scripts/build-lib.mjs)
npm run build               # lib + dist (site, assets, API function) + sample assertion
npm test                    # unit tests (parsers, 5 flags, analyzer, policy, baseline, diff-only, reports) + API + SEO
npm run test:cli            # runs the built CLI as a real process (two files, diff, stdin, git refs, Pro gate…)
npm run e2e                 # local Playwright E2E (desktop 1280 + mobile 360/390/412 + Pro flow + a11y-less checks)
node tools/make-fixtures.mjs  # regenerate the deterministic lockfile fixtures + the built-in web sample
python3 tools/make-og.py    # regenerate OG images + favicon
```

`projects/lockdiff` is also the source of https://lockdiff.vercel.app (static `dist/` + one Vercel Node function `/api/verify-license`).

## License

MIT
