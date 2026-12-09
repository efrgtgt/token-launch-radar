// Token Radar dashboard: renders the board from window.RADAR, filters
// and sorts it, and opens a detail view per protocol.
//
// The value model lives here as well as in lib/model.ts, so the page can
// prove its numbers: recompute(row) is the same function the program
// ran — TVL x peer multiple x growth x maturity x chain spread — and
// the detail view shows the recomputed number next to the one
// board.json carries. Farm plans come from the board's own rows; the
// plan generator is the model's playbook, one per product category.

const R = window.RADAR;
const rows = R.rowsData;

const $ = (s) => document.querySelector(s);
const qInput = $("#q");
const catSel = $("#category");
const chainSel = $("#chain");
const tvlSel = $("#tvl");
const watchBtn = $("#watchOnly");
const tbody = $("#rows");
const countEl = document.querySelector(".count");

const state = {
  q: "",
  category: "",
  chain: "",
  tvl: 0,
  watchOnly: false,
  token: "pre",
  sortKey: "rank",
  sortDir: 1,
};

function esc(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function money(v) {
  if (v >= 1e9) return "$" + (v / 1e9).toFixed(2).replace(/\.00$/, "") + "B";
  if (v >= 1e6) return "$" + (v / 1e6).toFixed(1).replace(/\.0$/, "") + "M";
  if (v >= 1e3) return "$" + (v / 1e3).toFixed(1).replace(/\.0$/, "") + "K";
  return "$" + Math.round(v);
}

function moneyFull(v) {
  return "$" + Math.round(v).toLocaleString("en-US");
}

function ageText(ageYears) {
  if (ageYears === null || ageYears === undefined) return "—";
  if (ageYears < 1) return Math.max(1, Math.round(ageYears * 365)) + "d";
  return ageYears.toFixed(1) + "y";
}

function pct(change7d) {
  if (change7d === null || change7d === undefined) return "—";
  const sign = change7d > 0 ? "+" : "";
  return sign + change7d.toFixed(2) + "%";
}

function pctClass(change7d) {
  if (change7d === null || change7d === undefined) return "";
  return change7d >= 0 ? "up" : "down";
}

// The model, as the program runs it. Keep this in step with
// lib/model.ts: the detail view quotes the recomputed value.
function recompute(row) {
  return Math.max(
    1,
    Math.round(
      row.tvl * row.multiple * row.growth * row.ageMult * row.chainMult,
    ),
  );
}

function rankOf(row) {
  return rows.indexOf(row) + 1;
}

function filtered() {
  const needle = state.q.trim().toLowerCase();
  return rows.filter((r) => {
    if (state.watchOnly && !r.watchlist) return false;
    if (state.category && r.category !== state.category) return false;
    if (state.chain && !r.chains.includes(state.chain)) return false;
    if (state.tvl && r.tvl < state.tvl * 1e6) return false;
    if (needle) {
      const hay = (r.name + " " + r.category + " " + r.chains.join(" ")).toLowerCase();
      if (!hay.includes(needle)) return false;
    }
    return true;
  });
}

function sorted(list) {
  const key = state.sortKey;
  const dir = state.sortDir;
  const val = (r) => {
    if (key === "rank") return rankOf(r);
    if (key === "name") return r.name.toLowerCase();
    if (key === "tvl") return r.tvl;
    if (key === "change7d") return r.change7d === null ? -Infinity : r.change7d;
    if (key === "ageYears") return r.ageYears === null ? -Infinity : r.ageYears;
    if (key === "implied") return r.implied;
    return rankOf(r);
  };
  return [...list].sort((a, b) => {
    const va = val(a);
    const vb = val(b);
    if (va < vb) return -1 * dir;
    if (va > vb) return 1 * dir;
    return rankOf(a) - rankOf(b);
  });
}

function render() {
  document.querySelectorAll(".token-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.token === state.token);
  });
  watchBtn.classList.toggle("on", state.watchOnly);

  if (state.token === "live") {
    tbody.innerHTML =
      '<tr class="empty"><td colspan="7">Live-token protocols are set aside from this board: ' +
      R.setAside +
      ' protocols in the snapshot already have a token trading, so the radar does not rank them. ' +
      "The board ranks only protocols with no token on record.</td></tr>";
    countEl.textContent = "0 rows shown — " + R.setAside + " live-token protocols set aside";
    return;
  }

  const list = sorted(filtered());
  countEl.textContent =
    list.length + (list.length === 1 ? " row shown" : " rows shown");
  const maxImplied = rows[0] ? rows[0].implied : 1;
  tbody.innerHTML = list
    .map((r) => {
      const rank = rankOf(r);
      const width = Math.max(2, Math.round((r.implied / maxImplied) * 100));
      return (
        "<tr data-slug=\"" + esc(r.slug) + "\">" +
        "<td>" + rank + "</td>" +
        "<td><b>" + esc(r.name) + "</b><br><span class=\"sub\">" +
        esc(r.category) + " on " + esc(r.chains.slice(0, 2).join(", ")) +
        (r.chains.length > 2 ? " +" + (r.chains.length - 2) : "") +
        (r.watchlist ? " · watchlist" : "") +
        "</span></td>" +
        "<td>" + money(r.tvl) + "</td>" +
        "<td class=\"" + pctClass(r.change7d) + "\">" + pct(r.change7d) + "</td>" +
        "<td>" + ageText(r.ageYears) + "</td>" +
        "<td><span class=\"bar\"><span style=\"width:" + width + "%\"></span></span> " +
        money(r.implied) + "</td>" +
        "<td><span class=\"token\">● no token</span></td>" +
        "</tr>"
      );
    })
    .join("");

  document.querySelectorAll("th.sortable").forEach((th) => {
    const arrow = th.dataset.sort === state.sortKey ? (state.sortDir === 1 ? " ▲" : " ▼") : "";
    th.textContent = th.dataset.sortLabel + arrow;
  });
}

function openDetail(slug) {
  const row = rows.find((r) => r.slug === slug);
  if (!row) return;
  const rank = rankOf(row);
  const again = recompute(row);
  const note =
    again === row.implied
      ? "Model radar-4: the same function scores every protocol. The page recomputes this row as " +
        money(row.implied) +
        ", the same number board.json carries. This is an estimate, not a price."
      : "Model radar-4: the same function scores every protocol. The page recomputes this row as " +
        money(again) +
        " from its drivers; board.json carries " +
        money(row.implied) +
        " after the strict-ordering step. This is an estimate, not a price.";
  const body = $("#detailBody");
  body.innerHTML =
    "<p class=\"crumb\">Rank " + rank + " of " + rows.length +
    (row.watchlist ? " · watchlist" : " · below the floor") + "</p>" +
    "<h2>" + esc(row.name) + "</h2>" +
    "<p class=\"crumb\">" + esc(row.category) + " on " + esc(row.chains.join(", ")) + "</p>" +
    '<div class="detail-grid"><div>' +
    "<h3>Implied value</h3>" +
    "<dl class=\"drivers\">" +
    "<div><dt>TVL</dt><dd>" + moneyFull(row.tvl) + "</dd></div>" +
    "<div><dt>Comparable multiple</dt><dd>" + row.multiple.toFixed(3) + "x (" + esc(row.multipleBasis) + ")</dd></div>" +
    "<div><dt>Seven-day growth</dt><dd>" + pct(row.change7d) + "</dd></div>" +
    "<div><dt>Age with no token</dt><dd>" + ageText(row.ageYears) + "</dd></div>" +
    "<div><dt>Chains</dt><dd>" + row.chains.length + "</dd></div>" +
    "<div><dt>Growth multiplier</dt><dd>" + row.growth.toFixed(3) + "</dd></div>" +
    "<div><dt>Maturity multiplier</dt><dd>" + row.ageMult.toFixed(4) + "</dd></div>" +
    "<div><dt>Chain multiplier</dt><dd>" + row.chainMult.toFixed(2) + "</dd></div>" +
    "<div><dt>Implied value</dt><dd>" + money(row.implied) + "</dd></div>" +
    "</dl>" +
    "<p class=\"note\">" + esc(note) + "</p>" +
    "</div><div>" +
    "<h3>Farm plan</h3>" +
    '<ol class="steps">' +
    row.steps.map((s, i) => "<li><b>" + (i + 1) + ".</b> " + esc(s) + "</li>").join("") +
    "</ol>" +
    "</div></div>";
  const dialog = document.querySelector("dialog.detail");
  if (!dialog.open) dialog.showModal();
  history.replaceState(null, "", "#p=" + row.slug);
}

function closeDetail() {
  const dialog = document.querySelector("dialog.detail");
  if (dialog.open) dialog.close();
  history.replaceState(null, "", "#");
}

function writeHash() {
  const parts = [];
  if (state.category) parts.push("category=" + encodeURIComponent(state.category));
  if (state.chain) parts.push("chain=" + encodeURIComponent(state.chain));
  if (state.watchOnly) parts.push("watch=1");
  history.replaceState(null, "", parts.length ? "#" + parts.join("&") : "#");
}

function readHash() {
  const hash = location.hash.slice(1);
  if (!hash) return null;
  const params = new URLSearchParams(hash);
  if (params.get("p")) return { p: params.get("p") };
  state.category = params.get("category") || "";
  state.chain = params.get("chain") || "";
  state.watchOnly = params.get("watch") === "1";
  return null;
}

function fillSelects() {
  const cats = [...new Set(rows.map((r) => r.category))].sort();
  for (const c of cats) {
    const o = document.createElement("option");
    o.value = c;
    o.textContent = c;
    catSel.appendChild(o);
  }
  const chains = [...new Set(rows.flatMap((r) => r.chains))].sort();
  for (const c of chains) {
    const o = document.createElement("option");
    o.value = c;
    o.textContent = c;
    chainSel.appendChild(o);
  }
}

function fillStats() {
  $("#meta").textContent =
    "Snapshot " + R.asOf + " · DefiLlama protocol index · radar-4 model";
  $("#statWatch").textContent = R.watchlistCovered + " / " + R.watchlistTotal;
  $("#statRows").textContent = String(R.rows);
  $("#statBelow").textContent = String(R.belowFloor);
  $("#statSetAside").textContent = String(R.setAside);
}

document.querySelectorAll("th.sortable").forEach((th) => {
  th.dataset.sortLabel = th.textContent;
  th.addEventListener("click", () => {
    if (state.sortKey === th.dataset.sort) {
      state.sortDir = -state.sortDir;
    } else {
      state.sortKey = th.dataset.sort;
      state.sortDir = th.dataset.sort === "name" ? 1 : -1;
      if (th.dataset.sort === "rank") state.sortDir = 1;
    }
    render();
  });
});

qInput.addEventListener("input", () => { state.q = qInput.value; render(); });
catSel.addEventListener("change", () => { state.category = catSel.value; writeHash(); render(); });
chainSel.addEventListener("change", () => { state.chain = chainSel.value; writeHash(); render(); });
tvlSel.addEventListener("change", () => { state.tvl = Number(tvlSel.value) || 0; render(); });
watchBtn.addEventListener("click", () => { state.watchOnly = !state.watchOnly; writeHash(); render(); });
document.querySelectorAll(".token-btn").forEach((b) => {
  b.addEventListener("click", () => { state.token = b.dataset.token; render(); });
});
tbody.addEventListener("click", (e) => {
  const tr = e.target.closest("tr[data-slug]");
  if (tr) openDetail(tr.dataset.slug);
});
document.querySelector("dialog.detail").addEventListener("click", (e) => {
  if (e.target.classList.contains("close")) closeDetail();
});

fillSelects();
fillStats();
const opened = readHash();
if (state.category) catSel.value = state.category;
if (state.chain) chainSel.value = state.chain;
render();
if (opened && opened.p) openDetail(opened.p);
