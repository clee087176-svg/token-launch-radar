'use strict';
const R = window.RADAR;
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const money = (n) => {
  if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
  if (n >= 1e6) return '$' + (n / 1e6).toFixed(n >= 1e8 ? 0 : 1) + 'M';
  if (n >= 1e3) return '$' + (n / 1e3).toFixed(0) + 'K';
  return '$' + Math.round(n).toLocaleString('en-US');
};
const pct = (n) => n === null ? '—' : (n > 0 ? '+' : '') + n.toFixed(1) + '%';
const age = (n) => n === null ? 'unknown' : n >= 365 ? (n / 365).toFixed(1) + 'y' : n + 'd';

let visible = 60;
let selected = R.rows[0];

function renderStats() {
  const top = R.rows[0];
  const watchTvl = R.rows.filter((r) => r.watchlist).reduce((sum, r) => sum + r.tvl_usd, 0);
  const items = [
    ['Snapshot', R.as_of],
    ['Protocols scanned', R.protocol_count],
    ['Records no token', R.pre_token_count],
    ['Watchlist covered', R.watchlist_size + ' / ' + R.watchlist_size],
    ['Top implied value', money(top.implied_value_usd)],
  ];
  $('stats').innerHTML = items.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('');
  $('board-note').textContent = `${R.board_size} ranked rows: all ${R.watchlist_size} watchlist protocols (${money(watchTvl)} TVL) plus ${R.board_size - R.watchlist_size} early-radar rows below or beside the ${money(R.floor_usd)} floor.`;
  $('source').textContent = `Source: ${R.source}. Global live-token median market-cap / TVL: ${R.global_median_ratio}×.`;
  $('radar-count').textContent = R.board_size;
}

function renderCalibrations() {
  const max = Math.max(...R.calibrations.map((c) => c.multiple), 0.01);
  $('calibrations').innerHTML = R.calibrations.slice(0, 10).map((c) => `
    <div class="cal-row" title="${esc(c.category)}: ${c.samples} live samples">
      <span>${esc(c.category)}</span>
      <span class="bar"><i style="width:${Math.max(4, c.multiple / max * 100)}%"></i></span>
      <b>${c.multiple.toFixed(2)}× · n=${c.samples}</b>
    </div>`).join('');
}

function fillFilters() {
  const categories = [...new Set(R.rows.map((r) => r.category || 'Uncategorised'))].sort();
  const chains = [...new Set(R.rows.flatMap((r) => r.chains))].sort();
  $('category').innerHTML += categories.map((c) => `<option>${esc(c)}</option>`).join('');
  $('chain').innerHTML += chains.map((c) => `<option>${esc(c)}</option>`).join('');
}

function filteredRows() {
  const q = $('search').value.trim().toLowerCase();
  const signal = $('signal').value;
  const category = $('category').value;
  const chain = $('chain').value;
  const rows = R.rows.filter((r) => {
    const haystack = [r.name, r.category || '', r.chains.join(' ')].join(' ').toLowerCase();
    return (!q || haystack.includes(q)) &&
      (!signal || r.signal === signal) &&
      (!category || (r.category || 'Uncategorised') === category) &&
      (!chain || r.chains.includes(chain));
  });
  const sort = $('sort').value;
  const key = {
    rank: (r) => -r.rank,
    tvl: (r) => r.tvl_usd,
    growth: (r) => r.change_7d ?? -Infinity,
    confidence: (r) => r.confidence,
    age: (r) => r.age_days ?? -1,
  }[sort];
  return rows.sort((a, b) => key(b) - key(a) || a.rank - b.rank);
}

function renderRows() {
  const rows = filteredRows();
  $('rows').innerHTML = rows.slice(0, visible).map((r) => `
    <tr data-slug="${esc(r.slug)}" class="${selected && selected.slug === r.slug ? 'selected' : ''}" tabindex="0">
      <td class="rank">${r.rank}</td>
      <td class="protocol"><strong>${esc(r.name)}</strong><small>${esc(r.category || 'Uncategorised')} · ${esc(r.chains.slice(0, 3).join(', '))}</small><br>
        <span class="pill ${r.watchlist ? 'watch' : ''}">${esc(r.signal)}</span></td>
      <td class="money">${money(r.implied_value_usd)}</td>
      <td class="band">${money(r.implied_low_usd)}–${money(r.implied_high_usd)}</td>
      <td>${money(r.tvl_usd)}</td>
      <td class="${r.change_7d > 0 ? 'pos' : r.change_7d < 0 ? 'neg' : ''}">${pct(r.change_7d)}</td>
      <td>${age(r.age_days)}</td>
      <td><span class="conf"><span class="bar"><i style="width:${r.confidence}%"></i></span>${r.confidence}</span></td>
    </tr>`).join('') || '<tr><td colspan="8">No protocols match these filters.</td></tr>';
  $('more').style.display = rows.length > visible ? '' : 'none';
  $('more').textContent = `Show more (${rows.length - visible} remaining)`;
  document.querySelectorAll('#rows tr[data-slug]').forEach((tr) => {
    const choose = () => {
      selected = R.rows.find((r) => r.slug === tr.dataset.slug);
      renderRows();
      renderDetail();
    };
    tr.addEventListener('click', choose);
    tr.addEventListener('keydown', (event) => { if (event.key === 'Enter') choose(); });
  });
}

function renderDetail() {
  const r = selected;
  if (!r) return;
  $('detail').innerHTML = `
    <p class="eyebrow">RANK #${r.rank} · ${esc(r.signal).toUpperCase()}</p>
    <h3>${esc(r.name)}</h3>
    <div class="value">${money(r.implied_value_usd)}</div>
    <p class="muted">Implied launch value · band ${money(r.implied_low_usd)}–${money(r.implied_high_usd)} · ${r.value_to_tvl.toFixed(2)}× TVL</p>
    <dl class="detail-grid">
      <div><dt>TVL</dt><dd>${money(r.tvl_usd)}</dd></div>
      <div><dt>7-day change</dt><dd>${pct(r.change_7d)}</dd></div>
      <div><dt>Tracked</dt><dd>${age(r.age_days)}${r.listed_at ? ' · since ' + esc(r.listed_at) : ''}</dd></div>
      <div><dt>Confidence</dt><dd>${r.confidence} / 100</dd></div>
      <div><dt>Category</dt><dd>${esc(r.category || 'Uncategorised')}</dd></div>
      <div><dt>Chains</dt><dd>${esc(r.chains.join(', ') || 'Not listed')}</dd></div>
    </dl>
    <h3>Why this value?</h3>
    <div class="model-line"><span>Category multiple (${r.model.category_samples} live samples)</span><b>${r.model.category_multiple.toFixed(2)}×</b></div>
    <div class="model-line"><span>Momentum factor</span><b>${r.model.momentum_factor.toFixed(2)}×</b></div>
    <div class="model-line"><span>Age factor</span><b>${r.model.age_factor.toFixed(2)}×</b></div>
    <div class="model-line"><span>Chain-breadth factor</span><b>${r.model.chain_factor.toFixed(2)}×</b></div>
    <h3 style="margin-top:24px">Farm plan</h3>
    <ol class="farm">${r.farm_steps.map((s) => `<li>${esc(s)}</li>`).join('')}</ol>
    <p class="risk">No token is recorded for this protocol in the snapshot. That does not guarantee a launch, an airdrop, or eligibility.</p>`;
}

function renderLive() {
  $('live').innerHTML = R.live.slice(0, 10).map((r) => `
    <div class="live-card"><b>${r.ratio.toFixed(2)}×</b><strong>${esc(r.name)}</strong>
    <span>${esc(r.category || 'Uncategorised')} · ${money(r.mcap_usd)} mcap / ${money(r.tvl_usd)} TVL</span></div>`).join('');
}

function applyQuery() {
  const params = new URLSearchParams(location.search);
  if (params.get('signal')) $('signal').value = params.get('signal');
  if (params.get('category')) $('category').value = params.get('category');
  if (params.get('chain')) $('chain').value = params.get('chain');
  if (params.get('sort')) $('sort').value = params.get('sort');
  if (params.get('q')) $('search').value = params.get('q');
  const slug = params.get('protocol');
  if (slug) selected = R.rows.find((r) => r.slug === slug) || selected;
  if (params.get('view') === 'detail') {
    document.body.classList.add('detail-view');
    setTimeout(() => $('detail').scrollIntoView({behavior:'instant',block:'start'}), 0);
  }
  if (params.get('view') === 'filtered') {
    setTimeout(() => $('board').scrollIntoView({behavior:'instant',block:'start'}), 0);
  }
}

renderStats();
renderCalibrations();
fillFilters();
applyQuery();
renderRows();
renderDetail();
renderLive();

$('controls').addEventListener('input', () => { visible = 60; renderRows(); });
$('more').addEventListener('click', () => { visible += 60; renderRows(); });
$('reset').addEventListener('click', () => {
  $('controls').reset();
  visible = 60;
  renderRows();
});
