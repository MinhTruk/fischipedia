// Search: MiniSearch over the crawl text, plus Vietnamese query expansion.
import MiniSearch from "minisearch";
import { QUERY_VI, VI_PHRASES } from "./labels.js";

export function fold(s) {
  return (s || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "d")
    .toLowerCase();
}

export function expandVi(query) {
  // Longest Vietnamese phrase first; unmatched words stay in `rest`.
  let rest = " " + fold(query) + " ";
  const extra = [];
  for (const phrase of VI_PHRASES) {
    const p = fold(phrase);
    if (rest.includes(" " + p)) {
      extra.push(QUERY_VI[phrase]);
      rest = rest.split(p).join(" ");
    }
  }
  return { rest: rest.replace(/\s+/g, " ").trim(), extra: extra.join(" ") };
}

// The text that actually matched, so highlight marks the same words as ranking.
export function highlightQuery(q) {
  const { rest, extra } = expandVi(q);
  return [rest, extra].filter(Boolean).join(" ") || q;
}

export function buildIndex(rows) {
  const idx = new MiniSearch({
    fields: ["t", "x", "s"],
    storeFields: ["t", "c", "r", "s", "u"],
    idField: "i",
    tokenize: (text) => fold(text).split(/[^a-z0-9$%]+/).filter(Boolean),
    processTerm: (t) => t,
    searchOptions: {
      boost: { t: 4, s: 2 },
      fuzzy: 0.2,
      prefix: true,
      combineWith: "AND",
    },
  });
  const docs = rows.map((r) => ({ i: r.i, t: r.t, c: r.c, r: r.r, s: r.s, u: r.u, x: fold(r.x) }));
  idx.addAll(docs);
  return { idx, byId: new Map(rows.map((r) => [r.i, r])), byName: new Map(rows.map((r) => [fold(r.t), r.i])) };
}

export function query(index, text, filters = {}) {
  const raw = text.trim();
  if (!raw) return [];
  const { rest, extra } = expandVi(raw);
  // Search the English meaning of Vietnamese words, not the Vietnamese spelling.
  const full = [rest, extra].filter(Boolean).join(" ") || raw;
  let results = index.idx.search(full, {
    combineWith: "AND",
    filter: (res) => {
      if (filters.category && res.c !== filters.category) return false;
      if (filters.rarity && res.r !== filters.rarity) return false;
      return true;
    },
  });
  if (!results.length && full !== raw) {
    results = index.idx.search(raw, {
      filter: (res) =>
        (!filters.category || res.c === filters.category) &&
        (!filters.rarity || res.r === filters.rarity),
    });
  }
  // An exact title match always leads, whatever the body text says.
  const exactId = index.byName.get(fold(raw));
  if (exactId) {
    const row = index.byId.get(exactId);
    const keep =
      row && (!filters.category || row.c === filters.category) && (!filters.rarity || row.r === filters.rarity);
    if (keep) {
      results = results.filter((r) => r.id !== exactId);
      results.unshift({ id: exactId, t: row.t, c: row.c, r: row.r, s: row.s, u: row.u, score: 1e6 });
    }
  }
  return results;
}

const STOP = new Set(["the", "and", "of", "in", "a", "an", "to", "is", "for", "on", "with"]);

export function tokensOf(text) {
  return fold(text)
    .split(/[^a-z0-9$%]+/)
    .filter((t) => t && !STOP.has(t));
}

// Snippet around the first query match inside the indexed body text.
export function snippet(row, q, len = 170) {
  const body = row.x || row.s || "";
  const flat = fold(body.replace(/\s+/g, " "));
  const terms = tokensOf(q).filter((t) => t.length > 1);
  let best = -1;
  for (const t of terms) {
    const i = flat.indexOf(t);
    if (i >= 0 && (best < 0 || i < best)) best = i;
  }
  if (best < 0) return (row.s || body).slice(0, len);
  const start = Math.max(0, best - 50);
  const slice = body.replace(/\s+/g, " ").slice(start, start + len);
  return (start > 0 ? "…" : "") + slice.trim() + "…";
}

export function highlight(text, q) {
  const terms = tokensOf(q).filter((t) => t.length > 1).sort((a, b) => b.length - a.length);
  if (!terms.length) return escapeHtml(text || "");
  const src = text || "";
  const folded = fold(src);
  // Map folded offsets back to source offsets (fold keeps length except đ/Đ).
  const marks = new Array(src.length).fill(false);
  for (const t of terms) {
    let from = 0;
    for (;;) {
      const i = folded.indexOf(t, from);
      if (i < 0) break;
      for (let k = i; k < Math.min(i + t.length, marks.length); k++) marks[k] = true;
      from = i + t.length;
    }
  }
  let out = "";
  let open = false;
  for (let i = 0; i < src.length; i++) {
    if (marks[i] && !open) { out += "<mark>"; open = true; }
    if (!marks[i] && open) { out += "</mark>"; open = false; }
    out += escapeHtml(src[i]);
  }
  if (open) out += "</mark>";
  return out;
}

export function escapeHtml(s) {
  return (s || "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
