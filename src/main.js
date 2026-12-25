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
    .map(
      (c) => `<a class="cat-link${current === c.id ? " is-active" : ""}" href="#/c/${c.id}">
        <span>${escapeHtml(c.nameVi)}</span>
        <span class="count">${c.count.toLocaleString("vi-VN")}</span>
      </a>`
    )
    .join("");
  $("#catNav").innerHTML = `<a class="cat-link${route().name === "home" ? " is-active" : ""}" href="#/">
      <span>Tổng quan</span><span class="count">${meta.itemCount.toLocaleString("vi-VN")}</span></a>${rows}`;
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
function skeletonList(n = 8) {
  return `<div class="grid">${Array.from({ length: n })
    .map(
      () => `<div class="card skel"><div class="skel-thumb"></div>
      <div class="skel-line w60"></div><div class="skel-line w90"></div><div class="skel-line w40"></div></div>`
    )
    .join("")}</div>`;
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
    .map(
      (c) => `<a class="cat-card" href="#/c/${c.id}">
        <span class="cat-card-name">${escapeHtml(c.nameVi)}</span>
        <span class="cat-card-en">${escapeHtml(c.name)}</span>
        <span class="cat-card-count">${c.count.toLocaleString("vi-VN")} mục</span>
      </a>`
    )
    .join("");

  view.innerHTML = `
    <section class="hero">
      <p class="eyebrow">Bách khoa toàn thư Fisch</p>
      <h1>Mọi thứ trong Fisch,<br /><span class="accent">trong một lần tìm.</span></h1>
      <p class="lede">Cá, cần câu, mồi, đột biến, phù phép, NPC, nhiệm vụ, địa điểm, cập nhật – tất cả
        dữ kiện được lấy từ Official Fisch Wiki và xếp thành ${meta.itemCount.toLocaleString("vi-VN")} mục tra cứu.</p>
      <div class="hero-actions">
        <button class="btn primary" id="heroSearch">Bắt đầu tìm kiếm</button>
        <a class="btn" href="#/c/${meta.categories[0]?.id || "fish"}">Xem ${escapeHtml(meta.categories[0]?.nameVi || "Cá")}</a>
      </div>
      <dl class="stats">
        <div><dt>Mục dữ liệu</dt><dd>${meta.itemCount.toLocaleString("vi-VN")}</dd></div>
        <div><dt>Danh mục</dt><dd>${meta.categories.length}</dd></div>
        <div><dt>Trang nguồn đã đọc</dt><dd>${(meta.crawl?.found || 0).toLocaleString("vi-VN")}</dd></div>
        <div><dt>Cập nhật</dt><dd>${fmtDate(meta.builtAt)}</dd></div>
      </dl>
    </section>
    <h2 class="section-title">Danh mục</h2>
    <div class="cat-grid">${cats}</div>
    <p class="note">${escapeHtml(meta.attribution)}
      <a href="${meta.source}" target="_blank" rel="noopener">Bài viết gốc</a>.
      Giấy phép <a href="${meta.licenseUrl}" target="_blank" rel="noopener">${escapeHtml(meta.license)}</a>.</p>`;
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
  view.innerHTML = `
    <nav class="crumbs"><a href="#/">Tổng quan</a><span>/</span><span>${escapeHtml(cat.nameVi)}</span></nav>
    <header class="page-head">
      <h1>${escapeHtml(cat.nameVi)} <span class="muted">· ${escapeHtml(cat.name)}</span></h1>
      <p class="muted">${rows.length.toLocaleString("vi-VN")} mục, cập nhật từ wiki gốc.</p>
    </header>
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
    <div id="catRows">${rowsHtml(rows)}</div>`;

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
  return `<div class="grid">${rows
    .map(
      (r) => `<a class="card" href="#/i/${encodeURIComponent(r.id)}">
      ${r.thumb ? `<img class="thumb" src="${escapeHtml(r.thumb)}" alt="" loading="lazy" decoding="async" onerror="this.remove()" />` : `<div class="thumb thumb-empty"></div>`}
      <h3>${escapeHtml(r.name)}</h3>
      <div class="badges">${r.rarity ? `<span class="badge rarity">${escapeHtml(r.rarity)}</span>` : ""}</div>
      <p class="card-summary">${escapeHtml(r.summary || "")}</p>
      <p class="card-meta muted">${fmtDate(r.updatedAt)}</p>
    </a>`
    )
    .join("")}</div>`;
}

function fieldsHtml(item) {
  if (!item.fields?.length) return "";
  const groups = new Map();
  for (const f of item.fields) {
    groups.set(f.group || "Thông tin", [...(groups.get(f.group || "Thông tin") || []), f]);
  }
  return [...groups.entries()]
    .map(
      ([group, rows]) => `<section class="panel">
      <h2>${escapeHtml(FIELD_VI[group.toLowerCase()] || group)}</h2>
      <dl class="facts">
        ${rows
          .map(
            (f) => `<div><dt>${escapeHtml(FIELD_VI[f.label.toLowerCase()] || f.label)}</dt>
          <dd>${escapeHtml(f.value)}${f.sub ? `<span class="sub"> · ${escapeHtml(f.sub)}</span>` : ""}</dd></div>`
          )
          .join("")}
      </dl>
    </section>`
    )
    .join("");
}

function tableHtml(t) {
  return `<div class="table-wrap"><table>
    <thead><tr>${t.headers.map((h) => `<th scope="col">${escapeHtml(h)}</th>`).join("")}</tr></thead>
    <tbody>${t.rows
      .slice(0, 300)
      .map((r) => `<tr>${r.map((c) => `<td>${escapeHtml(c)}</td>`).join("")}</tr>`)
      .join("")}</tbody>
  </table></div>`;
}

async function renderItem(id) {
  view.innerHTML = `<div class="detail-skel">${skeletonList(1)}<div class="skel-line w60"></div><div class="skel-line w90"></div></div>`;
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

  const paragraphs = (item.sections || [])
    .flatMap((s) => (s.heading ? s.paragraphs.map((p) => ({ h: s.heading, p })) : s.paragraphs.map((p) => ({ h: "", p }))))
    .slice(0, 6);
  const tables = (item.sections || []).flatMap((s) => s.tables.map((t) => ({ h: s.heading, t }))).slice(0, 6);
  const lists = (item.sections || []).flatMap((s) => s.lists.map((l) => ({ h: s.heading, l }))).slice(0, 4);

  document.title = `${item.name} – Fischipedia`;
  view.innerHTML = `
    <nav class="crumbs"><a href="#/">Tổng quan</a><span>/</span>
      <a href="#/c/${item.category}">${escapeHtml(catVi(item.category))}</a><span>/</span>
      <span>${escapeHtml(item.name)}</span></nav>

    <article class="detail">
      <header class="detail-head">
        ${item.thumb ? `<img class="detail-img" src="${escapeHtml(item.thumb)}" alt="${escapeHtml(item.name)}" loading="eager" decoding="async" onerror="this.remove()" />` : ""}
        <div>
          <h1>${escapeHtml(item.name)}</h1>
          <div class="badges">
            <a class="badge cat" href="#/c/${item.category}">${escapeHtml(catVi(item.category))}</a>
            ${item.rarity ? `<span class="badge rarity">${escapeHtml(item.rarity)}</span>` : ""}
          </div>
          <p class="summary-vi">${escapeHtml(item.summary || "")}</p>
          <p class="muted small">Dữ liệu wiki cập nhật ${fmtDate(item.updatedAt)} · Bản dựng ${fmtDate(meta.builtAt)}</p>
          <p class="small"><a href="${escapeHtml(item.url)}" target="_blank" rel="noopener">Bài viết nguồn trên Fisch Wiki</a>
            · <a href="${meta.licenseUrl}" target="_blank" rel="noopener">${escapeHtml(meta.license)}</a></p>
        </div>
      </header>

      ${fieldsHtml(item)}

      ${paragraphs.length
        ? `<section class="panel"><h2>Trích đoạn mô tả</h2>${paragraphs
            .map(
              (x) => `<figure class="excerpt">${x.h ? `<figcaption>${escapeHtml(x.h)}</figcaption>` : ""}
              <p>${escapeHtml(x.p.length > 700 ? x.p.slice(0, 700) + "…" : x.p)}</p></figure>`
            )
            .join("")}
          <p class="muted small">Trích từ wiki gốc, xem đầy đủ tại <a href="${escapeHtml(item.url)}" target="_blank" rel="noopener">bài viết nguồn</a>.</p>
        </section>`
        : ""}

      ${tables.length
        ? `<section class="panel"><h2>Bảng dữ liệu</h2>${tables
            .map((x) => `${x.h ? `<h3>${escapeHtml(x.h)}</h3>` : ""}${tableHtml(x.t)}`)
            .join("")}</section>`
        : ""}

      ${lists.length
        ? `<section class="panel"><h2>Danh sách</h2>${lists
            .map(
              (x) => `${x.h ? `<h3>${escapeHtml(x.h)}</h3>` : ""}<ul>${x.l
                .slice(0, 60)
                .map((li) => `<li>${escapeHtml(li)}</li>`)
                .join("")}</ul>`
            )
            .join("")}</section>`
        : ""}

      ${related.length
        ? `<section class="panel"><h2>Liên quan</h2><div class="chips">${related
            .map((r) => `<a class="chip" href="#/i/${encodeURIComponent(r.id)}">${escapeHtml(r.label)}</a>`)
            .join("")}</div></section>`
        : ""}

      ${item.images?.length > 1
        ? `<section class="panel"><h2>Hình ảnh</h2><div class="gallery">${item.images
            .map((i) => `<img src="${escapeHtml(i.src)}" alt="${escapeHtml(i.alt || item.name)}" loading="lazy" onerror="this.remove()" />`)
            .join("")}</div></section>`
        : ""}

      <p class="note">${escapeHtml(meta.attribution)} Mục này được diễn giải lại từ dữ liệu wiki, không sao chép toàn văn.</p>
    </article>`;
  $("#main").scrollTo?.({ top: 0 });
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
  view.innerHTML = `<header class="page-head"><h1>Tìm kiếm</h1>
    <p class="muted">Đang tải chỉ mục…</p></header>${skeletonList(6)}`;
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
    <header class="page-head search-head">
      <h1>${results.length.toLocaleString("vi-VN")} kết quả cho “${escapeHtml(q)}”</h1>
      ${filtersOptions()}
    </header>
    ${results.length ? `<div class="results" id="results">${rows.join("")}</div>` : `<div class="state-box">
      <h2>Không tìm thấy kết quả</h2>
      <p class="muted">Thử từ khoá ngắn hơn, tên tiếng Anh, hoặc bỏ bộ lọc. Ví dụ: “shark”, “cần câu”, “meg”, “event”.</p>
    </div>`}`;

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
