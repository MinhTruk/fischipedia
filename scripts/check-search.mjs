// Self-check for the search engine: node scripts/check-search.mjs
// Builds the real index from public/data/search.json and asserts behaviour.
import { readFileSync } from "node:fs";
import { buildIndex, query, highlight, fold, expandVi } from "../src/search.js";

const rows = JSON.parse(readFileSync(new URL("../public/data/search.json", import.meta.url)));
const index = buildIndex(rows);
let failed = 0;

function check(name, ok, extra = "") {
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${name}${extra ? "  → " + extra : ""}`);
}

const top = (q, f) => (query(index, q, f)[0] || null);

check("index has every record", index.idx.documentCount === rows.length, `${index.idx.documentCount}/${rows.length}`);

const meg = top("megalodon");
check("exact name ranks first", meg && meg.t.toLowerCase().includes("megalodon"), meg?.t);

const shark = query(index, "shark");
check("name search returns results", shark.length > 0, `${shark.length} hits`);

const vi = query(index, "cá mập");
check("Vietnamese query matches English data", vi.length > 0 && /shark/i.test(vi[0]?.t), vi[0]?.t);

const nodiacritic = query(index, "can cau");
check("diacritic-free Vietnamese works", nodiacritic.length > 0 && /rod/i.test(nodiacritic[0]?.t), nodiacritic[0]?.t);

const exp = expandVi("cần câu");
check("query expansion maps vi -> en", exp.extra.includes("fishing rod") && exp.rest === "", JSON.stringify(exp));

const mixed = query(index, "shark phù phép");
check("mixed vi + en query keeps both parts", expandVi("shark phù phép").rest === "shark", JSON.stringify(expandVi("shark phù phép")));

const fuzzy = query(index, "megalodn");
check("fuzzy tolerates a typo", fuzzy.length > 0, fuzzy[0]?.t);

const rodCat = query(index, "rod", { category: "rods" });
check("category filter applies", rodCat.every((r) => r.c === "rods"), `${rodCat.length} hits`);

const rarity = query(index, "rod", { rarity: "Common" });
check("rarity filter applies", rarity.every((r) => r.r === "Common"), `${rarity.length} hits`);

const hl = highlight("Golden Rod", "golden");
check("highlight wraps the match", hl.includes("<mark>Golden</mark>"), hl);

check("fold removes Vietnamese diacritics", fold("Đột Biến Cá") === "dot bien ca", fold("Đột Biến Cá"));

const bodyHit = rows.find((r) => r.x && r.x.length > 500);
check("indexed text is full content, not just titles", !!bodyHit && bodyHit.x.length > 500, `${bodyHit?.x.length} chars`);

const enchant = query(index, "phù phép");
check("Vietnamese category word finds entries", enchant.length > 10, `${enchant.length} hits`);

const everyCat = new Set(rows.map((r) => r.c));
check("every indexed record has a category", [...everyCat].every(Boolean), `${everyCat.size} categories`);

console.log(failed ? `\n${failed} check(s) failed` : "\nall checks passed");
process.exit(failed ? 1 : 0);
