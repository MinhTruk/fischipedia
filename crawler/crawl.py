#!/usr/bin/env python3
"""Incremental crawler for fischipedia.org.

- Breadth-first discovery from the wiki home page and its hub pages.
- One parsed JSON file per article in data/pages/.
- state.json holds a content hash per page, so an unchanged page is skipped
  after a cheap HEAD-less body check (hash compare) and nothing gets duplicated.
- Writes data/crawl-report.json with found / fetched / unchanged / failed counts.

Usage:
    python crawler/crawl.py                # full crawl, resume from state
    python crawler/crawl.py --limit 50     # small test run
    python crawler/crawl.py --max-pages 500
"""
from __future__ import annotations

import argparse
import concurrent.futures as cf
import hashlib
import json
import os
import random
import sys
import time
from pathlib import Path

import fischwiki as fw

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
PAGES = DATA / "pages"
STATE_PATH = DATA / "state.json"

SEEDS = [
    "Fisch Wiki", "Fisch", "Fish", "Fishing Rods", "Fishing Rod", "Bait", "Guide",
    "Mutations", "Spears", "Harpoon Guns", "Locations", "Boats", "Weather", "Events",
    "NPCs", "Shop", "Items", "Codes", "Enchanting", "Enchantment", "Enchant Relic",
    "Badges", "Companions", "Status Effects", "Bobbers", "Titles", "Lanterns",
    "Skins", "Emotes", "Version History", "Crafting", "Quests", "Totems", "Relics",
    "Fishing", "Islands", "Seasons", "Weekly Updates", "Offhand", "Trinkets",
]

def skip(title: str) -> bool:
    """Skip non-article namespaces. Category: pages are kept out of the article
    store but are still read for classification via catlinks."""
    return any(title.strip().lower().startswith(p) for p in fw.SKIP_PREFIXES)


def load_json(p: Path, default):
    try:
        return json.loads(p.read_text())
    except Exception:
        return default


def save_json(p: Path, obj):
    p.parent.mkdir(parents=True, exist_ok=True)
    tmp = p.with_suffix(p.suffix + ".tmp")
    tmp.write_text(json.dumps(obj, ensure_ascii=False, indent=1, sort_keys=True))
    tmp.replace(p)


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--limit", type=int, default=0, help="stop after N new pages")
    ap.add_argument("--max-pages", type=int, default=0, help="cap total pages visited")
    ap.add_argument("--workers", type=int, default=8)
    args = ap.parse_args()

    PAGES.mkdir(parents=True, exist_ok=True)
    state = load_json(STATE_PATH, {"pages": {}, "failed": {}, "seen": []})
    done: dict = state["pages"]
    failed: dict = state["failed"]
    seen: set[str] = set(state.get("seen") or [])

    queue: list[str] = []
    queued: set[str] = set()
    for s in SEEDS:
        if s not in seen and s not in queued:
            queue.append(s)
            queued.add(s)

    report = {
        "startedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "found": 0, "fetched": 0, "unchanged": 0, "redirects": 0,
        "failed": 0, "robotsBlocked": 0, "apiNote": fw.API_BLOCKED_NOTE,
    }
    visited = 0
    new_pages = 0
    t0 = time.time()

    def work(title: str):
        path = "/wiki/" + title.replace(" ", "_")
        try:
            html, status = fw.fetch(path)
        except fw.FetchError as e:
            return title, None, ("robots" if e.status == "robots-disallow" else str(e.status))
        if not html:
            return title, None, str(status)
        digest = hashlib.sha256(html.encode("utf-8", "replace")).hexdigest()[:16]
        return title, (html, digest), None

    while queue:
        batch, queue = queue[: max(args.workers * 3, 24)], queue[max(args.workers * 3, 24):]
        batch = [t for t in batch if not skip(t)]
        with cf.ThreadPoolExecutor(max_workers=args.workers) as ex:
            results = list(ex.map(work, batch))
        for title, payload, err in results:
            visited += 1
            seen.add(title)
            if err:
                if err == "404" or err == "410":
                    failed[title] = {"status": err, "at": report["startedAt"]}
                    report["failed"] += 1
                elif err == "robots":
                    report["robotsBlocked"] += 1
                else:
                    failed[title] = {"status": err, "at": report["startedAt"]}
                    report["failed"] += 1
                continue
            html, digest = payload
            prev = done.get(title)
            if prev and prev.get("hash") == digest:
                report["unchanged"] += 1
            else:
                try:
                    page = fw.parse_page(title, html)
                except Exception as e:  # parse failure must be visible, not silent
                    failed[title] = {"status": f"parse:{type(e).__name__}", "at": report["startedAt"]}
                    report["failed"] += 1
                    continue
                if page["redirect"]:
                    report["redirects"] += 1
                    done[title] = {"hash": digest, "redirect": True, "file": None}
                    continue
                page["id"] = page["title"]
                page["fetchedAt"] = report["startedAt"]
                save_json(PAGES / (page["slug"] + ".json"), page)
                done[title] = {"hash": digest, "file": page["slug"] + ".json", "updatedAt": page["updatedAt"]}
                report["fetched"] += 1
                new_pages += 1
            for link in discovered_links(html):
                if link not in seen and link not in queued and not skip(link):
                    queue.append(link)
                    queued.add(link)
        report["found"] = len(seen)
        state["seen"] = sorted(seen)
        state["pages"] = done
        state["failed"] = failed
        save_json(STATE_PATH, state)
        print(
            f"[crawl] visited={visited} seen={len(seen)} queue={len(queue)} "
            f"fetched={report['fetched']} unchanged={report['unchanged']} failed={report['failed']} "
            f"({time.time() - t0:.0f}s)",
            flush=True,
        )
        if args.limit and new_pages >= args.limit:
            print("[crawl] limit reached", flush=True)
            break
        if args.max_pages and visited >= args.max_pages:
            print("[crawl] max-pages reached", flush=True)
            break
        time.sleep(random.uniform(0.05, 0.15))

    report["finishedAt"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    report["pagesStored"] = len([1 for v in done.values() if v.get("file")])
    save_json(DATA / "crawl-report.json", report)
    print(json.dumps(report, indent=2), flush=True)
    return 0


def discovered_links(html: str) -> list[str]:
    """Cheap link discovery from raw HTML: no full parse needed."""
    import re
    from urllib.parse import unquote

    links = []
    for m in re.finditer(r'href="/wiki/([^"?#:]+)"', html):
        links.append(unquote(m.group(1)).replace("_", " "))
    return links


if __name__ == "__main__":
    sys.exit(main())
