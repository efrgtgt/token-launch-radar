// Token Launch Radar — renders window.RADAR. No network, no libraries.
(function () {
  var R = window.RADAR;
  var rows = R.rows.slice();
  var fmt$ = function (n) { return "$" + Math.round(n).toLocaleString("en-US"); };
  var fmtTvl = function (n) { return "$" + n.toLocaleString("en-US"); };
  var el = function (id) { return document.getElementById(id); };

  // ---- header ---------------------------------------------------------------
  el("meta").textContent = "Snapshot " + R.as_of + " · floor " + fmtTvl(R.floor_usd) +
    " · " + rows.length + " of " + rows.length + " ranked protocols";
  el("counts").innerHTML =
    "<div><b>" + R.accounting.ranked + "</b><span>ranked</span></div>" +
    "<div><b>" + R.accounting.traded + "</b><span>already trading</span></div>" +
    "<div><b>" + R.accounting.set_aside + "</b><span>set aside</span></div>" +
    "<div><b>" + R.accounting.total + "</b><span>accounted</span></div>";

  // ---- evidence strip --------------------------------------------------------
  var c = R.model.curve, o = R.model.odds;
  el("equation").textContent = "Implied value = fitted size curve (log10 market cap = " +
    c.intercept + " + " + c.slope + " × log10 TVL, plus a shrunk category offset) × launch-odds tilt " +
    "(0.5 + 0.5 × odds) × growth × maturity × chain spread. The curve is fitted live on the " +
    c.n + " protocols in this snapshot that record a market cap.";
  function stat(label, value, bad) {
    return "<div><small>" + label + "</small><b" + (bad ? ' class="bad"' : "") + ">" + value + "</b></div>";
  }
  el("stats").innerHTML =
    stat("Size curve R²", c.r2) +
    stat("Held-out R² (5-fold)", c.held_out_r2, c.held_out_r2 < 0) +
    stat("Held-out median error", c.held_out_median_abs_dex + " dex") +
    stat("vs naive median ratio", "×" + c.median_error_improvement + " better") +
    stat("Walk-forward R²", c.walk_forward_r2 === null ? "n/a" : c.walk_forward_r2, c.walk_forward_r2 !== null && c.walk_forward_r2 < 0) +
    stat("Odds AUC (5-fold)", o.auc) +
    stat("Odds Brier", o.brier) +
    stat("Odds walk-forward AUC", o.walk_forward_auc) +
    stat("Placebo AUC", o.placebo_auc) +
    stat("Odds method", o.method);
  el("model-note").textContent = R.model.note;

  // ---- filters ---------------------------------------------------------------
  var cats = [...new Set(rows.map(function (r) { return r.category; }))].sort();
  var chains = [...new Set(rows.flatMap(function (r) { return r.chains; }))].sort();
  cats.forEach(function (ct) { el("category").add(new Option(ct, ct)); });
  chains.forEach(function (ch) { el("chain").add(new Option(ch, ch)); });

  var sortKey = "rank", sortDir = 1;
  var COLS = [
    ["rank", "Rank"], ["rank_range", "Rank range"], ["name", "Protocol"], ["category", "Category"],
    ["chains", "Chains"], ["tvl", "TVL"], ["g7d", "7D"], ["age", "Age"],
    ["odds", "Odds"], ["value", "Implied value"], ["range", "50% range"],
  ];
  function renderHead() {
    el("head-row").innerHTML = COLS.map(function (col) {
      var arrow = col[0] === sortKey ? (sortDir > 0 ? " ▲" : " ▼") : "";
      return '<th data-k="' + col[0] + '" class="' + ((col[0] === "rank" || col[0] === "tvl" || col[0] === "value" || col[0] === "odds" || col[0] === "age") ? "num" : "") + '">' + col[1] + arrow + "</th>";
    }).join("");
    el("head-row").querySelectorAll("th").forEach(function (th) {
      th.addEventListener("click", function () {
        var k = th.getAttribute("data-k");
        if (sortKey === k) sortDir = -sortDir; else { sortKey = k; sortDir = 1; }
        render();
      });
    });
  }

  function filtered() {
    var q = el("q").value.trim().toLowerCase();
    var cat = el("category").value, ch = el("chain").value;
    var minTvl = Number(el("tvl").value), wl = el("watchlist").checked;
    var out = rows.filter(function (r) {
      if (q && !(r.name.toLowerCase().includes(q) || r.slug.includes(q))) return false;
      if (cat && r.category !== cat) return false;
      if (ch && !r.chains.includes(ch)) return false;
      if (r.tvl_usd < minTvl) return false;
      if (wl && !r.watchlist) return false;
      return true;
    });
    var key = sortKey;
    var val = function (r) {
      if (key === "rank") return r.rank;
      if (key === "rank_range") return r.rank_low;
      if (key === "name") return r.name;
      if (key === "category") return r.category || "";
      if (key === "chains") return r.chains.join(", ");
      if (key === "tvl") return r.tvl_usd;
      if (key === "g7d") return r.change_7d === null ? -999 : r.change_7d;
      if (key === "age") return r.age_years === null ? -1 : r.age_years;
      if (key === "odds") return r.odds;
      if (key === "value") return r.implied_value_usd;
      if (key === "range") return r.high_usd - r.low_usd;
      return r.rank;
    };
    out.sort(function (a, b) {
      var va = val(a), vb = val(b);
      return (va < vb ? -1 : va > vb ? 1 : 0) * sortDir;
    });
    return out;
  }

  function money(n) { return fmt$(n); }
  function render() {
    var show = el("show").value;
    var head = el("head-row"), body = el("rows");
    if (show !== "ranked") {
      head.innerHTML = "<th>Protocol</th><th>Category</th><th class='num'>TVL</th><th class='num'>Market cap / reason</th>";
      var list = show === "traded" ? R.traded : R.set_aside;
      body.innerHTML = list.map(function (r) {
        var last = show === "traded" ? money(r.mcap_usd) : '<span class="reason">' + r.reason + "</span>";
        return "<tr><td>" + r.name + "</td><td>" + (r.category || "—") + "</td><td class='num'>" + fmtTvl(r.tvl_usd) + "</td><td class='num'>" + last + "</td></tr>";
      }).join("");
      el("count-line").textContent = list.length + " protocols shown (" + show + ").";
      return;
    }
    renderHead();
    var list = filtered();
    body.innerHTML = list.map(function (r) {
      var ch = r.chains.slice(0, 3).join(", ") + (r.chains.length > 3 ? " +" + (r.chains.length - 3) : "");
      var g = r.change_7d === null ? "—" : (r.change_7d > 0 ? "+" : "") + r.change_7d.toFixed(1) + "%";
      var age = r.age_years === null ? "—" : r.age_years.toFixed(1) + "y";
      return "<tr data-slug='" + r.slug + "'><td class='num'>" + r.rank + "</td>" +
        "<td class='num'>#" + r.rank_low + "–#" + r.rank_high + "</td>" +
        "<td>" + r.name + (r.watchlist ? '<span class="tag">watchlist</span>' : "") + "</td>" +
        "<td>" + (r.category || "—") + "</td><td>" + ch + "</td>" +
        "<td class='num'>" + fmtTvl(r.tvl_usd) + "</td><td class='num'>" + g + "</td>" +
        "<td class='num'>" + age + "</td><td class='num'>" + r.odds.toFixed(3) + "</td>" +
        "<td class='num'><b>" + money(r.implied_value_usd) + "</b></td>" +
        "<td class='num'>" + money(r.low_usd) + " – " + money(r.high_usd) + "</td></tr>";
    }).join("");
    el("count-line").textContent = list.length + " of " + rows.length + " ranked protocols.";
    body.querySelectorAll("tr").forEach(function (tr) {
      tr.addEventListener("click", function () { openDetail(tr.getAttribute("data-slug")); });
    });
  }

  // ---- lanes ------------------------------------------------------------------
  el("lanes").innerHTML =
    "<div><h3>Already trading — top 30 by market cap</h3><ul>" +
    R.traded.map(function (r) { return "<li>" + r.name + " — " + money(r.mcap_usd) + " market cap on " + fmtTvl(r.tvl_usd) + " TVL</li>"; }).join("") +
    "</ul><p class='reason'>All " + R.accounting.traded + " protocols that record a token are counted here; the 30 largest are listed.</p></div>" +
    "<div><h3>Set aside — not ranked, with the reason</h3><ul>" +
    R.set_aside.slice(0, 30).map(function (r) { return "<li>" + r.name + " — <span class='reason'>" + r.reason + "</span></li>"; }).join("") +
    "</ul><p class='reason'>All " + R.accounting.set_aside + " set-aside protocols are counted; the first 30 are listed.</p></div>";

  // ---- detail drawer ------------------------------------------------------------
  function openDetail(slug) {
    var r = rows.find(function (x) { return x.slug === slug; });
    if (!r) return;
    var eq = fmtTvl(r.tvl_usd) + " TVL × " + r.multiple + " peer multiple (fitted size curve + category offset)" +
      " × " + r.odds_tilt.toFixed(3) + " odds tilt (odds " + r.odds.toFixed(3) + ")" +
      " × " + r.growth_mult.toFixed(3) + " growth × " + r.age_mult.toFixed(3) + " maturity × " + r.chain_mult.toFixed(2) +
      " chain spread = " + money(r.implied_value_usd) + " implied value.";
    el("drawer-body").innerHTML =
      "<h2>" + r.name + "</h2><p class='meta'>Rank #" + r.rank + " (bootstrap range #" + r.rank_low + "–#" + r.rank_high + ")" +
      (r.watchlist ? " · watchlist" : "") + " · " + (r.category || "no category") + " · " + r.chains.join(", ") + "</p>" +
      "<div class='kv'>" +
      "<div><small>TVL</small>" + fmtTvl(r.tvl_usd) + "</div>" +
      "<div><small>7-day change</small>" + (r.change_7d === null ? "not reported" : r.change_7d.toFixed(2) + "%") + "</div>" +
      "<div><small>Age with no token</small>" + (r.age_years === null ? "not recorded" : r.age_years.toFixed(1) + " years") + "</div>" +
      "<div><small>Launch odds (peer score)</small>" + r.odds.toFixed(3) + "</div>" +
      "<div><small>Implied value</small><b>" + money(r.implied_value_usd) + "</b></div>" +
      "<div><small>50% range</small>" + money(r.low_usd) + " – " + money(r.high_usd) + "</div></div>" +
      "<h3>How the value is scored</h3><p class='eq'>" + eq + "</p>" +
      "<p class='note'>The rank range comes from 40 bootstrap refits of the size curve; the odds are a peer-calibrated score, not a probability, because the snapshot censors the outcome.</p>" +
      "<h3>Farm plan</h3><ol>" + r.farm_steps.map(function (s) { return "<li>" + s + "</li>"; }).join("") + "</ol>";
    el("drawer").hidden = false;
    if (location.hash !== "#p=" + slug) history.replaceState(null, "", "#p=" + slug);
  }
  el("drawer-close").addEventListener("click", function () {
    el("drawer").hidden = true;
    history.replaceState(null, "", location.pathname + location.search);
  });

  // ---- hash state ---------------------------------------------------------------
  function applyHash() {
    var h = new URLSearchParams(location.hash.slice(1));
    if (h.get("category")) el("category").value = h.get("category");
    if (h.get("chain")) el("chain").value = h.get("chain");
    if (h.get("q")) el("q").value = h.get("q");
    if (h.get("watchlist")) el("watchlist").checked = true;
    render();
    if (h.get("p")) openDetail(h.get("p"));
  }
  ["q", "category", "chain", "tvl", "watchlist", "show"].forEach(function (id) {
    el(id).addEventListener("input", render);
    el(id).addEventListener("change", render);
  });
  window.addEventListener("hashchange", applyHash);
  applyHash();
})();
