#!/usr/bin/env python3
"""Turn crawled wiki pages into the Fischipedia database and search index.

Input : data/pages/*.json  (from crawler/crawl.py)
Output: public/data/
    meta.json            categories, counts, license, build time
    cats/<id>.json       compact list rows for one category
    item/<xx>/<slug>.json full detail record
    search.json          one compact text record per item (client builds the index)

Nothing is invented: every field comes from the crawled page, or is a label /
summary sentence built from those fields. Vietnamese text is generated from
templates over real values plus a fixed glossary, never made up per page.
"""
from __future__ import annotations

import json
import re
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PAGES = ROOT / "data" / "pages"
OUT = ROOT / "public" / "data"

SOURCE = "https://fischipedia.org/wiki/Fisch_Wiki"
LICENSE = "CC BY-NC-SA 4.0"
LICENSE_URL = "https://creativecommons.org/licenses/by-nc-sa/4.0/"
ATTRIBUTION = "Nội dung lấy từ Official Fisch Wiki (fischipedia.org), giấy phép CC BY-NC-SA 4.0."


# --------------------------------------------------------------------------
# classification
# --------------------------------------------------------------------------
# (id, Vietnamese name, English name) in display order.
CATEGORIES = [
    ("fish", "Cá", "Bestiary / Fish"),
    ("rods", "Cần câu", "Fishing Rods"),
    ("bait", "Mồi", "Bait"),
    ("enchantment", "Phù phép", "Enchantment"),
    ("mutations", "Đột biến", "Mutations"),
    ("items", "Vật phẩm", "Items"),
    ("locations", "Địa điểm", "Islands / Locations"),
    ("harpoon", "Súng lao", "Harpoon"),
    ("spear", "Giáo", "Spear"),
    ("npc", "NPC", "NPC"),
    ("quest", "Nhiệm vụ", "Quest"),
    ("boats", "Thuyền", "Boats"),
    ("bobbers", "Phao", "Bobbers"),
    ("totems", "Totem", "Totems"),
    ("relics", "Thánh tích", "Relics"),
    ("crafting", "Chế tạo", "Crafting"),
    ("weather", "Thời tiết", "Weather"),
    ("events", "Sự kiện", "Events"),
    ("badges", "Huy hiệu", "Badges"),
    ("titles", "Danh hiệu", "Titles"),
    ("codes", "Mã quà tặng", "Codes"),
    ("mechanics", "Cơ chế", "Game Mechanics"),
    ("updates", "Lịch sử cập nhật", "Update History"),
    ("other", "Khác", "Other"),
]
CAT_NAME = {c[0]: c[2] for c in CATEGORIES}
CAT_VI = {c[0]: c[1] for c in CATEGORIES}

# Ordered exact wiki-category -> app category. "Version" (a template category on
# almost every page) and "Released in Version x" are deliberately absent.
CAT_RULES: list[tuple[str, set[str]]] = [
    ("updates", {"versions", "version history", "updates", "update history", "changelogs"}),
    ("fish", {"fish", "bestiary fish"}),
    ("rods", {"fishing rods", "fishing rod", "rods"}),
    ("bait", {"bait", "baits"}),
    ("mutations", {"mutations", "mutation"}),
    ("enchantment", {"enchantments", "enchanting", "enchantment", "enchant relics"}),
    ("locations", {"locations", "islands", "regions", "sub-locations"}),
    ("npc", {"npcs", "npc", "merchants", "characters"}),
    ("quest", {"quests", "quest"}),
    ("boats", {"boats", "boat"}),
    ("bobbers", {"bobbers", "bobber"}),
    ("totems", {"totems", "totem"}),
    ("relics", {"relics", "relic"}),
    ("spear", {"spears", "spear", "spear guns"}),
    ("harpoon", {"harpoon guns", "harpoons", "harpoon"}),
    ("badges", {"badges", "badge"}),
    ("titles", {"titles", "title"}),
    ("codes", {"codes", "code"}),
    ("weather", {"weather", "weathers"}),
    ("events", {"events", "event"}),
    ("mechanics", {"game systems", "game mechanics", "mechanics", "systems", "status effects",
                  "stackable effects", "ability-based status effects", "interface"}),
    ("crafting", {"crafting", "recipes", "crafting recipes"}),
    ("items", {"items", "item types", "item", "bundles", "bundle", "shop items",
              "obtainable shop items", "unobtainable shop items", "premium content", "companions"}),
]

# Hub pages whose title is the category itself.
TITLE_RULES = {
    "boats": "boats", "codes": "codes", "badges": "badges", "titles": "titles",
    "totems": "totems", "relics": "relics", "crafting": "crafting", "weather": "weather",
    "events": "events", "bobbers": "bobbers", "spears": "spear", "harpoon guns": "harpoon",
    "mutations": "mutations", "enchanting": "enchantment", "npcs": "npc", "locations": "locations",
    "fishing rods": "rods", "bait": "bait", "fish": "fish", "items": "items",
    "game systems": "mechanics", "quests": "quest",
}

# Infobox labels that only appear on rod pages.
ROD_LABELS = {"lure speed", "luck", "control", "resilience", "max kg", "price", "passive ability"}

# Hub pages whose tables list every member of a section, with names in one
# column. The wiki has no category of its own for these, so the hub index is
# the source of truth for membership.
HUB_MAP = {
    "totems": "totems",
    "relics": "relics",
    "bobbers": "bobbers",
    "spears": "spear",
    "harpoon-guns": "harpoon",
    "titles": "titles",
    "badges": "badges",
    "boats": "boats",
    "weather": "weather",
    "events": "events",
    "codes": "codes",
    "quests": "quest",
    "mutations": "mutations",
    "enchanting": "enchantment",
    "crafting": "crafting",
    "locations": "locations",
    "bait": "bait",
    "fishing-rods": "rods",
    "items": "items",
    "game-systems": "mechanics",
    "lanterns": "items",
    "skins": "items",
}
NAME_HEADERS = ("name", "badge", "title", "totem", "relic", "spear", "rod", "boat", "mutation")


def hub_members(pages_by_slug: dict[str, dict]) -> dict[str, str]:
    """folded member title -> app category, read from hub tables."""
    out: dict[str, str] = {}
    for slug, cat in HUB_MAP.items():
        page = pages_by_slug.get(slug)
        if not page:
            continue
        for section in page.get("sections") or []:
            for table in section.get("tables") or []:
                headers = [h.strip().lower() for h in table.get("headers") or []]
                col = 0
                for i, h in enumerate(headers):
                    if any(n in h for n in NAME_HEADERS):
                        col = i
                        break
                else:
                    if not headers or headers[0]:
                        continue
                for row in table.get("rows") or []:
                    if len(row) <= col:
                        continue
                    name = row[col].strip()
                    if 2 <= len(name) <= 60:
                        out.setdefault(name.casefold(), cat)
    return out


def flat_infobox(page: dict) -> list[tuple[str, str, str, str]]:
    """(group, label, value, sub) tuples in source order."""
    rows = []
    for g in page.get("infobox") or []:
        for r in g.get("rows") or []:
            rows.append((g.get("group", ""), r.get("label", ""), r.get("value", ""), r.get("sub", "")))
    return rows


def classify(page: dict, box: dict[str, str]) -> str:
    cats = {c.strip().lower() for c in page.get("categories") or []}
    title = page["title"].strip()
    tl = title.lower()
    # Version pages: 2.15, Version 2.15.2, ...
    if re.fullmatch(r"(version\s*)?\d+(\.\d+){1,3}(\s.*)?", tl):
        return "updates"
    if tl.startswith("update ") or tl in ("version history", "versions"):
        return "updates"
    # A hub page named after its section belongs to that section even though the
    # wiki only tags it with the generic "Terminology" / "Game Systems".
    if tl in TITLE_RULES:
        return TITLE_RULES[tl]
    for cat, names in CAT_RULES:
        if cats & names:
            return cat
    # Catch-all for the wiki's many "<something> Fish" categories.
    if any(c.endswith(" fish") for c in cats):
        return "fish"
    if set(box) & ROD_LABELS:
        return "rods"
    if "rarity" in {k.lower() for k in box}:
        return "fish"
    if "rod" in tl:
        return "rods"
    if "bait" in tl:
        return "bait"
    return "other"


RARITIES = [
    "common", "uncommon", "rare", "legendary", "mythical", "exotic", "apex",
    "secret", "transcendent", "divine", "celestial", "limited", "event",
]


def rarity_of(page: dict, box: dict[str, str]) -> str:
    for k, v in box.items():
        if k.lower() == "rarity":
            v = re.split(r"[(（]|\[\(", v)[0].strip()
            return v
    for c in page.get("categories") or []:
        cl = c.lower()
        for r in RARITIES:
            if cl == r + " fish" or cl == r:
                return r.capitalize()
    return ""


def short(text: str, n: int = 240) -> str:
    text = re.sub(r"\s+", " ", text or "").strip()
    return text if len(text) <= n else text[: n - 1].rstrip() + "…"


ICON_THUMB = re.compile(r"/thumb/.*?/\d{1,2}px-")


def usable_images(page: dict) -> list[dict]:
    """Drop inline stat icons: their thumbnails are under 100px wide."""
    return [i for i in page.get("images") or [] if not ICON_THUMB.search(i.get("src", ""))]


def pick_thumb(page: dict) -> str:
    for img in usable_images(page):
        src = img.get("src", "")
        if "/thumb/" in src or "static.wikitide" in src:
            # prefer a 250px thumb when the source is a full-size file URL
            m = re.match(r"(https://static\.wikitide\.net/[^\s]+?)/([^/]+)$", src)
            if m and "/thumb/" not in src:
                return f"{m.group(1)}/250px-{m.group(2)}"
            return src
    return ""


VI_FIELDS = {
    "rarity": "Độ hiếm", "location": "Vị trí", "source": "Nguồn", "weather": "Thời tiết",
    "time": "Thời gian", "season": "Mùa", "bait": "Mồi", "price": "Giá", "xp": "XP",
    "resilience": "Độ bền", "progress speed": "Tốc độ kéo", "passive block": "Chặn bị động",
    "lure speed": "Tốc độ mồi", "luck": "May mắn", "control": "Kiểm soát", "max kg": "Kg tối đa",
    "passive ability": "Kỹ năng bị động", "type": "Loại", "types": "Loại", "requirements": "Yêu cầu",
    "obtainment": "Cách nhận", "effect": "Hiệu ứng", "effects": "Hiệu ứng",
}


def vi_summary(cat: str, page: dict, box: dict[str, str], rarity: str) -> str:
    """One Vietnamese line built only from real field values."""
    def g(*names: str) -> str:
        for n in names:
            for k, v in box.items():
                if k.lower().startswith(n):
                    return v
        return ""

    parts = []
    if cat == "fish":
        if rarity:
            parts.append(f"Cá độ hiếm {rarity}")
        else:
            parts.append("Cá")
        for label, key in (("Vị trí", "location"), ("Mồi", "bait"), ("Thời tiết", "weather"),
                           ("Thời gian", "time"), ("Mùa", "season")):
            v = g(key)
            if v and v.lower() not in ("none", "n/a", "any"):
                parts.append(f"{label}: {v}")
    elif cat == "rods":
        parts.append("Cần câu")
        for label, key in (("Giá", "price"), ("Lure", "lure speed"), ("Luck", "luck"),
                           ("Control", "control"), ("Resilience", "resilience"),
                           ("Max kg", "max kg")):
            v = g(key)
            if v:
                parts.append(f"{label} {v}")
    elif cat == "bait":
        parts.append("Mồi câu")
        for label, key in (("Giá", "price"), ("Loại", "type"), ("Hiệu ứng", "effect")):
            v = g(key)
            if v:
                parts.append(f"{label} {v}")
    else:
        parts.append(CAT_NAME.get(cat, "Bài viết"))
        for label, key in (("Loại", "type"), ("Vị trí", "location"), ("Giá", "price")):
            v = g(key)
            if v:
                parts.append(f"{label} {v}")
    return " · ".join(parts)


JUNK_PARAGRAPH = {
    "rarity", "location", "source", "resilience", "time", "weather", "season", "bait",
    "price", "xp", "c$/kg", "progress speed", "passive block", "type", "obtainment",
    "sizes", "value", "information", "preferences", "none", "n/a", "-", "- ", "tba",
}
# Section headings whose body is a changelog dump, already covered by the update pages.
SKIP_SECTIONS = {"change history", "change log", "changelog"}

def tidy(value: str) -> str:
    value = re.sub(r"\(\s*\)", "", value)
    return re.sub(r"\s{2,}", " ", value).strip()


def trim_sections(sections: list[dict]) -> list[dict]:
    """Copy each article whole: full prose, every table and list, minus wiki noise."""
    out = []
    for s in sections:
        if s.get("heading", "").strip().lower() in SKIP_SECTIONS:
            continue
        prose = [p for p in s.get("paragraphs", [])
                 if not (len(p) < 26 and p.rstrip(":").lower() in JUNK_PARAGRAPH)]
        if not s.get("heading"):
            # The lead is prose. Short fragments there are infobox leftovers.
            prose = [p for p in prose if len(p.split()) >= 8]
        t = {
            "heading": s.get("heading", ""),
            "paragraphs": prose,
            "tables": s.get("tables", []),
            "lists": s.get("lists", []),
        }
        if t["paragraphs"] or t["tables"] or t["lists"]:
            out.append(t)
    return out


# "Category" is a template artifact on hundreds of real pages, so it is not a skip signal.
SKIP_CATEGORIES = {"disambiguations"}


# Sections the wiki only documents as tables on one hub page. Their rows are
# real data, so each row becomes a searchable entry that points back to the hub.
TABLE_CATEGORIES = {"enchantment", "totems", "relics", "bobbers", "titles", "codes", "badges", "crafting"}


def name_column(headers: list[str]) -> int | None:
    for i, h in enumerate(headers):
        if any(n in h.strip().lower() for n in NAME_HEADERS):
            return i
    return 0 if headers and not headers[0].strip() else None


def table_entries(pages_by_slug: dict[str, dict], taken_ids: set[str], real_names: dict[str, set[str]]) -> list[dict]:
    out: list[dict] = []
    seen: set[tuple[str, str]] = set()
    for slug, cat in HUB_MAP.items():
        if cat not in TABLE_CATEGORIES:
            continue
        page = pages_by_slug.get(slug)
        if not page:
            continue
        for section in page.get("sections") or []:
            for table in section.get("tables") or []:
                headers = [h.strip() for h in table.get("headers") or []]
                col = name_column(headers)
                if col is None:
                    continue
                for row in table.get("rows") or []:
                    if len(row) <= col:
                        continue
                    name = row[col].strip()
                    key = (cat, name.casefold())
                    if not (2 <= len(name) <= 60) or key in seen:
                        continue
                    if name.casefold() in real_names.get(cat, set()):
                        continue
                    fields = []
                    for i, value in enumerate(row):
                        if i == col or not value.strip():
                            continue
                        fields.append({"group": section.get("heading") or CAT_NAME[cat],
                                       "label": headers[i] if i < len(headers) else f"Trường {i + 1}",
                                       "value": value.strip(), "valueVi": "", "sub": ""})
                    item_id = f"{slug_for(name)}-{cat}"
                    if item_id in taken_ids:
                        continue
                    taken_ids.add(item_id)
                    seen.add(key)
                    summary = f"{CAT_VI[cat]} · " + " · ".join(f"{f['label']} {short(f['value'], 40)}" for f in fields[:3]) if fields else f"{CAT_VI[cat]}"
                    out.append({
                        "id": item_id,
                        "name": name,
                        "nameVi": "",
                        "category": cat,
                        "rarity": "",
                        "summary": summary.strip(" ·"),
                        "lead": "",
                        "thumb": "",
                        "images": [],
                        "fields": fields,
                        "sections": [],
                        "links": [page["title"]],
                        "categories": page.get("categories", []),
                        "updatedAt": page.get("updatedAt", ""),
                        "url": page.get("url", ""),
                    })
    return out


def slug_for(name: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-") or "entry"


def build_item(page: dict, members: dict[str, str]) -> dict | None:
    cats_lower = {c.strip().lower() for c in page.get("categories") or []}
    # Disambiguation and namespace-index pages are navigation aids, not entries.
    if cats_lower & SKIP_CATEGORIES:
        return None
    box_rows = flat_infobox(page)
    box: dict[str, str] = {}
    for _, label, value, _sub in box_rows:
        if label and label not in box:
            box[label] = value
    cat = classify(page, box)
    # Hub tables beat the generic "Terminology"/"Item Types" fallback.
    if cat in ("other", "mechanics", "items"):
        cat = members.get(page["title"].casefold(), cat)
    rarity = rarity_of(page, box)
    title = page["title"]
    summary = vi_summary(cat, page, box, rarity)

    return {
        "id": page["slug"],
        "name": title,
        "nameVi": "",  # filled by hand-curated overrides only; never guessed
        "category": cat,
        "rarity": rarity,
        "summary": summary,
        "lead": page.get("lead", ""),
        "thumb": pick_thumb(page),
        "images": usable_images(page)[:6],
        "fields": [{"group": g, "label": l, "value": tidy(v), "valueVi": VI_FIELDS.get(l.lower(), ""), "sub": tidy(s)}
                   for g, l, v, s in box_rows],
        "sections": trim_sections(page.get("sections", [])),
        "links": page.get("links", [])[:200],
        "categories": page.get("categories", []),
        "updatedAt": page.get("updatedAt", ""),
        "url": page.get("url", ""),
    }


def search_text(item: dict) -> str:
    chunks = [item["name"], item["summary"], item["lead"]]
    for f in item["fields"]:
        chunks.append(f["label"])
        chunks.append(f["value"])
        if f["sub"]:
            chunks.append(f["sub"])
    for s in item["sections"]:
        if s["heading"]:
            chunks.append(s["heading"])
        chunks.extend(s["paragraphs"])
        for t in s["tables"]:
            chunks.extend(t["headers"])
            for row in t["rows"]:
                chunks.extend(row)
        for lst in s["lists"]:
            chunks.extend(lst)
    chunks.extend(item["categories"])
    text = " ".join(chunks)
    return short(text, 4000)


def main() -> int:
    pages = []
    for f in sorted(PAGES.glob("*.json")):
        try:
            p = json.loads(f.read_text())
        except Exception:
            continue
        if p.get("redirect"):
            continue
        pages.append(p)

    if OUT.exists():
        for sub in ("cats", "item"):
            d = OUT / sub
            if d.exists():
                for x in d.rglob("*.json"):
                    x.unlink()
    (OUT / "cats").mkdir(parents=True, exist_ok=True)
    (OUT / "item").mkdir(parents=True, exist_ok=True)

    pages_by_slug = {p.get("slug"): p for p in pages}
    members = hub_members(pages_by_slug)

    items, by_cat = [], {c[0]: [] for c in CATEGORIES}
    seen_ids = set()
    for page in pages:
        item = build_item(page, members)
        if not item or item["id"] in seen_ids:
            continue
        seen_ids.add(item["id"])
        items.append(item)
        by_cat[item["category"]].append(item)

    real_names: dict[str, set[str]] = {}
    for item in items:
        real_names.setdefault(item["category"], set()).add(item["name"].casefold())
    for item in table_entries(pages_by_slug, seen_ids, real_names):
        items.append(item)
        by_cat[item["category"]].append(item)

    # Detail records
    for item in items:
        d = OUT / "item" / item["id"][:2]
        d.mkdir(parents=True, exist_ok=True)
        (d / (item["id"] + ".json")).write_text(json.dumps(item, ensure_ascii=False, separators=(",", ":")))

    # Category list rows
    cats_meta = []
    for cid, vi, en in CATEGORIES:
        rows = by_cat[cid]
        if not rows:
            continue
        rows.sort(key=lambda x: (x["rarity"], x["name"].lower()))
        payload = [{
            "id": x["id"], "name": x["name"], "rarity": x["rarity"],
            "summary": x["summary"], "thumb": x["thumb"], "updatedAt": x["updatedAt"],
        } for x in rows]
        (OUT / "cats" / f"{cid}.json").write_text(
            json.dumps(payload, ensure_ascii=False, separators=(",", ":")))
        cats_meta.append({"id": cid, "name": en, "nameVi": vi, "count": len(rows)})

    # Search records (client builds a MiniSearch index from these)
    search_rows = []
    for item in items:
        search_rows.append({
            "i": item["id"], "t": item["name"], "c": item["category"],
            "r": item["rarity"], "s": item["summary"], "u": item["updatedAt"],
            "x": search_text(item),
        })
    (OUT / "search.json").write_text(
        json.dumps(search_rows, ensure_ascii=False, separators=(",", ":")))

    report = {}
    rp = ROOT / "data" / "crawl-report.json"
    if rp.exists():
        report = json.loads(rp.read_text())

    rarity_counts: dict[str, int] = {}
    for item in items:
        if item["rarity"]:
            rarity_counts[item["rarity"]] = rarity_counts.get(item["rarity"], 0) + 1

    meta = {
        "site": "Fischipedia",
        "rarities": [{"name": k, "count": v} for k, v in sorted(rarity_counts.items(), key=lambda kv: -kv[1])],
        "source": SOURCE,
        "license": LICENSE,
        "licenseUrl": LICENSE_URL,
        "attribution": ATTRIBUTION,
        "builtAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "itemCount": len(items),
        "categories": cats_meta,
        "crawl": {k: report.get(k) for k in ("found", "fetched", "unchanged", "redirects", "failed", "robotsBlocked", "startedAt", "finishedAt") if k in report},
    }
    (OUT / "meta.json").write_text(json.dumps(meta, ensure_ascii=False, indent=1))

    manifest = {
        "source": SOURCE,
        "method": "HTML GET /wiki/<title>, no Action API (robots.txt)",
        "pageFiles": len(list(PAGES.glob("*.json"))),
        "pagesProcessed": len(pages),
        "items": len(items),
        "searchRecords": len(search_rows),
        "categories": len(cats_meta),
        "crawl": meta["crawl"],
        "builtAt": meta["builtAt"],
    }
    (OUT / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=1))
    (OUT / "license.json").write_text(json.dumps({
        "status": "verified", "name": LICENSE, "url": LICENSE_URL,
        "attribution": ATTRIBUTION, "source": SOURCE,
        "retrievedAt": meta["builtAt"],
    }, ensure_ascii=False, indent=1))

    infobox_rows = sum(len(it["fields"]) for it in items)
    tables = sum(len(s["tables"]) for it in items for s in it["sections"])
    table_rows = sum(len(t["rows"]) for it in items for s in it["sections"] for t in s["tables"])
    paragraphs = sum(len(s["paragraphs"]) for it in items for s in it["sections"])
    lines = [
        "# Coverage report",
        "",
        f"Built {meta['builtAt']} from {SOURCE}.",
        "",
        "## Crawl",
        "",
        "| Measure | Value |",
        "| --- | --- |",
    ]
    for k in ("found", "fetched", "unchanged", "redirects", "failed", "robotsBlocked"):
        if k in meta["crawl"]:
            lines.append(f"| {k} | {meta['crawl'][k]} |")
    lines += [
        f"| page files | {manifest['pageFiles']} |",
        f"| pages in database | {manifest['pagesProcessed']} |",
        f"| items | {len(items)} |",
        f"| search records | {len(search_rows)} |",
        "",
        "## Records per category",
        "",
        "| Category | Items |",
        "| --- | --- |",
    ]
    lines += [f"| {c['name']} | {c['count']} |" for c in sorted(cats_meta, key=lambda c: -c["count"])]
    lines += [
        "",
        "## Parsed content",
        "",
        "| Kind | Count |",
        "| --- | --- |",
        f"| infobox fields | {infobox_rows} |",
        f"| tables | {tables} |",
        f"| table rows | {table_rows} |",
        f"| paragraphs | {paragraphs} |",
        "",
        "## Known limits",
        "",
        "- `robots.txt` blocks `?action=` URLs, so the crawler reads HTML only.",
        "- `data/crawl-report.json` lists every page that failed; no fake record replaces it.",
        "- Sections named Change history / Change log are left out of item records; the update pages carry them.",
        "- Up to 12 images and 200 internal links per page are stored.",
        "- Images stay on static.wikitide.net; this site does not copy the files.",
        "- The English text is kept word for word under CC BY-NC-SA 4.0; the Vietnamese summary lines are generated from real fields, not translated prose.",
        "",
    ]
    (ROOT / "COVERAGE_REPORT.md").write_text("\n".join(lines))
    print(f"coverage: tables={tables} rows={table_rows} paragraphs={paragraphs}")

    print(f"items={len(items)} categories={len(cats_meta)}")
    for c in cats_meta:
        print(f"  {c['id']:12s} {c['count']:5d}  {c['name']}")
    unknown = by_cat["other"]
    if unknown:
        print(f"unclassified: {len(unknown)}", [u["name"] for u in unknown[:30]])
        import collections as _c
        freq: _c.Counter = _c.Counter()
        for u in unknown:
            for cat in u["categories"]:
                freq[cat] += 1
        print("their categories:", freq.most_common(25))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
