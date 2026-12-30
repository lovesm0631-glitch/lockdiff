"""Generates src/og.png (KO, 1200x630), src/og-en.png (EN), src/favicon.ico and src/favicon.svg
in the LockDiff palette. Needs Pillow + the Noto CJK font."""
import os
from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "src")
FONT = "/usr/share/fonts/pickle-hwp/NotoSansCJKkr-Regular.ttf"
MONO = "/usr/share/fonts/pickle-hwp/NotoSansMonoCJKkr-Regular.ttf"

BG = "#F5F6F8"
SURFACE = "#FFFFFF"
SURFACE2 = "#F7F7F8"
LINE = "#E3E1DF"
INK = "#1B1A19"
INK2 = "#484644"
MUTED = "#6B6966"
BRAND = "#4F46E5"
BRAND_DARK = "#3730A3"
BRAND_SOFT = "#EEF0FF"
BAD = "#C42B1C"
BAD_SOFT = "#FDE7E9"
WARN = "#8A5300"
WARN_SOFT = "#FFF4CE"
LOW = "#0F548C"
LOW_SOFT = "#EBF3FC"
OK = "#0E700E"
OK_SOFT = "#E8F5E8"

TEXT = {
    "ko": {
        "kicker": "lockfile diff를, 사람 말로.",
        "title1": "4,000줄 lockfile diff,",
        "title2": "대체 뭘 넣은 걸까?",
        "sub1": "설치 스크립트 · 라이선스 변경 · 네이티브 빌드 ·",
        "sub2": "용량 급증 · 레지스트리 변경을 근거와 함께.",
        "sub3": "업로드 0바이트 · 이 탭에서 실행 · CLI는 GitHub에서.",
        "chips": ["업로드 0바이트", "100% 로컬", "무료 · Pro $9 한 번"],
        "proof": "내장 샘플 실행 결과 · package-lock.json",
        "big": "+44 packages",
        "bigsub": "38 → 75 packages · +97.4%",
        "flags": [
            ("HIGH", "Install script", "4", BAD, BAD_SOFT),
            ("HIGH", "License change", "3", BAD, BAD_SOFT),
            ("HIGH", "Registry switch", "3", BAD, BAD_SOFT),
            ("MEDIUM", "Native build", "7", WARN, WARN_SOFT),
            ("MEDIUM", "Size surge", "1", WARN, WARN_SOFT),
            ("LOW", "Deprecated", "1", LOW, LOW_SOFT),
        ],
        "bottom": "not a vulnerability scanner · deterministic rules",
    },
    "en": {
        "kicker": "Read the lockfile, not the 4,000 lines.",
        "title1": "See what a lockfile diff",
        "title2": "actually added.",
        "sub1": "Install scripts · licence changes · native builds ·",
        "sub2": "size jumps · registry switches — with evidence.",
        "sub3": "0 bytes uploaded · runs in this tab · CLI runs from GitHub.",
        "chips": ["0 bytes uploaded", "100% local", "Free · Pro $9 once"],
        "proof": "Built-in sample run · package-lock.json",
        "big": "+44 packages",
        "bigsub": "38 → 75 packages · +97.4%",
        "flags": [
            ("HIGH", "Install script", "4", BAD, BAD_SOFT),
            ("HIGH", "License change", "3", BAD, BAD_SOFT),
            ("HIGH", "Registry switch", "3", BAD, BAD_SOFT),
            ("MEDIUM", "Native build", "7", WARN, WARN_SOFT),
            ("MEDIUM", "Size surge", "1", WARN, WARN_SOFT),
            ("LOW", "Deprecated", "1", LOW, LOW_SOFT),
        ],
        "bottom": "not a vulnerability scanner · deterministic rules",
    },
}


def font(size, mono=False):
    return ImageFont.truetype(MONO if mono else FONT, size)


def tw(draw, text, f, stroke=0):
    b = draw.textbbox((0, 0), text, font=f, stroke_width=stroke)
    return b[2] - b[0], b[3] - b[1]


def rounded(draw, box, r, fill=None, outline=None, width=1):
    draw.rounded_rectangle(box, radius=r, fill=fill, outline=outline, width=width)


def make_og(lang, out_name):
    t = TEXT[lang]
    img = Image.new("RGB", (1200, 630), BG)
    d = ImageDraw.Draw(img)

    # soft brand glow (top-left)
    glow = Image.new("RGB", (1200, 630), BG)
    gd = ImageDraw.Draw(glow)
    for i in range(160):
        a = 14 - int(14 * i / 160)
        gd.ellipse((60 - i * 3, -140 - i * 2, 560 + i * 4, 260 + i * 3), outline=None, fill=(235 + 0, 236, 255))
    # simple gradient strip instead of per-pixel glow (keeps Pillow fast)
    img = Image.new("RGB", (1200, 630), BG)
    d = ImageDraw.Draw(img)

    # top brand bar
    d.rectangle((0, 0, 1200, 10), fill=BRAND)

    x = 64
    d.text((x, 58), t["kicker"], font=font(22), fill=BRAND, stroke_width=1, stroke_fill=BRAND)

    f_title = font(54)
    d.text((x, 96), t["title1"], font=f_title, fill=INK, stroke_width=1, stroke_fill=INK)
    d.text((x, 164), t["title2"], font=f_title, fill=INK, stroke_width=1, stroke_fill=INK)

    f_sub = font(22)
    d.text((x, 254), t["sub1"], font=f_sub, fill=INK2)
    d.text((x, 286), t["sub2"], font=f_sub, fill=INK2)
    d.text((x, 326), t["sub3"], font=f_sub, fill=MUTED)

    # chips
    cx = x
    cy = 382
    f_chip = font(18)
    for c in t["chips"]:
        w, h = tw(d, c, f_chip)
        rounded(d, (cx, cy, cx + w + 28, cy + 38), 19, fill=SURFACE, outline=LINE, width=1)
        d.text((cx + 14, cy + 7), c, font=f_chip, fill=INK2)
        cx += w + 28 + 10

    # bottom URL
    f_url = font(19, mono=True)
    d.text((x, 566), "lockdiff.vercel.app", font=f_url, fill=BRAND_DARK)
    w, _ = tw(d, "lockdiff.vercel.app", f_url)
    d.text((x + w + 16, 566), "·  github.com/lovesm0631-glitch/lockdiff", font=f_url, fill=MUTED)

    # right proof card
    card = (668, 74, 1136, 556)
    d.rounded_rectangle((card[0] + 2, card[1] + 6, card[2] + 2, card[3] + 6), radius=22, fill="#E9E8EE")
    rounded(d, card, 22, fill=SURFACE, outline=LINE, width=1)
    px = card[0] + 24
    d.text((px, card[1] + 22), t["proof"], font=font(17), fill=MUTED)
    f_big = font(40)
    d.text((px, card[1] + 48), t["big"], font=f_big, fill=BRAND, stroke_width=1, stroke_fill=BRAND)
    d.text((px, card[1] + 102), t["bigsub"], font=font(18), fill=INK2)
    d.line((px, card[1] + 134, card[2] - 24, card[1] + 134), fill=LINE, width=1)

    fy = card[1] + 148
    f_sev = font(13)
    f_rule = font(19)
    f_cnt = font(20)
    for sev, rule, cnt, col, bg in t["flags"]:
        sw, _ = tw(d, sev, f_sev)
        rounded(d, (px, fy + 5, px + sw + 16, fy + 27), 6, fill=bg)
        d.text((px + 8, fy + 7), sev, font=f_sev, fill=col, stroke_width=0)
        d.text((px + sw + 28, fy + 1), rule, font=f_rule, fill=INK)
        cw, _ = tw(d, cnt, f_cnt)
        d.text((card[2] - 24 - cw, fy + 1), cnt, font=f_cnt, fill=MUTED, stroke_width=1, stroke_fill=MUTED)
        fy += 44

    d.text((px, card[3] - 36), t["bottom"], font=font(15), fill=MUTED)

    out = os.path.join(SRC, out_name)
    img.save(out, "PNG")
    print("wrote", out, img.size)


def make_favicon():
    svg = (
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">'
        f'<rect width="64" height="64" rx="14" fill="{BRAND}"/>'
        '<rect x="17" y="29" width="30" height="22" rx="5" fill="#fff"/>'
        '<path d="M23 29v-6a9 9 0 0 1 18 0v6" fill="none" stroke="#fff" stroke-width="5" stroke-linecap="round"/>'
        '<circle cx="32" cy="39" r="3.2" fill="#4F46E5"/><rect x="30.5" y="40" width="3" height="6" rx="1.5" fill="#4F46E5"/>'
        "</svg>\n"
    )
    with open(os.path.join(SRC, "favicon.svg"), "w", encoding="utf-8") as f:
        f.write(svg)

    img = Image.new("RGBA", (192, 192), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    rounded(d, (0, 0, 191, 191), 42, fill=BRAND)
    rounded(d, (51, 87, 141, 153), 15, fill="#FFFFFF")
    # shackle
    d.arc((69, 36, 123, 100), start=180, end=360, fill="#FFFFFF", width=15)
    d.rectangle((69, 68, 84, 92), fill="#FFFFFF")
    d.rectangle((108, 68, 123, 92), fill="#FFFFFF")
    d.ellipse((86, 105, 106, 125), fill=BRAND)
    d.rectangle((91, 118, 101, 138), fill=BRAND)
    ico = img.resize((48, 48), Image.LANCZOS)
    ico.save(os.path.join(SRC, "favicon.ico"), sizes=[(16, 16), (32, 32), (48, 48)])
    print("wrote favicon.svg + favicon.ico")


if __name__ == "__main__":
    make_og("ko", "og.png")
    make_og("en", "og-en.png")
    make_favicon()
