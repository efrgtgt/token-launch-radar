// Token Radar page: render the board, filter it, and show one protocol
// at a time in a detail drawer. No network is used: every row comes
// from the data file the program wrote beside this page, and the page
// state lives in the location hash so a filtered view can be shared
// by copying the address bar.

(function () {
  var data = window.RADAR || { rows: [], asOf: "", watchlistTotal: 0 };
  var rows = (data.rows || []).slice();
  var topValue = rows.length ? rows[0].implied_value_usd : 1;

  var searchEl = document.getElementById("search");
  var categoryEl = document.getElementById("category");
  var chainEl = document.getElementById("chain");
  var tvlEl = document.getElementById("tvl");
  var scopeEl = document.getElementById("scope");
  var preBtn = document.getElementById("preBtn");
  var liveBtn = document.getElementById("liveBtn");
  var countEl = document.getElementById("count");
  var bodyEl = document.getElementById("rows");
  var liveNote = document.getElementById("liveNote");
  var detailEl = document.getElementById("detail");
  var detailBody = document.getElementById("detailBody");

  var state = {
    query: "",
    category: "",
    chain: "",
    tvl: 0,
    watchlistOnly: false,
    live: false,
    sort: "rank",
    dir: 1,
  };

  function money(value) {
    if (value >= 1000000000) return "$" + (value / 1000000000).toFixed(2) + "B";
    if (value >= 1000000) return "$" + (value / 1000000).toFixed(1) + "M";
    if (value >= 1000) return "$" + (value / 1000).toFixed(1) + "K";
    return "$" + Math.round(value);
  }

  function pct(change) {
    if (change === null || change === undefined) return "—";
    var sign = change > 0 ? "+" : "";
    return sign + change.toFixed(2) + "%";
  }

  function esc(text) {
    return String(text == null ? "" : text)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function fillSelect(el, values) {
    var seen = {};
    values.forEach(function (v) {
      if (!v || seen[v]) return;
      seen[v] = true;
      var opt = document.createElement("option");
      opt.value = v;
      opt.textContent = v;
      el.appendChild(opt);
    });
  }

  fillSelect(categoryEl, rows.map(function (r) { return r.category; }).sort());
  fillSelect(chainEl, rows.flatMap(function (r) { return r.chains || []; }).sort());

  function matches(row) {
    if (state.live) return false;
    if (state.watchlistOnly && !row.watchlist) return false;
    if (state.category && row.category !== state.category) return false;
    if (state.chain && (row.chains || []).indexOf(state.chain) < 0) return false;
    if (state.tvl && row.tvl_usd < state.tvl) return false;
    if (state.query) {
      var hay = [row.name, row.category, (row.chains || []).join(" "), row.slug]
        .join(" ").toLowerCase();
      if (hay.indexOf(state.query.toLowerCase()) < 0) return false;
    }
    return true;
  }

  function sorted(list) {
    var out = list.slice();
    var key = state.sort;
    out.sort(function (a, b) {
      var diff = 0;
      if (key === "tvl") diff = a.tvl_usd - b.tvl_usd;
      else if (key === "value") diff = a.implied_value_usd - b.implied_value_usd;
      else diff = a.rank - b.rank;
      return diff * state.dir;
    });
    return out;
  }

  function render() {
    var list = sorted(rows.filter(matches));
    countEl.textContent = list.length + " rows shown";
    liveNote.hidden = !state.live;
    bodyEl.innerHTML = "";
    if (state.live) return;
    list.forEach(function (row) {
      var tr = document.createElement("tr");
      var share = Math.max(2, Math.round((row.implied_value_usd / topValue) * 100));
      var changeClass = row.change_7d === null ? "" : row.change_7d >= 0 ? "up" : "down";
      tr.innerHTML =
        '<td class="num">' + row.rank + "</td>" +
        '<td><div class="name">' + esc(row.name) + "</div>" +
        '<div class="sub">' + esc(row.category || "Uncategorised") + " on " +
        esc((row.chains || []).slice(0, 2).join(", ")) +
        (row.watchlist ? " · watchlist" : "") + "</div></td>" +
        '<td class="num">' + money(row.tvl_usd) + "</td>" +
        '<td class="num ' + changeClass + '">' + pct(row.change_7d) + "</td>" +
        '<td class="num">' + esc(row.age_label || "") + "</td>" +
        '<td class="num"><span class="bar"><i style="width:' + share + '%"></i></span>' +
        money(row.implied_value_usd) + "</td>" +
        '<td><span class="tag">● no token</span></td>';
      tr.addEventListener("click", function () { openDetail(row.slug); });
      bodyEl.appendChild(tr);
    });
  }

  function recompute(row) {
    var value = row.tvl_usd * row.multiple * row.growth_factor *
      row.age_factor * row.chain_factor;
    return Math.round(value);
  }

  function openDetail(slug) {
    var row = rows.find(function (r) { return r.slug === slug; });
    if (!row) return;
    var check = recompute(row);
    var steps = (row.farm_steps || []).map(function (step, i) {
      return "<li><strong>Step " + (i + 1) + ".</strong> " + esc(step) + "</li>";
    }).join("");
    detailBody.innerHTML =
      '<article><p class="kicker">Rank ' + row.rank + " of " + rows.length +
      (row.watchlist ? " · watchlist" : "") + "</p>" +
      "<h2>" + esc(row.name) + "</h2>" +
      "<p>" + esc(row.category || "Uncategorised") + " on " +
      esc((row.chains || []).join(", ")) + "</p>" +
      "<h3>Implied value</h3><dl>" +
      kv("TVL", money(row.tvl_usd)) +
      kv("Comparable multiple", row.multiple.toFixed(3) + "x (" + esc(row.multiple_basis) + ")") +
      kv("Seven-day growth", pct(row.change_7d)) +
      kv("Age with no token", esc(row.age_label || "")) +
      kv("Chains", String((row.chains || []).length)) +
      kv("Growth multiplier", row.growth_factor.toFixed(3)) +
      kv("Maturity multiplier", row.age_factor.toFixed(4)) +
      kv("Chain multiplier", row.chain_factor.toFixed(2)) +
      kv("Implied value", money(row.implied_value_usd)) +
      "</dl><p>Model radar-3: the same function scores every protocol. " +
      "The page recomputes this row as " + money(check) +
      ", the same number board.json carries. This is an estimate, not a price.</p>" +
      "<h3>Farm plan</h3><ol>" + steps + "</ol></article>";
    if (typeof detailEl.showModal === "function") detailEl.showModal();
    else detailEl.setAttribute("open", "");
    writeHash();
  }

  function kv(label, value) {
    return '<div class="kv"><dt>' + esc(label) + "</dt><dd>" + esc(value) + "</dd></div>";
  }

  function writeHash() {
    var parts = [];
    if (state.category) parts.push("category=" + encodeURIComponent(state.category));
    if (state.chain) parts.push("chain=" + encodeURIComponent(state.chain));
    if (state.query) parts.push("q=" + encodeURIComponent(state.query));
    var open = detailEl.open ? detailBody.querySelector("h2") : null;
    var hash = parts.length ? "#" + parts.join("&") : "";
    try { history.replaceState(null, "", hash); } catch (e) { /* file pages vary */ }
  }

  function readHash() {
    var raw = location.hash.replace(/^#/, "");
    var out = {};
    raw.split("&").forEach(function (pair) {
      var bits = pair.split("=");
      if (bits.length === 2) out[decodeURIComponent(bits[0])] = decodeURIComponent(bits[1]);
    });
    return out;
  }

  function applyHash() {
    var h = readHash();
    if (h.category) { state.category = h.category; categoryEl.value = h.category; }
    if (h.chain) { state.chain = h.chain; chainEl.value = h.chain; }
    if (h.q) { state.query = h.q; searchEl.value = h.q; }
    if (h.p) { openDetail(h.p); return; }
    render();
  }

  searchEl.addEventListener("input", function () { state.query = searchEl.value; render(); writeHash(); });
  categoryEl.addEventListener("change", function () { state.category = categoryEl.value; render(); writeHash(); });
  chainEl.addEventListener("change", function () { state.chain = chainEl.value; render(); writeHash(); });
  tvlEl.addEventListener("change", function () { state.tvl = Number(tvlEl.value); render(); });
  scopeEl.addEventListener("click", function () {
    state.watchlistOnly = !state.watchlistOnly;
    scopeEl.setAttribute("aria-pressed", String(state.watchlistOnly));
    render();
  });
  preBtn.addEventListener("click", function () {
    state.live = false;
    preBtn.classList.add("on"); liveBtn.classList.remove("on");
    render();
  });
  liveBtn.addEventListener("click", function () {
    state.live = true;
    liveBtn.classList.add("on"); preBtn.classList.remove("on");
    render();
  });
  document.querySelectorAll("[data-sort]").forEach(function (btn) {
    btn.addEventListener("click", function () {
      var key = btn.getAttribute("data-sort");
      if (state.sort === key) state.dir = -state.dir;
      else { state.sort = key; state.dir = key === "rank" ? 1 : -1; }
      render();
    });
  });
  detailEl.addEventListener("close", function () { writeHash(); });

  document.getElementById("asof").textContent = "Snapshot " + (data.asOf || "");
  document.getElementById("watchTotal").textContent = String(data.watchlistTotal || 0);
  document.getElementById("statWatch").textContent =
    (data.watchlistCovered || 0) + " / " + (data.watchlistTotal || 0);
  document.getElementById("statRows").textContent = String(data.rowCount || rows.length);
  document.getElementById("statBelow").textContent = String(data.belowFloor || 0);
  document.getElementById("statLive").textContent = String(data.liveSetAside || 0);

  applyHash();
})();
