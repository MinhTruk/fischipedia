import "./style.css";
import { CATEGORY_VI, FIELD_VI } from "./labels.js";
import { buildIndex, query, snippet, highlight, highlightQuery, escapeHtml, fold } from "./search.js";

const $ = (sel) => document.querySelector(sel);
const view = $("#view");
const input = $("#searchInput");
const live = $("#live");

const state = {
  meta: null,
  loaded: null, // { idx, byId, byName }
  loading: null,
  listCache: new Map(),
  q: "",
  filter: { category: "", rarity: "" },
  results: [],
  cursor: -1,
};

// ---------------------------------------------------------------- utilities
const DATA = "./data/";

async function getJSON(path) {
  const res = await fetch(path, { cache: "default" });
  if (!res.ok) throw new Error(`HTTP ${res.status} – ${path}`);
  return res.json();
}

function fmtDate(s) {
  if (!s) return "";
  const d = new Date(s);
  if (!isNaN(d)) return d.toLocaleDateString("vi-VN", { day: "2-digit", month: "2-digit", year: "numeric" });
  return s;
}

function icon(path) {
  return `<svg viewBox="0 0 24 24" aria-hidden="true">${path}</svg>`;
}

function announce(msg) {
  live.textContent = msg;
}

function catVi(id) {
  return CATEGORY_VI[id] || id;
}

function setHash(h) {
  if (location.hash === h) render();
  else location.hash = h;
}

// ------------------------------------------------------------------ loading
async function loadMeta() {
  if (state.meta) return state.meta;
  state.meta = await getJSON(DATA + "meta.json");
  return state.meta;
}

function ensureIndex() {
  if (state.loaded) return Promise.resolve(state.loaded);
  if (state.loading) return state.loading;
  state.loading = getJSON(DATA + "search.json")
    .then((rows) => {
      state.loaded = buildIndex(rows);
      return state.loaded;
    })
    .finally(() => {
      state.loading = null;
    });
  return state.loading;
}

function prefetchIndex() {
  const run = () => ensureIndex().catch(() => {});
  if ("requestIdleCallback" in window) requestIdleCallback(run, { timeout: 2500 });
  else setTimeout(run, 1200);
}

// ------------------------------------------------------------------- chrome
function renderNav() {
  const meta = state.meta;
  if (!meta) return;
  const current = route().cat;
  const rows = meta.categories
    .slice()
    .sort((a, b) => a.nameVi.localeCompare(b.nameVi, "vi"))
    .map(
      (c) => `<li><a class="${current === c.id ? "is-active" : ""}" href="#/c/${c.id}">
        <span>${escapeHtml(c.nameVi)}</span>
        <span class="count">${c.count.toLocaleString("vi-VN")}</span>
      </a></li>`
    )
    .join("");
  $("#catNav").innerHTML = `<h2>Danh mục</h2><ul>${rows}</ul>`;

  const crawl = meta.crawl || {};
  $("#railStats").innerHTML = `<h2>Thông tin</h2>
    <ul>
      <li class="stat"><span>Mục dữ liệu</span><b>${meta.itemCount.toLocaleString("vi-VN")}</b></li>
      <li class="stat"><span>Danh mục</span><b>${meta.categories.length}</b></li>
      <li class="stat"><span>Trang nguồn</span><b>${(crawl.fetched || 0).toLocaleString("vi-VN")}</b></li>
      <li class="stat"><span>Bản dựng</span><b>${fmtDate(meta.builtAt)}</b></li>
    </ul>`;
}

function openSettings() {
  const meta = state.meta;
  const c = meta?.crawl || {};
  $("#settingsBody").innerHTML = `
    <p>Fischipedia là bản tra cứu offline cho game Fisch (Roblox). Toàn bộ dữ kiện lấy từ
      <a href="${meta?.source || "https://fischipedia.org/wiki/Fisch_Wiki"}" target="_blank" rel="noopener">Official Fisch Wiki</a>
      và được trình bày lại dưới dạng có cấu trúc.</p>
    <dl class="facts">
      <div><dt>Số mục dữ liệu</dt><dd>${(meta?.itemCount || 0).toLocaleString("vi-VN")}</dd></div>
      <div><dt>Trang đã đọc</dt><dd>${(c.found || 0).toLocaleString("vi-VN")}</dd></div>
      <div><dt>Trang lấy thành công</dt><dd>${(c.fetched || 0).toLocaleString("vi-VN")}</dd></div>
      <div><dt>Trang lỗi</dt><dd>${(c.failed || 0).toLocaleString("vi-VN")}</dd></div>
      <div><dt>Bản dữ liệu</dt><dd>${fmtDate(meta?.builtAt)}</dd></div>
      <div><dt>Giấy phép</dt><dd>${escapeHtml(meta?.license || "CC BY-NC-SA 4.0")}</dd></div>
    </dl>
    <p class="muted">${escapeHtml(meta?.attribution || "")} Nội dung được diễn giải lại; phần trích dẫn giữ nguyên bản quyền của
      cộng đồng Fisch Wiki. Trang này không dùng cho mục đích thương mại.</p>
    <p class="muted">Dữ liệu chỉ đọc từ các trang công khai <code>/wiki/</code>; tôn trọng <code>robots.txt</code> của wiki.</p>`;
  $("#settingsDialog").showModal();
}

// ------------------------------------------------------------------- router
function route() {
  const h = location.hash.replace(/^#/, "") || "/";
  const parts = h.split("/").filter(Boolean);
  if (!parts.length) return { name: "home" };
  if (parts[0] === "c" && parts[1]) return { name: "category", cat: decodeURIComponent(parts[1]) };
  if (parts[0] === "i" && parts[1]) return { name: "item", id: decodeURIComponent(parts[1]) };
  return { name: "home" };
}

// ------------------------------------------------------------------ renders
// Category tile hues, mirroring the coloured button grid on the wiki front page.
const HUES = [200, 186, 160, 268, 15, 340, 120, 40, 300, 175, 225, 55];

const FISH_SVG = `<svg viewBox="0 0 24 24" aria-hidden="true">
  <path d="M2.5 12c3.2-4.2 7.3-6.3 11.4-6.3 3.4 0 6.6 2.1 7.6 6.3-1 4.2-4.2 6.3-7.6 6.3-4.1 0-8.2-2.1-11.4-6.3z" />
  <circle cx="16.4" cy="11" r="0.9" /><path d="M2.5 12 1 7.6M2.5 12 1 16.4" />
</svg>`;

function skeletonList(n = 6) {
  return Array.from({ length: n })
    .map(() => `<div class="skel-line w90"></div><div class="skel-line w60"></div>`)
    .join("");
}

function errorBox(err, retry) {
  view.innerHTML = `<div class="state-box error">
    <h2>Không tải được dữ liệu</h2>
    <p>${escapeHtml(err.message || String(err))}</p>
    <p class="muted">Kiểm tra kết nối rồi thử lại. Nếu đang chạy cục bộ, hãy chạy <code>bun run build</code> và <code>bun run preview</code>.</p>
    <button class="btn" id="retry">Thử lại</button>
  </div>`;
  $("#retry").addEventListener("click", retry);
}

function emptyBox(title, msg) {
  view.innerHTML = `<div class="state-box"><h2>${escapeHtml(title)}</h2><p class="muted">${escapeHtml(msg)}</p></div>`;
}

async function renderHome() {
  const meta = await loadMeta();
  const cats = meta.categories
    .slice()
    .sort((a, b) => a.nameVi.localeCompare(b.nameVi, "vi"))
    .map(
      (c, i) => `<a href="#/c/${c.id}" style="--h:${HUES[i % HUES.length]}">
        <span>${escapeHtml(c.nameVi)}</span>
        <span class="n">${c.count.toLocaleString("vi-VN")}</span>
      </a>`
    )
    .join("");

  document.title = "Fischipedia – Bách khoa toàn thư Fisch";
  view.innerHTML = `
    <article class="article">
      <div class="welcome">
        <div class="welcome-mark">${FISH_SVG}</div>
        <h1>Chào mừng đến với Fischipedia</h1>
        <p class="tagline">Bản tra cứu tiếng Việt cho mọi thứ trong <em>Fisch</em>.</p>
        <p class="counts"><b>${meta.itemCount.toLocaleString("vi-VN")}</b> mục tra cứu ·
          <b>${meta.categories.length}</b> danh mục ·
          <b>${(meta.crawl?.fetched || 0).toLocaleString("vi-VN")}</b> trang nguồn</p>
        <div class="actions">
          <button class="btn primary" id="heroSearch">Bắt đầu tìm kiếm</button>
          <a class="btn" href="#/c/fish">Cá</a>
          <a class="btn" href="#/c/rods">Cần câu</a>
          <a class="btn" href="#/c/locations">Địa điểm</a>
        </div>
      </div>
      <div class="about-box"><p><b>Fisch</b> là trò chơi câu cá trên Roblox. Fischipedia đọc các trang công khai của
        <a href="${meta.source}" target="_blank" rel="noopener">Official Fisch Wiki</a> rồi xếp dữ kiện thành
        ${meta.itemCount.toLocaleString("vi-VN")} mục tra cứu: cá, cần câu, mồi, đột biến, phù phép, NPC, địa điểm,
        nhiệm vụ và cập nhật. Mỗi mục giữ liên kết về bài gốc.</p></div>
      <h2>Danh mục</h2>
      <div class="cat-tiles">${cats}</div>
      <p class="cat-footer">${escapeHtml(meta.attribution)}
        <a href="${meta.source}" target="_blank" rel="noopener">Bài viết gốc</a>.
        Giấy phép <a href="${meta.licenseUrl}" target="_blank" rel="noopener">${escapeHtml(meta.license)}</a>.</p>
    </article>`;
  $("#heroSearch").addEventListener("click", () => input.focus());
}

async function catList(catId) {
  if (state.listCache.has(catId)) return state.listCache.get(catId);
  const rows = await getJSON(DATA + `cats/${catId}.json`);
  state.listCache.set(catId, rows);
  return rows;
}

async function renderCategory(catId) {
  const meta = await loadMeta();
  const cat = meta.categories.find((c) => c.id === catId);
  if (!cat) {
    emptyBox("Không có danh mục này", "Danh mục không tồn tại trong bản dữ liệu hiện tại.");
    return;
  }
  const rows = await catList(catId);
  const rarities = [...new Set(rows.map((r) => r.rarity).filter(Boolean))];
  document.title = `${cat.nameVi} – Fischipedia`;
  view.innerHTML = `
    <article class="article">
      <nav class="article-tabs">
        <a href="#/">Trang chính</a>
        <a class="is-active" href="#/c/${cat.id}">${escapeHtml(cat.nameVi)}</a>
      </nav>
      <h1 class="first-heading">${escapeHtml(cat.nameVi)}</h1>
      <p class="from-wiki">Từ Fischipedia · ${escapeHtml(cat.name)} · ${rows.length.toLocaleString("vi-VN")} mục</p>
      ${
        rarities.length > 1
          ? `<div class="chips" id="rarityChips">
              <button class="chip is-active" data-r="">Tất cả</button>
              ${rarities
                .map((r) => `<button class="chip" data-r="${escapeHtml(r)}">${escapeHtml(r)}</button>`)
                .join("")}
            </div>`
          : ""
      }
      <div id="catRows">${rowsHtml(rows)}</div>
    </article>`;

  const chips = $("#rarityChips");
  if (chips) {
    chips.addEventListener("click", (e) => {
      const b = e.target.closest(".chip");
      if (!b) return;
      chips.querySelectorAll(".chip").forEach((c) => c.classList.toggle("is-active", c === b));
      const r = b.dataset.r;
      $("#catRows").innerHTML = rowsHtml(r ? rows.filter((x) => x.rarity === r) : rows);
    });
  }
}

function rowsHtml(rows) {
  if (!rows.length) return `<div class="state-box"><h2>Chưa có mục nào</h2><p class="muted">Danh mục này trống trong bản dữ liệu hiện tại.</p></div>`;
  return `<div class="table-wrap"><table class="list-table">
    <thead><tr><th colspan="2">Tên</th><th class="hide-sm">Độ hiếm</th><th class="hide-sm">Cập nhật</th></tr></thead>
    <tbody>${rows
      .map(
        (r) => `<tr>
        <td style="width:46px">${r.thumb ? `<img src="${escapeHtml(r.thumb)}" alt="" loading="lazy" decoding="async" onerror="this.remove()" />` : ""}</td>
        <td><a class="name" href="#/i/${encodeURIComponent(r.id)}">${escapeHtml(r.name)}</a>
          <div class="sub">${escapeHtml(r.summary || "")}</div></td>
        <td class="hide-sm rarity">${escapeHtml(r.rarity || "")}</td>
        <td class="hide-sm sub">${fmtDate(r.updatedAt)}</td>
      </tr>`
      )
      .join("")}</tbody></table></div>`;
}

function infoboxHtml(item) {
  if (!item.fields?.length) return "";
  const rows = item.fields
    .map(
      (f) => `<tr><th>${escapeHtml(FIELD_VI[f.label.toLowerCase()] || f.label)}</th>
      <td>${escapeHtml(f.value)}${f.sub ? ` <span class="muted">· ${escapeHtml(f.sub)}</span>` : ""}</td></tr>`
    )
    .join("");
  return `<aside class="infobox">
    <div class="ib-title">${escapeHtml(item.name)}</div>
    ${item.thumb ? `<img src="${escapeHtml(item.thumb)}" alt="${escapeHtml(item.name)}" loading="eager" decoding="async" onerror="this.remove()" />` : ""}
    <table><tbody>${rows}</tbody></table>
  </aside>`;
}

function tableHtml(t) {
  const rows = t.rows.map((r) => `<tr>${r.map((c) => `<td>${escapeHtml(c)}</td>`).join("")}</tr>`).join("");
  const table = `<div class="table-wrap"><table class="wikitable">
    <thead><tr>${t.headers.map((h) => `<th scope="col">${escapeHtml(h)}</th>`).join("")}</tr></thead>
    <tbody>${rows}</tbody>
  </table></div>`;
  // Long tables start folded; short ones stay open.
  if (t.rows.length <= 8) return table;
  return `<details class="fold"><summary>Bảng ${t.rows.length} dòng</summary>${table}</details>`;
}

async function renderItem(id) {
  view.innerHTML = `<article class="article">${skeletonList(3)}</article>`;
  let item;
  try {
    item = await getJSON(DATA + `item/${id.slice(0, 2)}/${encodeURIComponent(id)}.json`);
  } catch (err) {
    emptyBox("Không tìm thấy mục này", "Mục có thể đã bị đổi tên trong wiki gốc. Hãy thử tìm kiếm lại.");
    return;
  }
  const meta = await loadMeta();
  const related = (item.links || [])
    .map((l) => ({ label: l, id: state.loaded?.byName.get(fold(l)) }))
    .filter((x) => x.id && x.id !== item.id)
    .slice(0, 14);

  const body = [];
  for (const s of item.sections || []) {
    if (s.heading) body.push(`<h2>${escapeHtml(s.heading)}</h2>`);
    for (const p of s.paragraphs || [])
      body.push(`<p>${escapeHtml(p)}</p>`);
    for (const t of s.tables || []) body.push(tableHtml(t));
    if (s.lists?.length)
      body.push(
        `<ul class="plain">${s.lists
          .flat()
          .slice(0, 60)
          .map((li) => `<li>${escapeHtml(li)}</li>`)
          .join("")}</ul>`
      );
  }

  document.title = `${item.name} – Fischipedia`;
  view.innerHTML = `
    <article class="article">
      <nav class="article-tabs">
        <a class="is-active" href="#/i/${encodeURIComponent(item.id)}">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3h8l4 4v14H6z" /><path d="M14 3v4h4" /></svg>
          Bài viết</a>
        <a href="${escapeHtml(item.url)}" target="_blank" rel="noopener">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 4h6v6M20 4l-9 9" /><path d="M18 14v5H5V6h5" /></svg>
          Nguồn</a>
        <span class="article-tools"><a href="#/c/${item.category}">${escapeHtml(catVi(item.category))}</a></span>
      </nav>

      <h1 class="first-heading">${escapeHtml(item.name)}</h1>
      <p class="from-wiki">Từ Fischipedia, bách khoa toàn thư Fisch</p>

      ${infoboxHtml(item)}

      ${item.summary ? `<p class="summary-vi">${escapeHtml(item.summary)}</p>` : ""}
      ${body.join("")}

      ${related.length
        ? `<h2>Liên quan</h2><div class="chips">${related
            .map((r) => `<a class="chip" href="#/i/${encodeURIComponent(r.id)}">${escapeHtml(r.label)}</a>`)
            .join("")}</div>`
        : ""}

      ${item.images?.length > 1
        ? `<h2>Hình ảnh</h2><div class="gallery">${item.images
            .map((i) => `<img src="${escapeHtml(i.src)}" alt="${escapeHtml(i.alt || item.name)}" loading="lazy" onerror="this.remove()" />`)
            .join("")}</div>`
        : ""}

      <div class="cat-footer">Danh mục:
        <a href="#/c/${item.category}">${escapeHtml(catVi(item.category))}</a>
        ${item.rarity ? `· ${escapeHtml(item.rarity)}` : ""} ·
        <a href="${escapeHtml(item.url)}" target="_blank" rel="noopener">bài gốc</a> ·
        <a href="${meta.licenseUrl}" target="_blank" rel="noopener">${escapeHtml(meta.license)}</a> ·
        cập nhật ${fmtDate(item.updatedAt)}
        <br />${escapeHtml(meta.attribution)} Nội dung giữ nguyên từ bài gốc theo giấy phép ${escapeHtml(meta.license)}; đối chiếu tại bài gốc khi cần.
      </div>
    </article>`;
  window.scrollTo({ top: 0, behavior: "auto" });
}

// ------------------------------------------------------------------- search
function filtersOptions() {
  const meta = state.meta;
  const cats = (meta?.categories || [])
    .map((c) => `<option value="${c.id}">${escapeHtml(c.nameVi)}</option>`)
    .join("");
  const rar = (meta?.rarities || [])
    .map((r) => `<option value="${escapeHtml(r.name)}">${escapeHtml(r.name)} (${r.count})</option>`)
    .join("");
  return `<div class="filters">
    <label>Danh mục
      <select id="fCat"><option value="">Tất cả</option>${cats}</select>
    </label>
    <label>Độ hiếm
      <select id="fRar"><option value="">Tất cả</option>${rar}</select>
    </label>
  </div>`;
}

async function renderSearch() {
  const q = state.q.trim();
  if (!q) {
    history.replaceState(null, "", "#/");
    renderHome();
    return;
  }
  view.innerHTML = `<article class="article"><h1 class="first-heading">Tìm kiếm</h1>
    <p class="muted">Đang tải chỉ mục…</p>${skeletonList(6)}</article>`;
  try {
    await ensureIndex();
  } catch (err) {
    errorBox(err, () => renderSearch());
    return;
  }
  const results = query(state.loaded, q, state.filter);
  const hq = highlightQuery(q);
  state.results = results;
  state.cursor = -1;

  const rows = results.slice(0, 60).map((r) => {
    const row = state.loaded.byId.get(r.id);
    return `<a class="result" data-id="${escapeHtml(r.id)}" href="#/i/${encodeURIComponent(r.id)}">
      <div class="result-body">
        <h3>${highlight(r.t, hq)}</h3>
        <div class="badges">
          <span class="badge cat">${escapeHtml(catVi(r.c))}</span>
          ${r.r ? `<span class="badge rarity">${escapeHtml(r.r)}</span>` : ""}
          <span class="badge ghost">${fmtDate(row.u)}</span>
        </div>
        <p class="snippet">${highlight(snippet(row, q), hq)}</p>
      </div>
    </a>`;
  });

  view.innerHTML = `
    <article class="article">
      <nav class="article-tabs">
        <a href="#/">Trang chính</a>
        <a class="is-active" href="#/s">Tìm kiếm</a>
      </nav>
      <h1 class="first-heading search-head">${results.length.toLocaleString("vi-VN")} kết quả cho “${escapeHtml(q)}”</h1>
      ${filtersOptions()}
      ${results.length > 60 ? `<p class="from-wiki">Hiện 60 kết quả đầu trong ${results.length.toLocaleString("vi-VN")} kết quả gần đúng.</p>` : ""}
      ${results.length ? `<div class="results" id="results">${rows.join("")}</div>` : `<div class="state-box">
        <h2>Không tìm thấy kết quả</h2>
        <p class="muted">Thử từ khoá ngắn hơn, tên tiếng Anh, hoặc bỏ bộ lọc. Ví dụ: “shark”, “cần câu”, “meg”, “event”.</p>
      </div>`}
    </article>`;

  $("#fCat").value = state.filter.category;
  $("#fRar").value = state.filter.rarity;
  $("#fCat").addEventListener("change", (e) => {
    state.filter.category = e.target.value;
    renderSearch();
  });
  $("#fRar").addEventListener("change", (e) => {
    state.filter.rarity = e.target.value;
    renderSearch();
  });
  announce(`${results.length} kết quả`);
  document.title = `${q} – Fischipedia`;
}

function moveCursor(delta) {
  const nodes = [...view.querySelectorAll(".result")];
  if (!nodes.length) return;
  state.cursor = (state.cursor + delta + nodes.length) % nodes.length;
  nodes.forEach((n, i) => n.classList.toggle("is-cursor", i === state.cursor));
  nodes[state.cursor].scrollIntoView({ block: "nearest" });
}

// -------------------------------------------------------------------- boot
function render() {
  const r = route();
  renderNav();
  if (state.q.trim() && r.name !== "item") return renderSearch();
  if (r.name === "category")
    return renderCategory(r.cat).catch((e) => errorBox(e, () => renderCategory(r.cat)));
  if (r.name === "item") return renderItem(r.id).catch((e) => errorBox(e, () => renderItem(r.id)));
  return renderHome().catch((e) => errorBox(e, () => renderHome()));
}

function boot() {
  $("#settingsBtn").addEventListener("click", () => {
    if (!state.meta) return;
    openSettings();
  });
  $("#menuBtn").addEventListener("click", () => {
    const open = $("#sidebar").classList.toggle("is-open");
    $("#menuBtn").setAttribute("aria-expanded", String(open));
  });
  $("#focusSearch").addEventListener("click", () => {
    $("#sidebar").classList.remove("is-open");
    input.focus();
  });

  let t;
  input.addEventListener("input", () => {
    state.q = input.value;
    $("#clearBtn").hidden = !state.q;
    clearTimeout(t);
    t = setTimeout(() => {
      if (state.q.trim() && location.hash.startsWith("#/i/")) history.replaceState(null, "", "#/");
      if (state.q.trim()) history.replaceState(null, "", "#/s");
      render();
    }, 70);
  });
  input.addEventListener("focus", () => ensureIndex().catch(() => {}));
  input.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      input.value = "";
      state.q = "";
      $("#clearBtn").hidden = true;
      history.replaceState(null, "", "#/");
      render();
      input.blur();
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      moveCursor(e.key === "ArrowDown" ? 1 : -1);
    } else if (e.key === "Enter" && state.cursor >= 0) {
      view.querySelector(".result.is-cursor")?.click();
    }
  });
  $("#clearBtn").addEventListener("click", () => {
    input.value = "";
    state.q = "";
    $("#clearBtn").hidden = true;
    history.replaceState(null, "", "#/");
    render();
    input.focus();
  });

  document.addEventListener("keydown", (e) => {
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || "");
    if (e.key === "/" && !typing) {
      e.preventDefault();
      input.focus();
    }
  });

  window.addEventListener("hashchange", () => {
    const r = route();
    // Browsing a category or going home means the query no longer applies.
    if (r.name === "category" || r.name === "home") {
      state.q = "";
      input.value = "";
      $("#clearBtn").hidden = true;
    }
    $("#sidebar").classList.remove("is-open");
    render();
  });

  loadMeta()
    .then(() => {
      renderNav();
      render();
      prefetchIndex();
    })
    .catch((e) => errorBox(e, () => boot()));
}

boot();
