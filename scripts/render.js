'use strict';
// Renders the PUBLIC board: one complete, static, read-only HTML document
// built from the league state. No scripts, nothing to attack. The same
// function feeds the admin preview and the file pushed to GitHub.

const SLOTS = ['9:00 AM', '11:00 AM', '1:00 PM'];

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function fmtDate(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
}
function fmtStamp(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d)) return '';
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'America/Denver' }) + ' ' +
    d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/Denver' }) + ' MT';
}
function isActive(t) { return !!t && t.active !== false; }
function activeTeams(st) { return st.teams.filter(isActive); }
function team(st, id) { return st.teams.find(t => t.id === id) || null; }
// A team shows as "Team name - Players" (either part may be blank).
function teamLabel(t) { if (!t) return 'Unknown team'; const n = (t.name || '').trim(), p = (t.players || '').trim(); return n && p ? n + ' - ' + p : (n || p || t.id); }
function teamHtml(t) { if (!t) return 'Unknown team'; const n = (t.name || '').trim(), p = (t.players || '').trim(); return n && p ? esc(n) + ' <span class="pl">&ndash; ' + esc(p) + '</span>' : esc(n || p || t.id); }
function teamName(st, id) { return teamLabel(team(st, id)); }
function teamCell(st, id) { return teamHtml(team(st, id)); }
function courseName(st, id) { const c = st.courses.find(c => c.id === id); return c ? c.name : 'Course TBD'; }
function hasGross(e) { return !!e && e.gross !== undefined && e.gross !== null && e.gross !== '' && !isNaN(Number(e.gross)); }
function netOf(e) { return Number(e.gross) + (e.hcp === '' || e.hcp == null ? 0 : Number(e.hcp)); }
function fmtPar(n) { n = Number(n); if (n === 0) return 'E'; const s = Number.isInteger(n) ? String(Math.abs(n)) : Math.abs(n).toFixed(1); return (n > 0 ? '+' : '-') + s; }
function fmtNum(n) { return Number.isInteger(n) ? String(n) : n.toFixed(1); }

function standings(st) {
  const rows = activeTeams(st).map(t => {
    let rounds = 0, gross = 0, net = 0;
    for (const w of st.weeks) {
      if (w.bye) continue;
      const e = w.entries && w.entries[t.id];
      if (hasGross(e)) { rounds++; gross += Number(e.gross); net += netOf(e); }
    }
    return { team: t, rounds, gross, net };
  });
  rows.sort((a, b) => {
    if (a.rounds === 0 && b.rounds === 0) return teamLabel(a.team).localeCompare(teamLabel(b.team));
    if (a.rounds === 0) return 1;
    if (b.rounds === 0) return -1;
    return (a.net - b.net) || (a.gross - b.gross) || (b.rounds - a.rounds) || teamLabel(a.team).localeCompare(teamLabel(b.team));
  });
  return rows;
}

// Prize race: top 3 Gross and top 3 Net. A team can win only one category: a team placing in both
// keeps its better place and the next team moves up in the other. When a team holds the SAME place in
// both, it goes to Gross unless sending it to Net leaves fewer tied places. Recomputed on every build.
const PRIZE_PLACES = 3;
function prizeRace(st) {
  const rows = standings(st).filter(x => x.rounds > 0);
  const byName = (a, b) => teamLabel(a.team).localeCompare(teamLabel(b.team));
  const G = rows.slice().sort((a, b) => (a.gross - b.gross) || (a.net - b.net) || (b.rounds - a.rounds) || byName(a, b));
  const N = rows; // standings order = Net
  const options = [];
  (function go(level, g, n, taken) {
    if (level === PRIZE_PLACES) { options.push({ g, n, taken }); return; }
    const gc = G.find(x => !taken.has(x.team.id)), nc = N.find(x => !taken.has(x.team.id));
    if (!gc && !nc) { options.push({ g, n, taken }); return; }
    const next = (gPick, cat) => {
      const t = new Set(taken); if (gPick) t.add(gPick.team.id);
      const other = (cat === 'g' ? N : G).find(x => !t.has(x.team.id));
      if (other) t.add(other.team.id);
      return cat === 'g' ? go(level + 1, [...g, gPick], [...n, other], t) : go(level + 1, [...g, other], [...n, gPick], t);
    };
    if (gc && nc && gc === nc) { next(gc, 'g'); next(nc, 'n'); }   // same place in both: try Gross first, then Net
    else if (gc) next(gc, 'g'); else next(nc, 'n');
  })(0, [], [], new Set());
  const score = { g: x => x.gross, n: x => x.net };
  const tiedFlags = (list, order, otherList, key) => {
    const others = new Set(otherList.filter(Boolean).map(x => x.team.id));
    const pool = order.filter(x => !others.has(x.team.id));
    return list.map((x, i) => !!x && pool.some((y, j) => j !== i && Math.abs(j - i) === 1 && score[key](y) === score[key](x)));
  };
  let best = null;
  for (const o of options) {
    const tg = tiedFlags(o.g, G, o.n, 'g'), tn = tiedFlags(o.n, N, o.g, 'n');
    const ties = tg.filter(Boolean).length + tn.filter(Boolean).length;
    if (!best || ties < best.ties) best = { ...o, tg, tn, ties };
  }
  return best;
}
function renderPrizes(st) {
  const p = prizeRace(st); if (!p) return '';
  const cell = (x, tied, val, otherCat) => !x ? '<td class="pl">&ndash;</td>' :
    `<td>${teamHtml(x.team)} <b>${fmtPar(val(x))}</b>${tied ? ' <span class="pl">(tied)</span>' : ''}${x.rounds < maxRounds ? ` <span class="pl">${x.rounds} rounds</span>` : ''}</td>`;
  const maxRounds = Math.max(...standings(st).map(x => x.rounds));
  const place = ['1st', '2nd', '3rd'];
  let h = '<section class="prizes"><h2>Prizes if the season ended today</h2><div class="tablebox"><table><thead><tr><th></th><th>Gross</th><th>Net <small>(gross + Hcp)</small></th></tr></thead><tbody>';
  for (let i = 0; i < PRIZE_PLACES; i++) h += `<tr><td class="rank">${place[i]}</td>${cell(p.g[i], p.tg[i], x => x.gross)}${cell(p.n[i], p.tn[i], x => x.net)}</tr>`;
  h += '</tbody></table></div><p class="note">A team can win only one category. A team that places in both keeps its better place, and the next team moves up in the other. If a team holds the same place in both, it takes Gross, unless taking Net leaves fewer ties. A tied score is broken by the other score (Net ties by Gross, Gross ties by Net). Updates as scores come in; teams with makeups still to play show their rounds.</p></section>';
  return h;
}

function slotsOf(w, st) {
  const out = {};
  for (const s of SLOTS) out[s] = [];
  out.makeup = []; out.out = [];
  const entries = w.entries || {};
  for (const tid of Object.keys(entries)) {
    if (st && !isActive(team(st, tid))) continue;
    let s = entries[tid].slot || 'out';
    if (!out[s]) s = 'out';
    out[s].push(tid);
  }
  return out;
}
// Each tee time has two simulators: the first two teams listed play each other, the next two
// play each other (Jeremy, Nov 2 2026). The board shows the pairs without bay numbers because
// the building does not label its bays. league.blocked = { '1:00 PM': 2 } holds spots back from
// sign-up; blocked spots never hide a placed team.
// w.fills: a team playing ANOTHER week's makeup round in one of this week's spots,
// e.g. {"slot":"1:00 PM","pos":2,"team":"t12","note":"Nov 7 makeup"}. It shows in that place
// and counts as taken. Its score is still entered on the week it makes up.
function fillsOf(w, sl) { return ((w && w.fills) || []).filter(x => x && x.slot === sl && x.team); }
function roomOf(st, by, sl, w) {
  const cap = Number(st.league.slotCapacity) || 4;
  const free = Math.max(0, cap - by[sl].length - fillsOf(w, sl).length), blk = Math.min(free, Math.max(0, Number((st.league.blocked || {})[sl]) || 0));
  return { blk, open: free - blk };
}
// Positions: entry.pos (0..cap-1) is a team's place in its tee time; 0+1 play each other, 2+3 play
// each other. Teams without a valid pos fill the first free place in list order. Empty places are
// open spots, except the last N which are blocked (league.blocked). Keep in step with edit/app.js.
function cellsOf(st, w, ids, sl) {
  const cap = Number(st.league.slotCapacity) || 4, en = w.entries || {};
  const cells = Array(Math.max(cap, ids.length)).fill(null), rest = [];
  for (const id of ids) { const p = en[id] && en[id].pos; if (Number.isInteger(p) && p >= 0 && p < cells.length && !cells[p]) cells[p] = { id }; else rest.push(id); }
  for (const id of rest) cells[cells.indexOf(null)] = { id };
  for (const x of fillsOf(w, sl)) { const p = Number.isInteger(x.pos) && x.pos >= 0 && x.pos < cells.length && !cells[x.pos] ? x.pos : cells.indexOf(null); if (p >= 0) cells[p] = { id: x.team, fill: x.note || 'makeup' }; }
  return cells;
}
function pairsOf(st, w, by, sl) {
  const { blk } = roomOf(st, by, sl, w);
  const cells = cellsOf(st, w, by[sl], sl);
  const empty = cells.map((c, i) => c ? -1 : i).filter(i => i >= 0);
  const blocked = new Set(empty.slice(empty.length - blk));
  const full = cells.map((c, i) => c || { kind: blocked.has(i) ? 'blocked' : 'open' });
  const pairs = []; for (let i = 0; i < full.length; i += 2) pairs.push(full.slice(i, i + 2));
  return pairs;
}

const CSS = `
:root{--bg:#f2f5ee;--surface:#ffffff;--fg:#17231a;--muted:#5c6b5e;--line:#d3dbd1;--accent:#2c6a3e;--soft:#e3ede2;--open:#a8601a;--open-fg:#ffffff;--open-tint:#fbeedc;
  --display:'Archivo',system-ui,sans-serif;--body:'Public Sans',system-ui,sans-serif;color-scheme:light}
@media (prefers-color-scheme:dark){:root{--bg:#111a14;--surface:#1a2520;--fg:#e7eee6;--muted:#9fb1a3;--line:#2c3a30;--accent:#62b97a;--soft:#213126;--open:#e4a35d;--open-fg:#1a1209;--open-tint:#3a2d1c;color-scheme:dark}}
*{box-sizing:border-box}
html{padding-top:env(safe-area-inset-top,0px);padding-bottom:env(safe-area-inset-bottom,0px)}
body{margin:0;background:var(--bg);color:var(--fg);font-family:var(--body);font-size:15px;line-height:1.45;padding-left:max(16px,env(safe-area-inset-left,0px));padding-right:max(16px,env(safe-area-inset-right,0px));padding-block:0 56px}
.wrap{max-width:1100px;margin:0 auto}
h1,h2,h3{font-family:var(--display);text-wrap:balance;margin:0}
h1{font-size:clamp(26px,4vw,38px);font-weight:800;letter-spacing:-.01em;line-height:1.1}
h2{font-size:20px;font-weight:700;margin-bottom:10px}
h3{font-size:17px;font-weight:700}
.eyebrow{font-family:var(--display);font-size:12px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:var(--muted)}
.top{padding:28px 0 18px;border-bottom:3px solid var(--accent)}
.top .meta{color:var(--muted);margin-top:4px}
section{margin-top:28px}
table{border-collapse:collapse;width:100%;font-variant-numeric:tabular-nums}
th,td{text-align:left;padding:8px 10px;border-bottom:1px solid var(--line);vertical-align:middle}
th{font-family:var(--display);font-size:12px;letter-spacing:.06em;text-transform:uppercase;color:var(--muted);font-weight:700}
td.num,th.num{text-align:right}
.tablebox{overflow-x:auto;background:var(--surface);border:1px solid var(--line);border-radius:10px}
.tablebox table th:first-child,.tablebox table td:first-child{padding-left:14px}
.rank{color:var(--muted);width:2.5em}
.lead td{font-weight:700}
.note{color:var(--muted);font-size:13px;margin-top:8px}
.weeks{display:grid;grid-template-columns:repeat(auto-fill,minmax(320px,1fr));gap:16px}
.week{background:var(--surface);border:1px solid var(--line);border-radius:10px;padding:14px 16px 16px;min-width:0}
.week.bye{background:var(--soft);border-style:dashed}
.week header{display:flex;flex-wrap:wrap;align-items:baseline;gap:6px 12px;margin-bottom:10px}
.week header h3{font-size:19px}
.week .course{color:var(--muted)}
.slots{display:grid;grid-template-columns:repeat(3,1fr);gap:10px}
.slot{border-top:2px solid var(--accent);padding-top:6px;min-width:0}
.slot .time{font-family:var(--display);font-weight:700;font-size:14px}
.slot ul{list-style:none;margin:6px 0 0;padding:0}
.slot li{overflow-wrap:anywhere}
.slot li.pair{border:1px solid var(--line);border-radius:8px;padding:5px 8px;margin-top:6px;background:var(--surface)}
.slot li.pair .m{padding:1px 0}
.slot .vs{font-size:11px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--muted);padding:1px 0}
.slot li.blockedpair{border:0;padding:0;background:none}
.oppopen{color:var(--open);font-weight:700}
.slot.has-open{border-top-color:var(--open)}
.slot .openspot{border:1.5px dashed var(--open);background:var(--open-tint);color:var(--open);border-radius:6px;padding:3px 8px;margin-top:4px;font-size:13px;font-weight:700}
.slot .open{display:inline-block;margin-top:8px;padding:3px 10px;border-radius:999px;background:var(--open);color:var(--open-fg);font-family:var(--display);font-size:12px;font-weight:700;letter-spacing:.02em}
.week .openchip{margin-left:auto;padding:2px 9px;border-radius:999px;background:var(--open-tint);color:var(--open);border:1px solid var(--open);font-family:var(--display);font-size:12px;font-weight:700}
.slot .blockedspot{border:1px dashed var(--line);background:var(--soft);color:var(--muted);border-radius:6px;padding:3px 8px;margin-top:4px;font-size:13px;font-style:italic}
.slot .full{margin-top:6px;font-size:12px;color:var(--muted)}
.makeups{margin-top:10px;font-size:14px}
.makeups span{display:block;color:var(--muted)}
.scores{margin-top:12px}
.scores table td,.scores table th{padding:5px 6px;font-size:14px}
.byweek{margin-top:12px}
.byweek summary{cursor:pointer;font-family:var(--display);font-weight:700;font-size:14px;color:var(--accent);padding:4px 0}
.byweek .tablebox{margin-top:8px}
.byweek td.dash{color:var(--muted)}
.byweek .netv{display:block;font-size:12px;color:var(--muted)}
.weeknote{margin-top:8px;font-size:14px;color:var(--muted)}
footer{margin-top:36px;color:var(--muted);font-size:13px;border-top:1px solid var(--line);padding-top:12px}
[hidden]{display:none!important}
.pl{color:var(--muted);font-weight:400}
.slot .m .pl{display:block;font-size:12px}
#standings th button{all:unset;cursor:pointer;display:inline-flex;gap:4px;align-items:center}
#standings th button:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
#standings th[aria-sort=ascending] .arrow::after{content:'\\25B2';font-size:9px}
#standings th[aria-sort=descending] .arrow::after{content:'\\25BC';font-size:9px}
#standings th[aria-sort=ascending],#standings th[aria-sort=descending]{color:var(--fg)}
.filterbar{display:flex;flex-wrap:wrap;gap:8px 10px;align-items:center;margin:0 0 14px}
.filterbar label{font-family:var(--display);font-weight:700;font-size:14px}
.filterbar select{font:inherit;color:var(--fg);background:var(--surface);border:1px solid var(--line);border-radius:8px;padding:7px 10px;max-width:100%}
.filterbar button{font:inherit;font-family:var(--display);font-weight:700;font-size:13px;border:1.5px solid var(--line);background:var(--surface);color:var(--muted);border-radius:8px;padding:6px 12px;cursor:pointer}
.teamsched h3{margin-bottom:10px}
.teamsched td{vertical-align:top}
.byerow td{color:var(--muted);background:var(--soft)}
@media (max-width:560px){.slots{grid-template-columns:1fr}.week header h3{font-size:17px}}
`;

// Every team's score in each week that has scores, collapsed under the standings until opened.
// Rows follow the standings order; finished (hidden) weeks are included on purpose.
function renderByWeek(st, rows) {
  const wks = st.weeks.filter(w => !w.bye && Object.values(w.entries || {}).some(hasGross));
  if (!wks.length) return '';
  const anyHcp = wks.some(w => Object.values(w.entries || {}).some(e => hasGross(e) && Number(e.hcp || 0) !== 0));
  const net = n => (anyHcp ? '<span class="netv">net ' + fmtPar(n) + '</span>' : '');
  let h = '<details class="byweek" id="byweek"><summary>Show each week&rsquo;s scores</summary><div class="tablebox"><table><thead><tr><th>Team</th>' +
    wks.map(w => `<th class="num">Wk ${w.n}<br>${esc(fmtDate(w.date).replace(/^\w+, /, ''))}</th>`).join('') + '<th class="num">Total</th></tr></thead><tbody>';
  for (const r of rows) {
    h += `<tr><td>${teamHtml(r.team)}</td>`;
    for (const w of wks) {
      const e = w.entries && w.entries[r.team.id];
      h += hasGross(e) ? `<td class="num">${fmtPar(Number(e.gross))}${net(netOf(e))}</td>` : '<td class="num dash">&ndash;</td>';
    }
    h += r.rounds ? `<td class="num"><b>${fmtPar(r.gross)}</b>${net(r.net)}</td></tr>` : '<td class="num dash">&ndash;</td></tr>';
  }
  return h + '</tbody></table></div></details>';
}

// One team's season as a table: shown when that team is picked in the filter.
function renderTeamSchedule(st, t) {
  let h = `<section class="teamsched" data-team="${t.id}" hidden><h3>${teamHtml(t)}</h3><div class="tablebox"><table><thead><tr><th>Week</th><th>Date</th><th>Course</th><th>Tee time</th><th>Opponent</th><th class="num">Gross</th><th class="num">Net</th></tr></thead><tbody>`;
  for (const w of st.weeks) {
    if (w.hidden) continue;
    if (w.bye) { h += `<tr class="byerow"><td>Bye</td><td>${esc(fmtDate(w.date))}</td><td colspan="5">${esc(w.note || 'No golf this week.')}</td></tr>`; continue; }
    const e = (w.entries || {})[t.id] || {}, slot = e.slot || 'out';
    let tee, mates = '';
    if (SLOTS.includes(slot)) {
      tee = `<b>${slot}</b>`;
      const pair = pairsOf(st, w, slotsOf(w, st), slot).find(p => p.some(c => c.id === t.id)) || [];
      const me = pair.find(c => c.id === t.id && !c.fill), opp = pair.find(c => c !== me);
      mates = !opp ? '&ndash;' : opp.fill && opp.id === t.id ? 'Their own ' + esc(opp.fill) : opp.id ? teamCell(st, opp.id) : opp.kind === 'open' ? '<span class="oppopen">Open spot</span>' : 'Blocked';
    } else if (slot === 'makeup') tee = 'Makeup' + (e.note ? ': ' + esc(e.note) : '');
    else tee = 'Not playing';
    h += `<tr><td>${w.n}</td><td>${esc(fmtDate(w.date))}</td><td>${esc(courseName(st, w.courseId))}</td><td>${tee}</td><td>${mates}</td>` +
      `<td class="num">${hasGross(e) ? fmtPar(Number(e.gross)) : ''}</td><td class="num">${hasGross(e) ? fmtPar(netOf(e)) : ''}</td></tr>`;
  }
  return h + '</tbody></table></div></section>';
}

// Small progressive enhancement: sortable standings and the team filter.
// Without it the page still shows everything; the filter bar stays hidden.
const CLIENT_JS = `(function(){
var tbl=document.getElementById('standings');
if(tbl){var body=tbl.tBodies[0];tbl.querySelectorAll('th button').forEach(function(b){b.addEventListener('click',function(){
var th=b.parentNode,idx=Array.prototype.indexOf.call(th.parentNode.children,th),key=b.getAttribute('data-sort');
var cur=th.getAttribute('aria-sort'),dir=cur==='none'?b.getAttribute('data-dir'):(cur==='ascending'?'desc':'asc');
tbl.querySelectorAll('th').forEach(function(x){x.setAttribute('aria-sort','none')});th.setAttribute('aria-sort',dir==='asc'?'ascending':'descending');
var rows=Array.prototype.slice.call(body.rows);rows.sort(function(r1,r2){var a=r1.cells[idx].getAttribute('data-v'),c=r2.cells[idx].getAttribute('data-v');
if(a===''&&c==='')return 0;if(a==='')return 1;if(c==='')return -1;var n=key==='team'?a.localeCompare(c):Number(a)-Number(c);return dir==='asc'?n:-n});
rows.forEach(function(r){body.appendChild(r)});});});}
var sel=document.getElementById('team-filter'),bar=document.getElementById('filterbar'),clr=document.getElementById('team-clear');
if(!sel)return;bar.hidden=false;
function apply(){var v=sel.value;document.getElementById('allweeks').hidden=!!v;clr.hidden=!v;
document.querySelectorAll('.teamsched').forEach(function(s){s.hidden=s.getAttribute('data-team')!==v});
try{if(v)localStorage.setItem('elks-team',v);else localStorage.removeItem('elks-team')}catch(e){}
try{history.replaceState(null,'',v?'#'+v:location.pathname+location.search)}catch(e){}}
sel.addEventListener('change',apply);clr.addEventListener('click',function(){sel.value='';apply()});
var want=location.hash.slice(1);if(!want){try{want=localStorage.getItem('elks-team')||''}catch(e){}}
if(want&&sel.querySelector('option[value="'+want+'"]'))sel.value=want;apply();
})();`;

function renderWeekCard(st, w) {
  if (w.bye) {
    return `<section class="week bye"><header><span class="eyebrow">Bye</span><h3>${esc(fmtDate(w.date))}</h3></header><div class="weeknote">${esc(w.note || 'No golf this week.')}</div></section>`;
  }
  const by = slotsOf(w, st);
  const room = sl => roomOf(st, by, sl, w);
  const openTotal = SLOTS.reduce((n, sl) => n + room(sl).open, 0);
  let h = `<section class="week"><header><span class="eyebrow">Week ${w.n}</span><h3>${esc(fmtDate(w.date))}</h3><span class="course">${esc(courseName(st, w.courseId))}</span>` +
    (openTotal ? `<span class="openchip">${openTotal} open ${openTotal === 1 ? 'spot' : 'spots'}</span>` : '') + '</header><div class="slots">';
  for (const s of SLOTS) {
    const { open } = room(s);
    const cell = c => c.id ? `<div class="m">${teamCell(st, c.id)}${c.fill ? ` <span class="pl">(${esc(c.fill)})</span>` : ''}</div>` : c.kind === 'open' ? '<div class="m openspot">Open spot</div>' : '<div class="m blockedspot">Blocked</div>';
    const pairHtml = p => p.length === 2 && p.every(c => c.kind === 'blocked') ? '<li class="pair blockedpair"><div class="m blockedspot">Blocked</div></li>'
      : '<li class="pair">' + p.map(cell).join('<div class="vs">vs</div>') + '</li>';
    h += `<div class="slot${open > 0 ? ' has-open' : ''}"><div class="time">${s}</div><ul>${pairsOf(st, w, by, s).map(pairHtml).join('')}</ul>`;
    h += open > 0 ? `<div class="open">${open} ${open === 1 ? 'spot' : 'spots'} open</div>` : '<div class="full">Full</div>';
    h += '</div>';
  }
  h += '</div>';
  if (by.makeup.length) h += `<div class="makeups"><b>Makeup rounds:</b>${by.makeup.map(id => { const e = w.entries[id]; return `<span>${teamCell(st, id)}${e.note ? ' &ndash; ' + esc(e.note) : ''}</span>`; }).join('')}</div>`;
  if (by.out.length) h += `<div class="makeups"><b>Not playing:</b><span>${by.out.map(id => teamCell(st, id)).join(', ')}</span></div>`;
  const scored = Object.keys(w.entries || {}).filter(id => isActive(team(st, id)) && hasGross(w.entries[id]));
  if (scored.length) {
    scored.sort((a, b) => netOf(w.entries[a]) - netOf(w.entries[b]));
    h += '<div class="scores"><table><thead><tr><th>Scores</th><th class="num">Gross</th><th class="num">Hcp</th><th class="num">Net</th></tr></thead><tbody>';
    for (const id of scored) { const e = w.entries[id]; h += `<tr><td>${teamCell(st, id)}</td><td class="num">${fmtPar(Number(e.gross))}</td><td class="num">${Number(e.hcp || 0) > 0 ? '+' : ''}${fmtNum(Number(e.hcp || 0))}</td><td class="num">${fmtPar(netOf(e))}</td></tr>`; }
    h += '</tbody></table></div>';
  }
  if (w.note) h += `<div class="weeknote">${esc(w.note)}</div>`;
  return h + '</section>';
}

// opts.today (YYYY-MM-DD, Mountain time) hides every week dated before it, so finished weeks drop
// off the board on their own. The daily scheduled build passes it; scores stay in the standings.
function renderPublic(st, opts = {}) {
  if (opts.today) st = { ...st, weeks: st.weeks.map(w => (w.date < opts.today ? { ...w, hidden: true } : w)) };
  const L = st.league;
  const rows = standings(st), anyRounds = rows.some(r => r.rounds > 0);
  const hiddenCount = st.weeks.filter(w => w.hidden && !w.bye).length;
  const playing = st.weeks.filter(w => !w.bye);
  const first = playing[0] && fmtDate(playing[0].date), last = playing[playing.length - 1] && fmtDate(playing[playing.length - 1].date);
  const byes = st.weeks.filter(w => w.bye).map(w => fmtDate(w.date));
  let h = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="robots" content="noindex">
<title>${esc(L.name)}</title>
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Archivo:wght@500;700;800&family=Public+Sans:wght@400;600;700&display=swap">
<style>${CSS}</style></head><body><div class="wrap">`;
  const autoSub = `Saturdays at ${SLOTS.join(', ').replace(/, ([^,]*)$/, ' and $1')} Mountain time. ${playing.length} rounds, ${first} to ${last}${byes.length ? ', with ' + byes.join(' and ') + ' off' : ''}.`;
  const subtitle = (L.subtitle || '').trim() || autoSub;
  h += `<header class="top"><div class="eyebrow">${esc(L.season)}</div><h1>${esc(L.name)}</h1><div class="meta">${esc(subtitle)}</div></header>`;

  const sortTh = (key, label, cls, dir) => `<th class="${cls}" aria-sort="${key === 'rank' ? 'ascending' : 'none'}"><button type="button" data-sort="${key}" data-dir="${dir}">${label}<span class="arrow" aria-hidden="true"></span></button></th>`;
  if (anyRounds) h += renderPrizes(st);
  h += '<section><h2>Standings</h2><div class="tablebox"><table id="standings"><thead><tr>' +
    sortTh('rank', '#', 'rank', 'asc') + sortTh('team', 'Team', '', 'asc') + sortTh('rounds', 'Rounds', 'num', 'desc') +
    sortTh('gross', 'Gross', 'num', 'asc') + sortTh('hcp', 'Hcp<br><small>per round (total)</small>', 'num', 'asc') + sortTh('net', 'Net<br><small>gross + Hcp</small>', 'num', 'asc') +
    '</tr></thead><tbody>';
  rows.forEach((r, i) => {
    const played = r.rounds > 0, v = x => (played ? x : '');
    const sg = n => (n > 0 ? '+' : '') + fmtNum(n), per = Number(r.team.hcp || 0), tot = r.net - r.gross;
    h += `<tr${played && i === 0 ? ' class="lead"' : ''}>` +
      `<td class="rank" data-v="${i}">${played ? i + 1 : '&ndash;'}</td>` +
      `<td data-v="${esc(teamLabel(r.team).toLowerCase())}">${teamHtml(r.team)}</td>` +
      `<td class="num" data-v="${r.rounds}">${r.rounds}</td>` +
      `<td class="num" data-v="${v(r.gross)}">${played ? fmtPar(r.gross) : '&ndash;'}</td>` +
      `<td class="num" data-v="${v(tot)}">${played ? `${sg(per)} <span class="pl">(${sg(tot)})</span>` : sg(per)}</td>` +
      `<td class="num" data-v="${v(r.net)}"><b>${played ? fmtPar(r.net) : '&ndash;'}</b></td></tr>`;
  });
  h += '</tbody></table></div>';
  h += renderByWeek(st, rows);
  h += `<p class="note">${anyRounds ? 'Ranked by Net (gross plus the handicap for every round played), lowest first. Tap a column heading to sort by it.' : 'No scores posted yet. Standings fill in after the first round.'} ${esc(L.hcpRule)}</p></section>`;

  const active = activeTeams(st).slice().sort((a, b) => teamLabel(a).localeCompare(teamLabel(b)));
  h += '<section><h2>Schedule</h2>';
  h += `<div class="filterbar" id="filterbar" hidden><label for="team-filter">Show schedule for</label><select id="team-filter"><option value="">All teams</option>${active.map(t => `<option value="${t.id}">${esc(teamLabel(t))}</option>`).join('')}</select><button type="button" id="team-clear" hidden>Show all teams</button></div>`;
  if (hiddenCount) h += `<p class="note" style="margin:0 0 10px">${hiddenCount} earlier ${hiddenCount === 1 ? 'week is' : 'weeks are'} complete and folded into the standings above.</p>`;
  h += '<div class="weeks" id="allweeks">' + st.weeks.filter(w => !w.hidden).map(w => renderWeekCard(st, w)).join('') + '</div>';
  h += active.map(t => renderTeamSchedule(st, t)).join('');
  if (L.notes) h += `<p class="note">${esc(L.notes)}</p>`;
  h += '</section>';
  h += `<footer>Courses: ${st.courses.map(c => esc(c.name)).join(' &middot; ')}${st.updatedAt ? '<br>Last updated ' + esc(fmtStamp(st.updatedAt)) + '.' : ''}</footer>`;
  h += '</div><script>' + CLIENT_JS + '</script></body></html>\n';
  return h;
}

module.exports = { prizeRace, fmtPar, renderPublic, standings, slotsOf, cellsOf, pairsOf, SLOTS };
