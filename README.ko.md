# LockDiff

**lockfile diff를, 사람 말로.** LockDiff는 `package-lock.json` / `pnpm-lock.yaml` / `yarn.lock`의 diff를 읽어 **대체 무엇이 추가됐는지**를 설명합니다 — 새 패키지, 설치 스크립트, 라이선스 변경, 네이티브 빌드, 용량 급증, 레지스트리·출처 변경을 근거와 함께요.

- **웹 분석기(100% 로컬):** https://lockdiff.vercel.app/ko — lockfile 두 개·하나, 또는 `git diff`를 끌어다 놓으세요. 업로드 0바이트.
- **CLI + GitHub Action:** 이 저장소, MIT 라이선스. npm 레지스트리에는 **아직 배포하지 않았기 때문에** 지금 동작하는 명령은 `npx --yes github:lovesm0631-glitch/lockdiff`입니다.
- **결정적 규칙 기반, 취약점 스캐너 아님:** CVE DB 없음, LLM 없음, 분석 자체는 네트워크 요청 없음.

```bash
npx --yes github:lovesm0631-glitch/lockdiff package-lock.base.json package-lock.json

LockDiff v0.1.0 — package-lock.json · npm v3 · diff
  Packages   38 → 75   +37 (+97.4%)
  Added      44  (5 direct, 39 transitive)
  Updated    7 (2 direct)     Removed    7

RISK FLAGS  (6 flags)
  ● HIGH   Install script: 4 package(s) run a preinstall / install / postinstall script
         • @northwind/pdf-worker@1.2.6 — runs an install script (hasInstallScript: true)
         • debug@2.6.9 → 2.6.10 — gains an install script (2.6.9 → 2.6.10)
  ● HIGH   License change: 3 package(s) changed licence or arrived under a restrictive one
         • qs@6.11.0 → 6.11.2 — MIT → GPL-3.0-only (strong copyleft)
         • chart-render@3.0.1 — new dependency under AGPL-3.0-only (network copyleft (AGPL))
         • side-channel@1.0.4 → 1.0.5 — MIT → MPL-2.0 (weak copyleft)
  ● HIGH   Registry / source change: 3 package(s) resolve to an unexpected registry, git or URL source
  ● MEDIUM Native build: 7 package(s) add a native build or platform-specific binary
  ● MEDIUM Size surge: 38 → 75 packages (+44 / −7): 44 packages added (threshold: 25)
  ● LOW    Deprecated package: 1 newly added or updated package(s) are marked deprecated

Gate: FAIL — 3 high, 2 medium, 1 low (fail-on high)
```

---

## 무엇을 검사하나

| 규칙 | 찾는 것 | 읽는 근거 | 기본 심각도 |
| --- | --- | --- | --- |
| **설치 스크립트** | 새로 추가됐거나 업데이트되며 설치 스크립트가 생긴 패키지 | npm `hasInstallScript: true`, pnpm `requiresBuild: true`, Yarn Berry `dependenciesMeta.*.built: true` | high |
| **라이선스 변경** | 카피레프트·소스 공개·미상으로 바뀌었거나 그런 새 의존성 | `license` 필드(npm lock). SPDX 표기에서 `OR`은 덜 제한적인 쪽, `AND`는 더 엄격한 쪽 | high (약 카피레프트 = medium) |
| **네이티브 빌드** | 새 네이티브 애드온 또는 플랫폼 전용 바이너리 | `gypfile`, `node-gyp`/`prebuild-install`/`node-pre-gyp`/`cmake-js` 의존, os/cpu 제한 바이너리, 알려진 네이티브 패키지 | medium (플랫폼 바이너리만 = low) |
| **용량 급증** | 패키지 수·압축 전 크기 급증 | 기본: 25개 이상 추가 또는 순증 20% 이상(+10개 이상 추가). 압축 전 크기는 CLI `--registry` 시에만 | medium |
| **레지스트리 · 출처 변경** | 기본이 아닌 레지스트리, git·원시 URL, 평문 http, 바뀐 호스트 | `resolved` URL 호스트(허용 기본값 `registry.npmjs.org`, `registry.yarnpkg.com`), 새 타르볼의 integrity 누락 | high / medium |
| Deprecated | 새로 추가·업데이트된 deprecated 패키지 | `deprecated` 필드 | low |

모든 diff에 대해 패키지 수, 직접/간접 추가, 업데이트·삭제, 패키지별 라이선스 전이, **추가된 의존성 트리**(루트 = 새 직접 의존성)도 보여줍니다.

### 지원 lockfile

- `package-lock.json` — npm v1·v2·v3
- `pnpm-lock.yaml` — lockfile v5·v6·v9 (importers, packages, snapshots)
- `yarn.lock` — Yarn Classic v1, Yarn Berry (옆에 `package.json`을 주면 직접/간접 구분)
- 통합 diff(`git diff -- package-lock.json pnpm-lock.yaml yarn.lock`) — 부분 분석: diff에 보이는 패키지만, 수치는 partial, 트리 없음

형식별로 기록하지 않는 것은 추측하지 않고 그렇다고 말합니다: npm v2/v3는 라이선스·설치 스크립트·호스트까지, pnpm은 `requiresBuild`와 타르볼 호스트만(라이선스 없음 → `--registry`로 조회), yarn v1은 라이선스·스크립트 없음, Berry는 `built` 메타데이터가 있습니다.

---

## 빠른 시작

### 1. 웹 분석기

https://lockdiff.vercel.app/ko 접속 → **내장 샘플 diff 체험**을 누르거나 파일을 끌어다 놓으세요. 분석은 전부 브라우저 탭 안에서 실행되며 분석용 서버 엔드포인트가 없습니다.

### 2. CLI — GitHub에서 바로 실행(설치 불필요)

```bash
# 두 lockfile 비교
npx --yes github:lovesm0631-glitch/lockdiff package-lock.base.json package-lock.json

# 단일 lockfile 인벤토리 점검 (설치 스크립트 + 제한적 라이선스)
npx --yes github:lovesm0631-glitch/lockdiff package-lock.json

# 저장해 둔 git diff 분석
npx --yes github:lovesm0631-glitch/lockdiff --diff change.diff

# 두 git ref 비교 (head 기본값: 작업 트리)
npx --yes github:lovesm0631-glitch/lockdiff --base-ref origin/main --head-ref HEAD

# git diff를 파이프로
git diff -- package-lock.json pnpm-lock.yaml yarn.lock | npx --yes github:lovesm0631-glitch/lockdiff
```

저장소를 클론한 뒤 `npm install` 하면 `npx lockdiff …`도 됩니다(`prepare` 스크립트가 `lib/`를 빌드).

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
          # policy: lockdiff.policy.json       # Pro
          # baseline: .lockdiff-baseline.json  # Pro
          # license: ${{ secrets.LOCKDIFF_LICENSE }}  # Pro
```

Action은 LockDiff를 실행하고, Markdown 표를 job summary에 쓰고, PR 코멘트를 하나 올리거나 갱신하고, `lockdiff-out/`(Markdown·JSON·HTML 리포트)을 아티팩트로 올리고, 게이트를 통과하지 못하면 잡을 실패시킵니다. 모노레포에서는 `lockfile: apps/web/package-lock.json`을 넘기세요.

---

## CLI 레퍼런스

```
lockdiff [options] <base-lockfile> <head-lockfile>
lockdiff [options] <lockfile>                     인벤토리 점검
lockdiff --diff <file|-> [options]                통합 diff 입력
lockdiff --base-ref <ref> [--head-ref <ref>]      git ref (git show)
```

| 옵션 | 의미 |
| --- | --- |
| `--format terminal\|markdown\|json\|html` | stdout 출력 형식(기본 `terminal`) |
| `--out <dir>` | `<dir>/lockdiff-report.md` · `.json` · `.html`도 저장 |
| `--fail-on high\|medium\|low\|info\|never` | CI 게이트(기본: 정책 `failOn` = `high`). 새 플래그가 이 이상이면 종료 코드 1 |
| `--package-json <file>` | `yarn.lock`용 `package.json`(직접/간접 구분) |
| `--type npm\|pnpm\|yarn` | 파일 이름이 특이할 때 형식 지정 |
| `--registry` | 변경된 패키지의 npm 레지스트리 메타 조회(라이선스가 없는 lockfile의 라이선스, 압축 전 크기). 최대 150개, 각 5초 타임아웃 |
| `--no-color` | 색 없는 터미널 출력(`NO_COLOR`도 존중) |
| `--template` | Policy Pack 템플릿 출력(무료) |
| `--policy <file.json>` | **Pro** — Policy Pack |
| `--baseline <report.json>` | **Pro** — 이전 JSON 리포트의 항목을 기존(known)으로 표시 |
| `--title`, `--for`, `--by`, `--accent`, `--confidential`, `--lang en\|ko` | **Pro** — 화이트라벨 HTML 감사 리포트 옵션 |
| `--license <key>` | **Pro** 라이선스 키(또는 `LOCKDIFF_LICENSE`) |

종료 코드: `0` 통과 · `1` 게이트 실패 · `2` 사용법 오류·읽을 수 없는 lockfile·Pro 키 거절. 인벤토리 모드(단일 lockfile)는 게이트를 평가하지 않습니다.

---

## Pro — Policy Pack · 베이스라인 · 화이트라벨 리포트 ($9 한 번)

CLI·GitHub Action·웹 분석기는 무료(MIT)입니다. Pro는 웹과 CLI에 세 가지를 더합니다. 라이선스 키는 Gumroad 키이며 fail-closed로 확인하고 키당 3대 기기까지입니다. Pro 구매: https://lockdiff.vercel.app/ko/pro

### Policy Pack (`--policy` / 웹 Policy Pack 박스)

```json
{
  "version": 1,
  "name": "Acme frontend policy",
  "failOn": "high",
  "rules": {
    "installScript": { "enabled": true, "severity": "high", "allow": ["esbuild", "@swc/*"] },
    "licenseChange": { "enabled": true, "severity": "high", "blocked": ["AGPL-*", "GPL-*", "SSPL-*", "UNLICENSED"], "warn": ["LGPL-*", "MPL-*"], "allow": [], "flagNew": true, "flagUnknown": true },
    "nativeBuild": { "enabled": true, "severity": "medium", "allow": [] },
    "sizeSurge": { "enabled": true, "severity": "medium", "maxAdded": 25, "maxNetPercent": 20, "maxUnpackedMb": 10 },
    "registryChange": { "enabled": true, "severity": "high", "allowedHosts": ["registry.npmjs.org", "registry.yarnpkg.com", "npm.acme.internal"] },
    "deprecated": { "enabled": true, "severity": "low" }
  },
  "ignore": [{ "rule": "install-script", "package": "sharp", "reason": "reviewed" }],
  "customRules": [
    { "id": "no-analytics", "title": "No analytics packages", "severity": "high", "match": { "namePattern": "^analytics-" }, "message": "analytics package added" }
  ]
}
```

- `allow`, `ignore[].package`, `blocked`, `warn`, `allowedHosts`에 글롭(`*`, `?`) 사용.
- `customRules[].match`: `name`(글롭), `namePattern`(정규식), `versionPattern`(정규식), `licensePattern`(글롭), `kind`(`added`/`updated`/`removed`), `sourceKind`(`registry`, `git`, `url`, `file`, `alias`, `workspace`), `direct`, `hasInstallScript`, `native`.
- 잘못된 팩은 문제 필드를 정확히 알려 주고 거부됩니다(CLI 종료 코드 2, 웹은 메시지만 보여주고 이전 정책 유지).

### 베이스라인 (`--baseline` / 웹 Baseline 박스)

JSON 리포트(`lockdiff-report.json` 또는 웹 **JSON 리포트** 내려받기)를 저장해 두고 다음 실행에 넘기세요. 서명(`rule|name@version`)이 그 리포트에 이미 있는 항목은 **기존(known)**으로 표시되고 판정·게이트에서 빠집니다 — 신규 항목만 셉니다. 웹에서는 Baseline 박스에서 파일을 올리면 `baseline` 태그가 붙습니다.

### 화이트라벨 감사 리포트 (`--title --for --by --accent --confidential --lang` / 웹 Audit report 박스)

제목·제출 대상(고객)·작성자·강조색·대외비 배지를 넣은 자체 완결형 인쇄용 HTML 리포트 — LockDiff 브랜드가 없고 “인쇄 → PDF로 저장”용 print CSS가 들어 있습니다. 옵션 없이 만드는 HTML 리포트는 일반 LockDiff 헤더를 씁니다.

### CLI에서 Pro 활성화

```bash
LOCKDIFF_LICENSE=YOUR-KEY npx --yes github:lovesm0631-glitch/lockdiff base.json head.json \
  --policy lockdiff.policy.json --out lockdiff-out
```

CLI 라이선스 확인은 fail-closed입니다. `LOCKDIFF_GUMROAD_PRODUCT_ID`의 상품 ID로 Gumroad `/v2/licenses/verify`를 호출하며, 유효한 키 없이는 `--policy`·`--baseline`·화이트라벨 옵션을 거절합니다.

---

## 한계 — 플래그를 믿기 전에 꼭 읽으세요

- **취약점 스캐너가 아닙니다.** CVE·보안 권고 DB를 조회하지 않고 점수를 매기지 않습니다. `npm audit`이나 OSV와 함께 쓰세요.
- **lockfile 메타데이터만 읽습니다.** 형식이 기록하지 않는 것(yarn 라이선스·스크립트, pnpm 라이선스)은 추측하지 않고 그렇다고 말합니다. `--registry`로 변경된 패키지의 npm 메타를 가져올 수 있습니다.
- **설치 스크립트 플래그는 스크립트가 있다는 사실만 압니다. 무엇을 하는지는 모릅니다.**
- **네이티브 빌드 탐지는 휴리스틱입니다**(gypfile, node-gyp/prebuild-install 의존, 플랫폼 바이너리, 알려진 네이티브 이름).
- **용량 급증은 기본이 패키지 수 기준**이고, 압축 전 크기는 레지스트리 메타를 조회했을 때만 씁니다.
- **git diff 부분 분석은 부분적입니다:** git이 비슷한 lockfile 줄을 예상 밖으로 정렬할 수 있어 수치는 diff에 보이는 패키지만, 직접/간접 구분과 트리는 없습니다. CI에서는 두 파일 또는 `--base-ref` 모드를 쓰세요.
- **플래그는 “한번 더 들여다볼 이유”이지 안전 판정이 아닙니다.**

## 개인정보

- 웹: 파싱·분석은 전부 브라우저 탭 안에서 실행되고 파일은 업로드되지 않으며, 페이지는 분석·서드파티 리소스를 불러오지 않습니다. 유일한 쿠키는 Pro 활성화 성공 시 `/api/verify-license`가 설정하는 http-only `ld_pro` 쿠키(구매 이메일·구매 ID, 키는 저장 안 함)입니다.
- CLI: 로컬에서 실행됩니다. `--registry`일 때만 npm에, Pro 키를 넘겼을 때만 Gumroad에 접속합니다.
- Action: 내 러너에서 내 토큰으로 실행됩니다.

## 개발

```bash
npm install                 # lib/도 빌드 (prepare → scripts/build-lib.mjs)
npm run build               # lib + dist(사이트·자산·API 함수) + 샘플 검증
npm test                    # 단위 테스트(파서·5대 플래그·분석·정책·베이스라인·diff-only·리포트) + API + SEO
npm run test:cli            # 빌드된 CLI를 실제 프로세스로 실행(두 파일, diff, stdin, git ref, Pro 게이트…)
npm run e2e                 # 로컬 Playwright E2E (데스크톱 1280 + 모바일 360/390/412 + Pro 흐름)
node tools/make-fixtures.mjs  # 결정적 lockfile 픽스처 + 웹 내장 샘플 재생성
python3 tools/make-og.py    # OG 이미지 + 파비콘 재생성
```

## 라이선스

MIT
