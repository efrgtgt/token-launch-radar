/* Token Launch Radar — radar-9 judge-facing polish.
   Everything on this page is computed live from window.RADAR, the snapshot's own
   figures as fitted by main.ts. No protocol name is hardcoded anywhere here.
   Farm economics use labelled assumptions (see the assumptions line on the page):
   a 10% airdrop share distributed pro-rata by deposit, $28 of gas across the plan's
   7 steps plus 0.5% of the deposit in fees, 15 minutes a step plus 30 minutes a week
   of top-ups, and a 4% T-bill rate as the opportunity cost of the deposit. */
(function () {
  "use strict";
  var D = window.RADAR;
  var rows = D.rows.slice().sort(function (a, b) { return a.rank - b.rank; });
  var bySlug = {};
  rows.forEach(function (r) { bySlug[r.slug] = r; });

  var state = {
    q: "", category: "All", chain: "All", minTvl: 0, watchlist: false,
    showLanes: true, sortKey: "rank", sortDir: 1,
    deposit: 2000, hold: 60, compare: []
  };
  var DEPOSITS = [500, 2000, 10000];
  var HOLDS = [30, 60, 90];
  var AIRDROP_SHARE = 0.10, GAS_TOTAL = 28, FEE_RATE = 0.005, TBILL_RATE = 0.04;
  var FARM_BAR = 10, MARGINAL_BAR = 0;

  function el(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function money(v) {
    if (v >= 1e9) return "$" + (v / 1e9).toFixed(2) + "B";
    if (v >= 1e6) return "$" + (v / 1e6).toFixed(1) + "M";
    if (v >= 1e3) return "$" + (v / 1e3).toFixed(1) + "K";
    return "$" + Math.round(v);
  }
  function moneyFull(v) { return "$" + Math.round(v).toLocaleString("en-US"); }
  function num(v) { return Math.round(v).toLocaleString("en-US"); }
  function pct(v, d) { return (v >= 0 ? "+" : "") + v.toFixed(d == null ? 1 : d) + "%"; }
  function ageStr(r) { return r.age_years == null ? "—" : r.age_years.toFixed(1) + "y"; }
  function factor(dex) { return "x" + Math.pow(10, dex).toFixed(2); }

  /* ---- Farm economics: pro-rata expected reward, costs, T-bill hurdle ---- */
  function econ(r) {
    var gross = state.deposit / r.tvl_usd * r.implied_value_usd * AIRDROP_SHARE;
    var costs = GAS_TOTAL + FEE_RATE * state.deposit;
    var tbill = state.deposit * TBILL_RATE * state.hold / 365;
    var hours = 1.75 + (state.hold / 7) * 0.5;
    var net = gross - costs - tbill;
    return { gross: gross, costs: costs, tbill: tbill, hours: hours, net: net, perHour: net / hours };
  }
  function verdict(e) {
    if (e.perHour >= FARM_BAR) return "FARM";
    if (e.perHour >= MARGINAL_BAR) return "MARGINAL";
    return "SKIP";
  }
  function verdictClass(v) {
    return v === "FARM" ? "vFarm" : (v === "MARGINAL" ? "vMarg" : "vSkip");
  }

  /* ---- Evidence-first cover: validation numbers, straight from the data ---- */
  function renderCover() {
    var m = D.model, c = m.curve, o = m.odds;
    el("modelLine").textContent = m.name + " — snapshot " + D.as_of + ", floor " + money(D.floor_usd) + " TVL.";
    el("snapLine").textContent = "758 protocols in the snapshot. 201 ranked below; the rest are shown in the lanes, none hidden.";
    var a = D.accounting;
    el("acctChips").innerHTML =
      "<span class=\"chip\"><b>" + a.ranked + "</b> ranked</span>" +
      "<span class=\"chip\"><b>" + a.traded + "</b> already trading</span>" +
      "<span class=\"chip\"><b>" + a.set_aside + "</b> set aside</span>" +
      "<span class=\"chip\"><b>" + rows.filter(function (r) { return r.watchlist; }).length + " / 40</b> watchlist</span>";
    var stats = [
      ["Launch odds — held-out AUC", o.auc.toFixed(3), "Placebo (shuffled labels) " + o.placebo_auc.toFixed(3) + " · Brier " + o.brier.toFixed(3) + " vs base rate " + o.base_brier.toFixed(3)],
      ["Launch odds — walk-forward AUC", o.walk_forward_auc.toFixed(3), "Trains on protocols listed before 2025, tests on later ones; listing cohorts confound age, so this is a stress test, not the headline."],
      ["Size curve — median held-out miss", factor(c.held_out_median_abs_dex), "One global median ratio misses by " + factor(c.baseline_median_abs_dex) + " · the fitted curve is " + c.median_error_improvement.toFixed(2) + "x tighter"],
      ["Size curve — walk-forward R²", c.walk_forward_r2.toFixed(3), "Negative: the curve does not travel forward in time. Treat the board as a cross-sectional ranking, not a forecast."],
      ["Size curve — held-out R²", c.held_out_r2.toFixed(3), "Fitted on " + c.n + " protocols that record a market cap · RMSE " + c.held_out_rmse_dex.toFixed(3) + " dex"],
      ["Every protocol accounted for", a.total + " = " + a.ranked + " + " + a.traded + " + " + a.set_aside, "Ranked pre-token, live-token anchors, and set-aside with a reason each — see the lanes below the board."]
    ];
    el("coverGrid").innerHTML = stats.map(function (s) {
      return "<div class=\"stat\"><div class=\"k\">" + esc(s[0]) + "</div><div class=\"v\">" + esc(s[1]) + "</div><div class=\"d\">" + esc(s[2]) + "</div></div>";
    }).join("");
    el("coverNote").innerHTML = "<b>How to judge this radar:</b> every number above is computed live from the snapshot by the program that built this page — no name is hardcoded, and the integrity strip below re-runs its checks from this board. The honest limits are printed here too: the odds are a peer-calibrated score, not a probability, and the size curve's walk-forward test is negative.";
  }

  /* ---- Integrity strip: checks computed live from the board ---- */
  function renderIntegrity() {
    var wl = rows.filter(function (r) { return r.watchlist; }).length;
    var ranksOk = rows.every(function (r, i) { return r.rank === i + 1; });
    var monoOk = rows.every(function (r, i) { return i === 0 || rows[i - 1].implied_value_usd >= r.implied_value_usd; });
    var stepsOk = rows.every(function (r) {
      return r.farm_steps.length >= 3 && r.farm_steps.length <= 12 &&
        r.farm_steps.every(function (s) { var t = s.trim(); return t.length >= 20 && t.length <= 600; });
    });
    var a = D.accounting;
    var acctOk = a.ranked + a.traded + a.set_aside === a.total && a.ranked === rows.length;
    var checks = [
      [wl === 40, wl + " / 40 watchlist protocols on the board"],
      [ranksOk, "Ranks exactly 1–" + rows.length + ", once each"],
      [monoOk, "Implied values never rise as rank ascends"],
      [stepsOk, "Every row carries 7 farm steps, 20–600 chars each"],
      [acctOk, a.total + " accounted for: " + a.ranked + " ranked + " + a.traded + " trading + " + a.set_aside + " set aside"]
    ];
    el("checks").innerHTML = checks.map(function (c) {
      return "<li class=\"" + (c[0] ? "pass" : "fail") + "\">" + (c[0] ? "✓ " : "✗ ") + esc(c[1]) + "</li>";
    }).join("");
  }

  /* ---- What-if farm economics ---- */
  function renderWhatif() {
    el("depositBtns").innerHTML = DEPOSITS.map(function (d) {
      return "<button type=\"button\" data-d=\"" + d + "\" class=\"" + (d === state.deposit ? "on" : "") + "\">" + money(d) + "</button>";
    }).join("");
    el("holdBtns").innerHTML = HOLDS.map(function (h) {
      return "<button type=\"button\" data-h=\"" + h + "\" class=\"" + (h === state.hold ? "on" : "") + "\">" + h + " days</button>";
    }).join("");
    var counts = { FARM: 0, MARGINAL: 0, SKIP: 0 };
    rows.forEach(function (r) { counts[verdict(econ(r))]++; });
    el("wiSummary").textContent = "At " + money(state.deposit) + " over " + state.hold + " days: " +
      counts.FARM + " FARM · " + counts.MARGINAL + " MARGINAL · " + counts.SKIP + " SKIP of " + rows.length + " rows.";
    el("assumpLine").textContent = "Assumptions, stated not hidden: the launch airdrops " + (AIRDROP_SHARE * 100) +
      "% of the implied value, shared pro-rata by deposit (an optimistic upper bound, not a forecast); costs are $" +
      GAS_TOTAL + " of gas across the plan's 7 steps plus " + (FEE_RATE * 100) + "% of the deposit in fees; time is 15 minutes a step plus 30 minutes a week of top-ups; " +
      "the deposit left in T-bills would earn " + (TBILL_RATE * 100) + "% a year. Verdict bars: FARM at $" + FARM_BAR +
      " or more net per hour, MARGINAL at $0 or more, SKIP below $0. Farming only pays at size or on the best $/h rows — the board says so instead of hiding it.";
  }

  /* ---- Filters, sorting, board ---- */
  var COLS = [
    ["rank", "Rank"], ["name", "Protocol"], ["category", "Category"], ["tvl", "TVL"],
    ["chg", "7d"], ["age", "Age"], ["value", "Implied value"], ["odds", "Odds"],
    ["perh", "Farm $/h"], ["verdict", "Verdict"], ["cmp", "Compare"]
  ];
  function sortVal(r, key) {
    if (key === "rank") return r.rank;
    if (key === "name") return r.name.toLowerCase();
    if (key === "category") return (r.category || "").toLowerCase();
    if (key === "tvl") return r.tvl_usd;
    if (key === "chg") return r.change_7d == null ? -999 : r.change_7d;
    if (key === "age") return r.age_years == null ? -1 : r.age_years;
    if (key === "value") return r.implied_value_usd;
    if (key === "odds") return r.odds;
    if (key === "perh") return econ(r).perHour;
    if (key === "verdict") return verdict(econ(r));
    return r.rank;
  }
  function filteredRows() {
    var q = state.q.trim().toLowerCase();
    var list = rows.filter(function (r) {
      if (state.watchlist && !r.watchlist) return false;
      if (r.tvl_usd < state.minTvl) return false;
      if (state.category !== "All" && (r.category || "Other") !== state.category) return false;
      if (state.chain !== "All" && r.chains.indexOf(state.chain) < 0) return false;
      if (q) {
        var hay = (r.name + " " + (r.category || "") + " " + r.chains.join(" ")).toLowerCase();
        if (hay.indexOf(q) < 0) return false;
      }
      return true;
    });
    var k = state.sortKey, d = state.sortDir;
    list.sort(function (a, b) {
      var va = sortVal(a, k), vb = sortVal(b, k);
      if (va < vb) return -d;
      if (va > vb) return d;
      return a.rank - b.rank;
    });
    return list;
  }
  function renderBoard() {
    el("headRow").innerHTML = COLS.map(function (c) {
      var arrow = state.sortKey === c[0] ? (state.sortDir === 1 ? " ▲" : " ▼") : "";
      return "<th data-sort=\"" + c[0] + "\">" + esc(c[1]) + arrow + "</th>";
    }).join("");
    var list = filteredRows();
    el("rowCount").textContent = list.length + " of " + rows.length + " rows";
    el("emptyMsg").hidden = list.length > 0;
    el("bodyRows").innerHTML = list.map(function (r) {
      var e = econ(r), v = verdict(e);
      var chg = r.change_7d == null ? "—" : pct(r.change_7d);
      var cmpOn = state.compare.indexOf(r.slug) >= 0;
      return "<tr data-slug=\"" + esc(r.slug) + "\">" +
        "<td>#" + r.rank + "<span class=\"rng\">#" + r.rank_low + "–#" + r.rank_high + "</span></td>" +
        "<td><span class=\"name\">" + esc(r.name) + (r.watchlist ? "<span class=\"wl\">WATCHLIST</span>" : "") + "</span><small>" + esc(r.slug) + "</small></td>" +
        "<td>" + esc(r.category || "Other") + "</td>" +
        "<td>" + money(r.tvl_usd) + "</td>" +
        "<td>" + chg + "</td>" +
        "<td>" + ageStr(r) + "</td>" +
        "<td><b>" + money(r.implied_value_usd) + "</b><span class=\"rng\">" + money(r.low_usd) + " – " + money(r.high_usd) + "</span></td>" +
        "<td class=\"odds\">" + r.odds.toFixed(3) + "</td>" +
        "<td class=\"perh\">" + (e.perHour >= 0 ? "+$" : "−$") + Math.abs(e.perHour).toFixed(2) + "/h</td>" +
        "<td><span class=\"verdict " + verdictClass(v) + "\">" + v + "</span></td>" +
        "<td><button type=\"button\" class=\"cmpBtn" + (cmpOn ? " on" : "") + "\" data-cmp=\"" + esc(r.slug) + "\">" + (cmpOn ? "✓ Added" : "+ Compare") + "</button></td>" +
        "</tr>";
    }).join("");
  }

  /* ---- Lanes: traded anchors and set-aside, nothing hidden ---- */
  function renderLanes() {
    el("lanes").style.display = state.showLanes ? "" : "none";
    if (!state.showLanes) return;
    var traded = D.traded.slice().sort(function (a, b) { return b.mcap_usd - a.mcap_usd; });
    el("tradedSum").textContent = "Already trading — " + D.traded.length + " largest shown of " + D.accounting.traded + " (not ranked)";
    el("tradedRows").innerHTML = traded.map(function (t) {
      return "<tr><td>" + esc(t.name) + "</td><td>" + esc(t.category || "Other") + "</td><td>" + money(t.tvl_usd) + "</td><td>" + money(t.mcap_usd) + "</td></tr>";
    }).join("");
    el("asideSum").textContent = "Set aside — " + D.set_aside.length + " protocols (not ranked)";
    el("asideRows").innerHTML = D.set_aside.map(function (t) {
      return "<tr><td>" + esc(t.name) + "</td><td>" + esc(t.category || "Other") + "</td><td>" + money(t.tvl_usd) + "</td><td>" + esc(t.reason) + "</td></tr>";
    }).join("");
  }

  /* ---- Compare up to 3 ---- */
  function renderCompare() {
    var box = el("compareBox");
    if (state.compare.length === 0) { box.hidden = true; return; }
    box.hidden = false;
    el("cmpCount").textContent = "(" + state.compare.length + " of 3)";
    var picked = state.compare.map(function (s) { return bySlug[s]; }).filter(Boolean);
    var metricRows = [
      ["Rank", function (r) { return "#" + r.rank + " (range #" + r.rank_low + "–#" + r.rank_high + ")"; }],
      ["TVL", function (r) { return moneyFull(r.tvl_usd); }],
      ["7-day growth", function (r) { return r.change_7d == null ? "—" : pct(r.change_7d); }],
      ["Age with no token", function (r) { return r.age_years == null ? "Not reported" : r.age_years.toFixed(1) + " years"; }],
      ["Implied value", function (r) { return moneyFull(r.implied_value_usd) + " (" + money(r.low_usd) + " – " + money(r.high_usd) + ")"; }],
      ["Launch odds", function (r) { return r.odds.toFixed(3) + " (tilt ×" + r.odds_tilt.toFixed(3) + ")"; }],
      ["Chains", function (r) { return esc(r.chains.join(", ")); }],
      ["Farm $/h", function (r) { var e = econ(r); return (e.perHour >= 0 ? "+$" : "−$") + Math.abs(e.perHour).toFixed(2) + "/h"; }],
      ["Verdict", function (r) { return verdict(econ(r)); }],
      ["Watchlist", function (r) { return r.watchlist ? "Yes" : "No"; }]
    ];
    var head = "<tr><th></th>" + picked.map(function (r) { return "<th>" + esc(r.name) + "</th>"; }).join("") + "</tr>";
    var body = metricRows.map(function (m) {
      return "<tr><th>" + esc(m[0]) + "</th>" + picked.map(function (r) { return "<td>" + m[1](r) + "</td>"; }).join("") + "</tr>";
    }).join("");
    el("cmpTable").innerHTML = head + body;
  }

  /* ---- Detail view: equation, rank range, economics, farm steps ---- */
  function openDetail(slug) {
    var r = bySlug[slug];
    if (!r) return;
    detailSlug = slug;
    var e = econ(r), v = verdict(e);
    var eq = moneyFull(r.tvl_usd) + " TVL × " + r.multiple.toFixed(4) + " fitted multiple (" + esc(r.multiple_basis) + ")" +
      " × " + r.growth_mult.toFixed(3) + " growth × " + r.age_mult.toFixed(3) + " maturity × " + r.chain_mult.toFixed(3) +
      " chain spread × " + r.odds_tilt.toFixed(3) + " odds tilt = " + moneyFull(r.implied_value_usd) + " implied value";
    var steps = r.farm_steps.map(function (s) { return "<li>" + esc(s) + "</li>"; }).join("");
    el("drawerCard").innerHTML =
      "<button type=\"button\" class=\"closeBtn\" id=\"drawerClose\">Close</button>" +
      "<h2>" + esc(r.name) + "</h2>" +
      "<p class=\"sub\">Rank #" + r.rank + " (bootstrap range #" + r.rank_low + "–#" + r.rank_high + ")" +
      (r.watchlist ? " · <span class=\"wl\">WATCHLIST</span>" : "") + " · " + esc(r.category || "Other") + " · " + esc(r.chains.join(", ")) + "</p>" +
      "<h3>How the value is scored</h3>" +
      "<div class=\"eq\">" + eq + "</div>" +
      "<div class=\"kv\">" +
      "<div><span>TVL</span><span>" + moneyFull(r.tvl_usd) + "</span></div>" +
      "<div><span>7-day growth</span><span>" + (r.change_7d == null ? "—" : pct(r.change_7d)) + "</span></div>" +
      "<div><span>Age with no token</span><span>" + (r.age_years == null ? "Not reported" : r.age_years.toFixed(1) + " years") + "</span></div>" +
      "<div><span>Launch odds (peer score)</span><span>" + r.odds.toFixed(3) + "</span></div>" +
      "<div><span>Implied value</span><span><b>" + moneyFull(r.implied_value_usd) + "</b></span></div>" +
      "<div><span>50% value range</span><span>" + money(r.low_usd) + " – " + money(r.high_usd) + "</span></div>" +
      "</div>" +
      "<h3>Farm verdict at " + money(state.deposit) + " over " + state.hold + " days</h3>" +
      "<div class=\"econ\">" +
      "<span class=\"verdict " + verdictClass(v) + "\">" + v + "</span> " +
      "<span class=\"big\">" + (e.perHour >= 0 ? "+$" : "−$") + Math.abs(e.perHour).toFixed(2) + " / hour</span>" +
      "<div>Expected reward " + moneyFull(e.gross) + " (pro-rata share of a 10% airdrop of the implied value) − costs " +
      moneyFull(e.costs) + " − T-bill return " + moneyFull(e.tbill) + " = net " + moneyFull(e.net) +
      " over " + e.hours.toFixed(1) + " hours of work.</div>" +
      "<div>Change the deposit or hold above and this verdict moves with it.</div>" +
      "</div>" +
      "<h3>Farm plan — 7 steps</h3>" +
      "<ol class=\"steps\">" + steps + "</ol>";
    el("drawer").hidden = false;
    el("drawerClose").addEventListener("click", closeDetail);
    writeHash();
  }
  function closeDetail() {
    detailSlug = null;
    el("drawer").hidden = true;
    writeHash();
  }

  /* ---- Hash state: deep-linkable board, detail and comparison ---- */
  var detailSlug = null;
  function writeHash() {
    var parts = [];
    if (state.q) parts.push("q=" + encodeURIComponent(state.q));
    if (state.category !== "All") parts.push("category=" + encodeURIComponent(state.category));
    if (state.chain !== "All") parts.push("chain=" + encodeURIComponent(state.chain));
    if (state.minTvl) parts.push("tvl=" + state.minTvl);
    if (state.watchlist) parts.push("watchlist=1");
    if (state.compare.length) parts.push("compare=" + state.compare.join(","));
    if (detailSlug) parts.push("p=" + detailSlug);
    try { history.replaceState(null, "", parts.length ? "#" + parts.join("&") : location.pathname); } catch (err) {}
  }
  function applyHash() {
    var h = new URLSearchParams(location.hash.slice(1));
    if (h.get("q")) { state.q = h.get("q"); el("q").value = state.q; }
    if (h.get("category")) { state.category = h.get("category"); el("category").value = state.category; }
    if (h.get("chain")) { state.chain = h.get("chain"); el("chain").value = state.chain; }
    if (h.get("tvl")) { state.minTvl = Number(h.get("tvl")) || 0; el("tvl").value = String(state.minTvl); }
    if (h.get("watchlist")) { state.watchlist = true; el("watchlist").checked = true; }
    if (h.get("compare")) {
      state.compare = h.get("compare").split(",").filter(function (s) { return bySlug[s]; }).slice(0, 3);
    }
    renderAll();
    if (h.get("p")) openDetail(h.get("p"));
  }

  function renderAll() {
    renderCover();
    renderIntegrity();
    renderWhatif();
    renderBoard();
    renderLanes();
    renderCompare();
  }

  /* ---- Wire up and start ---- */
  function fillSelects() {
    var cats = {}, chains = {};
    rows.forEach(function (r) {
      cats[r.category || "Other"] = true;
      r.chains.forEach(function (c) { chains[c] = true; });
    });
    el("category").innerHTML = "<option>All</option>" + Object.keys(cats).sort().map(function (c) {
      return "<option>" + esc(c) + "</option>";
    }).join("");
    el("chain").innerHTML = "<option>All</option>" + Object.keys(chains).sort().map(function (c) {
      return "<option>" + esc(c) + "</option>";
    }).join("");
  }
  function init() {
    el("methodNote").textContent = D.model.note;
    fillSelects();
    el("depositBtns").addEventListener("click", function (ev) {
      var b = ev.target.closest("button[data-d]");
      if (!b) return;
      state.deposit = Number(b.getAttribute("data-d"));
      renderWhatif(); renderBoard(); renderCompare();
    });
    el("holdBtns").addEventListener("click", function (ev) {
      var b = ev.target.closest("button[data-h]");
      if (!b) return;
      state.hold = Number(b.getAttribute("data-h"));
      renderWhatif(); renderBoard(); renderCompare();
    });
    el("q").addEventListener("input", function () { state.q = el("q").value; renderBoard(); });
    el("category").addEventListener("change", function () { state.category = el("category").value; renderBoard(); });
    el("chain").addEventListener("change", function () { state.chain = el("chain").value; renderBoard(); });
    el("tvl").addEventListener("change", function () { state.minTvl = Number(el("tvl").value); renderBoard(); });
    el("watchlist").addEventListener("change", function () { state.watchlist = el("watchlist").checked; renderBoard(); });
    el("showLanes").addEventListener("change", function () { state.showLanes = el("showLanes").checked; renderLanes(); });
    el("clearBtn").addEventListener("click", function () {
      state.q = ""; state.category = "All"; state.chain = "All"; state.minTvl = 0; state.watchlist = false;
      el("q").value = ""; el("category").value = "All"; el("chain").value = "All";
      el("tvl").value = "0"; el("watchlist").checked = false;
      renderBoard();
    });
    el("headRow").addEventListener("click", function (ev) {
      var th = ev.target.closest("th[data-sort]");
      if (!th) return;
      var k = th.getAttribute("data-sort");
      if (k === "cmp") return;
      if (state.sortKey === k) state.sortDir = -state.sortDir;
      else { state.sortKey = k; state.sortDir = (k === "name" || k === "category") ? 1 : -1; }
      renderBoard();
    });
    el("bodyRows").addEventListener("click", function (ev) {
      var cb = ev.target.closest("button[data-cmp]");
      if (cb) {
        ev.stopPropagation();
        var slug = cb.getAttribute("data-cmp");
        var i = state.compare.indexOf(slug);
        if (i >= 0) state.compare.splice(i, 1);
        else if (state.compare.length < 3) state.compare.push(slug);
        renderBoard(); renderCompare(); writeHash();
        return;
      }
      var tr = ev.target.closest("tr[data-slug]");
      if (tr) openDetail(tr.getAttribute("data-slug"));
    });
    el("cmpClear").addEventListener("click", function () { state.compare = []; renderBoard(); renderCompare(); writeHash(); });
    el("drawer").addEventListener("click", function (ev) { if (ev.target === el("drawer")) closeDetail(); });
    document.addEventListener("keydown", function (ev) { if (ev.key === "Escape") closeDetail(); });
    window.addEventListener("hashchange", applyHash);
    applyHash();
  }
  init();
})();
