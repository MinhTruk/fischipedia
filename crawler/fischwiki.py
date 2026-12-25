"""Fetch and parse pages from fischipedia.org (Miraheze MediaWiki).

robots.txt allows plain /wiki/<Page> GETs but disallows any ?action= URL, so
the MediaWiki Action API is off limits for this crawler. We therefore parse
the rendered HTML of /wiki/<Page> and keep only structured facts.
"""
from __future__ import annotations

import re
import time
import urllib.robotparser

import requests
from bs4 import BeautifulSoup

BASE = "https://fischipedia.org"
UA = "FischipediaBot/1.0 (+offline encyclopedia; contact via GitHub Issues; respects robots.txt)"
API_BLOCKED_NOTE = "robots.txt disallows ?action= URLs; using /wiki/ HTML instead"

# Namespaces that are not encyclopedia articles.
SKIP_PREFIXES = (
    "special:", "file:", "template:", "module:", "user:", "talk:", "help:",
    "official_fisch_wiki:", "mediawiki:", "user talk:", "template talk:",
    "category talk:", "module talk:", "file talk:", "help talk:",
)

_session = requests.Session()
_session.headers.update({"User-Agent": UA, "Accept-Encoding": "gzip, deflate"})
_robots: urllib.robotparser.RobotFileParser | None = None


def robots() -> urllib.robotparser.RobotFileParser:
    """Robots rules fetched with our own UA (RobotFileParser.read() uses
    urllib's default UA and returns an empty rule set here)."""
    global _robots
    if _robots is None:
        rp = urllib.robotparser.RobotFileParser()
        r = requests.get(BASE + "/robots.txt", headers={"User-Agent": UA}, timeout=30)
        if r.status_code != 200:
            raise RuntimeError(
                f"robots.txt returned HTTP {r.status_code}. Refusing to crawl without robots rules."
            )
        rp.parse(r.text.splitlines())
        _robots = rp
    return _robots


def allowed(path: str) -> bool:
    return robots().can_fetch(UA, BASE + path)


class FetchError(Exception):
    def __init__(self, path: str, status: int | str):
        super().__init__(f"{path} -> {status}")
        self.path = path
        self.status = status


def fetch(path: str, retries: int = 3, timeout: int = 40) -> tuple[str, int]:
    """GET a wiki path. Returns (html, http_status). Raises FetchError."""
    if not allowed(path):
        raise FetchError(path, "robots-disallow")
    last: int | str = "network-error"
    for attempt in range(retries):
        try:
            r = _session.get(BASE + path, timeout=timeout)
            if r.status_code == 200:
                return r.text, 200
            if r.status_code in (301, 302, 404, 410):
                return "", r.status_code
            last = r.status_code
        except requests.RequestException as e:  # network / timeout
            last = type(e).__name__
        time.sleep(0.6 * (attempt + 1))
    raise FetchError(path, last)


IRRELEVANT = (
    ".navbox", "style", "script", "noscript",
    ".mw-editsection", ".noprint", ".toc", "#toc", ".hatnote",
    ".mw-references-wrap", ".reflist", ".reference", ".mw-cite-backlink",
    "sup.reference", ".printfooter", ".mw-empty-elt", ".mw-collapsible-toggle",
    ".ext-floatingui-content", ".ext-floatingui-reference",
)


def clean(text: str) -> str:
    text = text.replace("\u00a0", " ").replace("\u200e", "").replace("\u200b", "")
    text = re.sub(r"\s+", " ", text).strip()
    # get_text(" ") puts a space before punctuation split across tags.
    text = re.sub(r"\s+([,.;:!?])", r"\1", text)
    return re.sub(r"\(\s+", "(", text)


def slug(title: str) -> str:
    s = re.sub(r"[^a-z0-9]+", "-", title.lower()).strip("-")
    return s or "page"


def _cell_text(el) -> str:
    return clean(el.get_text(" ", strip=True))


def parse_table(table) -> dict | None:
    headers: list[str] = []
    rows: list[list[str]] = []
    for tr in table.select("tr"):
        ths = tr.find_all("th", recursive=False)
        tds = tr.find_all("td", recursive=False)
        if ths and not tds and not rows:
            headers = [_cell_text(t) for t in ths]
            continue
        cells = [_cell_text(c) for c in (ths + tds)]
        if any(cells):
            rows.append(cells)
    if not rows:
        return None
    if not headers:
        headers = [f"field{i + 1}" for i in range(len(rows[0]))]
    # Pad/trim every row to the header width so the JSON stays rectangular.
    w = len(headers)
    rows = [(r + [""] * w)[:w] for r in rows]
    return {"headers": headers, "rows": rows}


def parse_infobox(root) -> list[dict]:
    box = root.select_one(".infobox")
    if not box:
        return []
    groups: list[dict] = []
    for grp in box.select(".infobox-group"):
        heading = grp.select_one(".heading")
        gname = clean(heading.get_text(" ", strip=True)) if heading else "General"
        rows = []
        for row in grp.select(".infobox-datarow"):
            label_el = row.select_one(".data-heading")
            value_el = row.select_one(".data-content")
            sub_el = row.select_one(".data-subcontent")
            if not label_el or not value_el:
                continue
            label = clean(label_el.get_text(" ", strip=True))
            value = clean(value_el.get_text(" ", strip=True))
            sub = clean(sub_el.get_text(" ", strip=True)) if sub_el else ""
            if not label:
                continue
            rows.append({"label": label, "value": value, "sub": sub})
        if rows:
            groups.append({"group": gname, "rows": rows})
    return groups


def parse_sections(root) -> list[dict]:
    sections: list[dict] = [{"heading": "", "paragraphs": [], "tables": [], "lists": []}]
    container = root.select_one(".mw-parser-output") or root
    for el in container.find_all(["h2", "h3", "h4", "p", "table", "ul", "ol"], recursive=True):
        # Skip anything nested in an element we already captured in full.
        if el.find_parent("table") and el.name != "table":
            continue
        # Infobox fields are <p class="data-heading">; they are not prose.
        if el.find_parent(class_="infobox"):
            continue
        if el.find_parent(["ul", "ol"]) and el.name in ("ul", "ol"):
            continue
        cur = sections[-1]
        if el.name in ("h2", "h3", "h4"):
            h = clean(el.get_text(" ", strip=True))
            if h and h.lower() not in ("contents", "navigation", "references"):
                sections.append({"heading": h, "paragraphs": [], "tables": [], "lists": []})
        elif el.name == "p":
            t = clean(el.get_text(" ", strip=True))
            if len(t) > 1:
                cur["paragraphs"].append(t)
        elif el.name == "table":
            if "infobox" in (el.get("class") or []):
                continue
            tb = parse_table(el)
            if tb and len(tb["rows"]) and len(tb["headers"]) > 1:
                cur["tables"].append(tb)
        else:  # ul / ol
            items = [clean(li.get_text(" ", strip=True)) for li in el.find_all("li", recursive=False)]
            items = [i for i in items if i]
            if items:
                cur["lists"].append(items)
    return [s for s in sections if s["paragraphs"] or s["tables"] or s["lists"]]


def parse_images(root, base: str = BASE) -> list[dict]:
    out, seen = [], set()
    for img in root.select("img"):
        # Skip inline stat icons (weather/bait/rarity glyphs), they are not artwork.
        if img.find_parent(class_=re.compile(r"^item", re.I)) or img.find_parent(class_=re.compile(r"rarity", re.I)):
            continue
        src = img.get("src") or img.get("data-src") or ""
        if not src:
            continue
        if src.startswith("//"):
            src = "https:" + src
        elif src.startswith("/"):
            src = base + src
        if not src.startswith("http") or src in seen:
            continue
        seen.add(src)
        out.append({"src": src, "alt": clean(img.get("alt") or "")})
        if len(out) >= 12:
            break
    return out


def internal_links(root) -> list[str]:
    out, seen = [], set()
    for a in root.select('a[href^="/wiki/"]'):
        href = a["href"][len("/wiki/"):]
        if any(ch in href for ch in "?#:"):
            continue
        title = requests.utils.unquote(href).replace("_", " ")
        if title and title not in seen:
            seen.add(title)
            out.append(title)
    return out


def parse_page(title: str, html: str) -> dict:
    # Pull page metadata with cheap regexes, then parse only the article body.
    # Full Miraheze pages are ~1 MB of chrome; the body is a fraction of that.
    lastmod = ""
    m = re.search(r'id="footer-info-lastmod"[^>]*>(.*?)</li>', html, re.S)
    if m:
        t = re.search(r"on\s+(\d{1,2}\s+\w+\s+\d{4})", clean(re.sub(r"<[^>]+>", " ", m.group(1))))
        lastmod = t.group(1) if t else clean(re.sub(r"<[^>]+>", " ", m.group(1)))[:60]
    canonical = ""
    c = re.search(r'<link rel="canonical" href="([^"]+)"', html)
    if c:
        canonical = c.group(1)
    if not canonical:
        canonical = f"{BASE}/wiki/{requests.utils.quote(title.replace(' ', '_'))}"

    start = html.find('id="mw-content-text"')
    cat_at = html.find('id="catlinks"')
    # The category block sits right after the body and is a few KB at most;
    # keeping it in the slice is what makes automatic classification possible.
    end = (cat_at + 8000) if cat_at > start > 0 else (start + 1_500_000 if start > 0 else len(html))
    body = html[max(0, start - 200): end] if start > 0 else html
    soup = BeautifulSoup(body, "lxml")
    content = soup.select_one("#mw-content-text") or soup
    for sel in IRRELEVANT:
        for el in content.select(sel):
            el.decompose()

    is_redirect = bool(re.search(r'class="redirectMsg', html)) or bool(soup.select_one(".redirectMsg"))
    if is_redirect:
        target = soup.select_one('.redirectMsg a, #mw-content-text a')
        return {
            "title": title,
            "slug": slug(title),
            "url": canonical,
            "redirect": True,
            "redirectTo": clean(target.get_text(" ", strip=True)) if target else "",
            "categories": [], "infobox": [], "sections": [], "images": [],
            "links": [], "lead": "", "updatedAt": lastmod,
        }

    cats = []
    for a in soup.select("#catlinks a"):
        t = clean(a.get_text(" ", strip=True))
        if t and t.lower() != "categories" and not t.startswith("Category:"):
            cats.append(t)

    abs_link = soup.select_one("link[rel=canonical]")
    if abs_link and abs_link.get("href"):
        canonical = abs_link["href"]

    h1 = soup.select_one("h1.firstHeading")
    real_title = clean(h1.get_text(" ", strip=True)) if h1 else title

    infobox = parse_infobox(content)
    sections = parse_sections(content)
    images = parse_images(content)
    lead = ""
    for s in sections:
        if s["paragraphs"]:
            lead = " ".join(s["paragraphs"][:2])[:900]
            break

    return {
        "title": real_title,
        "slug": slug(real_title),
        "url": canonical,
        "redirect": False,
        "categories": cats,
        "infobox": infobox,
        "sections": sections,
        "images": images,
        "links": internal_links(content)[:300],
        "lead": lead,
        "updatedAt": lastmod,
    }


def page_title_from_path(path: str) -> str:
    return requests.utils.unquote(path[len("/wiki/"):]).replace("_", " ")
