"use strict";

const STATUS_LABEL = { ongoing: "進行中", upcoming: "即將開始", permanent: "常設展", ended: "已結束" };
const SETTINGS_KEY = "taiwan-exhibitions-org-settings-v1";

const $ = (id) => document.getElementById(id);
const els = {
  keyword: $("f-keyword"), city: $("f-city"), org: $("f-org"),
  status: $("f-status"), category: $("f-category"),
  from: $("f-from"), to: $("f-to"), sort: $("f-sort"),
  cards: $("cards"), empty: $("empty"), count: $("result-count"),
  stats: $("stats"), listView: $("list-view"), mapView: $("map-view"),
  orgsView: $("orgs-view"), exhibitionFilters: $("exhibition-filters"),
  btnList: $("btn-list"), btnMap: $("btn-map"), btnOrgs: $("btn-orgs"),
  btnClear: $("btn-clear"), loadError: $("load-error"),
  orgSearch: $("org-search"), orgCity: $("org-city"), orgState: $("org-state"),
  orgSort: $("org-sort"), orgList: $("org-list"), orgEmpty: $("org-empty"),
  orgCount: $("org-count"), orgMessage: $("org-message"),
  btnAddOrg: $("btn-add-org"), addForm: $("org-add-form"),
  btnCancelAddOrg: $("btn-cancel-add-org"),
  newOrgName: $("new-org-name"), newOrgCity: $("new-org-city"),
  newOrgWebsite: $("new-org-website"), newOrgFacebook: $("new-org-facebook"),
  newOrgNote: $("new-org-note"),
  btnExport: $("btn-export-orgs"), btnImport: $("btn-import-orgs"),
  importFile: $("org-import-file"), btnReset: $("btn-reset-orgs"),
};

let all = [];
let filtered = [];
let map = null;
let markerLayer = null;
let markersByKey = new Map();
let mapNeedsFit = true;
let pendingOpenKey = null;
let currentView = "list";
let renderedOrgs = [];
let editingOrg = null;

function defaultSettings() {
  return { version: 1, disabled: [], overrides: {}, custom: [] };
}

function sanitizeUrl(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  const withScheme = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
  try {
    const url = new URL(withScheme);
    if (url.protocol !== "http:" && url.protocol !== "https:") return "";
    return url.href;
  } catch {
    return "";
  }
}

function normalizeSettings(raw) {
  const out = defaultSettings();
  if (!raw || typeof raw !== "object") return out;
  if (Array.isArray(raw.disabled)) {
    out.disabled = [...new Set(raw.disabled.filter((v) => typeof v === "string" && v.trim()).map((v) => v.trim()))];
  }
  if (raw.overrides && typeof raw.overrides === "object" && !Array.isArray(raw.overrides)) {
    for (const [name, value] of Object.entries(raw.overrides)) {
      if (!value || typeof value !== "object") continue;
      out.overrides[name] = {
        note: String(value.note || "").slice(0, 500),
        website: sanitizeUrl(value.website),
        facebook: sanitizeUrl(value.facebook),
      };
    }
  }
  if (Array.isArray(raw.custom)) {
    const seen = new Set();
    for (const value of raw.custom) {
      if (!value || typeof value !== "object") continue;
      const name = String(value.name || "").trim().slice(0, 80);
      if (!name || seen.has(name)) continue;
      seen.add(name);
      out.custom.push({
        name,
        city: String(value.city || "").trim().slice(0, 20),
        website: sanitizeUrl(value.website),
        facebook: sanitizeUrl(value.facebook),
        note: String(value.note || "").slice(0, 500),
      });
    }
  }
  return out;
}

function loadSettings() {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    return raw ? normalizeSettings(JSON.parse(raw)) : defaultSettings();
  } catch {
    return defaultSettings();
  }
}

let settings = loadSettings();

function saveSettings() {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    return true;
  } catch {
    showOrgMessage("無法寫入瀏覽器本機儲存，設定可能不會保留。", true);
    return false;
  }
}

function isDisabled(name) {
  return settings.disabled.includes(name);
}

function pick(obj, keys) {
  for (const k of keys) {
    if (obj[k] !== undefined && obj[k] !== null && obj[k] !== "") return obj[k];
  }
  return "";
}

// Status is derived from the dates against today, so the site stays
// correct between weekly data updates: an exhibition flips to ongoing
// on its start date and drops out of the default list after its end
// date. Permanent exhibitions keep their status (some carry a system
// end date that is not a real closing date), and entries without
// usable dates keep the status recorded in the data.
function effectiveStatus(rawStatus, startDate, endDate, today) {
  if (rawStatus === "permanent") return "permanent";
  const start = startDate ? String(startDate).slice(0, 10) : null;
  const end = endDate ? String(endDate).slice(0, 10) : null;
  if (end && end < today) return "ended";
  if (start && start > today) return "upcoming";
  if (start && start <= today) return "ongoing";
  return rawStatus || "ongoing";
}

function todayStr() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function normalize(raw) {
  const lat = parseFloat(pick(raw, ["lat", "latitude"]));
  const lng = parseFloat(pick(raw, ["lng", "lon", "longitude"]));
  return {
    title: pick(raw, ["title", "name"]),
    org: pick(raw, ["org", "organization", "unit", "museum"]),
    venue: pick(raw, ["venue", "location", "place"]),
    city: pick(raw, ["city", "county"]),
    district: pick(raw, ["district", "area"]),
    address: pick(raw, ["address"]),
    startDate: pick(raw, ["startDate", "start", "beginDate"]) || null,
    endDate: pick(raw, ["endDate", "end", "finishDate"]) || null,
    status: effectiveStatus(pick(raw, ["status"]) || "ongoing",
      pick(raw, ["startDate", "start", "beginDate"]) || null,
      pick(raw, ["endDate", "end", "finishDate"]) || null, todayStr()),
    category: pick(raw, ["category", "type", "genre"]),
    description: pick(raw, ["description", "summary", "intro", "desc"]),
    url: pick(raw, ["url", "sourceUrl", "source", "link"]),
    lat: Number.isFinite(lat) ? lat : null,
    lng: Number.isFinite(lng) ? lng : null,
  };
}

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[c]));
}

function fmtDate(iso) {
  if (!iso) return "";
  const [y, m, d] = String(iso).slice(0, 10).split("-");
  return `${y}/${m}/${d}`;
}

function dateText(item) {
  if (item.status === "permanent") {
    if (item.startDate && item.endDate) return `常設展 · ${fmtDate(item.startDate)} – ${fmtDate(item.endDate)}`;
    if (item.startDate) return `常設展 · ${fmtDate(item.startDate)} 起`;
    return "常設展";
  }
  if (item.startDate && item.endDate) return `${fmtDate(item.startDate)} – ${fmtDate(item.endDate)}`;
  if (item.startDate) return `${fmtDate(item.startDate)} 起`;
  if (item.endDate) return `至 ${fmtDate(item.endDate)}`;
  return "展期請見官方頁面";
}

function placeText(item) {
  const parts = [item.venue, [item.city, item.district].filter(Boolean).join("")].filter(Boolean);
  return parts.join(" · ");
}

function enabledItems() {
  return all.filter((item) => !isDisabled(item.org));
}

function fillSelect(select, values, keepValue) {
  const current = keepValue ? select.value : "";
  const first = select.querySelector("option");
  select.innerHTML = "";
  if (first) select.appendChild(first);
  const sorted = [...new Set(values.filter(Boolean))].sort((a, b) => a.localeCompare(b, "zh-Hant"));
  for (const v of sorted) {
    const opt = document.createElement("option");
    opt.value = v;
    opt.textContent = v;
    select.appendChild(opt);
  }
  select.value = sorted.includes(current) ? current : "";
}

function refreshFilterOptions() {
  const items = enabledItems();
  fillSelect(els.city, items.map((i) => i.city), true);
  fillSelect(els.org, items.map((i) => i.org), true);
  fillSelect(els.category, items.map((i) => i.category), true);
}

function renderStats() {
  const items = enabledItems();
  const ongoing = items.filter((i) => i.status === "ongoing").length;
  const upcoming = items.filter((i) => i.status === "upcoming").length;
  const permanent = items.filter((i) => i.status === "permanent").length;
  const cities = new Set(items.map((i) => i.city).filter(Boolean)).size;
  const orgs = aggregateOrgs().filter((o) => !o.disabled).length;
  const disabledCount = settings.disabled.length;
  const stats = [
    [items.length, "總檔數"],
    [ongoing, "進行中"],
    [upcoming, "即將開始"],
    [permanent, "常設展"],
    [cities, "涵蓋縣市"],
    [orgs, disabledCount ? `啟用單位（停用 ${disabledCount}）` : "涵蓋單位"],
  ];
  els.stats.innerHTML = stats
    .map(([n, label]) => `<div class="stat"><b>${n}</b><span>${esc(label)}</span></div>`)
    .join("");
}

function statusMatches(item, value) {
  if (value === "current") return item.status === "ongoing" || item.status === "upcoming";
  if (value === "with-permanent") return item.status !== "ended";
  if (value === "all") return true;
  return item.status === value;
}

function dateMatches(item, from, to) {
  if (!from && !to) return true;
  if (item.status === "permanent") return true;
  const start = item.startDate ? String(item.startDate).slice(0, 10) : null;
  const end = item.endDate ? String(item.endDate).slice(0, 10) : null;
  if (!start && !end) return false;
  if (from && end && end < from) return false;
  if (to && start && start > to) return false;
  return true;
}

function applyFilters() {
  const kw = els.keyword.value.trim().toLowerCase();
  filtered = enabledItems().filter((item) => {
    if (!statusMatches(item, els.status.value)) return false;
    if (els.city.value && item.city !== els.city.value) return false;
    if (els.org.value && item.org !== els.org.value) return false;
    if (els.category.value && item.category !== els.category.value) return false;
    if (!dateMatches(item, els.from.value, els.to.value)) return false;
    if (kw) {
      const hay = [item.title, item.org, item.venue, item.city, item.district, item.category, item.description]
        .join(" ").toLowerCase();
      if (!hay.includes(kw)) return false;
    }
    return true;
  });

  const byDate = (key) => (a, b) => {
    const av = a[key] ? String(a[key]).slice(0, 10) : "9999-12-31";
    const bv = b[key] ? String(b[key]).slice(0, 10) : "9999-12-31";
    return av.localeCompare(bv) || a.title.localeCompare(b.title, "zh-Hant");
  };
  if (els.sort.value === "ending") filtered.sort(byDate("endDate"));
  else if (els.sort.value === "starting") filtered.sort(byDate("startDate"));
  else filtered.sort((a, b) =>
    (a.city || "").localeCompare(b.city || "", "zh-Hant") ||
    (a.org || "").localeCompare(b.org || "", "zh-Hant") ||
    byDate("endDate")(a, b));

  renderList();
  if (map && currentView === "map") renderMarkers(true);
  else if (map) mapNeedsFit = true;
}

function renderList() {
  const enabledTotal = enabledItems().length;
  els.count.textContent = settings.disabled.length
    ? `共 ${filtered.length} 檔展覽（啟用單位共 ${enabledTotal} 檔，已停用 ${settings.disabled.length} 個單位）`
    : `共 ${filtered.length} 檔展覽（資料總計 ${all.length} 檔）`;
  els.empty.hidden = filtered.length > 0;
  els.cards.innerHTML = filtered.map((item, idx) => `
    <article class="card">
      <span class="badge ${esc(item.status)}">${esc(STATUS_LABEL[item.status] || item.status)}</span>
      <h2>${esc(item.title)}</h2>
      <p class="org">${esc(item.org)}</p>
      <p class="dates">${esc(dateText(item))}</p>
      <p class="place">${esc(placeText(item))}</p>
      ${item.category ? `<p class="category">分類：${esc(item.category)}</p>` : ""}
      ${item.description ? `<p class="desc">${esc(item.description)}</p>` : ""}
      <div class="actions">
        ${item.url ? `<a class="source-link" href="${esc(item.url)}" target="_blank" rel="noopener noreferrer">官方來源</a>` : ""}
        ${item.lat !== null && item.lng !== null ? `<button type="button" class="map-btn" data-map-idx="${idx}">在地圖查看</button>` : ""}
      </div>
    </article>`).join("");

  els.cards.querySelectorAll("[data-map-idx]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const item = filtered[Number(btn.dataset.mapIdx)];
      showMap(item);
    });
  });
}

function venueKey(item) {
  return `${item.lat.toFixed(5)},${item.lng.toFixed(5)}`;
}

function ensureMap() {
  if (map) return true;
  const mapEl = document.getElementById("map");
  if (typeof L === "undefined") {
    if (mapEl) mapEl.innerHTML = '<p class="empty">地圖程式載入失敗，請確認 assets/leaflet/ 檔案已完整上傳後重新整理；展覽列表仍可正常使用。</p>';
    return false;
  }
  map = L.map("map", { zoomControl: true }).setView([24.0, 120.55], 8);
  // Re-cluster at the new zoom so nearby venues merge only when they
  // would actually overlap on screen; zooming in separates them again.
  map.on("zoomend", () => {
    if (currentView === "map") renderMarkers(false);
  });
  const tiles = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> 貢獻者',
  }).addTo(map);
  let tileErrorNoted = false;
  tiles.on("tileerror", () => {
    if (tileErrorNoted) return;
    tileErrorNoted = true;
    const note = document.querySelector(".map-note");
    if (note) note.textContent += " 目前地圖圖磚載入失敗，標記仍可點選；請檢查網路後重新整理。";
  });
  markerLayer = L.layerGroup().addTo(map);
  return true;
}

function markerIcon(items) {
  const kind = items.some((i) => i.status === "ongoing") ? "ongoing"
    : items.some((i) => i.status === "upcoming") ? "upcoming"
    : items.some((i) => i.status === "permanent") ? "permanent" : "ended";
  const n = items.length;
  const size = n >= 20 ? 46 : n >= 10 ? 40 : n >= 4 ? 34 : 28;
  // divIcon: pure CSS circle, no image files, so it can never 404.
  return L.divIcon({
    className: "ex-marker-wrap",
    html: `<span class="ex-marker ${kind}" style="width:${size}px;height:${size}px" title="${n} 檔展覽">${n}</span>`,
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
    popupAnchor: [0, -size / 2],
  });
}

function clusterItems(items) {
  // Greedy pixel clustering at the current zoom: venues whose markers
  // would overlap (within 26px) merge into one counted circle.
  const zoom = map.getZoom();
  const clusters = [];
  for (const item of items) {
    const pt = map.project([item.lat, item.lng], zoom);
    let target = null;
    for (const c of clusters) {
      if (Math.abs(c.pt.x - pt.x) <= 26 && Math.abs(c.pt.y - pt.y) <= 26 &&
          c.pt.distanceTo(pt) <= 26) { target = c; break; }
    }
    if (!target) {
      target = { pt, items: [] };
      clusters.push(target);
    }
    target.items.push(item);
  }
  return clusters;
}

function renderMarkers(fit = true) {
  if (!ensureMap()) return;
  markerLayer.clearLayers();
  markersByKey = new Map();
  const located = filtered.filter((i) => i.lat !== null && i.lng !== null);
  const bounds = located.map((i) => [i.lat, i.lng]);
  // Fit first (when asked and the map is visible) so clustering uses
  // the zoom the user will actually see. Bounds cover the main island
  // plus Penghu/Kinmen/Matsu; the map box is kept narrower/taller in
  // CSS so Taiwan fills the frame instead of the mainland coast.
  if (fit && bounds.length && currentView === "map" && !els.mapView.hidden) {
    map.fitBounds(bounds, { padding: [28, 28], maxZoom: 13 });
    mapNeedsFit = false;
  }
  for (const cluster of clusterItems(located)) {
    const items = cluster.items;
    const lat = items.reduce((a, i) => a + i.lat, 0) / items.length;
    const lng = items.reduce((a, i) => a + i.lng, 0) / items.length;
    const venues = [...new Set(items.map((i) => i.venue || i.org))];
    const marker = L.marker([lat, lng], { icon: markerIcon(items), keyboard: true })
      .addTo(markerLayer);
    const list = items.map((item) => `
      <li>
        <strong>${esc(item.title)}</strong>
        <div class="p-dates">${esc(item.venue || item.org)} · ${esc(STATUS_LABEL[item.status] || item.status)} · ${esc(dateText(item))}</div>
        ${item.url ? `<a href="${esc(item.url)}" target="_blank" rel="noopener noreferrer">官方來源</a>` : ""}
      </li>`).join("");
    marker.bindPopup(`
      <div class="popup">
        <h3>${esc(venues.length === 1 ? venues[0] : `${venues[0]} 等 ${venues.length} 個場館`)}</h3>
        <div class="p-dates">${esc(placeText(items[0]))} · 共 ${items.length} 檔</div>
        <ul>${list}</ul>
      </div>`, { maxWidth: 340 });
    for (const item of items) markersByKey.set(venueKey(item), marker);
  }
  if (pendingOpenKey) {
    const marker = markersByKey.get(pendingOpenKey);
    pendingOpenKey = null;
    if (marker) marker.openPopup();
  }
}

function setView(mode) {
  currentView = mode;
  els.listView.hidden = mode !== "list";
  els.mapView.hidden = mode !== "map";
  els.orgsView.hidden = mode !== "orgs";
  els.exhibitionFilters.hidden = mode === "orgs";
  els.count.hidden = mode === "orgs";
  const buttons = { list: els.btnList, map: els.btnMap, orgs: els.btnOrgs };
  for (const [key, btn] of Object.entries(buttons)) {
    btn.classList.toggle("active", key === mode);
    btn.setAttribute("aria-pressed", String(key === mode));
  }
  if (mode === "map") {
    // Wait a frame so the container has real size before fitting.
    requestAnimationFrame(() => {
      if (map) map.invalidateSize();
      renderMarkers(mapNeedsFit);
    });
  }
  if (mode === "orgs") renderOrgs();
}

function showMap(item) {
  pendingOpenKey = item ? venueKey(item) : null;
  setView("map");
  if (!item || item.lat === null) return;
  setTimeout(() => {
    if (!map) return;
    map.invalidateSize();
    map.setView([item.lat, item.lng], Math.max(map.getZoom(), 14));
    // zoomend re-clusters and opens pendingOpenKey; if the zoom did
    // not change, open it directly after the pan settles.
    setTimeout(() => {
      if (pendingOpenKey) {
        renderMarkers(false);
      }
    }, 450);
    els.mapView.scrollIntoView({ behavior: "smooth", block: "start" });
  }, 90);
}

function clearFilters() {
  els.keyword.value = "";
  els.city.value = "";
  els.org.value = "";
  els.status.value = "current";
  els.category.value = "";
  els.from.value = "";
  els.to.value = "";
  els.sort.value = "ending";
  applyFilters();
}

/* ---------- 單位管理 ---------- */

function mostCommon(values) {
  const counts = new Map();
  for (const v of values.filter(Boolean)) counts.set(v, (counts.get(v) || 0) + 1);
  let best = "";
  let bestCount = 0;
  for (const [v, c] of counts) {
    if (c > bestCount) { best = v; bestCount = c; }
  }
  return best;
}

function sourceSiteOf(items) {
  const origins = items.map((item) => {
    try { return new URL(item.url).origin; } catch { return ""; }
  });
  const origin = mostCommon(origins);
  if (!origin) return { url: "", label: "" };
  let label = origin;
  try { label = new URL(origin).hostname; } catch { /* keep origin */ }
  return { url: `${origin}/`, label };
}

function aggregateOrgs() {
  const byOrg = new Map();
  for (const item of all) {
    if (!item.org) continue;
    if (!byOrg.has(item.org)) byOrg.set(item.org, []);
    byOrg.get(item.org).push(item);
  }
  const orgs = [];
  for (const [name, items] of byOrg) {
    const override = settings.overrides[name] || {};
    const upcomingStarts = items.filter((i) => i.status === "upcoming" && i.startDate)
      .map((i) => String(i.startDate).slice(0, 10)).sort();
    const activeEnds = items.filter((i) => (i.status === "ongoing" || i.status === "upcoming") && i.endDate)
      .map((i) => String(i.endDate).slice(0, 10)).sort();
    orgs.push({
      name,
      custom: false,
      disabled: isDisabled(name),
      city: mostCommon(items.map((i) => i.city)),
      cities: [...new Set(items.map((i) => i.city).filter(Boolean))],
      total: items.length,
      ongoing: items.filter((i) => i.status === "ongoing").length,
      upcoming: items.filter((i) => i.status === "upcoming").length,
      permanent: items.filter((i) => i.status === "permanent").length,
      nextStart: upcomingStarts[0] || null,
      nearestEnd: activeEnds[0] || null,
      sourceSite: sourceSiteOf(items),
      website: override.website || "",
      facebook: override.facebook || "",
      note: override.note || "",
    });
  }
  for (const custom of settings.custom) {
    if (byOrg.has(custom.name)) continue;
    orgs.push({
      name: custom.name,
      custom: true,
      disabled: isDisabled(custom.name),
      city: custom.city || "",
      cities: custom.city ? [custom.city] : [],
      total: 0, ongoing: 0, upcoming: 0, permanent: 0,
      nextStart: null, nearestEnd: null,
      sourceSite: { url: "", label: "" },
      website: custom.website || "",
      facebook: custom.facebook || "",
      note: custom.note || "",
    });
  }
  return orgs;
}

function showOrgMessage(text, isError) {
  if (!els.orgMessage) return;
  els.orgMessage.textContent = text;
  els.orgMessage.hidden = !text;
  els.orgMessage.classList.toggle("error", Boolean(isError));
}

function orgCardHtml(org, idx) {
  const links = [];
  if (org.website) links.push(`<a href="${esc(org.website)}" target="_blank" rel="noopener noreferrer">官方網站</a>`);
  else if (org.sourceSite.url) links.push(`<a href="${esc(org.sourceSite.url)}" target="_blank" rel="noopener noreferrer">來源網站（${esc(org.sourceSite.label)}）</a>`);
  if (org.facebook) links.push(`<a href="${esc(org.facebook)}" target="_blank" rel="noopener noreferrer">官方臉書</a>`);
  const dates = [];
  if (org.nextStart) dates.push(`下一檔開始：${fmtDate(org.nextStart)}`);
  if (org.nearestEnd) dates.push(`最近結束：${fmtDate(org.nearestEnd)}`);
  const editing = editingOrg === org.name;
  return `
  <article class="org-card${org.disabled ? " disabled" : ""}">
    <div class="org-card-main">
      <div class="org-title-row">
        <button type="button" class="org-name" data-org-action="view" data-org-idx="${idx}" title="查看此單位的展覽">${esc(org.name)}</button>
        ${org.custom ? `<span class="org-badge custom">自訂</span>` : `<span class="org-badge builtin">內建</span>`}
        <span class="org-badge ${org.disabled ? "off" : "on"}">${org.disabled ? "已停用" : "啟用中"}</span>
      </div>
      <p class="org-meta">${esc(org.city || "縣市未填")}${org.cities.length > 1 ? `（另有 ${esc(org.cities.filter((c) => c !== org.city).join("、"))}）` : ""} · 共 ${org.total} 檔（進行中 ${org.ongoing} · 即將開始 ${org.upcoming} · 常設 ${org.permanent}）</p>
      ${dates.length ? `<p class="org-meta">${esc(dates.join("　·　"))}</p>` : ""}
      ${org.note ? `<p class="org-note-text">備註：${esc(org.note)}</p>` : ""}
      ${links.length ? `<p class="org-links">${links.join("　")}</p>` : ""}
    </div>
    <div class="org-card-actions">
      <button type="button" class="clear-btn" data-org-action="view" data-org-idx="${idx}">查看展覽</button>
      <button type="button" class="clear-btn" data-org-action="toggle" data-org-idx="${idx}">${org.disabled ? "啟用" : "停用"}</button>
      <button type="button" class="clear-btn" data-org-action="edit" data-org-idx="${idx}">${editing ? "收合編輯" : "編輯"}</button>
      ${org.custom ? `<button type="button" class="clear-btn danger-btn" data-org-action="delete" data-org-idx="${idx}">刪除</button>` : ""}
    </div>
    ${editing ? `
    <form class="org-edit-form" data-org-edit="${idx}">
      ${org.custom ? `<label class="field"><span>縣市</span><input name="city" value="${esc(org.city)}" maxlength="20"></label>` : ""}
      <label class="field"><span>官方網站</span><input name="website" type="url" value="${esc(org.website)}" placeholder="https://…"></label>
      <label class="field"><span>官方臉書</span><input name="facebook" type="url" value="${esc(org.facebook)}" placeholder="https://www.facebook.com/…"></label>
      <label class="field grow"><span>備註</span><input name="note" value="${esc(org.note)}" maxlength="500"></label>
      <div class="org-form-actions">
        <button type="submit" class="primary-btn">儲存</button>
        <button type="button" class="clear-btn" data-org-action="edit" data-org-idx="${idx}">取消</button>
      </div>
    </form>` : ""}
  </article>`;
}

function renderOrgs() {
  const orgs = aggregateOrgs();
  fillSelect(els.orgCity, orgs.map((o) => o.city), true);
  const kw = els.orgSearch.value.trim().toLowerCase();
  renderedOrgs = orgs.filter((org) => {
    if (els.orgCity.value && org.city !== els.orgCity.value) return false;
    if (els.orgState.value === "enabled" && org.disabled) return false;
    if (els.orgState.value === "disabled" && !org.disabled) return false;
    if (els.orgState.value === "custom" && !org.custom) return false;
    if (kw) {
      const hay = [org.name, org.city, org.note].join(" ").toLowerCase();
      if (!hay.includes(kw)) return false;
    }
    return true;
  });
  if (els.orgSort.value === "name") {
    renderedOrgs.sort((a, b) => a.name.localeCompare(b.name, "zh-Hant"));
  } else if (els.orgSort.value === "city") {
    renderedOrgs.sort((a, b) =>
      (a.city || "").localeCompare(b.city || "", "zh-Hant") ||
      b.total - a.total || a.name.localeCompare(b.name, "zh-Hant"));
  } else {
    renderedOrgs.sort((a, b) => b.total - a.total || a.name.localeCompare(b.name, "zh-Hant"));
  }
  const enabled = orgs.filter((o) => !o.disabled).length;
  els.orgCount.textContent = `共 ${orgs.length} 個單位（啟用 ${enabled} · 停用 ${orgs.length - enabled} · 自訂 ${orgs.filter((o) => o.custom).length}），目前顯示 ${renderedOrgs.length} 個`;
  els.orgEmpty.hidden = renderedOrgs.length > 0;
  els.orgList.innerHTML = renderedOrgs.map(orgCardHtml).join("");

  els.orgList.querySelectorAll("[data-org-action]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const org = renderedOrgs[Number(btn.dataset.orgIdx)];
      if (!org) return;
      const action = btn.dataset.orgAction;
      if (action === "view") viewOrgExhibitions(org);
      else if (action === "toggle") toggleOrg(org);
      else if (action === "delete") deleteCustomOrg(org);
      else if (action === "edit") {
        editingOrg = editingOrg === org.name ? null : org.name;
        renderOrgs();
      }
    });
  });
  els.orgList.querySelectorAll("[data-org-edit]").forEach((form) => {
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const org = renderedOrgs[Number(form.dataset.orgEdit)];
      if (org) saveOrgEdit(org, new FormData(form));
    });
  });
}

function refreshAfterSettingsChange(message) {
  saveSettings();
  refreshFilterOptions();
  renderStats();
  applyFilters();
  if (currentView === "orgs") renderOrgs();
  if (message) showOrgMessage(message, false);
}

function toggleOrg(org) {
  if (org.disabled) {
    settings.disabled = settings.disabled.filter((n) => n !== org.name);
    refreshAfterSettingsChange(`已啟用「${org.name}」，其展覽重新顯示。`);
  } else {
    settings.disabled = [...new Set([...settings.disabled, org.name])];
    if (els.org.value === org.name) els.org.value = "";
    refreshAfterSettingsChange(`已停用「${org.name}」，其展覽已從列表與地圖隱藏。`);
  }
}

function saveOrgEdit(org, formData) {
  const website = sanitizeUrl(formData.get("website"));
  const facebook = sanitizeUrl(formData.get("facebook"));
  const note = String(formData.get("note") || "").trim().slice(0, 500);
  if (formData.get("website") && !website) { showOrgMessage("官方網站連結格式不正確，請檢查。", true); return; }
  if (formData.get("facebook") && !facebook) { showOrgMessage("官方臉書連結格式不正確，請檢查。", true); return; }
  if (org.custom) {
    const target = settings.custom.find((c) => c.name === org.name);
    if (target) {
      target.city = String(formData.get("city") || "").trim().slice(0, 20);
      target.website = website;
      target.facebook = facebook;
      target.note = note;
    }
  } else if (!website && !facebook && !note) {
    delete settings.overrides[org.name];
  } else {
    settings.overrides[org.name] = { website, facebook, note };
  }
  editingOrg = null;
  refreshAfterSettingsChange(`已儲存「${org.name}」的設定。`);
}

function deleteCustomOrg(org) {
  if (!confirm(`確定要刪除自訂單位「${org.name}」嗎？此動作無法復原（匯出的備份不受影響）。`)) return;
  settings.custom = settings.custom.filter((c) => c.name !== org.name);
  settings.disabled = settings.disabled.filter((n) => n !== org.name);
  if (editingOrg === org.name) editingOrg = null;
  refreshAfterSettingsChange(`已刪除自訂單位「${org.name}」。`);
}

function viewOrgExhibitions(org) {
  if (org.disabled) {
    showOrgMessage(`「${org.name}」目前停用中，請先啟用才能查看其展覽。`, true);
    return;
  }
  clearFilters();
  els.status.value = "all";
  els.org.value = org.custom ? "" : org.name;
  applyFilters();
  setView("list");
  if (org.custom) {
    els.count.textContent = `「${org.name}」是自訂單位，目前尚無展覽資料（共 0 檔）。展覽資料由 data/exhibitions.json 每週更新。`;
    els.empty.hidden = true;
    els.cards.innerHTML = "";
  }
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function buildExport() {
  return {
    app: "taiwan-exhibitions-site",
    kind: "org-settings",
    version: 1,
    exportedAt: new Date().toISOString(),
    disabled: settings.disabled,
    overrides: settings.overrides,
    custom: settings.custom,
  };
}

function exportSettings() {
  const blob = new Blob([JSON.stringify(buildExport(), null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  const stamp = new Date().toISOString().slice(0, 10);
  a.href = url;
  a.download = `taiwan-exhibitions-org-settings-${stamp}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  showOrgMessage("已匯出管理設定 JSON，可用「匯入設定」在其他裝置還原。", false);
}

function applyImportedSettings(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("檔案格式不正確");
  }
  if (raw.kind && raw.kind !== "org-settings") throw new Error("這不是單位管理設定檔");
  settings = normalizeSettings(raw);
  editingOrg = null;
  refreshAfterSettingsChange("已匯入管理設定，停用、備註與自訂單位已套用。");
}

async function importSettingsFile(file) {
  try {
    const text = await file.text();
    applyImportedSettings(JSON.parse(text));
  } catch (err) {
    showOrgMessage(`匯入失敗：${err.message || "無法解析 JSON"}。現有設定未被更動。`, true);
  }
}

function resetSettings() {
  if (!confirm("確定要重設為預設嗎？停用狀態、備註與自訂單位都會清除（建議先匯出備份）。")) return;
  settings = defaultSettings();
  editingOrg = null;
  try { localStorage.removeItem(SETTINGS_KEY); } catch { /* ignore */ }
  refreshFilterOptions();
  renderStats();
  applyFilters();
  renderOrgs();
  showOrgMessage("已重設為預設，全部單位恢復啟用。", false);
}

function addCustomOrg(event) {
  event.preventDefault();
  const name = els.newOrgName.value.trim();
  if (!name) { showOrgMessage("請填寫單位名稱。", true); return; }
  const exists = aggregateOrgs().some((o) => o.name === name);
  if (exists) { showOrgMessage(`「${name}」已存在於單位清單中。`, true); return; }
  const website = sanitizeUrl(els.newOrgWebsite.value);
  const facebook = sanitizeUrl(els.newOrgFacebook.value);
  if (els.newOrgWebsite.value.trim() && !website) { showOrgMessage("官方網站連結格式不正確，請檢查。", true); return; }
  if (els.newOrgFacebook.value.trim() && !facebook) { showOrgMessage("官方臉書連結格式不正確，請檢查。", true); return; }
  settings.custom.push({
    name,
    city: els.newOrgCity.value.trim().slice(0, 20),
    website,
    facebook,
    note: els.newOrgNote.value.trim().slice(0, 500),
  });
  els.addForm.reset();
  els.addForm.hidden = true;
  refreshAfterSettingsChange(`已新增自訂單位「${name}」（目前 0 檔展覽）。`);
}

async function init() {
  try {
    const res = await fetch("data/exhibitions.json");
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const rows = Array.isArray(data) ? data : (data.exhibitions || []);
    all = rows.map(normalize);
  } catch (err) {
    console.error(err);
    els.loadError.hidden = false;
    els.count.textContent = "資料載入失敗";
    return;
  }
  refreshFilterOptions();
  renderStats();
  applyFilters();
  renderOrgs();
}

[els.keyword, els.city, els.org, els.status, els.category, els.from, els.to, els.sort]
  .forEach((el) => el.addEventListener("input", applyFilters));
els.btnList.addEventListener("click", () => setView("list"));
els.btnMap.addEventListener("click", () => setView("map"));
els.btnOrgs.addEventListener("click", () => setView("orgs"));
els.btnClear.addEventListener("click", clearFilters);
[els.orgSearch, els.orgCity, els.orgState, els.orgSort]
  .forEach((el) => el.addEventListener("input", renderOrgs));
els.btnAddOrg.addEventListener("click", () => {
  els.addForm.hidden = !els.addForm.hidden;
  if (!els.addForm.hidden) els.newOrgName.focus();
});
els.btnCancelAddOrg.addEventListener("click", () => { els.addForm.hidden = true; });
els.addForm.addEventListener("submit", addCustomOrg);
els.btnExport.addEventListener("click", exportSettings);
els.btnImport.addEventListener("click", () => els.importFile.click());
els.importFile.addEventListener("change", () => {
  const file = els.importFile.files && els.importFile.files[0];
  if (file) importSettingsFile(file);
  els.importFile.value = "";
});
els.btnReset.addEventListener("click", resetSettings);

init();

if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    aggregateOrgs, buildExport, applyImportedSettings, normalizeSettings,
    toggleOrg, enabledItems, setView,
    getSettings: () => settings,
    getFiltered: () => filtered,
    getAll: () => all,
  };
}
