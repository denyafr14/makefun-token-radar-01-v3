// Token Radar v3 dashboard: renders window.RADAR (data.js) into the board, the live-token
// view, the excluded view, the category charts and the per-protocol detail panel. No fetch,
// no network: every number on this page comes from the snapshot and the baked peer file.
const R = window.RADAR;
const $ = (id) => document.getElementById(id);

// Deep-space starfield: a fixed canvas behind the page, drawn once from a fixed seed
// (mulberry32) at a FIXED animation time (T = 3.0s), so every render looks identical:
// each star's brightness is its twinkle phase at that moment, and one shooting star is
// caught mid-flight at a fixed spot. Cheap: plain circles, a few cross flares.
function drawStars() {
  const cv = $('stars');
  if (!cv || !cv.getContext) return;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  cv.width = Math.floor(innerWidth * dpr);
  cv.height = Math.floor(innerHeight * dpr);
  const ctx = cv.getContext('2d');
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, innerWidth, innerHeight);
  let s = 20261204;
  const rnd = () => { s |= 0; s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const tints = ['255,255,255', '255,255,255', '184,255,241', '196,182,255', '255,255,255'];
  const T = 3.0; // the frozen animation time: twinkle phase + shooting-star frame
  for (let i = 0; i < 190; i++) {
    const x = rnd() * innerWidth, y = rnd() * innerHeight, r = 0.4 + rnd() * 1.3;
    const base = 0.25 + rnd() * 0.7, phase = rnd() * 6.2832;
    const a = Math.max(0.08, Math.min(0.95, base * (0.55 + 0.45 * Math.sin(phase + T * 1.4))));
    ctx.beginPath();
    ctx.fillStyle = 'rgba(' + tints[(rnd() * tints.length) | 0] + ',' + a.toFixed(2) + ')';
    ctx.arc(x, y, r, 0, 6.2832);
    ctx.fill();
    if (r > 1.4) { // a few bright stars get a cross flare
      ctx.strokeStyle = 'rgba(255,255,255,' + (a * 0.55).toFixed(2) + ')';
      ctx.lineWidth = 0.7;
      ctx.beginPath(); ctx.moveTo(x - 5, y); ctx.lineTo(x + 5, y); ctx.moveTo(x, y - 5); ctx.lineTo(x, y + 5); ctx.stroke();
    }
  }
  // One shooting star, frozen mid-flight in the header's empty sky (top right, where
  // no panel covers the canvas): a shallow streak, head bright, tail fading.
  const hx = innerWidth * 0.90, hy = innerHeight * 0.045, tx = hx - 170, ty = hy + 45;
  const grad = ctx.createLinearGradient(hx, hy, tx, ty);
  grad.addColorStop(0, 'rgba(255,255,255,0.95)');
  grad.addColorStop(0.3, 'rgba(184,255,241,0.65)');
  grad.addColorStop(1, 'rgba(184,255,241,0)');
  ctx.strokeStyle = grad;
  ctx.lineWidth = 2.2;
  ctx.beginPath(); ctx.moveTo(hx, hy); ctx.lineTo(tx, ty); ctx.stroke();
  ctx.beginPath();
  ctx.fillStyle = 'rgba(255,255,255,0.95)';
  ctx.arc(hx, hy, 2.4, 0, 6.2832);
  ctx.fill();
}
const params = new URLSearchParams(location.search);
let view = params.get('view') || 'board';
let selected = params.get('slug') || null;
let sortKey = params.get('sort') || 'implied';
let sortDir = -1;
const money = (n) => {
  if (n === null || n === undefined) return '—';
  const a = Math.abs(n);
  if (a >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
  if (a >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
  if (a >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'K';
  return '$' + Math.round(n);
};
const pct = (x) => {
  if (x === null || x === undefined) return '—';
  const v = Math.abs(x) < 0.05 ? 0 : x;
  return (v >= 0 ? '+' : '') + v.toFixed(1) + '%';
};
const cls = (x) => x === null ? '' : x > 0 ? 'pos' : x < 0 ? 'neg' : '';
const ageStr = (d) => d === null ? '—' : d >= 365 ? (d / 365).toFixed(1) + 'y' : Math.round(d) + 'd';
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// The board's rows, after the category, search, minimum-TVL and confidence filters.
// 'medplus' (Medium+) means High or Medium confidence: the strongest-evidence rows.
function filtered() {
  const cat = $('cat').value, q = $('q').value.trim().toLowerCase(), min = Number($('minTvl').value), conf = $('conf').value;
  return R.rows.filter((r) => (cat === '' || r.category === cat) && (q === '' || r.name.toLowerCase().includes(q) || r.slug.includes(q)) && r.tvl_usd >= min && (conf === '' || (conf === 'medplus' ? r.confidence_rank >= 2 : r.confidence === conf)));
}
// The largest implied value in the current board view, for the thin bar in each
// Implied value cell: the bar is relative to what is on screen, not the whole board.
let viewMaxImplied = 1;
function sorted(rows) {
  const k = sortKey, d = sortDir;
  // The table's sort keys are display names; the row fields are the data names.
  const KEYMAP = { implied: 'implied_value_usd', tvl: 'tvl_usd', growth: 'change_7d', multiple: 'multiple', confidence: 'confidence_rank', farmcost: 'farm_cost_usd', age: 'age_days' };
  const val = (r) => {
    if (k === 'name') return r.name;
    if (k === 'category') return r.category || '';
    if (k === 'chains') return r.chains[0] || '';
    if (k === 'farmcost') return r.farm ? r.farm.cost_usd : -1;
    if (k === 'capital') return r.farm ? r.farm.capital_usd : -1;
    const v = r[KEYMAP[k] || k];
    return typeof v === 'number' ? v : -1;
  };
  return [...rows].sort((a, b) => {
    const x = val(a), y = val(b);
    const c = typeof x === 'string' ? x.localeCompare(y) : x - y;
    return c * d || a.slug.localeCompare(b.slug);
  });
}
const COLS = {
  board: [['rank', '#'], ['name', 'Protocol'], ['category', 'Category'], ['chains', 'Chain'], ['tvl', 'TVL'], ['growth', '7d'], ['implied', 'Implied value'], ['multiple', 'Multiple'], ['confidence', 'Confidence'], ['farmcost', 'Est. cost'], ['capital', 'Capital'], ['age', 'Age']],
  live: [['name', 'Protocol'], ['category', 'Category'], ['chains', 'Chain'], ['tvl', 'TVL'], ['mcap', 'Mcap'], ['volume', 'Vol 24h'], ['fdv', 'FDV'], ['chg7d', '7d'], ['chg30d', '30d']],
  excluded: [['name', 'Protocol'], ['category', 'Category'], ['tvl', 'TVL'], ['reason', 'Not a launch candidate']],
};
const NUM_COLS = ['tvl', 'growth', 'implied', 'multiple', 'farmcost', 'capital', 'age', 'mcap', 'volume', 'fdv', 'chg7d', 'chg30d'];
// Header tooltips: Est. cost is gas and fees only — the deposit lives under Capital.
const COL_TITLES = { farmcost: 'Gas and fees only — the deposit is shown under Capital', capital: 'Deposit locked in the position' };
const WRAP_COLS = ['name', 'category'];
// Effective discount: the product of the confidence, curator and feasibility
// discounts, shown next to the Confidence badge on board rows and hero cards.
// Curator rows are halved twice, so they show ×0.25; flagged rows show their
// own true product (e.g. USDD ×0.5). Rows with no discount show nothing.
function discLabel(r) {
  const d = (r.confidence_discount ?? 1) * (r.curator_discount ?? 1) * (r.feasibility_discount ?? 1);
  if (d >= 0.999) return '';
  return ' <span class="disc">×' + d.toFixed(3).replace(/0+$/, '').replace(/\.$/, '') + '</span>';
}
function cell(r, k) {
  switch (k) {
    case 'rank': return r.rank;
    case 'name': return '<b>' + esc(r.name) + '</b>' + (r.unlikely_reason ? ' <span class="badge unlikely">unlikely</span>' : '') + '<br><span class="slug">' + esc(r.slug) + '</span>';
    case 'category': return esc(r.category || '—');
    case 'chains': return esc((r.chains || [])[0] || '—');
    case 'tvl': return money(r.tvl_usd);
    case 'growth': return '<span class="' + cls(r.change_7d) + '">' + pct(r.change_7d) + '</span>';
    case 'implied': return '<b>' + money(r.implied_value_usd) + '</b><span class="vbar" aria-hidden="true"><span style="width:' + Math.max(2, Math.round(100 * r.implied_value_usd / viewMaxImplied)) + '%"></span></span>';
    case 'multiple': return r.multiple.toFixed(3) + ' <span style="color:var(--muted);font-size:11px">' + esc(r.multiple_source) + '</span>';
    case 'confidence': return '<span class="badge conf-' + r.confidence.toLowerCase() + '">' + r.confidence + '</span>' + discLabel(r);
    case 'farmcost': return money(r.farm.cost_usd);
    case 'capital': return money(r.farm.capital_usd);
    case 'age': return ageStr(r.age_days);
    case 'mcap': return money(r.mcap_usd);
    case 'volume': return money(r.volume24h);
    case 'fdv': return money(r.fdv);
    case 'chg7d': return '<span class="' + cls(r.chg7d) + '">' + pct(r.chg7d) + '</span>';
    case 'chg30d': return '<span class="' + cls(r.chg30d) + '">' + pct(r.chg30d) + '</span>';
    case 'reason': return esc(r.reason);
    default: return '';
  }
}
function renderTable() {
  const cols = COLS[view];
  const arrow = (k) => k === sortKey ? (sortDir === 1 ? ' ▲' : ' ▼') : '';
  document.querySelector('#board thead tr').innerHTML = cols.map(([k, label]) => '<th data-k="' + k + '"' + (NUM_COLS.includes(k) ? ' class="num"' : '') + (COL_TITLES[k] ? ' title="' + COL_TITLES[k] + '"' : '') + '>' + label + '<span class="arrow">' + arrow(k) + '</span></th>').join('');
  let rows;
  if (view === 'board') rows = sorted(filtered());
  else if (view === 'live') rows = R.live;
  else rows = R.excluded.concat((R.flagged || []).map((f) => ({ slug: f.slug, name: f.name, category: f.category, tvl_usd: f.tvl_usd, reason: 'Unlikely to launch a token — ' + f.reason + ' (still ranked #' + f.rank + ', value halved ×0.5)' })));
  viewMaxImplied = view === 'board' ? Math.max(1, ...rows.map((r) => r.implied_value_usd)) : 1;
  // The excluded view explains itself: moved rows already have a token that trades,
  // flagged rows stay ranked on the Board but are unlikely to launch — value halved.
  const note = $('viewnote');
  if (view === 'excluded') {
    note.hidden = false;
    note.textContent = 'Moved rows already have a token that trades. Flagged rows stay ranked on the Board — they are unlikely to launch a token, so their implied value is halved (×0.5).';
  } else note.hidden = true;
  if (rows.length === 0) {
    $('rows').innerHTML = '<tr class="empty"><td colspan="' + cols.length + '">No protocols match these filters <button type="button" id="emptyReset">Reset filters</button></td></tr>';
    $('emptyReset').addEventListener('click', resetFilters);
  } else {
    $('rows').innerHTML = rows.map((r) => '<tr data-slug="' + esc(r.slug) + '" class="' + (r.slug === selected ? 'sel' : '') + '" tabindex="0">' + cols.map(([k]) => '<td class="' + (NUM_COLS.includes(k) ? 'num' : '') + (WRAP_COLS.includes(k) ? ' wrap' : '') + '">' + cell(r, k) + '</td>').join('') + '</tr>').join('');
  }
  $('count').textContent = rows.length + (view === 'board' ? ' of ' + R.board_size + ' ranked protocols' : view === 'live' ? ' tokened protocols by market cap' : ' ranked-out protocols shown apart (' + R.excluded.length + ' tokens that already exist, ' + (R.flagged || []).length + ' unlikely to launch)');
  document.querySelectorAll('#rows tr').forEach((tr) => tr.addEventListener('click', () => { selectRow(tr.dataset.slug); }));
  document.querySelectorAll('#board thead th').forEach((th) => th.addEventListener('click', () => {
    const k = th.dataset.k;
    if (k === sortKey) sortDir = -sortDir; else { sortKey = k; sortDir = k === 'name' || k === 'category' ? 1 : -1; }
    renderTable();
  }));
  syncQuickToggle();
  fitTablewrap();
}
// Select one row: highlight it, show its detail, and bring it into view. On a
// narrow screen the detail sits below the table, so scroll it into view too.
function selectRow(slug) {
  selected = slug;
  const detail = document.getElementById('detail');
  if (detail) detail.classList.remove('closed');
  renderTable();
  renderDetail();
  fitTablewrap();
  const tr = document.querySelector('#rows tr[data-slug="' + slug + '"]');
  if (tr) tr.scrollIntoView({ block: 'nearest' });
  if (window.innerWidth <= 640 && detail) detail.scrollIntoView({ block: 'start' });
}
// Clear every filter back to the full board (the view itself stays put).
function resetFilters() {
  $('cat').value = '';
  $('q').value = '';
  $('minTvl').value = '0';
  $('conf').value = '';
  sortKey = 'implied';
  sortDir = -1;
  if (location.hash) history.replaceState(null, '', location.pathname + location.search);
  renderSummary();
  renderTable();
  renderDetail();
  fitTablewrap();
}
// The segmented quick toggle mirrors the Confidence select: All, High, Medium+.
// Medium and Low have no toggle button, so the toggle shows nothing active for them.
function syncQuickToggle() {
  const v = $('conf').value;
  document.querySelectorAll('.quicktoggle button').forEach((b) => b.classList.toggle('on', b.dataset.qf === v));
}
// Keyboard: arrow up/down moves the selection through the rows on screen, Enter
// opens the detail panel; the detail updates and the row scrolls into view.
function onKey(e) {
  const t = e.target;
  if (t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA')) return;
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp' && e.key !== 'Enter') return;
  const trs = [...document.querySelectorAll('#rows tr[data-slug]')];
  if (trs.length === 0) return;
  if (e.key === 'Enter') {
    const detail = document.getElementById('detail');
    if (detail) { detail.classList.remove('closed'); detail.scrollIntoView({ block: 'nearest' }); }
    return;
  }
  e.preventDefault();
  const i = trs.findIndex((tr) => tr.dataset.slug === selected);
  const next = e.key === 'ArrowDown' ? Math.min(trs.length - 1, i + 1) : Math.max(0, i - 1);
  const slug = trs[next < 0 ? 0 : next].dataset.slug;
  selectRow(slug);
}
// The table wrap must end on a whole row, never cut one mid-way and never leave dead
// space: size its max-height to the detail panel's height (whole rows only), so the
// table ends where the detail panel ends at 1440x1200. Fall back to 640px when the
// detail panel has no content yet, and shrink to the content when a filter leaves
// few rows.
function fitTablewrap() {
  const wrap = document.querySelector('.tablewrap');
  const thead = document.querySelector('#board thead');
  const rows = document.querySelectorAll('#rows tr');
  const detail = document.getElementById('detail');
  if (!wrap || !thead) return;
  const detailH = detail ? detail.offsetHeight : 0;
  const cap = detailH > 200 ? detailH : 640;
  let h = thead.offsetHeight;
  for (const tr of rows) {
    if (h + tr.offsetHeight > cap) break;
    h += tr.offsetHeight;
  }
  wrap.style.maxHeight = h + 'px';
}
function renderDetail() {
  const el = $('detail');
  if (view === 'board') {
    const r = R.rows.find((x) => x.slug === selected) || R.rows[0];
    if (!r) { el.innerHTML = ''; return; }
    // The verdict, one line under the big number: the confidence badge, the tier
    // the multiple came from, and the flag when the row is unlikely to launch.
    const tier = r.multiple_source === 'category' ? 'category multiple · ' + r.peer_count + ' peers' : r.multiple_source.startsWith('group:') ? 'parent-group multiple · ' + r.peer_count + ' peers' : 'global median · ' + r.peer_count + ' peers';
    el.innerHTML = '<div class="dhead"><button class="dclose" id="dclose" type="button" aria-label="Close detail panel">×</button>'
      + '<h2>' + esc(r.name) + '</h2><p class="sub">#' + r.rank + ' · ' + esc(r.category || '—') + ' · ' + esc((r.chains || [])[0] || '—') + '</p>'
      + '<div class="big">' + money(r.implied_value_usd) + '</div><div class="biglab">implied value (USD)</div>'
      + '<div class="verdict"><span class="badge conf-' + r.confidence.toLowerCase() + '">' + r.confidence + '</span><span>' + esc(tier) + '</span>' + (r.unlikely_reason ? ' <span class="badge unlikely">unlikely to launch</span>' : '') + '</div>'
      + '<button class="copylink" id="copylink" type="button">Copy link</button></div>'
      + '<details class="dsec" open><summary>Model — TVL × M × G × Y</summary>'
      + '<div class="confline">Confidence <span class="badge conf-' + r.confidence.toLowerCase() + '">' + r.confidence + '</span>' + (r.confidence_discount < 1 ? ' — implied value halved (×0.5)' : ' — no discount') + (r.unlikely_reason ? ' · <span class="badge unlikely">unlikely to launch</span>' : '') + '</div>'
      + (r.unlikely_reason ? '<p class="flag">Unlikely to launch a token: ' + esc(r.unlikely_reason) + ' — value halved again (×0.5).</p>' : '')
      + '<div class="model">'
      + '<div><span>TVL</span><span>' + money(r.tvl_usd) + '</span></div>'
      + '<div><span>Multiple M (' + esc(r.multiple_source) + ', ' + r.peer_count + ' peers)</span><span>' + r.multiple.toFixed(3) + '</span></div>'
      + '<div class="stack"><span>Peer range (low / base / high)</span><span>' + money(r.range_low_usd) + ' / ' + money(r.implied_value_usd) + ' / ' + money(r.range_high_usd) + '</span></div>'
      + '<div><span>Growth G (' + pct(r.change_7d) + ' 7d)</span><span>' + r.growth_multiplier.toFixed(2) + '</span></div>'
      + '<div><span>Maturity Y (' + ageStr(r.age_days) + ')</span><span>' + r.maturity_multiplier.toFixed(2) + '</span></div>'
      + (r.value_capped ? '<div class="cap"><span>Value cap</span><span>0.5 × TVL — capped</span></div>' : '')
      + '<div><span>Confidence discount</span><span>' + (r.confidence_discount < 1 ? '×0.5' : '—') + '</span></div>'
      + '<div><span>Feasibility discount</span><span>' + (r.feasibility_discount < 1 ? '×0.5' : '—') + '</span></div>'
      + (r.curator_discount < 1 ? '<div><span>Curator discount (managed vault deposits)</span><span>×0.5</span></div>' : '') + '</div>'
      + '<p class="why">' + esc(r.why) + '</p></details>'
      + '<details class="dsec" open><summary>Farm plan</summary>'
      + '<p class="beforestart"><b>Before you start:</b> ' + esc(r.farm.before_start || '') + '</p>'
      + '<ol>' + (r.farm_steps || []).map((s) => '<li>' + esc(s) + '</li>').join('') + '</ol></details>'
      + '<details class="dsec" open><summary>Farm summary</summary><div class="model">'
      + '<div><span>Capital locked</span><span>' + money(r.farm.capital_usd) + '</span></div>'
      + '<div><span>Total cost (est.)</span><span>' + money(r.farm.cost_usd) + '</span></div>'
      + '<div><span>Total time</span><span>' + esc(r.farm.time) + '</span></div></div>'
      + '<p class="whyfarm">' + esc(r.farm.why_farm) + '</p>'
      + '<p class="risks">Evidence: ' + esc(r.farm.evidence) + '. Risks: ' + esc(r.farm.risks) + '</p>'
      + '<p class="note">Implied value is the model’s estimate of what this protocol’s token could be worth at launch, from its own figures — not a price, not advice.</p></details>';
    const close = $('dclose');
    if (close) close.addEventListener('click', () => el.classList.add('closed'));
    const copy = $('copylink');
    if (copy) copy.addEventListener('click', () => copyLink(copy, r));
  } else if (view === 'live') {
    const r = R.live.find((x) => x.slug === selected) || R.live[0];
    if (!r) { el.innerHTML = ''; return; }
    el.innerHTML = '<h2>' + esc(r.name) + '</h2><p class="sub">' + esc(r.category || '—') + ' · ' + esc((r.chains || [])[0] || '—') + '</p>'
      + '<div class="big">' + money(r.mcap_usd) + '</div><div class="biglab">market cap (CoinGecko, 4 Dec 2026)</div>'
      + '<h4>Market</h4><div class="model">'
      + '<div><span>TVL</span><span>' + money(r.tvl_usd) + '</span></div>'
      + '<div><span>Volume 24h</span><span>' + money(r.volume24h) + '</span></div>'
      + '<div><span>Fully diluted value</span><span>' + money(r.fdv) + '</span></div>'
      + '<div><span>7d</span><span>' + pct(r.chg7d) + '</span></div>'
      + '<div><span>30d</span><span>' + pct(r.chg30d) + '</span></div></div>'
      + '<p class="note">This protocol already has a token, so it is never a board row. Its market cap and volume are what the peer multiples are built from.' + (r.diverged ? ' Its CoinGecko market cap differs more than 25% from the snapshot, so the snapshot value is the one used.' : '') + '</p>';
  } else {
    const r = R.excluded.find((x) => x.slug === selected) || null;
    const f = r ? null : ((R.flagged || []).find((x) => x.slug === selected) || (R.flagged || [])[0]);
    if (f) {
      el.innerHTML = '<h2>' + esc(f.name) + '</h2><p class="sub">ranked #' + f.rank + ' · ' + esc(f.category || '—') + '</p>'
        + '<div class="big">' + money(f.implied_value_usd) + '</div><div class="biglab">implied value (USD) — discounted ×0.5</div>'
        + '<div class="confline">Confidence <span class="badge conf-' + f.confidence.toLowerCase() + '">' + f.confidence + '</span> · <span class="badge unlikely">unlikely to launch</span></div>'
        + '<h4>Why it is flagged</h4><div class="model"><div><span>Reason</span><span>' + esc(f.reason) + '</span></div></div>'
        + '<p class="note">This protocol stays ranked — a flagged watchlist slug is never excluded — but its implied value is halved, so it ranks below peers of similar size. Open it from the Board tab for its farm plan.</p>';
      return;
    }
    if (!r) { el.innerHTML = ''; return; }
    el.innerHTML = '<h2>' + esc(r.name) + '</h2><p class="sub">' + esc(r.category || '—') + '</p>'
      + '<div class="big">' + money(r.tvl_usd) + '</div><div class="biglab">TVL (USD)</div>'
      + '<h4>Why it is not ranked</h4><div class="model"><div><span>Reason</span><span>' + esc(r.reason) + '</span></div></div>'
      + '<p class="note">The watchlist’s own rule keeps wrapped, staked, bridged and exchange products off the board: they are tokens that already exist, not launches to hunt.</p>';
  }
}
// Copy link: writes the current selection and filters into the URL hash
// (#slug=…&cat=…&conf=…&minTvl=…&sort=…) and copies the full URL. On load,
// restoreFromHash applies the same fields back.
function copyLink(btn, r) {
  const p = new URLSearchParams();
  p.set('slug', r.slug);
  if (view !== 'board') p.set('view', view);
  const cat = $('cat').value; if (cat) p.set('cat', cat);
  const q = $('q').value.trim(); if (q) p.set('q', q);
  const min = $('minTvl').value; if (min !== '0') p.set('minTvl', min);
  const conf = $('conf').value; if (conf) p.set('conf', conf);
  if (sortKey !== 'implied') p.set('sort', sortKey);
  location.hash = p.toString();
  const url = location.href;
  const done = () => { btn.textContent = 'Copied!'; setTimeout(() => { btn.textContent = 'Copy link'; }, 1500); };
  if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(url).then(done, () => fallbackCopy(url, done));
  else fallbackCopy(url, done);
}
function fallbackCopy(text, done) {
  const ta = document.createElement('textarea');
  ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
  document.body.appendChild(ta); ta.select();
  try { document.execCommand('copy'); } catch (e) { /* clipboard unavailable */ }
  document.body.removeChild(ta);
  done();
}
// Restore the selection and filters a copied link carries in the URL hash.
function restoreFromHash() {
  if (!location.hash || location.hash.length < 2) return;
  const h = new URLSearchParams(location.hash.slice(1));
  if (h.get('view')) view = h.get('view');
  if (h.get('slug')) selected = h.get('slug');
  if (h.get('cat') !== null) $('cat').value = h.get('cat');
  if (h.get('q') !== null) $('q').value = h.get('q');
  if (h.get('minTvl')) $('minTvl').value = h.get('minTvl');
  if (h.get('conf') !== null) $('conf').value = h.get('conf');
  if (h.get('sort')) sortKey = h.get('sort');
}
// The category chart's metric: total TVL or total implied value per category.
// Clicking a bar sets the Category filter (clicking it again clears it).
let catMetric = 'tvl';
// Category breakdown: aggregate TVL and implied value per category, top eight by the
// active metric, as bars with value labels. Clicking a bar filters the board to
// that category; the active bar is highlighted.
function renderSummary() {
  const agg = {};
  for (const r of R.rows) {
    const a = agg[r.category || '—'] || (agg[r.category || '—'] = { tvl: 0, imp: 0, n: 0 });
    a.tvl += r.tvl_usd; a.imp += r.implied_value_usd; a.n++;
  }
  const key = catMetric === 'tvl' ? 'tvl' : 'imp';
  const top = Object.entries(agg).sort((a, b) => b[1][key] - a[1][key]).slice(0, 8);
  const max = top[0] ? top[0][1][key] : 1;
  const activeCat = $('cat') ? $('cat').value : '';
  const bars = top.map(([c, a]) => '<div class="bar' + (activeCat !== '' && (c === activeCat || (activeCat === '—' && c === '—')) ? ' active' : '') + '" data-cat="' + esc(c) + '" role="button" tabindex="0" title="Filter the board to ' + esc(c) + '"><span>' + esc(c) + ' · ' + a.n + '</span><div class="track"><div class="fill" style="width:' + Math.round(100 * a[key] / max) + '%"></div></div><span class="val">' + money(a[key]) + '</span></div>').join('');
  // Implied-value distribution: ten log-spaced buckets, the selected protocol's bucket marked.
  const vals = R.rows.map((r) => Math.log10(r.implied_value_usd));
  const lo = Math.min(...vals), hi = Math.max(...vals), N = 10;
  const buckets = new Array(N).fill(0);
  for (const v of vals) buckets[Math.min(N - 1, Math.floor((v - lo) / (hi - lo + 1e-9) * N))]++;
  const sel = R.rows.find((x) => x.slug === selected);
  const selBucket = sel ? Math.min(N - 1, Math.floor((Math.log10(sel.implied_value_usd) - lo) / (hi - lo + 1e-9) * N)) : -1;
  const maxB = Math.max(...buckets, 1);
  const sortedVals = [...R.rows.map((r) => r.implied_value_usd)].sort((a, b) => a - b);
  const med = sortedVals[Math.floor(sortedVals.length / 2)];
  const hist = '<div class="histwrap"><span class="ylabel" aria-hidden="true">protocols</span><div class="hist">' + buckets.map((b, i) => '<div class="col' + (i === selBucket ? ' sel' : '') + '" style="height:' + Math.max(2, Math.round(100 * b / maxB)) + '%" title="' + b + ' protocols"></div>').join('') + '</div></div>'
    + '<div class="histlab"><span>min ' + money(Math.pow(10, lo)) + '</span><span>median ' + money(med) + '</span><span>max ' + money(Math.pow(10, hi)) + '</span></div>';
  $('summary').innerHTML = '<div class="panel"><div class="panelhead"><h3>' + (catMetric === 'tvl' ? 'TVL by category' : 'Implied value by category') + ' — ranked protocols</h3><div class="metric-toggle" role="group" aria-label="Category chart metric"><button type="button" data-m="tvl" class="' + (catMetric === 'tvl' ? 'on' : '') + '">TVL</button><button type="button" data-m="imp" class="' + (catMetric === 'imp' ? 'on' : '') + '">Implied</button></div></div>' + bars + '</div><div class="panel"><h3>Implied value distribution, log scale</h3>' + hist + '</div>';
  document.querySelectorAll('.metric-toggle button').forEach((b) => b.addEventListener('click', () => { catMetric = b.dataset.m; renderSummary(); }));
  document.querySelectorAll('.summary .bar').forEach((el) => {
    const go = () => {
      const c = el.dataset.cat;
      $('cat').value = $('cat').value === c ? '' : c;
      renderSummary();
      renderTable();
    };
    el.addEventListener('click', go);
    el.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } });
  });
}
// Hero strip: the top 3 protocols by implied value as ringed planets, each with its
// glowing value, its confidence badge (all three are Low on this snapshot) and its
// unlikely badge when flagged. The numbers come from the same ranked rows as the
// table, unchanged.
// Each planet's moon orbits on a 9s loop; the negative delays park the three moons at
// 0, 120 and 240 degrees, clear of the rank text. The value glows pulse in turn.
function renderHero() {
  const top = [...R.rows].sort((a, b) => b.implied_value_usd - a.implied_value_usd).slice(0, 3);
  $('hero').innerHTML = top.map((r, i) => '<div class="orb"><div class="ring">#' + r.rank + '<span class="moon" style="animation-delay:-' + (i * 3) + 's"></span></div><div><div class="val" style="animation-delay:-' + (i * 1.1).toFixed(1) + 's">' + money(r.implied_value_usd) + '</div><div class="nm">' + esc(r.name) + '</div><div class="cat">' + esc(r.category || '—') + ' · ' + esc((r.chains || [])[0] || '—') + '</div><div class="herobadges"><span class="badge conf-' + r.confidence.toLowerCase() + '">' + r.confidence + '</span>' + discLabel(r) + (r.unlikely_reason ? ' <span class="badge unlikely">unlikely to launch</span>' : '') + '</div></div></div>').join('');
  renderStrongest();
}
// Strongest evidence: the top 3 High-confidence rows — the rows whose multiple
// rests on peers from their own category. The top 3 by value are all Low, so this
// strip is the first thing a reader can actually trust. Driven from the same
// ranked rows as the table; clicking one selects it.
function renderStrongest() {
  const top = R.rows.filter((r) => r.confidence === 'High').sort((a, b) => b.implied_value_usd - a.implied_value_usd).slice(0, 3);
  const el = $('evidence');
  if (!el || top.length === 0) { if (el) el.innerHTML = ''; return; }
  el.innerHTML = '<h3>Strongest evidence — top High-confidence rows</h3><div class="evgrid">' + top.map((r) => '<button type="button" class="ev" data-slug="' + esc(r.slug) + '"><span class="evrank">#' + r.rank + '</span><span class="evname">' + esc(r.name) + '</span><span class="evcat">' + esc(r.category || '—') + ' · ' + esc((r.chains || [])[0] || '—') + '</span><span class="evval">' + money(r.implied_value_usd) + '</span><span class="badge conf-high">High</span></button>').join('') + '</div>';
  el.querySelectorAll('.ev').forEach((b) => b.addEventListener('click', () => { view = 'board'; document.querySelectorAll('.tabs button').forEach((x) => x.classList.toggle('on', x.dataset.view === 'board')); selectRow(b.dataset.slug); }));
}
function init() {
  // Still mode (?still=1): freeze every CSS animation at its chosen phase for screenshots.
  if (params.has('still')) document.documentElement.classList.add('still');
  drawStars();
  window.addEventListener('resize', drawStars);
  window.addEventListener('resize', fitTablewrap);
  renderHero();
  $('meta').textContent = R.board_size + ' protocols · snapshot ' + R.as_of + ' · model ' + R.model_version + ' · watchlist ' + R.watchlist_size + ' · floor ' + money(R.floor_usd) + ' · ' + R.peer_count + ' liquid peers';
  $('subtitle').textContent = 'A radar for pre-token protocols, ranked by what each token could be worth at launch — DefiLlama snapshot ' + R.as_of + '.';
  $('foot').textContent = 'Data: DefiLlama snapshot ' + R.as_of + ' · CoinGecko peer market caps and 24h volume, 4 Dec 2026 · Implied value is an estimate, not a price, not advice.';
  $('methodShort').textContent = R.methodology_short;
  $('method').textContent = R.methodology;
  $('watchline').textContent = 'Watchlist ' + R.watchlist_size + ' — the kit’s named protocols, all ranked here; watchlist floor ' + money(R.floor_usd) + ' TVL.';
  const cats = [...new Set(R.rows.map((r) => r.category || '—'))].sort();
  $('cat').innerHTML = '<option value="">all categories</option>' + cats.map((c) => '<option value="' + esc(c) + '">' + esc(c) + '</option>').join('');
  if (params.get('cat')) $('cat').value = params.get('cat');
  if (params.get('q')) $('q').value = params.get('q');
  if (params.get('minTvl')) $('minTvl').value = params.get('minTvl');
  if (params.get('conf')) $('conf').value = params.get('conf');
  if (params.get('sort')) sortKey = params.get('sort');
  restoreFromHash();
  document.querySelectorAll('.tabs button').forEach((b) => {
    if (b.dataset.view === view) b.classList.add('on'); else b.classList.remove('on');
    b.addEventListener('click', () => { view = b.dataset.view; selected = null; document.querySelectorAll('.tabs button').forEach((x) => x.classList.toggle('on', x === b)); renderTable(); renderDetail(); fitTablewrap(); });
  });
  $('cat').addEventListener('change', () => { renderSummary(); renderTable(); });
  $('q').addEventListener('input', renderTable);
  $('minTvl').addEventListener('change', renderTable);
  $('conf').addEventListener('change', renderTable);
  $('sort').addEventListener('change', (e) => { sortKey = e.target.value; sortDir = sortKey === 'name' ? 1 : -1; renderTable(); });
  $('resetFilters').addEventListener('click', resetFilters);
  document.querySelectorAll('.quicktoggle button').forEach((b) => b.addEventListener('click', () => { $('conf').value = b.dataset.qf; renderTable(); }));
  document.addEventListener('keydown', onKey);
  // A copied link can also arrive as a hash change on the live page (same-document
  // navigation never re-runs init), so apply the hash whenever it changes.
  window.addEventListener('hashchange', () => { restoreFromHash(); renderSummary(); renderTable(); renderDetail(); fitTablewrap(); });
  if (sortKey !== 'implied') $('sort').value = sortKey;
  renderSummary();
  renderTable();
  renderDetail();
  fitTablewrap();
  // The detail panel grows when the display font swaps in, so re-fit the table
  // wrap once fonts and the page have settled.
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(fitTablewrap);
  window.addEventListener('load', fitTablewrap);
}
init();
