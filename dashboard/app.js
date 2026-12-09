// Token Launch Radar dashboard. Reads window.RADAR (written by
// main.ts into data.js) and renders the board, the detail view, the
// filters and the traded / set-aside lanes. No network: every number
// on this page comes from the snapshot through the model.

(function () {
  const data = window.RADAR;
  if (!data) return;
  const rows = data.rows;
  const bySlug = new Map(rows.map((r) => [r.slug, r]));

  function fmtUsd(n) {
    if (n === null || n === undefined) return "—";
    const s = Math.round(n).toString();
    return "$" + s.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  }
  function fmtPct(x) {
    if (x === null || x === undefined) return "—";
    return (x >= 0 ? "+" : "") + x.toFixed(1) + "%";
  }
  function fmtAge(a) {
    if (a === null || a === undefined) return "—";
    return a.toFixed(1) + "y";
  }
  function chainsShort(chains) {
    if (!chains || chains.length === 0) return "—";
    return chains.length <= 3 ? chains.join(", ") : chains.slice(0, 3).join(", ") + " +" + (chains.length - 3);
  }

  // ---- header, stats, model strip ----
  document.getElementById("asof").textContent = "Snapshot " + data.as_of + " · floor " + fmtUsd(data.floor_usd);
  document.getElementById("stat-ranked").textContent = data.accounting.ranked;
  document.getElementById("stat-traded").textContent = data.accounting.traded;
  document.getElementById("stat-set").textContent = data.accounting.set_aside;
  document.getElementById("stat-total").textContent = data.accounting.total;

  const m = data.model;
  document.getElementById("model-formula").textContent =
    "Implied value = fitted size curve (log10 market cap = " + m.curve.intercept +
    " + " + m.curve.slope + " × log10 TVL, plus a shrunk category offset) × launch-odds tilt " +
    "(0.5 + 0.5 × odds) × growth × maturity × chain spread. The curve is fitted live on the " +
    m.curve.n + " protocols in this snapshot that record a market cap.";
  const nums = [
    ["Size curve R²", m.curve.r2.toFixed(3), false],
    ["Held-out R² (5-fold)", m.curve.held_out_r2.toFixed(3), m.curve.held_out_r2 < 0.1],
    ["Held-out RMSE", m.curve.held_out_rmse_dex.toFixed(3) + " dex", false],
    ["Walk-forward R²", m.curve.walk_forward_r2.toFixed(3), m.curve.walk_forward_r2 < 0],
    ["Odds AUC (5-fold)", m.odds.auc.toFixed(3), false],
    ["Odds Brier", m.odds.brier.toFixed(3), false],
    ["Odds walk-forward AUC", m.odds.walk_forward_auc.toFixed(3), false],
    ["Placebo AUC", m.odds.placebo_auc.toFixed(3), false],
  ];
  document.getElementById("model-numbers").innerHTML = nums
    .map(([k, v, warn]) => "<div><dt>" + k + "</dt><dd" + (warn ? ' class="warn"' : "") + ">" + v + "</dd></div>")
    .join("");
  document.getElementById("model-note").textContent = m.note;

  // ---- filter controls ----
  const qEl = document.getElementById("q");
  const catEl = document.getElementById("category");
  const chainEl = document.getElementById("chain");
  const minTvlEl = document.getElementById("min-tvl");
  const watchEl = document.getElementById("watch");
  const laneEl = document.getElementById("lane");
  [...new Set(rows.map((r) => r.category))].sort().forEach((c) => {
    const o = document.createElement("option");
    o.value = c; o.textContent = c; catEl.appendChild(o);
  });
  [...new Set(rows.flatMap((r) => r.chains))].sort().forEach((c) => {
    const o = document.createElement("option");
    o.value = c; o.textContent = c; chainEl.appendChild(o);
  });

  // ---- state: always rebuilt from the URL hash, never carried over ----
  let sortKey = "implied_value_usd";
  let sortDir = -1;
  let current = rows;

  function readHash() {
    const h = new URLSearchParams(location.hash.slice(1));
    return {
      p: h.get("p") || "",
      category: h.get("category") || "",
      chain: h.get("chain") || "",
      watch: h.get("watch") === "1",
    };
  }

  function applyHash() {
    const h = readHash();
    qEl.value = "";
    catEl.value = h.category;
    chainEl.value = h.chain;
    watchEl.checked = h.watch;
    minTvlEl.value = "0";
    laneEl.value = "pre";
    render();
    if (h.p && bySlug.has(h.p)) openDetail(bySlug.get(h.p));
  }

  function filtered() {
    const q = qEl.value.trim().toLowerCase();
    const cat = catEl.value;
    const chain = chainEl.value;
    const minTvl = Number(minTvlEl.value);
    const watch = watchEl.checked;
    let list = laneEl.value === "live" ? tradedRows() : rows;
    return list.filter((r) => {
      if (q && !(r.name.toLowerCase().includes(q) || r.slug.includes(q))) return false;
      if (cat && r.category !== cat) return false;
      if (chain && !(r.chains || []).includes(chain)) return false;
      if (r.tvl_usd < minTvl) return false;
      if (watch && !r.watchlist) return false;
      return true;
    });
  }

  function tradedRows() {
    return (data.traded || []).map((t, i) => ({
      slug: t.slug, name: t.name, category: t.category, chains: [],
      tvl_usd: t.tvl_usd, change_7d: null, age_years: null,
      implied_value_usd: t.mcap_usd, low_usd: null, high_usd: null,
      rank: i + 1, watchlist: false, farm_steps: [], live: true, mcap_usd: t.mcap_usd,
    }));
  }

  function sorted(list) {
    const dir = sortDir;
    return [...list].sort((a, b) => {
      const av = a[sortKey];
      const bv = b[sortKey];
      if (av === null || av === undefined) return 1;
      if (bv === null || bv === undefined) return -1;
      if (typeof av === "string") return dir * av.localeCompare(bv);
      return dir * (av - bv);
    });
  }

  function render() {
    current = sorted(filtered());
    const tbody = document.getElementById("rows");
    tbody.innerHTML = "";
    current.forEach((r) => {
      const tr = document.createElement("tr");
      tr.dataset.slug = r.slug;
      const cells = [
        r.rank,
        (r.live ? "" : "") + r.name + (r.watchlist ? ' <span class="badge">watchlist</span>' : ""),
        r.category,
        chainsShort(r.chains),
        fmtUsd(r.tvl_usd),
        fmtPct(r.change_7d),
        fmtAge(r.age_years),
        fmtUsd(r.implied_value_usd),
        r.low_usd ? fmtUsd(r.low_usd) + " – " + fmtUsd(r.high_usd) : "—",
      ];
      cells.forEach((c, i) => {
        const td = document.createElement("td");
        if (i === 0 || i >= 4) td.className = "num";
        td.innerHTML = String(c);
        tr.appendChild(td);
      });
      tr.addEventListener("click", () => {
        if (r.live) return;
        location.hash = "#p=" + r.slug;
      });
      tbody.appendChild(tr);
    });
    document.querySelector(".count").textContent =
      current.length + " of " + rows.length + " ranked protocols";
    document.getElementById("empty").hidden = current.length > 0;
  }

  // ---- lanes ----
  document.getElementById("traded-count").textContent = "(" + data.accounting.traded + " total, top 30 shown)";
  const tradedBody = document.getElementById("traded-rows");
  (data.traded || []).forEach((t) => {
    const tr = document.createElement("tr");
    [t.name, t.category, fmtUsd(t.tvl_usd), fmtUsd(t.mcap_usd)].forEach((c, i) => {
      const td = document.createElement("td");
      if (i >= 2) td.className = "num";
      td.textContent = String(c);
      tr.appendChild(td);
    });
    tradedBody.appendChild(tr);
  });
  document.getElementById("set-count").textContent = "(" + data.accounting.set_aside + ")";
  const setBody = document.getElementById("set-rows");
  (data.set_aside || []).forEach((t) => {
    const tr = document.createElement("tr");
    [t.name, t.category, fmtUsd(t.tvl_usd), t.reason].forEach((c, i) => {
      const td = document.createElement("td");
      if (i === 2) td.className = "num";
      td.textContent = String(c);
      tr.appendChild(td);
    });
    setBody.appendChild(tr);
  });

  // ---- detail dialog ----
  const dialog = document.getElementById("detail");
  function openDetail(r) {
    document.getElementById("d-name").textContent = r.name + "  ·  rank " + r.rank;
    document.getElementById("d-sub").textContent =
      r.category + " · " + r.chains.join(", ") + " · TVL " + fmtUsd(r.tvl_usd) +
      (r.watchlist ? " · on the watchlist" : "");
    const drivers = [
      ["TVL", fmtUsd(r.tvl_usd)],
      ["Peer multiple", r.multiple + " (" + r.multiple_basis + ")"],
      ["Launch odds", r.odds.toFixed(3) + " → tilt " + r.odds_tilt.toFixed(3)],
      ["Growth factor", r.growth_mult.toFixed(3)],
      ["Maturity factor", r.age_mult.toFixed(3)],
      ["Chain spread", r.chain_mult.toFixed(3)],
      ["Implied value", fmtUsd(r.implied_value_usd)],
      ["50% range", fmtUsd(r.low_usd) + " – " + fmtUsd(r.high_usd)],
    ];
    document.getElementById("d-drivers").innerHTML = drivers
      .map(([k, v]) => "<tr><td>" + k + "</td><td>" + v + "</td></tr>")
      .join("");
    document.getElementById("d-equation").textContent =
      fmtUsd(r.tvl_usd) + " TVL × " + r.multiple + " peer multiple × " +
      r.odds_tilt.toFixed(3) + " odds tilt × " + r.growth_mult.toFixed(3) + " growth × " +
      r.age_mult.toFixed(3) + " maturity × " + r.chain_mult.toFixed(3) + " chain spread = " +
      fmtUsd(r.implied_value_usd) + " implied value.";
    document.getElementById("d-steps").innerHTML = r.farm_steps
      .map((s) => "<li>" + s.replace(/</g, "&lt;") + "</li>")
      .join("");
    if (!dialog.open) dialog.showModal();
  }
  dialog.addEventListener("close", () => {
    if (location.hash.startsWith("#p=")) history.replaceState(null, "", location.pathname + location.search);
  });

  // ---- events ----
  [qEl, catEl, chainEl, minTvlEl, watchEl, laneEl].forEach((el) => {
    el.addEventListener("input", render);
    el.addEventListener("change", render);
  });
  document.querySelectorAll("th[data-sort]").forEach((th) => {
    th.addEventListener("click", () => {
      const key = th.dataset.sort;
      if (sortKey === key) sortDir = -sortDir;
      else { sortKey = key; sortDir = key === "name" || key === "category" ? 1 : -1; }
      render();
    });
  });
  window.addEventListener("hashchange", applyHash);

  applyHash();
})();
