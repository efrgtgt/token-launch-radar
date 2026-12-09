// Token Radar dashboard: renders window.RADAR (written by main.ts as
// data.js) as a filterable, sortable board with a detail view per row.
// Every implied value on screen is recomputed here from the row's own
// drivers — TVL, peer multiple, growth, maturity and chain spread —
// so the number on screen is the number board.json carries.

const R = window.RADAR;
const rows = R.rowsData;

const $ = (sel) => document.querySelector(sel);
const tbody = document.querySelector("tbody");
const dialog = document.querySelector("dialog.detail");

function esc(s) {
  return String(s)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function fmtMoney(v) {
  if (v >= 1e9) return "$" + (v / 1e9).toFixed(2).replace(/0$/, "") + "B";
  if (v >= 1e6) return "$" + (v / 1e6).toFixed(1) + "M";
  if (v >= 1e3) return "$" + (v / 1e3).toFixed(1) + "K";
  return "$" + v;
}

function fmtFull(v) {
  return "$" + v.toLocaleString("en-US");
}

function fmtPct(v) {
  if (v === null || v === undefined) return "—";
  const sign = v > 0 ? "+" : "";
  return sign + v.toFixed(2) + "%";
}

function fmtAge(v) {
  if (v === null || v === undefined) return "—";
  return v.toFixed(1) + "y";
}

function recompute(row) {
  return Math.round(
    row.tvl * row.multiple * row.growth * row.ageMult * row.chainMult,
  );
}

const state = {
  q: "",
  category: "",
  chain: "",
  tvl: "",
  watch: false,
  token: "pre",
  sort: "rank",
  dir: "asc",
};

function readHash() {
  // Reset first: a hash change replaces the whole state, so a filter
  // from the old hash must not survive into the new one.
  state.q = "";
  state.category = "";
  state.chain = "";
  state.tvl = "";
  state.watch = false;
  state.token = "pre";
  state.sort = "rank";
  state.dir = "asc";
  state.slug = undefined;
  const hash = new URLSearchParams(location.hash.slice(1));
  if (hash.get("p")) state.slug = hash.get("p");
  if (hash.get("category") !== null) state.category = hash.get("category");
  if (hash.get("chain") !== null) state.chain = hash.get("chain");
  if (hash.get("q") !== null) state.q = hash.get("q");
  if (hash.get("tvl") !== null) state.tvl = hash.get("tvl");
  if (hash.get("watch") === "1") state.watch = true;
  if (hash.get("token") === "live") state.token = "live";
  if (hash.get("sort")) state.sort = hash.get("sort");
  if (hash.get("dir")) state.dir = hash.get("dir");
}

function syncControls() {
  document.getElementById("q").value = state.q;
  document.getElementById("category").value = state.category;
  document.getElementById("chain").value = state.chain;
  document.getElementById("tvl").value = state.tvl;
  document.getElementById("watchBtn").setAttribute("aria-pressed", String(state.watch));
  document.getElementById("tokenPre").classList.toggle("active", state.token !== "live");
  document.getElementById("tokenLive").classList.toggle("active", state.token === "live");
}

function writeHash() {
  const hash = new URLSearchParams();
  if (state.category) hash.set("category", state.category);
  if (state.chain) hash.set("chain", state.chain);
  if (state.q) hash.set("q", state.q);
  if (state.tvl) hash.set("tvl", state.tvl);
  if (state.watch) hash.set("watch", "1");
  if (state.token === "live") hash.set("token", "live");
  if (state.sort !== "rank") hash.set("sort", state.sort);
  if (state.dir !== "asc") hash.set("dir", state.dir);
  if (state.slug) hash.set("p", state.slug);
  history.replaceState(null, "", "#" + hash.toString());
}

function filteredRows() {
  const q = state.q.trim().toLowerCase();
  return rows.filter((r) => {
    if (state.token === "live") return false;
    if (state.watch && !r.watchlist) return false;
    if (state.category && r.category !== state.category) return false;
    if (state.chain && !r.chains.includes(state.chain)) return false;
    if (state.tvl === "below" && r.tvl >= 50_000_000) return false;
    if (state.tvl && state.tvl !== "below" && r.tvl < Number(state.tvl) * 1_000_000) return false;
    if (q) {
      const hay = (r.name + " " + (r.category || "") + " " + r.chains.join(" ")).toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function sortedRows(list) {
  const key = state.sort;
  const dir = state.dir === "asc" ? 1 : -1;
  return [...list].sort((a, b) => {
    const av = a[key];
    const bv = b[key];
    if (av === null || av === undefined) return 1;
    if (bv === null || bv === undefined) return -1;
    if (typeof av === "string") return dir * av.localeCompare(bv);
    return dir * (av - bv);
  });
}

function render() {
  const list = state.token === "live" ? [] : sortedRows(filteredRows());
  document.querySelector(".count").textContent = list.length + " rows shown";
  document.querySelectorAll("thead th[data-sort]").forEach((th) => {
    th.classList.toggle("sorted", th.dataset.sort === state.sort);
    th.classList.toggle("desc", th.dataset.sort === state.sort && state.dir === "desc");
  });
  if (list.length === 0) {
    tbody.innerHTML =
      '<tr class="empty"><td colspan="7">' +
      (state.token === "live"
        ? R.setAside +
          " live-token protocols are set aside — this board ranks only protocols with no token on record."
        : "No protocols match these filters.") +
      "</td></tr>";
    return;
  }
  const maxImplied = Math.max(...rows.map((r) => r.implied));
  tbody.innerHTML = list
    .map((r) => {
      const pct = fmtPct(r.change7d);
      const pctClass = r.change7d === null ? "" : r.change7d > 0 ? "up" : r.change7d < 0 ? "down" : "";
      const sub =
        esc(r.category || "Uncategorized") +
        " on " +
        esc(r.chains.slice(0, 2).join(", ")) +
        (r.chains.length > 2 ? " +" + (r.chains.length - 2) : "") +
        (r.watchlist ? " · watchlist" : "");
      const width = Math.max(2, Math.round((r.implied / maxImplied) * 100));
      return (
        '<tr data-slug="' + esc(r.slug) + '">' +
        "<td>" + r.rank + "</td>" +
        '<td><div class="name">' + esc(r.name) + '</div><div class="sub">' + sub + "</div></td>" +
        '<td class="num">' + fmtMoney(r.tvl) + "</td>" +
        '<td class="num ' + pctClass + '">' + pct + "</td>" +
        '<td class="num">' + fmtAge(r.ageYears) + "</td>" +
        '<td class="num"><span class="bar"><i style="width:' + width + '%"></i></span>' +
        fmtMoney(r.implied) +
        "</td>" +
        '<td><span class="token-tag">● no token</span></td>' +
        "</tr>"
      );
    })
    .join("");
}

function openDetail(slug) {
  const r = rows.find((row) => row.slug === slug);
  if (!r) return;
  state.slug = slug;
  writeHash();
  document.getElementById("detail-kicker").textContent =
    "Rank " + r.rank + " of " + rows.length + (r.watchlist ? " · watchlist" : "");
  document.getElementById("detail-name").textContent = r.name;
  document.getElementById("detail-sub").textContent =
    (r.category || "Uncategorized") + " on " + r.chains.join(", ");
  const driverRows = [
    ["TVL", fmtFull(r.tvl)],
    ["Comparable multiple", r.multiple.toFixed(3) + "x (" + r.multipleBasis + ")"],
    ["Seven-day growth", r.change7d === null ? "not reported" : fmtPct(r.change7d)],
    ["Age with no token", r.ageYears === null ? "not reported" : fmtAge(r.ageYears)],
    ["Chains", String(r.chains.length)],
    ["Growth multiplier", r.growth.toFixed(3)],
    ["Maturity multiplier", r.ageMult.toFixed(3)],
    ["Chain multiplier", r.chainMult.toFixed(2)],
    ["Implied value", fmtMoney(r.implied)],
  ];
  document.getElementById("drivers").innerHTML = driverRows
    .map(([k, v]) => "<tr><td>" + esc(k) + "</td><td>" + esc(v) + "</td></tr>")
    .join("");
  document.getElementById("equation").textContent =
    fmtFull(r.tvl) +
    " TVL × " +
    r.multiple.toFixed(3) +
    " peer multiple (" +
    r.multipleBasis +
    ") × " +
    r.growth.toFixed(3) +
    " growth × " +
    r.ageMult.toFixed(3) +
    " maturity × " +
    r.chainMult.toFixed(2) +
    " chain spread = " +
    fmtMoney(r.implied) +
    " implied value.";
  document.getElementById("recompute").textContent = fmtMoney(recompute(r));
  document.getElementById("steps").innerHTML = r.steps
    .map((s) => "<li>" + esc(s) + "</li>")
    .join("");
  if (!dialog.open) dialog.showModal();
}

function closeDetail() {
  if (dialog.open) dialog.close();
  state.slug = undefined;
  writeHash();
}

function init() {
  document.getElementById("asof").textContent = R.asOf;
  document.getElementById("stat-watchlist").textContent =
    R.watchlistCovered + " / " + R.watchlistTotal;
  document.getElementById("stat-rows").textContent = String(R.rows);
  document.getElementById("stat-below").textContent = String(R.belowFloor);
  document.getElementById("stat-setaside").textContent = String(R.setAside);

  const categorySelect = document.getElementById("category");
  [...new Set(rows.map((r) => r.category).filter(Boolean))].sort().forEach((c) => {
    const opt = document.createElement("option");
    opt.value = c;
    opt.textContent = c;
    categorySelect.appendChild(opt);
  });
  const chainSelect = document.getElementById("chain");
  [...new Set(rows.flatMap((r) => r.chains))].sort().forEach((c) => {
    const opt = document.createElement("option");
    opt.value = c;
    opt.textContent = c;
    chainSelect.appendChild(opt);
  });

  readHash();
  document.getElementById("q").value = state.q;
  categorySelect.value = state.category;
  chainSelect.value = state.chain;
  document.getElementById("tvl").value = state.tvl;
  document.getElementById("watchBtn").setAttribute("aria-pressed", String(state.watch));
  document.getElementById("tokenPre").classList.toggle("active", state.token !== "live");
  document.getElementById("tokenLive").classList.toggle("active", state.token === "live");

  document.getElementById("q").addEventListener("input", (e) => {
    state.q = e.target.value;
    writeHash();
    render();
  });
  categorySelect.addEventListener("change", (e) => {
    state.category = e.target.value;
    writeHash();
    render();
  });
  chainSelect.addEventListener("change", (e) => {
    state.chain = e.target.value;
    writeHash();
    render();
  });
  document.getElementById("tvl").addEventListener("change", (e) => {
    state.tvl = e.target.value;
    writeHash();
    render();
  });
  document.getElementById("watchBtn").addEventListener("click", (e) => {
    state.watch = !state.watch;
    e.target.setAttribute("aria-pressed", String(state.watch));
    writeHash();
    render();
  });
  document.getElementById("tokenPre").addEventListener("click", () => {
    state.token = "pre";
    document.getElementById("tokenPre").classList.add("active");
    document.getElementById("tokenLive").classList.remove("active");
    writeHash();
    render();
  });
  document.getElementById("tokenLive").addEventListener("click", () => {
    state.token = "live";
    document.getElementById("tokenLive").classList.add("active");
    document.getElementById("tokenPre").classList.remove("active");
    writeHash();
    render();
  });
  document.querySelectorAll("thead th[data-sort]").forEach((th) => {
    th.addEventListener("click", () => {
      const key = th.dataset.sort;
      if (state.sort === key) {
        state.dir = state.dir === "asc" ? "desc" : "asc";
      } else {
        state.sort = key;
        state.dir = key === "rank" || key === "name" ? "asc" : "desc";
      }
      writeHash();
      render();
    });
  });
  tbody.addEventListener("click", (e) => {
    const tr = e.target.closest("tr[data-slug]");
    if (tr) openDetail(tr.dataset.slug);
  });
  document.querySelector("dialog.detail .close").addEventListener("click", closeDetail);
  dialog.addEventListener("close", () => {
    state.slug = undefined;
    writeHash();
  });
  window.addEventListener("hashchange", () => {
    const wasOpen = dialog.open;
    readHash();
    syncControls();
    if (wasOpen && !state.slug) closeDetail();
    render();
    if (state.slug) openDetail(state.slug);
  });

  render();
  if (state.slug) openDetail(state.slug);
}

document.addEventListener("DOMContentLoaded", init);
