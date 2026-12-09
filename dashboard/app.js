// Token launch radar dashboard. Renders window.RADAR (written by main.ts
// from the snapshot): the ranked board, the already-trading lane and the
// set-aside lane, with sorting, filters, hash-shareable state and a detail
// view per protocol. No network: every number comes from the snapshot.
//
// The model, in one line: implied value = fitted size-curve value x launch
// odds tilt x growth x maturity x chain spread. The curve is
// log10(mcap) = intercept + slope x log10(TVL) + a shrunk category offset,
// fitted on the snapshot's live-token protocols and validated held-out
// (see the evidence strip on the page). The odds are a logistic score on
// log TVL, age, 7-day growth, chain count and category, fitted on "has a
// token now" and validated held-out against a permuted-label placebo.

const R = window.RADAR;
const $ = (s) => document.querySelector(s);

function money(n) {
  if (n == null) return '—';
  if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
  if (n >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
  if (n >= 1e3) return '$' + (n / 1e3).toFixed(0) + 'K';
  return '$' + Math.round(n);
}

function readHash() {
  const h = new URLSearchParams(location.hash.slice(1));
  return {
    lane: h.get('lane') || 'ranked',
    q: h.get('q') || '',
    category: h.get('category') || '',
    chain: h.get('chain') || '',
    watch: h.get('watch') === '1',
    sort: h.get('sort') || 'rank',
    dir: h.get('dir') || 'asc',
    p: h.get('p') || '',
  };
}

let state = readHash();

function writeHash() {
  const h = new URLSearchParams();
  if (state.lane !== 'ranked') h.set('lane', state.lane);
  if (state.q) h.set('q', state.q);
  if (state.category) h.set('category', state.category);
  if (state.chain) h.set('chain', state.chain);
  if (state.watch) h.set('watch', '1');
  if (state.sort !== 'rank') h.set('sort', state.sort);
  if (state.dir !== 'asc') h.set('dir', state.dir);
  if (state.p) h.set('p', state.p);
  const s = h.toString();
  history.replaceState(null, '', s ? '#' + s : location.pathname);
}

function laneRows() {
  if (state.lane === 'traded') return R.traded;
  if (state.lane === 'set-aside') return R.set_aside;
  return R.rows;
}

function filtered() {
  const q = state.q.trim().toLowerCase();
  return laneRows().filter((r) => {
    if (state.lane === 'ranked') {
      if (state.category && r.category !== state.category) return false;
      if (state.chain && !r.chains.includes(state.chain)) return false;
      if (state.watch && !r.watchlist) return false;
    } else if (state.lane === 'set-aside') {
      if (state.category && r.category !== state.category) return false;
    }
    if (q && !(r.name.toLowerCase().includes(q) || r.slug.includes(q))) return false;
    return true;
  });
}

function sorted(rows) {
  const key = state.sort;
  const dir = state.dir === 'desc' ? -1 : 1;
  return [...rows].sort((a, b) => {
    const av = a[key];
    const bv = b[key];
    if (av == null && bv == null) return 0;
    if (av == null) return 1;
    if (bv == null) return -1;
    if (typeof av === 'string') return av.localeCompare(bv) * dir;
    return (av - bv) * dir;
  });
}

function esc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function render() {
  $('#asof').textContent = R.as_of;
  const a = R.accounting;
  $('#account').innerHTML = '<b>' + a.total + ' protocols accounted for:</b> ' +
    a.ranked + ' ranked by implied value &middot; ' + a.traded + ' already trading (shown as anchors) &middot; ' +
    a.set_aside + ' set aside with a reason. The watchlist floor is ' + money(R.floor_usd) + '; every one of its 40 protocols is ranked.';
  const m = R.model;
  $('#model-line').textContent = 'Value: fitted size curve log10(mcap) = ' + m.curve.intercept + ' + ' + m.curve.slope +
    ' x log10(TVL) + category offset, over ' + m.curve.n + ' traded peers (in-sample R2 ' + m.curve.r2 +
    ', residual spread ' + m.curve.sigma_dex + ' dex), times a launch-odds tilt of 0.5 + 0.5 x odds, times growth, maturity and chain spread.';
  $('#valid-line').textContent = 'Held-out, five-fold: size curve R2 ' + m.curve.held_out_r2 + ', RMSE ' + m.curve.held_out_rmse_dex +
    ' dex; launch odds AUC ' + m.odds.auc + ' (placebo ' + m.odds.placebo_auc + '), Brier ' + m.odds.brier +
    ' (placebo ' + m.odds.placebo_brier + ', base rate ' + m.odds.base_brier + '). Terms that did not beat their placebo were not used.';
  $('#n-ranked').textContent = R.rows.length;
  $('#n-traded').textContent = a.traded;
  $('#n-set').textContent = a.set_aside;

  document.querySelectorAll('#lanes button').forEach((b) => {
    b.setAttribute('aria-pressed', String(b.dataset.lane === state.lane));
  });

  const cats = [...new Set(R.rows.map((r) => r.category))].sort();
  const catSel = $('#category');
  if (catSel.options.length <= 1) {
    for (const c of cats) {
      const o = document.createElement('option');
      o.value = c; o.textContent = c; catSel.appendChild(o);
    }
  }
  const chains = [...new Set(R.rows.flatMap((r) => r.chains))].sort();
  const chSel = $('#chain');
  if (chSel.options.length <= 1) {
    for (const c of chains) {
      const o = document.createElement('option');
      o.value = c; o.textContent = c; chSel.appendChild(o);
    }
  }
  $('#q').value = state.q;
  catSel.value = state.category;
  chSel.value = state.chain;
  $('#watch').checked = state.watch;

  const heads = document.querySelectorAll('thead th');
  if (state.lane === 'traded') {
    heads[0].textContent = '#';
    heads[4].textContent = 'Market cap';
    heads[5].textContent = 'TVL';
    heads[6].textContent = 'Category';
  } else if (state.lane === 'set-aside') {
    heads[0].textContent = '#';
    heads[4].textContent = 'TVL';
    heads[5].textContent = 'Why set aside';
    heads[6].textContent = 'Category';
  } else {
    heads[0].textContent = 'Rank';
    heads[4].textContent = 'Implied value';
    heads[5].textContent = '50% range';
    heads[6].textContent = 'Launch odds';
  }

  const rows = sorted(filtered());
  const body = $('#rows');
  body.innerHTML = '';
  $('.count').textContent = rows.length + ' rows';
  $('#empty').hidden = rows.length > 0;
  for (const r of rows) {
    const tr = document.createElement('tr');
    if (state.lane === 'ranked') {
      tr.innerHTML =
        '<td>' + r.rank + (r.watchlist ? '<span class="tag">watchlist</span>' : '') + '</td>' +
        '<td>' + esc(r.name) + '</td><td>' + esc(r.category) + '</td>' +
        '<td class="num">' + money(r.tvl_usd) + '</td>' +
        '<td class="num"><b>' + money(r.implied_value_usd) + '</b></td>' +
        '<td class="num">' + money(r.low_usd) + ' – ' + money(r.high_usd) + '</td>' +
        '<td class="num">' + r.odds.toFixed(2) + '</td>';
      tr.addEventListener('click', () => openDetail(r.slug));
    } else if (state.lane === 'traded') {
      tr.innerHTML =
        '<td>—</td><td>' + esc(r.name) + '</td><td>' + esc(r.category) + '</td>' +
        '<td class="num">' + money(r.tvl_usd) + '</td>' +
        '<td class="num"><b>' + money(r.mcap_usd) + '</b></td>' +
        '<td class="num">' + money(r.tvl_usd) + '</td><td>' + esc(r.category) + '</td>';
    } else {
      tr.innerHTML =
        '<td>—</td><td>' + esc(r.name) + '</td><td>' + esc(r.category) + '</td>' +
        '<td class="num">' + money(r.tvl_usd) + '</td>' +
        '<td class="num">' + money(r.tvl_usd) + '</td>' +
        '<td>' + esc(r.reason) + '</td><td>' + esc(r.category) + '</td>';
    }
    body.appendChild(tr);
  }
  renderDetail();
}

function openDetail(slug) {
  state.p = slug;
  writeHash();
  renderDetail();
}

function renderDetail() {
  const dlg = $('#detail');
  const row = state.p ? R.rows.find((r) => r.slug === state.p) : null;
  if (!row) {
    if (dlg.open) dlg.close();
    return;
  }
  const eq = money(row.tvl_usd) + ' TVL × ' + row.multiple.toFixed(3) + ' peer multiple (' + esc(row.multiple_basis) +
    ') × ' + row.odds_tilt.toFixed(2) + ' odds tilt (odds ' + row.odds.toFixed(2) + ') × ' + row.growth_mult.toFixed(3) +
    ' growth × ' + row.age_mult.toFixed(3) + ' maturity × ' + row.chain_mult.toFixed(2) + ' chain spread = ' +
    money(row.implied_value_usd) + ' implied value.';
  dlg.innerHTML = '<div class="inner"><h2>#' + row.rank + ' ' + esc(row.name) + '</h2>' +
    '<p class="sub">' + esc(row.category) + ' · ' + row.chains.map(esc).join(', ') + ' · TVL ' + money(row.tvl_usd) +
    (row.watchlist ? ' · on the watchlist' : '') + '</p>' +
    '<div><h3>Valuation</h3><dl>' +
    '<dt>Implied value</dt><dd><b>' + money(row.implied_value_usd) + '</b></dd>' +
    '<dt>50% range</dt><dd>' + money(row.low_usd) + ' – ' + money(row.high_usd) + '</dd>' +
    '<dt>Peer multiple</dt><dd>' + row.multiple.toFixed(3) + '</dd>' +
    '<dt>Launch odds</dt><dd>' + row.odds.toFixed(2) + ' (tilt ' + row.odds_tilt.toFixed(2) + ')</dd>' +
    '<dt>7-day TVL move</dt><dd>' + (row.change_7d == null ? 'not reported' : row.change_7d.toFixed(1) + '%') + '</dd>' +
    '<dt>Age with no token</dt><dd>' + (row.age_years == null ? 'not reported' : row.age_years.toFixed(1) + ' years') + '</dd>' +
    '</dl></div>' +
    '<div><h3>What moves it</h3><dl>' +
    '<dt>Growth</dt><dd>× ' + row.growth_mult.toFixed(3) + '</dd>' +
    '<dt>Maturity</dt><dd>× ' + row.age_mult.toFixed(3) + '</dd>' +
    '<dt>Chain spread</dt><dd>× ' + row.chain_mult.toFixed(2) + ' (' + row.chains.length + ' chains)</dd>' +
    '</dl></div>' +
    '<p class="eq">' + esc(eq) + '</p>' +
    '<h3>Farm plan</h3><ol>' + row.farm_steps.map((s) => '<li>' + esc(s) + '</li>').join('') + '</ol>' +
    '<p class="close"><button id="close-detail">Close</button></p></div>';
  if (!dlg.open) dlg.showModal();
  $('#close-detail').addEventListener('click', () => {
    state.p = '';
    writeHash();
    dlg.close();
  });
}

document.querySelectorAll('#lanes button').forEach((b) => {
  b.addEventListener('click', () => {
    state = { ...state, lane: b.dataset.lane, p: '', sort: 'rank', dir: 'asc' };
    writeHash();
    render();
  });
});
$('#q').addEventListener('input', (e) => { state.q = e.target.value; writeHash(); render(); });
$('#category').addEventListener('change', (e) => { state.category = e.target.value; state.p = ''; writeHash(); render(); });
$('#chain').addEventListener('change', (e) => { state.chain = e.target.value; state.p = ''; writeHash(); render(); });
$('#watch').addEventListener('change', (e) => { state.watch = e.target.checked; state.p = ''; writeHash(); render(); });
document.querySelectorAll('thead th[data-sort]').forEach((th) => {
  th.addEventListener('click', () => {
    const k = th.dataset.sort;
    if (state.sort === k) state.dir = state.dir === 'asc' ? 'desc' : 'asc';
    else { state.sort = k; state.dir = k === 'rank' ? 'asc' : 'desc'; }
    writeHash();
    render();
  });
});
window.addEventListener('hashchange', () => { state = readHash(); render(); });
$('#detail').addEventListener('close', () => { if (state.p) { state.p = ''; writeHash(); } });

render();
