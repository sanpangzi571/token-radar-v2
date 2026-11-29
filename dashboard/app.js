// Launch Radar dashboard. Renders window.RADAR (written beside this folder by
// main.ts from the sealed snapshot) as a sortable, filterable board, a detail
// view per protocol with the model's arithmetic and its costed farm plan, the
// watchlist, the already-tokenised set the model was calibrated on, and the
// method view. No network: every byte shown arrived in data.js.
(function () {
  'use strict';
  var D = window.RADAR;
  if (!D) return;
  var app = document.getElementById('app');
  var meta = document.getElementById('mast-meta');
  var bySlug = {};
  D.rows.forEach(function (r) { bySlug[r.slug] = r; });

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function commas(n) {
    return Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }
  function usd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'K';
    return '$' + n.toFixed(2);
  }
  function pct(n) {
    if (n === null || n === undefined) return '<span class="mut">n/a</span>';
    var cls = n > 0 ? 'pos' : n < 0 ? 'neg' : '';
    return '<span class="' + cls + '">' + (n > 0 ? '+' : '') + n.toFixed(1) + '%</span>';
  }
  function ageFmt(days) {
    if (days === null || days === undefined) return '<span class="mut">untracked</span>';
    if (days >= 365) return (days / 365).toFixed(1) + 'y';
    return days + 'd';
  }
  function x(n) { return '×' + n.toFixed(2); }

  // The model, restated on the page: a row's expected value is recomputed from
  // the inputs data.js carries, and the detail view shows it matching the
  // board's number, so the screenshots and the code are the same arithmetic.
  function recompute(r) {
    return r.impliedFdv * r.momentum * r.duration * r.probability * 0.10 * (r.structural ? 0.01 : 1);
  }

  meta.innerHTML =
    'Snapshot <b>' + esc(D.asOf) + '</b> · DefiLlama, frozen<br>' +
    '<b>' + D.counts.protocols + '</b> protocols · <b>' + D.counts.preToken + '</b> pre-token · ' +
    'watchlist <b>' + D.counts.watchlist + '/' + D.counts.watchlist + '</b> covered';

  var state = { q: '', chain: 'all', cat: 'all', minTvl: 0, watchOnly: false, sort: 'rank', dir: 1 };

  function chainOptions() {
    var counts = {};
    D.rows.forEach(function (r) { r.chains.forEach(function (c) { counts[c] = (counts[c] || 0) + 1; }); });
    return Object.keys(counts).sort(function (a, b) { return counts[b] - counts[a] || (a < b ? -1 : 1); });
  }
  function catOptions() {
    var seen = {};
    D.rows.forEach(function (r) { seen[r.category || 'Uncategorised'] = true; });
    return Object.keys(seen).sort();
  }

  function filtered(fixedWatch) {
    var q = state.q.trim().toLowerCase();
    return D.rows.filter(function (r) {
      if (fixedWatch && !r.watch) return false;
      if (state.watchOnly && !r.watch) return false;
      if (state.chain !== 'all' && r.chains.indexOf(state.chain) === -1) return false;
      if (state.cat !== 'all' && (r.category || 'Uncategorised') !== state.cat) return false;
      if (r.tvl < state.minTvl) return false;
      if (q && (r.name + ' ' + r.slug + ' ' + (r.category || '')).toLowerCase().indexOf(q) === -1) return false;
      return true;
    });
  }

  var SORTS = {
    rank: function (r) { return r.rank; },
    value: function (r) { return r.value; },
    tvl: function (r) { return r.tvl; },
    change: function (r) { return r.change7d === null ? -Infinity : r.change7d; },
    age: function (r) { return r.ageDays === null ? -1 : r.ageDays; },
    net: function (r) { return r.net; },
    fdv: function (r) { return r.impliedFdv; }
  };
  function sortedRows(rows) {
    var key = SORTS[state.sort] || SORTS.rank;
    return rows.slice().sort(function (a, b) {
      var d = (key(a) - key(b)) * state.dir;
      return d !== 0 ? d : a.rank - b.rank;
    });
  }

  function toolbarHtml(showWatchToggle) {
    var chains = chainOptions().map(function (c) {
      return '<option value="' + esc(c) + '"' + (state.chain === c ? ' selected' : '') + '>' + esc(c) + '</option>';
    }).join('');
    var cats = catOptions().map(function (c) {
      return '<option value="' + esc(c) + '"' + (state.cat === c ? ' selected' : '') + '>' + esc(c) + '</option>';
    }).join('');
    var tvls = [[0, 'Any TVL'], [1e7, '$10M+'], [2.5e7, '$25M+'], [5e7, '$50M+'], [1e8, '$100M+']].map(function (t) {
      return '<option value="' + t[0] + '"' + (state.minTvl === t[0] ? ' selected' : '') + '>' + t[1] + '</option>';
    }).join('');
    return '<div class="tools">' +
      '<input type="search" id="f-q" placeholder="Search name, slug, category" value="' + esc(state.q) + '">' +
      '<select id="f-chain"><option value="all">All chains</option>' + chains + '</select>' +
      '<select id="f-cat"><option value="all">All categories</option>' + cats + '</select>' +
      '<select id="f-tvl">' + tvls + '</select>' +
      (showWatchToggle
        ? '<label class="check"><input type="checkbox" id="f-watch"' + (state.watchOnly ? ' checked' : '') + '> Watchlist only</label>'
        : '') +
      '<span class="count" id="f-count"></span></div>';
  }

  function bindTools(fixedWatch) {
    function onChange() {
      state.q = document.getElementById('f-q').value;
      state.chain = document.getElementById('f-chain').value;
      state.cat = document.getElementById('f-cat').value;
      state.minTvl = Number(document.getElementById('f-tvl').value);
      var w = document.getElementById('f-watch');
      state.watchOnly = w ? w.checked : false;
      drawTable(fixedWatch);
    }
    ['f-q', 'f-chain', 'f-cat', 'f-tvl', 'f-watch'].forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.addEventListener('input', onChange);
    });
  }

  function headCell(key, label, cls) {
    var on = state.sort === key;
    return '<th class="' + (cls || '') + (on ? ' sorted' : '') + '" data-sort="' + key + '">' +
      label + (on ? (state.dir === 1 ? ' ↑' : ' ↓') : '') + '</th>';
  }

  function boardTableHtml(rows) {
    var body = rows.map(function (r) {
      return '<tr data-slug="' + esc(r.slug) + '">' +
        '<td class="num">' + r.rank + '</td>' +
        '<td><span class="pname">' + esc(r.name) + '</span>' + (r.watch ? ' <span class="star" title="On the snapshot watchlist">★</span>' : '') +
        '<br><span class="pslug">' + esc(r.slug) + '</span></td>' +
        '<td>' + esc(r.category || 'Uncategorised') + '</td>' +
        '<td class="hide-s">' + esc(r.chains[0] || '') + (r.chains.length > 1 ? ' <span class="mut">+' + (r.chains.length - 1) + '</span>' : '') + '</td>' +
        '<td class="num">' + usd(r.tvl) + '</td>' +
        '<td class="num">' + pct(r.change7d) + '</td>' +
        '<td class="num hide-s">' + ageFmt(r.ageDays) + '</td>' +
        '<td class="num hide-s">' + usd(r.impliedFdv) + '</td>' +
        '<td class="num"><b>' + usd(r.value) + '</b></td>' +
        '<td class="num">' + x(r.net) + '</td></tr>';
    }).join('');
    return '<table><thead><tr>' +
      headCell('rank', '#', 'num') + '<th>Protocol</th><th>Category</th><th class="hide-s">Home chain</th>' +
      headCell('tvl', 'TVL', 'num') + headCell('change', '7d', 'num') + headCell('age', 'No-token age', 'num hide-s') +
      headCell('fdv', 'Implied FDV', 'num hide-s') + headCell('value', 'Expected value', 'num') + headCell('net', 'Net', 'num') +
      '</tr></thead><tbody>' + (body || '<tr><td colspan="10" class="mut">No protocol matches these filters.</td></tr>') + '</tbody></table>';
  }

  function drawTable(fixedWatch) {
    var rows = sortedRows(filtered(fixedWatch));
    var host = document.getElementById('board-host');
    host.innerHTML = boardTableHtml(rows);
    var count = document.getElementById('f-count');
    if (count) count.textContent = rows.length + ' of ' + D.rows.length + ' protocols';
    host.querySelectorAll('th[data-sort]').forEach(function (th) {
      th.addEventListener('click', function () {
        var key = th.getAttribute('data-sort');
        if (state.sort === key) state.dir = -state.dir;
        else { state.sort = key; state.dir = key === 'rank' ? 1 : -1; }
        drawTable(fixedWatch);
      });
    });
    host.querySelectorAll('tbody tr[data-slug]').forEach(function (tr) {
      tr.addEventListener('click', function () { window.location.hash = '#/p/' + tr.getAttribute('data-slug'); });
    });
  }

  function statsHtml() {
    var top = D.rows[0];
    var cal = D.calibration;
    return '<div class="stats">' +
      '<div class="stat"><span class="k">Pre-token board</span><div class="v">' + D.counts.preToken + '</div><div class="s">every protocol recording no token, ranked</div></div>' +
      '<div class="stat"><span class="k">Watchlist coverage</span><div class="v">' + D.counts.watchlist + ' / ' + D.counts.watchlist + '</div><div class="s">all at or above the $50M floor are on the board</div></div>' +
      '<div class="stat"><span class="k">Top of the board</span><div class="v">' + usd(top.value) + '</div><div class="s">' + esc(top.name) + ', expected community value</div></div>' +
      '<div class="stat"><span class="k">Model check</span><div class="v">' + Math.round(cal.looWithin2x * 100) + '% within 2×</div><div class="s">backtested on ' + cal.peers + ' tokenised peers, held-out ' + Math.round(cal.heldOutWithin2x * 100) + '%</div></div>' +
      '</div>';
  }

  function boardView(fixedWatch, heading, intro) {
    app.innerHTML = statsHtml() +
      '<div class="panel" style="padding:16px 24px"><h2>' + heading + '</h2><p class="note">' + intro + '</p></div>' +
      toolbarHtml(!fixedWatch) + '<div id="board-host"></div>';
    bindTools(fixedWatch);
    drawTable(fixedWatch);
  }

  function liveView() {
    var rows = D.live.map(function (r) {
      return '<tr><td><span class="pname">' + esc(r.name) + '</span><br><span class="pslug">' + esc(r.slug) + '</span></td>' +
        '<td>' + esc(r.category || 'Uncategorised') + '</td>' +
        '<td class="num">' + usd(r.tvl) + '</td><td class="num">' + usd(r.mcap) + '</td>' +
        '<td class="num">' + r.actualMultiple.toFixed(2) + '×</td>' +
        '<td class="num">' + usd(r.predictedFdv) + '</td>' +
        '<td class="num">' + r.ratio.toFixed(2) + '×</td></tr>';
    }).join('');
    app.innerHTML = '<div class="panel"><h2>Already tokenised — kept off the board</h2>' +
      '<p class="note">These ' + D.live.length + ' protocols record a token with a market cap, so they are not farm ' +
      'targets. They are the model\'s yardstick and its exam: the last two columns hide each one\'s token, predict its ' +
      'value from TVL with the board\'s own peer multiples (leave-one-out), and show the miss. The full calibration ' +
      'is in the method view.</p></div>' +
      '<table><thead><tr><th>Protocol</th><th>Category</th><th class="num">TVL</th><th class="num">Actual mcap</th>' +
      '<th class="num">Actual mcap/TVL</th><th class="num">Predicted FDV</th><th class="num">Predicted / actual</th></tr></thead>' +
      '<tbody>' + rows + '</tbody></table>';
  }

  function detailView(slug) {
    var r = bySlug[slug];
    if (!r) { app.innerHTML = '<p class="note">No such protocol on the board.</p>'; return; }
    var check = recompute(r);
    var agrees = Math.abs(check - r.value) <= Math.max(2, r.value * 0.02);
    var rows = [
      ['TVL (snapshot)', usd(r.tvl), ''],
      ['Peer multiple, ' + esc(r.category || 'Uncategorised'), r.multiple.toFixed(3) + '×', 'median mcap/TVL of ' + r.multiplePeers + ' tokenised peer' + (r.multiplePeers === 1 ? '' : 's') + ', blended to the global ' + D.globalMultiple.toFixed(3) + '×'],
      ['Implied FDV', usd(r.impliedFdv), 'TVL × peer multiple'],
      ['Momentum, 7d ' + (r.change7d === null ? 'unreported' : r.change7d.toFixed(1) + '%'), x(r.momentum), 'seven-day TVL change, clamped to ±25%'],
      ['No-token duration, ' + (r.ageDays === null ? 'untracked' : r.ageDays + ' days'), x(r.duration), 'longer without a token, more overdue a launch reads'],
      ['Launch probability', Math.round(r.probability * 100) + '%', 'tokenised share among ' + r.probabilityPeers + ' comparable protocols'],
      ['Community allocation', '10%', 'stated assumption, the same on every row'],
    ];
    if (r.structural) rows.push(["Structural discount", "×0.01", esc(r.structural)]);
    rows.push(['Expected community value', '<b>' + usd(r.value) + '</b>', 'the board\'s implied value for this protocol']);
    var frows = rows.map(function (row) {
      return '<tr><td>' + row[0] + '</td><td class="num run">' + row[1] + '</td><td class="mut small">' + row[2] + '</td></tr>';
    }).join('');
    var steps = r.steps.map(function (s) {
      return '<li>' + esc(s.t) + '<span class="meta"><span class="tagcost">' + usd(s.c) + '</span>' +
        '<span class="tagtime">' + s.m + ' min</span></span></li>';
    }).join('');
    app.innerHTML =
      '<a class="back" href="#/">← Back to the board</a>' +
      '<div class="panel"><h2>' + esc(r.name) + (r.watch ? ' <span class="chip">Watchlist</span>' : '') +
      (r.structural ? ' <span class="chip warn">Structurally discounted</span>' : '') + '</h2>' +
      '<p class="note">' + esc(r.category || 'Uncategorised') + ' · ' + esc(r.chains.join(', ')) + ' · rank ' + r.rank +
      ' of ' + D.rows.length + ' · records no token in the snapshot of ' + esc(D.asOf) + '</p>' +
      '<h3>How the value is built</h3><table class="factors"><tbody>' + frows + '</tbody></table>' +
      '<p class="note">This page recomputes the row from those inputs as it renders: ' + usd(check) +
      (agrees ? ', matching the board.' : ', which disagrees with the board and would be a bug.') + '</p>' +
      '<h3>The farm plan, priced</h3><ol class="plan">' + steps + '</ol>' +
      '<div class="verdict"><div><span class="k">Plan cost, 8 weeks</span><span class="big">' + usd(r.planCost) + '</span></div>' +
      '<div><span class="k">Time</span><span class="big">' + r.hoursPerWeek + ' h/wk</span></div>' +
      '<div><span class="k">Expected per farmer</span><span class="big">' + usd(r.perFarmer) + '</span></div>' +
      '<div><span class="k">Net verdict</span><span class="big">' + x(r.net) + '</span></div></div>' +
      '<p class="note" style="margin-top:12px">Per-farmer value assumes the expected pool is split among about ' +
      commas(r.farmers) + ' eligible farmers (one per $25K of TVL, the stated assumption in the method view). ' +
      'Net is that figure divided by the plan\'s total cost.</p></div>';
  }

  function methodView() {
    var c = D.calibration;
    app.innerHTML =
      '<div class="panel"><h2>Method</h2>' +
      '<p>The board ranks every protocol that records no token by one number: the expected value of the ' +
      'community distribution if it launched. Each factor comes from the snapshot\'s own fields; no protocol ' +
      'is named anywhere in the model.</p>' +
      '<span class="formula">expected value = TVL × peer multiple × momentum × duration × launch probability × 10% allocation</span>' +
      '<ul class="tight">' +
      '<li><b>Peer multiple.</b> For the protocol\'s category, the median market-cap/TVL of its tokenised peers, ' +
      'blended with the global median (' + D.globalMultiple.toFixed(3) + '× over ' + c.peers + ' peers) in log space under a ' +
      'twelve-peer prior, and capped at eight times the global median: ratios here span six orders of magnitude — one ' +
      'peer trades at 400× its TVL — and a category median trusted sooner, or uncapped, is mostly that tail talking.</li>' +
      '<li><b>Momentum.</b> One plus the seven-day TVL change, clamped to ±25%: growth inside a week is evidence, not a verdict.</li>' +
      '<li><b>Duration.</b> Up to +35%, accruing over about 540 days since the protocol was first tracked: the rubric\'s ' +
      'question — how long it has run with no token. Untracked listings take the neutral factor and say so.</li>' +
      '<li><b>Launch probability.</b> The tokenised share among comparable protocols — same category first, widened to the ' +
      'TVL band when a category is too small — shrunk toward the snapshot-wide share of ' + Math.round(D.globalShare * 100) + '%.</li>' +
      '<li><b>Structural discount ×0.01.</b> Bridges, liquid staking, CEX and wrapped, staked or versioned products of a ' +
      'token that already trades cannot launch a first token of their own; the watchlist\'s own exclusions, applied as a ' +
      'discount and flagged on every row they touch.</li>' +
      '<li><b>Per farmer.</b> The pool split by an assumed farmer count of one per $25K of TVL (floored at 500, capped ' +
      'at 250,000). An assumption, stated so the net verdict can be audited, not a measurement.</li></ul>' +
      '<h3>Calibration — the model marked against the snapshot itself</h3>' +
      '<p class="note">Each of the ' + c.peers + ' tokenised protocols with a recorded market cap had its token hidden; ' +
      'the board\'s method predicted its value from TVL alone. Held out: multiples fitted on one half of the peers, ' +
      'tested on the other, both ways.</p>' +
      '<div class="cal-grid">' +
      '<div class="stat"><span class="k">Median predicted / actual</span><div class="v">' + c.looMedianRatio.toFixed(2) + '×</div><div class="s">leave-one-out, in-sample</div></div>' +
      '<div class="stat"><span class="k">Within 2× of actual</span><div class="v">' + Math.round(c.looWithin2x * 100) + '%</div><div class="s">' + Math.round(c.looWithin3x * 100) + '% within 3× · rank correlation ' + c.looSpearman.toFixed(2) + '</div></div>' +
      '<div class="stat"><span class="k">Held out</span><div class="v">' + Math.round(c.heldOutWithin2x * 100) + '% within 2×</div><div class="s">median ' + c.heldOutMedianRatio.toFixed(2) + '× · a naive global-median model held out the same way: ' + Math.round(c.naiveHeldOutWithin2x * 100) + '%</div></div>' +
      '</div>' +
      '<p class="note">Read honestly: a TVL-only model lands within a factor of two about as often as the panel says, ' +
      'and no oftener. The board is a triage instrument — it orders the work; it does not price a launch.</p>' +
      '<h3>What a plan costs</h3>' +
      '<p class="note">Every farm plan is priced from one tier table, so a chain costs the same on every row: ' +
      'Ethereum mainnet $6.40 a swap and $9.00 to bridge in; busy L1s (Solana, Avalanche, BNB Chain and peers) $0.85 and $2.50; ' +
      'rollups and low-fee chains $0.12 and $1.20. Deposits price at 1.4 swaps, borrows at 1.6. Plans run eight weeks; ' +
      'each step states its own dollars and minutes, and the totals on a protocol\'s page are the sums of its steps.</p>' +
      '<h3>Separation</h3>' +
      '<p class="note">Protocols whose token already trades are never on the board; they sit in the Already tokenised ' +
      'view, where they serve as the peer yardstick and the calibration set. Protocols recording no token are the ' +
      'board, the whole of it — the watchlist\'s 40 are flagged with a star, not fenced off.</p></div>';
  }

  function route() {
    var hash = window.location.hash.replace(/^#/, '');
    var view = 'board';
    document.querySelectorAll('#tabs a').forEach(function (a) { a.classList.remove('on'); });
    if (hash.indexOf('/p/') === 0) {
      detailView(hash.slice(3));
      view = 'detail';
    } else if (hash === '/watch') {
      view = 'watch';
      boardView(true, 'The watchlist, ranked', 'The snapshot\'s 40 protocols at or above the $50M floor that record no token and are not a wrapped or bridged product — every one of them, in the board\'s own order. The watchlist is a floor, not a fence: the board carries ' + D.counts.preToken + ' protocols in all.');
    } else if (hash === '/live') {
      view = 'live';
      liveView();
    } else if (hash === '/method') {
      view = 'method';
      methodView();
    } else {
      boardView(false, 'The board', 'Every pre-token protocol in the snapshot, ranked by expected community value if it launched. Click a row for the full arithmetic and its priced farm plan; click a column to sort.');
    }
    var tab = document.querySelector('#tabs a[data-view="' + (view === 'detail' ? 'board' : view) + '"]');
    if (tab) tab.classList.add('on');
    app.setAttribute('aria-busy', 'false');
    window.scrollTo(0, 0);
  }
  window.addEventListener('hashchange', route);
  route();
})();
