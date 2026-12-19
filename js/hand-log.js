/* ---------- hand log and player notes ----------
   Log real hands street by street: who acted, what they did and how much. The log works out the pot
   before every action, so each bet shows its size as a share of the pot and each raise as a multiple.
   Players get a style and dated notes; tag them in a hand and their page lists every hand you logged with them.
   Saved in localStorage (holdem-log-v1, holdem-players-v1); js/cloud.js copies both to the account. */
const LGKEY = 'holdem-log-v1', PLKEY = 'holdem-players-v1';
const LG_POS = ['UTG', 'UTG+1', 'UTG+2', 'LJ', 'HJ', 'CO', 'BTN', 'SB', 'BB'];
const LG_POST = ['SB', 'BB', 'UTG', 'UTG+1', 'UTG+2', 'LJ', 'HJ', 'CO', 'BTN'];
const LG_STREETS = [['pre', 'Preflop', 0], ['flop', 'Flop', 3], ['turn', 'Turn', 1], ['river', 'River', 1]];
const LG_ACTS = [['fold', 'Fold'], ['check', 'Check'], ['call', 'Call'], ['bet', 'Bet'], ['raise', 'Raise to'], ['allin', 'All-in to']];
const LG_STYLES = ['Unknown', 'Tight aggressive (TAG)', 'Loose aggressive (LAG)', 'Tight passive (nit)', 'Loose passive (calling station)', 'Maniac', 'Recreational'];

let lgHands = [], lgPlayers = [];
try { const s = JSON.parse(localStorage.getItem(LGKEY)); if (Array.isArray(s)) lgHands = s; } catch (e) {}
try { const s = JSON.parse(localStorage.getItem(PLKEY)); if (Array.isArray(s)) lgPlayers = s; } catch (e) {}
const lgSaveHands = () => { try { localStorage.setItem(LGKEY, JSON.stringify(lgHands)); } catch (e) {} };
const lgSavePlayers = () => { try { localStorage.setItem(PLKEY, JSON.stringify(lgPlayers)); } catch (e) {} };
const lgToday = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const lgPlayer = id => lgPlayers.find(p => p.id === id);
const lgDate = d => new Date(d + 'T12:00:00').toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });

/* page state: tab = hands | players; screen = list | hand | edit | player */
let lg = { tab: 'hands', screen: 'list', id: null, filter: '', confirm: null }, lgDraft = null;

/* ---------- amounts: $ / chips or big blinds ---------- */
function lgAmt(x, h) {
  if (x == null || isNaN(x)) return '';
  if (cfg.units === 'bb' && h.bb > 0) return fmtBB(x / h.bb) + ' BB';
  const n = Math.round(x * 100) / 100, s = Math.abs(n).toLocaleString(undefined, { maximumFractionDigits: 2 });
  return (n < 0 ? '−' : '') + (h.game === 'cash' ? '$' : '') + s;
}
const lgSigned = (x, h) => (x > 0 ? '+' : '') + lgAmt(x, h);

/* ---------- amounts typed in the hand: chips, or big blinds when the hand is logged in BB ---------- */
const lgU = (h, x) => (x === '' || x == null || isNaN(+x)) ? null : +x * (h.units === 'bb' ? (+h.bb || 0) : 1);
const lgShow = (x, h) => h.units === 'bb' && +h.bb > 0 ? `${fmtBB(x / h.bb)} BB` : lgAmt(x, h);
const lgIsUnk = id => String(id).startsWith('unk:');
const lgBB = (x, h) => +h.bb > 0 ? `${fmtBB(x / h.bb)} BB` : '';
const lgBoth = (x, h) => cfg.units === 'bb' ? lgAmt(x, h) : `${lgAmt(x, h)}${+h.bb > 0 ? ` (${lgBB(x, h)})` : ''}`;
/* ante: per player (everyone dealt in pays it), a big-blind ante, or an old-style total */
function lgAnte(h) {
  const a = +h.ante || 0, type = h.anteType || 'total', seats = Math.max(2, +h.seats || 9);
  return { a, type, total: type === 'each' ? a * seats : a };
}

/* ---------- replay the action: stacks cap every bet, uncalled chips go back, side pots, and who won ---------- */
function lgReplay(h, openSt = null) {
  const actors = [{ id: 'hero', pos: h.hero.pos, stack: lgU(h, h.hero.stack), cards: h.hero.cards }, ...h.players.map(p => ({ id: p.pid, pos: p.pos, stack: lgU(h, p.stack), cards: p.cards || [] }))];
  const left = {}, put = {}, folded = new Set(), allin = new Set();
  for (const a of actors) { left[a.id] = a.stack > 0 ? a.stack : Infinity; put[a.id] = 0; }
  const an = lgAnte(h); let dead = 0;
  const pay = (id, x) => { const v = Math.min(x, left[id]); left[id] -= v; put[id] += v; if (left[id] <= 1e-9) { left[id] = 0; allin.add(id); } return v; };
  /* antes */
  if (an.type === 'each') { dead += an.a * Math.max(0, (+h.seats || 9) - actors.length); for (const a of actors) dead += pay(a.id, an.a); }
  else if (an.type === 'bb') { const b = actors.find(x => x.pos === 'BB'); if (b) dead += pay(b.id, an.a); else dead += an.a; }
  else dead += an.total;
  const anteDead = dead, live = {};   /* live = chips put in by betting (not antes), for side pots */
  for (const a of actors) live[a.id] = 0;
  const out = {}; let pot = dead, closedAt = null, refunds = [];
  for (const [st, , ] of LG_STREETS) {
    const inS = {}; let bet = 0; const rows = [];
    if (st === 'pre') {
      for (const [pos, amt] of [['SB', +h.sb || 0], ['BB', +h.bb || 0]]) {
        const a = actors.find(x => x.pos === pos);
        if (a) { const v = pay(a.id, amt); inS[a.id] = v; live[a.id] += v; pot += v; bet = Math.max(bet, v); }
        else { inS['blind:' + pos] = amt; dead += amt; pot += amt; bet = Math.max(bet, amt); }
      }
    }
    const startPot = pot, liveAt = () => actors.filter(a => !folded.has(a.id)).map(a => a.id);
    for (const a of (h.streets[st] || [])) {
      if (closedAt != null || folded.has(a.who) || !(a.who in left)) continue;
      const cur = inS[a.who] || 0, potBefore = pot, need = Math.min(Math.max(0, bet - cur), left[a.who]), liveBefore = liveAt();
      /* what this player can actually win: everyone's chips up to what this player can put in, plus dead money */
      const cap = live[a.who] + left[a.who], winnable = dead + actors.reduce((t, x) => t + Math.min(live[x.id], cap), 0);
      let add = 0, pct = null, x = null;
      if (a.act === 'fold') folded.add(a.who);
      else if (a.act === 'call') add = need;
      else if (a.act === 'bet' || a.act === 'raise') add = Math.max(0, (lgU(h, a.to) ?? 0) - cur);
      else if (a.act === 'allin') add = left[a.who] < Infinity ? left[a.who] : Math.max(0, (lgU(h, a.to) ?? 0) - cur);
      add = a.act === 'fold' || a.act === 'check' ? 0 : pay(a.who, add);
      const to = cur + add;
      if ((a.act === 'bet' || a.act === 'raise' || a.act === 'allin') && to > bet) {
        if (bet === 0 || (st === 'pre' && bet <= (+h.bb || 0) && a.act === 'bet')) pct = potBefore > 0 ? add / potBefore : null; else x = to / bet;
      }
      pot += add; inS[a.who] = to; live[a.who] += add;
      rows.push({ ...a, add, to, need, potBefore, winnable, pct, x, facing: bet, allin: allin.has(a.who), liveBefore, short: a.act === 'call' && need < bet - cur - 1e-9 });
      if (to > bet) bet = to;
    }
    /* chips nobody matched go back to the player who bet them */
    const vals = Object.entries(inS).sort((p, q) => q[1] - p[1]);
    if (st !== openSt && vals.length > 1 && vals[0][1] > vals[1][1] + 1e-9 && !String(vals[0][0]).startsWith('blind:') && !folded.has(vals[0][0])) {
      const id = vals[0][0], back = vals[0][1] - vals[1][1];
      left[id] += back; put[id] -= back; live[id] -= back; pot -= back; if (left[id] > 0) allin.delete(id);
      refunds.push({ st, id, amt: back });
    }
    out[st] = { rows, startPot, pot, bet, inS: { ...inS } };
    const liveIds = actors.filter(a => !folded.has(a.id)), canAct = liveIds.filter(a => !allin.has(a.id));
    if (closedAt == null && liveIds.length >= 2 && canAct.length <= 1 && rows.some(r => r.allin)) closedAt = LG_STREETS.findIndex(s => s[0] === st);
    if (liveIds.length <= 1) break;
  }
  for (const [st] of LG_STREETS) if (!out[st]) out[st] = { rows: [], startPot: pot, pot, bet: 0 };
  /* pots: levels of what the players still in put in; folded and dead money joins the main pot */
  const inHand = actors.filter(a => !folded.has(a.id));
  const levels = [...new Set(inHand.map(a => live[a.id]))].sort((p, q) => p - q);
  const pots = []; let prev = 0;
  for (const L of levels) {
    let amt = 0; for (const a of actors) amt += Math.max(0, Math.min(live[a.id], L) - Math.min(live[a.id], prev));
    if (!pots.length) amt += dead;
    const elig = inHand.filter(a => live[a.id] >= L).map(a => a.id);
    if (amt > 1e-9) { if (pots.length && pots[pots.length - 1].elig.length === elig.length) pots[pots.length - 1].amt += amt; else pots.push({ amt, elig }); }
    prev = L;
  }
  if (!pots.length) pots.push({ amt: dead, elig: inHand.map(a => a.id) });
  /* who won: last player standing, or the best hand when every hand still in was shown and the board is complete */
  const board = (h.board || []).filter(c => c != null), card = id => (actors.find(a => a.id === id) || {}).cards || [];
  const known = inHand.every(a => (a.cards || []).filter(c => c != null).length === 2) && board.length === 5;
  let decided = inHand.length === 1 || known;
  const won = {}; for (const a of actors) won[a.id] = 0;
  if (decided) for (const p of pots) {
    if (p.elig.length === 1) { won[p.elig[0]] += p.amt; p.winners = p.elig; continue; }
    const sc = p.elig.map(id => evalHand(card(id).filter(c => c != null).concat(board))), m = Math.max(...sc);
    p.winners = p.elig.filter((id, i) => sc[i] === m); p.hand = catName(m); for (const id of p.winners) won[id] += p.amt / p.winners.length;
  }
  const net = {}; for (const a of actors) net[a.id] = decided || folded.has(a.id) ? won[a.id] - put[a.id] : null;
  return { streets: out, pot, put, folded, allin, pots, net, decided, closedAt, refunds, left, live, anteDead, actors };
}
const lgName = (h, who) => {
  if (who === 'hero') return 'You';
  if (lgIsUnk(who)) { const p = h.players.find(x => x.pid === who); return `Unknown${p && p.pos ? ' ' + p.pos : ' player'}`; }
  if (String(who).startsWith('new:')) { const p = h.players.find(x => x.pid === who); return (p && (p.newName || '').trim()) || 'New player'; }
  return (lgPlayer(who) || { name: 'Removed player' }).name;
};
const lgPosOf = (h, who) => who === 'hero' ? h.hero.pos : ((h.players.find(p => p.pid === who) || {}).pos || '');
function lgSizeTxt(r, h) {
  if (r.pct != null) return `${Math.round(r.pct * 100)}% pot`;
  if (r.x != null) return `${(Math.round(r.x * 10) / 10)}x`;
  return '';
}
function lgActTxt(r, h) {
  const n = lgName(h, r.who), p = lgIsUnk(r.who) ? '' : lgPosOf(h, r.who), who = `<b>${esc(n)}</b>${p ? ` <span class="muted">(${p})</span>` : ''}`;
  const sz = lgSizeTxt(r, h), tag = sz ? ` <span class="lg-size">${sz}</span>` : '', ai = r.allin ? ' <span class="lg-size">all in</span>' : '';
  switch (r.act) {
    case 'fold': return `${who} folds`;
    case 'check': return `${who} checks`;
    case 'call': return `${who} calls ${lgAmt(r.add, h)}${ai}`;
    case 'bet': return `${who} bets ${lgAmt(r.to, h)}${tag}${ai}`;
    case 'raise': return `${who} raises to ${lgAmt(r.to, h)}${tag}${ai}`;
    case 'allin': return `${who} goes all in for ${lgAmt(r.to, h)}${tag}`;
  }
  return who;
}

/* ---------- card picker ---------- */
let lgPickCb = null;
function lgPick(used, cb) {
  lgPickCb = cb; const d = $('lg-cards');
  $('lg-cards-grid').innerHTML = [0, 1, 2, 3].map(s => `<div class="lg-suit">${[...R].reverse().map((r, i) => {
    const c = (12 - i) * 4 + s; return `<button type="button" data-c="${c}" class="${isRed(c) ? 'red' : ''}" ${used.includes(c) ? 'disabled' : ''} aria-label="${rankTxt(12 - i)} of ${['spades', 'hearts', 'diamonds', 'clubs'][s]}">${rankTxt(12 - i)}${SYM[s]}</button>`;
  }).join('')}</div>`).join('');
  d.showModal();
}
$('lg-cards-grid').addEventListener('click', e => { const b = e.target.closest('[data-c]'); if (!b) return; $('lg-cards').close(); if (lgPickCb) lgPickCb(+b.dataset.c); });
/* type a card: rank (2-9, T or 10, J, Q, K, A) then suit (S, H, D, C) */
let lgKeyRank = null;
document.addEventListener('keydown', e => {
  const d = $('lg-cards'); if (!d || !d.open || e.ctrlKey || e.metaKey || e.altKey) { lgKeyRank = null; return; }
  const k = e.key.toLowerCase(), ranks = '23456789tjqka';
  if (k === '1') { lgKeyRank = 8; e.preventDefault(); return; }               /* 10 typed as 1 0 */
  if (k === '0' && lgKeyRank === 8) { e.preventDefault(); return; }
  if (ranks.includes(k) && !(lgKeyRank != null && 'shdc'.includes(k))) { lgKeyRank = ranks.indexOf(k); e.preventDefault(); return; }
  const su = 'shdc'.indexOf(k);
  if (su >= 0 && lgKeyRank != null) {
    e.preventDefault(); const b = $('lg-cards-grid').querySelector(`[data-c="${lgKeyRank * 4 + su}"]`); lgKeyRank = null;
    if (b && !b.disabled) b.click();
  }
});
$('lg-cards-clear').onclick = () => { $('lg-cards').close(); if (lgPickCb) lgPickCb(null); };
function lgUsed(h) { return [...h.hero.cards, ...h.board, ...h.players.flatMap(p => p.cards || [])].filter(c => c != null); }
const lgSlot = (c, key) => `<button type="button" class="lg-slot" data-slot="${key}" aria-label="${c == null ? 'Choose a card' : 'Change card'}">${c == null ? '<span class="card empty sm"></span>' : cardHTML(c, 'sm')}</button>`;

/* ---------- top-level render ---------- */
function lgRender() {
  document.querySelectorAll('#lg-tabs button').forEach(b => b.setAttribute('aria-pressed', b.dataset.tab === lg.tab));
  const el = $('lg-body');
  if (lg.screen === 'edit') return lgEditor(el);
  if (lg.screen === 'hand') return lgHandPage(el);
  if (lg.screen === 'player') return lgPlayerPage(el);
  return lg.tab === 'players' ? lgPlayersList(el) : lgHandsList(el);
}
$('lg-tabs').addEventListener('click', e => { const b = e.target.closest('[data-tab]'); if (!b) return; lg = { ...lg, tab: b.dataset.tab, screen: 'list', id: null }; lgRender(); });

$('lg-new').onclick = () => lgOpenEditor(null);
function lgGo(screen, id) { lg = { ...lg, screen, id, confirm: null }; lgRender(); window.scrollTo(0, 0); }

/* ---------- grades: how well each street was played (the decision, not the result) ---------- */
const LG_GR = { good: 'Good', ok: 'Questionable', bad: 'Mistake' };
const LG_GR_RANK = { good: 1, ok: 2, bad: 3 };
const LG_TAGS = ['Too tight first-in', 'Limped instead of raised', 'Bet only gets called by better', 'Missed value', 'Bad bet size',
  'Miscounted outs', 'Called off light', 'Overplayed one pair', 'Bluffed a station', 'Gave up too easily', 'Other'];
const lgGrade = (h, st) => (h.grade && h.grade[st] && LG_GR[h.grade[st].g]) ? h.grade[st] : null;
function lgOverall(h) { let w = null; for (const [st] of LG_STREETS) { const g = lgGrade(h, st); if (g && (!w || LG_GR_RANK[g.g] > LG_GR_RANK[w])) w = g.g; } return w; }
function lgDots(h) {
  if (!h.grade) return '';
  return `<span class="lg-dots" aria-label="Grades by street">${LG_STREETS.map(([st, label]) => { const g = lgGrade(h, st);
    return `<i class="g-${g ? g.g : 'none'}" title="${label}: ${g ? LG_GR[g.g] : 'not played'}">${label[0]}</i>`; }).join('')}</span>`;
}
/* leaks: every questionable or mistaken street, by tag, with the cost in big blinds where known */
function lgLeaks(list) {
  const m = {};
  for (const h of list) for (const [st] of LG_STREETS) { const g = lgGrade(h, st); if (!g || g.g === 'good' || !g.tag) continue;
    const t = m[g.tag] || (m[g.tag] = { tag: g.tag, n: 0, bad: 0, cost: 0, hands: new Set() }); t.n++; if (g.g === 'bad') t.bad++; t.cost += +g.cost || 0; t.hands.add(h.id); }
  return Object.values(m).sort((a, b) => b.cost - a.cost || b.n - a.n);
}
const lgCost = h => LG_STREETS.reduce((a, [st]) => { const g = lgGrade(h, st); return a + (g && g.g !== 'good' ? (+g.cost || 0) : 0); }, 0);

/* ---------- hands list ---------- */
function lgHandRow(h) {
  const r = lgReplay(h), names = h.players.map(p => lgName(h, p.pid)).join(', ');
  const net = h.net == null || h.net === '' ? '' : `<b class="${+h.net >= 0 ? 'good' : 'bad'}">${lgSigned(+h.net, h)}</b>`;
  return `<button type="button" class="rp-item" data-hand="${h.id}">
    <span class="cards">${h.hero.cards.length ? cardsHTML(h.hero.cards, 'sm') : '<span class="card empty sm"></span><span class="card empty sm"></span>'}</span>
    <span><b>${esc(h.hero.pos || '?')} · ${h.game === 'cash' ? 'Cash' : 'Tournament'} ${lgAmt(+h.sb, h)}/${lgAmt(+h.bb, h)}</b>
      <small>${lgDate(h.date)}${h.where ? ' · ' + esc(h.where) : ''}${names ? ' · vs ' + esc(names) : ''} · pot ${lgAmt(r.pot, h)}</small>${lgDots(h)}</span>
    <span class="lg-rnet">${net}${lgOverall(h) ? `<small class="lg-ov g-${lgOverall(h)}">${LG_GR[lgOverall(h)]}</small>` : ''}</span></button>`;
}
function lgHandsList(el) {
  const byPlayer = lgHands.filter(h => !lg.filter || h.players.some(p => p.pid === lg.filter));
  const show = lg.show || 'all', tag = lg.tag || '';
  let list = byPlayer.filter(h => {
    const ov = lgOverall(h);
    if (show === 'study' && !(ov === 'bad' || ov === 'ok')) return false;
    if (show === 'good' && ov !== 'good') return false;
    if (show === 'none' && ov) return false;
    if (tag && !LG_STREETS.some(([st]) => { const g = lgGrade(h, st); return g && g.g !== 'good' && g.tag === tag; })) return false;
    return true;
  }).sort((a, b) => (b.date + b.t) > (a.date + a.t) ? 1 : -1);
  if (show === 'study') list.sort((a, b) => LG_GR_RANK[lgOverall(b)] - LG_GR_RANK[lgOverall(a)] || lgCost(b) - lgCost(a));
  const graded = byPlayer.filter(h => lgOverall(h)), leaks = lgLeaks(byPlayer).slice(0, 6);
  const cnt = k => byPlayer.filter(h => lgOverall(h) === k).length;
  const leakBox = graded.length ? `<div class="lg-leaks">
      <p class="small"><b>${graded.length} graded hand${graded.length === 1 ? '' : 's'}:</b> <span class="g-good">● ${cnt('good')} good</span> · <span class="g-ok">● ${cnt('ok')} questionable</span> · <span class="g-bad">● ${cnt('bad')} with a mistake</span></p>
      ${leaks.length ? `<p class="small muted" style="margin:6px 0 4px">Your top leaks (tap one to see its hands)</p><div class="lg-tags">${leaks.map(t => `<button type="button" class="lg-tag ${t.tag === tag ? 'on' : ''}" data-tag="${esc(t.tag)}">${esc(t.tag)} <span class="muted">${t.hands.size} hand${t.hands.size === 1 ? '' : 's'}${t.cost ? ` · ${fmtBB(t.cost)} BB` : ''}</span></button>`).join('')}</div>` : ''}
    </div>` : '';
  const showSel = graded.length ? `<label class="field inline" for="lg-show"><span>Show</span><select id="lg-show">
      ${[['all', 'All hands'], ['study', 'Needs study'], ['good', 'Played well'], ['none', 'Not graded']].map(([v, l]) => `<option value="${v}" ${v === show ? 'selected' : ''}>${l}</option>`).join('')}</select></label>` : '';
  const opts = `<option value="">All players</option>` + lgPlayers.slice().sort((a, b) => a.name.localeCompare(b.name)).map(p => `<option value="${p.id}" ${p.id === lg.filter ? 'selected' : ''}>${esc(p.name)}</option>`).join('');
  const tot = list.reduce((a, h) => a + (+h.net || 0), 0), sameUnits = list.length && list.every(h => h.game === list[0].game);
  el.innerHTML = `<div class="panel">
    <div class="row" style="justify-content:space-between"><h2 class="ph">Your hands</h2>
      <span class="row" style="gap:8px">${showSel}${lgPlayers.length ? `<label class="field inline" for="lg-filter"><span>Played with</span><select id="lg-filter">${opts}</select></label>` : ''}</span></div>
    ${leakBox}
    ${tag ? `<p class="small">Showing hands tagged <b>${esc(tag)}</b> · <button type="button" class="linkbtn" id="lg-untag">show all</button></p>` : ''}
    ${list.length ? `<p class="small muted">${list.length} hand${list.length === 1 ? '' : 's'}${sameUnits && cfg.units !== 'bb' ? ` · net ${lgSigned(tot, list[0])}` : ''}</p>
      <div class="rp-list" style="max-height:none">${list.map(lgHandRow).join('')}</div>`
      : `<p class="small muted">${lgHands.length ? (byPlayer.length ? 'No hands match.' : 'No hands with that player yet.') : 'No hands logged yet. Choose <b>Log a hand</b> after a hand you want to remember: a big pot, a tough spot, or a hand against a regular.'}</p>`}
  </div>`;
  el.querySelector('.panel').insertAdjacentHTML('beforeend', `<div class="lg-imp"><button type="button" class="linkbtn" id="lg-imp">Import hands from a file</button>
    <input type="file" id="lg-impf" accept=".json,application/json" hidden><div id="lg-impbox"></div></div>`);
  $('lg-imp').onclick = () => $('lg-impf').click();
  $('lg-impf').onchange = e => { const file = e.target.files[0]; if (file) file.text().then(lgImportPreview).catch(() => { $('lg-impbox').innerHTML = '<p class="small bad">Couldn\'t read that file.</p>'; }); };
  const f = $('lg-filter'); if (f) f.onchange = () => { lg.filter = f.value; lgRender(); };
  const sh = $('lg-show'); if (sh) sh.onchange = () => { lg.show = sh.value; lgRender(); };
  el.querySelectorAll('[data-tag]').forEach(b => b.onclick = () => { lg.tag = lg.tag === b.dataset.tag ? '' : b.dataset.tag; lgRender(); });
  const ut = $('lg-untag'); if (ut) ut.onclick = () => { lg.tag = ''; lgRender(); };
}
$('lg-body').addEventListener('click', e => {
  const h = e.target.closest('[data-hand]'); if (h) { lgGo('hand', h.dataset.hand); return; }
  const p = e.target.closest('[data-player]'); if (p) { lg.tab = 'players'; lgGo('player', p.dataset.player); }
});

/* ---------- import: hands logged for you elsewhere (for example dictated to Claude), as a file ----------
   {kind:'holdem-log-import', players:[{name, style}], replaceWhere:'…', hands:[…]}
   A player in a hand can be written as 'name:<player name>'; a hand with an id you already have replaces it. */
let lgImp = null;
function lgImportPreview(text) {
  const box = $('lg-impbox');
  let d; try { d = JSON.parse(text); } catch (e) { box.innerHTML = '<p class="small bad">That file isn\'t a hand-log import.</p>'; return; }
  if (!d || d.kind !== 'holdem-log-import' || !Array.isArray(d.hands)) { box.innerHTML = '<p class="small bad">That file isn\'t a hand-log import.</p>'; return; }
  const ids = new Set(lgHands.map(h => h.id)), rep = d.replaceWhere ? lgHands.filter(h => h.where === d.replaceWhere).length : 0;
  const upd = d.hands.filter(h => h.id && ids.has(h.id) && !(d.replaceWhere && h.where === d.replaceWhere)).length;
  const newPl = (d.players || []).filter(p => !lgPlayers.some(x => x.name.toLowerCase() === p.name.toLowerCase()));
  lgImp = d;
  box.innerHTML = `<div class="lg-impprev"><p class="small"><b>${esc(d.title || 'Import')}</b></p><ul class="small">
    ${d.replaceWhere ? `<li>Replaces the ${rep} hand${rep === 1 ? '' : 's'} from <b>${esc(d.replaceWhere)}</b></li>` : ''}
    <li>${d.hands.length - upd} hand${d.hands.length - upd === 1 ? '' : 's'} to add${upd ? `, ${upd} to update` : ''}</li>
    ${newPl.length ? `<li>New players: ${newPl.map(p => esc(p.name)).join(', ')}</li>` : ''}</ul>
    <div class="row"><button type="button" class="act" id="lg-impgo">Import</button><button type="button" class="act ghost" id="lg-impno">Cancel</button></div></div>`;
  $('lg-impno').onclick = () => { lgImp = null; box.innerHTML = ''; $('lg-impf').value = ''; };
  $('lg-impgo').onclick = lgImportApply;
}
function lgImportApply() {
  const d = lgImp; if (!d) return;
  for (const p of d.players || []) if (!lgPlayers.some(x => x.name.toLowerCase() === p.name.toLowerCase()))
    lgPlayers.push({ id: newId(), name: p.name, style: p.style || 'Unknown', notes: [], t: Date.now() });
  const idOf = v => { if (typeof v !== 'string' || !v.startsWith('name:')) return v; const n = v.slice(5).toLowerCase(), p = lgPlayers.find(x => x.name.toLowerCase() === n); return p ? p.id : 'unk:' + n; };
  const fix = k => k.startsWith('p|') ? (([, id, i]) => `p|${idOf(id)}|${i}`)(k.split('|')) : k;
  if (d.replaceWhere) lgHands = lgHands.filter(h => h.where !== d.replaceWhere);
  let n = 0;
  for (const raw of d.hands) {
    const h = JSON.parse(JSON.stringify(raw));
    h.players.forEach(p => { p.pid = idOf(p.pid); });
    for (const st in h.streets) h.streets[st].forEach(a => { a.who = idOf(a.who); });
    if (h.sg) h.sg = h.sg.map(fix);
    if (!h.id) h.id = newId(); if (!h.t) h.t = Date.now() + n;
    if (h.net === '' || h.net == null) { try { const r = lgReplay(h); h.net = r.net.hero != null ? String(Math.round(r.net.hero * 100) / 100) : ''; } catch (e) { h.net = ''; } }
    const i = lgHands.findIndex(x => x.id === h.id); if (i >= 0) lgHands[i] = h; else lgHands.push(h);
    n++;
  }
  lgSavePlayers(); lgSaveHands(); lgImp = null;
  lgRender(); const b = $('lg-impbox'); if (b) b.innerHTML = `<p class="small good">Imported ${n} hand${n === 1 ? '' : 's'}.</p>`;
}

/* ---------- one hand ---------- */
function lgHandPage(el) {
  const h = lgHands.find(x => x.id === lg.id); if (!h) return lgGo('list');
  const r = lgReplay(h);
  const streets = LG_STREETS.map(([st, label, n], i) => {
    const s = r.streets[st], board = i === 0 ? [] : h.board.slice(0, [0, 3, 4, 5][i]);
    if (!s.rows.length && (i === 0 || board.slice(-n).every(c => c == null))) return '';
    return `<div class="lg-street"><h3>${label} <span class="muted">· pot ${lgAmt(s.startPot, h)}</span></h3>
      ${i ? `<div class="cards">${board.map(c => cardHTML(c, 'sm')).join('')}</div>` : ''}
      ${s.rows.length ? `<ol class="lg-acts">${s.rows.map(x => `<li>${lgActTxt(x, h)}</li>`).join('')}</ol>` : `<p class="small muted">${r.closedAt != null && i > r.closedAt ? 'Everyone was all in.' : 'No action logged.'}</p>`}
      ${r.refunds.filter(x => x.st === st && x.amt > 0.001 && s.rows.length > 1).map(x => `<p class="small muted">${esc(lgName(h, x.id))} got ${lgAmt(x.amt, h)} back that nobody could call.</p>`).join('')}</div>`;
  }).join('');
  const shown = h.players.filter(p => (p.cards || []).some(c => c != null));
  el.innerHTML = `<div class="panel">
    <div class="row"><button type="button" class="linkbtn" id="lg-back">← All hands</button></div>
    <div class="lg-head">
      <div class="cards">${h.hero.cards.length ? cardsHTML(h.hero.cards) : ''}</div>
      <div><h2 class="ph">${esc(h.hero.pos || '')} · ${h.game === 'cash' ? 'Cash' : 'Tournament'} ${lgAmt(+h.sb, h)}/${lgAmt(+h.bb, h)}${+h.ante ? ` (ante ${lgAmt(+h.ante, h)}${(h.anteType || 'total') === 'each' ? ' each' : h.anteType === 'bb' ? ', big-blind ante' : ' total'})` : ''}</h2>
        <p class="small muted">${lgDate(h.date)}${h.where ? ' · ' + esc(h.where) : ''}${h.hero.stack ? ` · your stack ${lgBoth(lgU(h, h.hero.stack), h)}` : ''}</p></div>
      ${h.net !== '' && h.net != null ? `<div class="lg-net ${+h.net >= 0 ? 'good' : 'bad'}">${lgSigned(+h.net, h)}</div>` : ''}
    </div>
    ${h.players.length ? `<div class="lg-chips">${h.players.map(p => { const pl = lgPlayer(p.pid);
      if (lgIsUnk(p.pid)) return `<span class="lg-chip"><b>Unknown player</b> ${p.pos || ''}${p.stack ? ' · ' + lgAmt(lgU(h, p.stack), h) : ''}</span>`;
      return `<button type="button" class="lg-chip" data-player="${p.pid}"><b>${esc(pl ? pl.name : 'Removed player')}</b> ${p.pos || ''}${p.stack ? ' · ' + lgAmt(lgU(h, p.stack), h) : ''}${pl && pl.style && pl.style !== 'Unknown' ? `<small>${esc(pl.style)}</small>` : ''}</button>`; }).join('')}</div>` : ''}
    ${lgSgNote(h)}
    ${streets}
    ${shown.length ? `<div class="lg-street"><h3>Showdown</h3>${shown.map(p => `<p><b>${esc(lgName(h, p.pid))}</b> showed <span class="cards" style="display:inline-flex;vertical-align:middle">${cardsHTML(p.cards.filter(c => c != null), 'sm')}</span></p>`).join('')}</div>` : ''}
    <p class="small"><b>Final pot ${lgAmt(r.pot, h)}</b> · you put in ${lgAmt(r.put.hero || 0, h)}</p>
    ${lgAutoRes(h, r).includes('lg-pots') ? `<div class="lg-street"><h3>Pots</h3>${lgAutoRes(h, r).replace(/<p class="small muted">Worked out[^<]*<\/p>/, '')}</div>` : ''}
    ${lgGradesHTML(h, r)}
    ${lgReviewHTML(h, r)}
    ${h.notes ? `<div class="lg-note">${esc(h.notes).replace(/\n/g, '<br>')}</div>` : ''}
    <div class="row"><button type="button" class="act" id="lg-edit">Edit</button>
      <button type="button" class="act ghost" id="lg-del">${lg.confirm === h.id ? 'Tap again to delete' : 'Delete'}</button></div>
  </div>`;
  $('lg-back').onclick = () => lgGo('list');
  lgWireGrades(h);
  $('lg-edit').onclick = () => lgOpenEditor(h);
  $('lg-del').onclick = () => {
    if (lg.confirm !== h.id) { lg.confirm = h.id; lgRender(); return; }
    lgHands = lgHands.filter(x => x.id !== h.id); lgSaveHands(); lgGo('list');
  };
}

/* suits you didn't know: set when logging so they make no flush or flush draw */
function lgSgNote(h) {
  if (!h.sg || !h.sg.length) return '';
  const name = c => c == null ? '' : rankTxt(c >> 2) + SYM[c & 3];
  const parts = h.sg.map(k => { if (k[0] === 'h') return 'your ' + name(h.hero.cards[+k.slice(1)]);
    if (k[0] === 'b') return ['flop', 'flop', 'flop', 'turn', 'river'][+k.slice(1)] + ' ' + name(h.board[+k.slice(1)]);
    const [, pid, i] = k.split('|'), pl = h.players.find(p => p.pid === pid); return pl ? lgName(h, pid) + ' ' + name((pl.cards || [])[+i]) : ''; }).filter(Boolean);
  return `<p class="small muted lg-sg">Suits not known: ${parts.join(', ')}. They're set so they don't make flushes or flush draws.</p>`;
}

/* ---------- grades on a hand ---------- */
const lgPlayedStreets = (h, r) => LG_STREETS.filter(([st]) => r.streets[st].rows.some(x => x.who === 'hero')).map(([st]) => st);
function lgGradesHTML(h, r) {
  const played = lgPlayedStreets(h, r), sts = LG_STREETS.filter(([st]) => played.includes(st) || lgGrade(h, st));
  if (lg.gradeEdit === h.id) {
    return `<div class="lg-street lg-grades"><h3>Grade this hand</h3>
      <p class="small muted">Grade the decision, not the result: a good call that lost is still good.</p>
      ${sts.map(([st, label]) => { const g = lgGrade(h, st) || {};
        return `<div class="lg-gedit" data-st="${st}"><b>${label}</b>
          <div class="seg" role="group" aria-label="${label} grade">${[['', 'None'], ...Object.entries(LG_GR)].map(([v, l]) => `<button type="button" data-g="${v}" aria-pressed="${(g.g || '') === v}" class="${v ? 'g-' + v : ''}">${l}</button>`).join('')}</div>
          <div class="lg-gmore" ${g.g && g.g !== 'good' ? '' : 'hidden'}>
            <label class="field"><span>Leak</span><select data-f="tag"><option value="">Choose…</option>${LG_TAGS.map(t => `<option ${t === g.tag ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></label>
            <label class="field"><span>Cost (BB, rough)</span><input type="text" inputmode="decimal" data-f="cost" value="${g.cost ?? ''}"></label>
          </div>
          <label class="field"><span>Why</span><input type="text" data-f="why" value="${esc(g.why || '')}" placeholder="One line"></label></div>`; }).join('')}
      <div class="row"><button type="button" class="act" id="lg-gsave">Save grades</button><button type="button" class="act ghost" id="lg-gcancel">Cancel</button></div></div>`;
  }
  if (!h.grade) return sts.length ? `<div class="row"><button type="button" class="act ghost" id="lg-gedit">Grade this hand</button></div>` : '';
  return `<div class="lg-street lg-grades"><h3>How you played it <span class="muted small">· graded by ${h.grade.by === 'you' ? 'you' : h.grade.by === 'both' ? 'Claude, adjusted by you' : 'Claude'}</span></h3>
    ${sts.map(([st, label]) => { const g = lgGrade(h, st);
      return `<div class="lg-grow"><span class="lg-badge g-${g ? g.g : 'none'}">${label}: ${g ? LG_GR[g.g] : 'not graded'}</span>
        ${g && (g.why || g.tag) ? `<span class="small">${g.why ? esc(g.why) : ''}${g.tag && g.g !== 'good' ? ` <span class="lg-tag sm">${esc(g.tag)}${+g.cost ? ` · ${fmtBB(+g.cost)} BB` : ''}</span>` : ''}</span>` : ''}</div>`; }).join('')}
    <button type="button" class="linkbtn" id="lg-gedit">Change grades</button></div>`;
}
function lgWireGrades(h) {
  const ed = $('lg-gedit'); if (ed) ed.onclick = () => { lg.gradeEdit = h.id; lgRender(); };
  const c = $('lg-gcancel'); if (c) c.onclick = () => { lg.gradeEdit = null; lgRender(); };
  document.querySelectorAll('.lg-gedit').forEach(box => box.querySelectorAll('[data-g]').forEach(b => b.onclick = () => {
    box.querySelectorAll('[data-g]').forEach(x => x.setAttribute('aria-pressed', x === b)); box.querySelector('.lg-gmore').hidden = !(b.dataset.g && b.dataset.g !== 'good'); }));
  const sv = $('lg-gsave'); if (sv) sv.onclick = () => {
    const g = { ...(h.grade || {}) }; let any = false;
    document.querySelectorAll('.lg-gedit').forEach(box => { const st = box.dataset.st, v = (box.querySelector('[data-g][aria-pressed="true"]') || {}).dataset?.g || '';
      if (!v) { delete g[st]; return; } any = true;
      const f = k => (box.querySelector(`[data-f="${k}"]`) || {}).value || '';
      g[st] = { g: v, why: f('why').trim(), ...(v !== 'good' ? { tag: f('tag'), cost: f('cost') === '' ? '' : +f('cost') || 0 } : {}) }; });
    g.by = h.grade && h.grade.by && h.grade.by !== 'you' ? 'both' : 'you';
    if (any) h.grade = g; else delete h.grade;
    lgSaveHands(); lg.gradeEdit = null; lgRender();
  };
}

/* ---------- editor ---------- */
function lgOpenEditor(h) {
  lgDraft = h ? JSON.parse(JSON.stringify(h)) : {
    id: null, date: lgToday(), game: mode === 'cash' ? 'cash' : 'tour', sb: '', bb: '', ante: '', anteType: 'each', seats: 9, units: 'chips', where: '',
    hero: { pos: 'BTN', stack: '', cards: [] }, players: [], board: [null, null, null, null, null],
    streets: { pre: [], flop: [], turn: [], river: [] }, net: '', notes: ''
  };
  if (!h) { const last = lgHands.slice().sort((a, b) => b.t - a.t)[0]; if (last) Object.assign(lgDraft, { game: last.game, sb: last.sb, bb: last.bb, ante: last.ante, anteType: last.anteType || 'total', seats: last.seats || 9, units: last.units || 'chips', where: last.where }); }
  if (h && lgDraft.netIn == null) lgDraft.netIn = h.units === 'bb' && +h.bb > 0 && h.net !== '' ? String(+h.net / h.bb) : h.net;
  lgGo('edit', h ? h.id : null);
}
const lgActors = d => [{ id: 'hero', pos: d.hero.pos }, ...d.players.filter(p => p.pid).map(p => ({ id: p.pid, pos: p.pos }))];
function lgNextActor(d, st) {
  const order = st === 'pre' ? LG_POS : LG_POST, folded = new Set();
  for (const s of ['pre', 'flop', 'turn', 'river']) { for (const a of d.streets[s]) if (a.act === 'fold') folded.add(a.who); if (s === st) break; }
  const ai = lgReplay(d).allin, live = lgActors(d).filter(a => !folded.has(a.id) && !ai.has(a.id)).sort((a, b) => order.indexOf(a.pos) - order.indexOf(b.pos));
  if (!live.length) return 'hero';
  const acts = d.streets[st], last = acts[acts.length - 1];
  if (!last) return live[0].id;
  const i = live.findIndex(a => a.id === last.who); return live[(i + 1) % live.length].id;
}
function lgEditor(el) {
  const d = lgDraft, used = lgUsed(d);
  const posSel = (v, attr) => `<select ${attr}>${['', ...LG_POS].map(p => `<option value="${p}" ${p === v ? 'selected' : ''}>${p || 'Position'}</option>`).join('')}</select>`;
  const plOpts = v => `<option value="">Choose a player…</option>${lgPlayers.slice().sort((a, b) => a.name.localeCompare(b.name)).map(p => `<option value="${p.id}" ${p.id === v ? 'selected' : ''} ${p.id !== v && d.players.some(x => x.pid === p.id) ? 'disabled' : ''}>${esc(p.name)}${p.style && p.style !== 'Unknown' ? ' · ' + esc(p.style) : ''}</option>`).join('')}<option value="unk" ${v === 'unk' ? 'selected' : ''}>Unknown player (not saved)</option><option value="new" ${v === 'new' ? 'selected' : ''}>+ New player…</option>`;
  const actors = lgActors(d), r = lgReplay(d);
  el.innerHTML = `<form id="lg-form" class="lg-form" novalidate>
  <div class="panel">
    <div class="row" style="justify-content:space-between"><h2 class="ph">${d.id ? 'Edit hand' : 'Log a hand'}</h2><button type="button" class="linkbtn" id="lg-cancel">Cancel</button></div>
    <div class="lg-grid">
      <label class="field" for="lg-date"><span>Date</span><input type="date" id="lg-date" value="${d.date}"></label>
      <div class="field"><span>Game</span><div class="seg" role="group" aria-label="Game"><button type="button" data-game="cash" aria-pressed="${d.game === 'cash'}">Cash</button><button type="button" data-game="tour" aria-pressed="${d.game !== 'cash'}">Tournament</button></div></div>
      <div class="field"><span>Enter amounts in</span><div class="seg" role="group" aria-label="Enter amounts in"><button type="button" data-units="chips" aria-pressed="${d.units !== 'bb'}">${d.game === 'cash' ? 'Dollars' : 'Chips'}</button><button type="button" data-units="bb" aria-pressed="${d.units === 'bb'}">Big blinds</button></div></div>
      <label class="field" for="lg-sb"><span>Small blind</span><input type="text" inputmode="decimal" id="lg-sb" value="${d.sb}" placeholder="50"></label>
      <label class="field" for="lg-bb"><span>Big blind</span><input type="text" inputmode="decimal" id="lg-bb" value="${d.bb}" placeholder="100"></label>
      <label class="field" for="lg-ante"><span>Ante (optional)</span><input type="text" inputmode="decimal" id="lg-ante" value="${d.ante}" placeholder="0"></label>
      <label class="field" for="lg-antet"><span>Ante is</span><select id="lg-antet">${[['each', 'Paid by every player'], ['bb', 'Big-blind ante'], ['total', 'Total for the table']].map(([v, t]) => `<option value="${v}" ${(d.anteType || 'total') === v ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
      <label class="field" for="lg-seats"><span>Players at the table</span><input type="text" inputmode="numeric" id="lg-seats" value="${d.seats || 9}"></label>
      <label class="field" for="lg-where"><span>Where</span><input type="text" id="lg-where" value="${esc(d.where)}" placeholder="Thursday league"></label>
    </div>
  </div>
  <div class="panel">
    <h2 class="ph">You</h2>
    <div class="lg-grid">
      <label class="field" for="lg-hpos"><span>Position</span>${posSel(d.hero.pos, 'id="lg-hpos"')}</label>
      <label class="field" for="lg-hstack"><span>Stack at the start (${d.units === 'bb' ? 'BB' : d.game === 'cash' ? '$' : 'chips'})</span><input type="text" inputmode="decimal" id="lg-hstack" value="${d.hero.stack}"></label>
      <div class="field"><span>Your cards</span><div class="cards">${lgSlot(d.hero.cards[0] ?? null, 'h0')}${lgSlot(d.hero.cards[1] ?? null, 'h1')}</div></div>
    </div>
  </div>
  <div class="panel">
    <h2 class="ph">Players in the hand</h2>
    <p class="small muted">Add the players who put money in. Folds before the flop don't need to be added. Don't know them? Choose <b>Unknown player</b>. Stacks let the log cap all-ins and work out side pots.</p>
    <div class="lg-players">${d.players.map((p, i) => `<div class="lg-prow" data-i="${i}">
      <label class="field" for="lg-p${i}"><span>Player</span><select id="lg-p${i}" data-f="pid">${plOpts(String(p.pid).startsWith('new:') ? 'new' : lgIsUnk(p.pid) ? 'unk' : p.pid)}</select></label>
      ${String(p.pid).startsWith('new:') ? `<label class="field" for="lg-pn${i}"><span>Name</span><input type="text" id="lg-pn${i}" data-f="newName" value="${esc(p.newName || '')}" placeholder="Bill"></label>
        <label class="field" for="lg-ps${i}"><span>Style</span><select id="lg-ps${i}" data-f="newStyle">${LG_STYLES.map(s => `<option ${s === p.newStyle ? 'selected' : ''}>${s}</option>`).join('')}</select></label>` : ''}
      <label class="field" for="lg-pp${i}"><span>Position</span>${posSel(p.pos, `id="lg-pp${i}" data-f="pos"`)}</label>
      <label class="field" for="lg-pk${i}"><span>Stack (${d.units === 'bb' ? 'BB' : d.game === 'cash' ? '$' : 'chips'})</span><input type="text" inputmode="decimal" id="lg-pk${i}" data-f="stack" value="${p.stack || ''}" placeholder="optional"></label>
      <div class="field"><span>Cards shown</span><div class="cards">${lgSlot((p.cards || [])[0] ?? null, `p${i}-0`)}${lgSlot((p.cards || [])[1] ?? null, `p${i}-1`)}</div></div>
      <button type="button" class="linkbtn lg-x" data-rmp="${i}" aria-label="Remove this player">Remove</button>
    </div>`).join('')}</div>
    <div class="row"><button type="button" class="act ghost" id="lg-addp">+ Add player</button></div>
  </div>
  <div class="panel">
    <h2 class="ph">Action</h2>
    <p class="small muted">Blinds and antes are posted for you. Amounts are in <b>${d.units === 'bb' ? 'BB' : d.game === 'cash' ? '$' : 'chips'}</b>; for a bet or raise, enter the total for that street (a raise to ${d.units === 'bb' ? '3 BB is 3' : '300 is 300'}). Calls and all-ins work themselves out from the stacks.</p>
    ${LG_STREETS.map(([st, label, n], si) => {
      const s = r.streets[st], bIdx = [[], [0, 1, 2], [3], [4]][si];
      return `<div class="lg-street"><h3>${label} <span class="muted">· pot <span data-pot="${st}">${lgShow(s.startPot, d) || 0}</span></span></h3>
      ${bIdx.length ? `<div class="cards">${bIdx.map(k => lgSlot(d.board[k], 'b' + k)).join('')}</div>` : ''}
      <div class="lg-acts-edit">${d.streets[st].map((a, ai) => { const row = s.rows[ai] || {};
        return `<div class="lg-arow" data-st="${st}" data-ai="${ai}">
          <select data-a="who" aria-label="Who acted">${actors.map(x => `<option value="${x.id}" ${x.id === a.who ? 'selected' : ''}>${esc(lgName(d, x.id))}${x.pos && !lgIsUnk(x.id) ? ' (' + x.pos + ')' : ''}</option>`).join('')}</select>
          <select data-a="act" aria-label="Action">${LG_ACTS.map(([v, t]) => `<option value="${v}" ${v === a.act ? 'selected' : ''}>${t}</option>`).join('')}</select>
          ${['bet', 'raise'].includes(a.act) || (a.act === 'allin' && !(lgU(d, lgStackOf(d, a.who)) > 0)) ? `<input type="text" inputmode="decimal" data-a="to" value="${a.to ?? ''}" aria-label="Amount" placeholder="${a.act === 'allin' ? 'All-in total' : 'Amount'}">` : `<span class="small muted lg-auto">${a.act === 'call' || a.act === 'allin' ? lgShow(row.add || 0, d) + (row.allin && a.act === 'call' ? ' (all in)' : '') : ''}</span>`}
          <span class="lg-size">${lgSizeTxt(row, d)}</span>
          <button type="button" class="linkbtn lg-x" data-rma="${st}|${ai}" aria-label="Remove this action">✕</button>
        </div>`; }).join('')}</div>
      <button type="button" class="linkbtn" data-adda="${st}">+ Add ${label.toLowerCase()} action</button>
      </div>`;
    }).join('')}
    <p class="small"><b id="lg-endpot">Pot at the end: ${lgShow(r.pot, d) || 0}</b> · you put in <span id="lg-putin">${lgShow(r.put.hero || 0, d) || 0}</span></p>
  </div>
  <div class="panel">
    <h2 class="ph">Result</h2>
    <div id="lg-autores">${lgAutoRes(d, r)}</div>
    <div class="lg-grid" id="lg-manual" ${r.net.hero != null ? 'hidden' : ''}>
      <label class="field" for="lg-net"><span>You won or lost (${d.units === 'bb' ? 'BB' : d.game === 'cash' ? '$' : 'chips'}, use − for a loss)</span><input type="text" inputmode="decimal" id="lg-net" value="${d.netIn ?? ''}"></label>
      <div class="field"><span>Fill in</span><div class="row"><button type="button" class="act ghost" id="lg-won">Won the pot</button><button type="button" class="act ghost" id="lg-lost">Lost</button></div></div>
    </div>
    <label class="field" for="lg-notes"><span>Notes</span><textarea id="lg-notes" rows="3" placeholder="What you were thinking, reads, what you'd do differently">${esc(d.notes)}</textarea></label>
    <div id="lg-review-ed">${lgReviewHTML(d, r)}</div>
    <p class="small bad" id="lg-err" role="alert"></p>
    <div class="row"><button type="submit" class="act">Save hand</button><button type="button" class="act ghost" id="lg-cancel2">Cancel</button></div>
  </div></form>`;
  lgWireEditor();
}
function lgCollect() {
  const d = lgDraft, v = id => $(id).value.trim();
  Object.assign(d, { date: v('lg-date') || lgToday(), sb: v('lg-sb'), bb: v('lg-bb'), ante: v('lg-ante'), anteType: $('lg-antet').value, seats: v('lg-seats'), where: v('lg-where'), netIn: v('lg-net'), notes: $('lg-notes').value });
  d.hero.pos = $('lg-hpos').value; d.hero.stack = v('lg-hstack');
  document.querySelectorAll('.lg-arow').forEach(row => { const a = d.streets[row.dataset.st][+row.dataset.ai];
    row.querySelectorAll('[data-a]').forEach(f => { a[f.dataset.a] = f.dataset.a === 'to' ? f.value.replace(/[^0-9.]/g, '') : f.value; if (f.dataset.a === 'act' && f.value === 'allin' && lgU(d, lgStackOf(d, a.who)) > 0) a.to = ''; }); });
  document.querySelectorAll('.lg-prow').forEach(row => { const p = d.players[+row.dataset.i];
    row.querySelectorAll('[data-f]').forEach(f => {
      if (f.dataset.f !== 'pid') { p[f.dataset.f] = f.value; return; }
      const old = p.pid, nv = f.value === 'new' ? (String(old).startsWith('new:') ? old : 'new:' + newId()) : f.value === 'unk' ? (lgIsUnk(old) ? old : 'unk:' + newId()) : f.value;
      if (nv !== old) for (const s in d.streets) d.streets[s].forEach(a => { if (a.who === old) a.who = nv; });
      p.pid = nv;
    }); });
}
const lgRedraw = () => { const y = window.scrollY; lgRender(); window.scrollTo(0, y); };
/* update pots, sizes and call amounts in place while typing, so the field being typed in isn't replaced */
function lgCalc() {
  const d = lgDraft, r = lgReplay(d);
  for (const [st] of LG_STREETS) {
    const s = r.streets[st], h = document.querySelector(`[data-pot="${st}"]`); if (h) h.textContent = lgShow(s.startPot, d) || 0;
    document.querySelectorAll(`.lg-arow[data-st="${st}"]`).forEach(row => { const ai = +row.dataset.ai, a = d.streets[st][ai], x = s.rows.find(q => q === s.rows[ai]) || {};
      const sz = row.querySelector('.lg-size'); if (sz) sz.textContent = lgSizeTxt(x, d);
      const au = row.querySelector('.lg-auto'); if (au) au.textContent = a && (a.act === 'call' || a.act === 'allin') ? lgShow(x.add || 0, d) + (x.allin && a.act === 'call' ? ' (all in)' : '') : ''; });
  }
  $('lg-endpot').textContent = `Pot at the end: ${lgShow(r.pot, d) || 0}`; $('lg-putin').textContent = lgShow(r.put.hero || 0, d) || 0;
  $('lg-autores').innerHTML = lgAutoRes(d, r); $('lg-manual').hidden = r.net.hero != null;
}
/* the result box: worked out from stacks, pots and the cards shown, or a note on what's missing */
function lgAutoRes(d, r) {
  if (!(+d.bb > 0)) return '<p class="small muted">Enter the blinds to work out the pot.</p>';
  if (r.net.hero != null) {
    const n = r.net.hero, bust = d.game !== 'cash' && r.left.hero === 0 && n < 0;
    return `<p class="lg-res ${n >= 0 ? 'good' : 'bad'}"><b>${n >= 0 ? 'You won ' : 'You lost '}${lgBoth(Math.abs(n), d)}</b>${bust ? ' · eliminated' : ''}</p>
      ${r.pots.length > 1 || (r.pots[0] && r.pots[0].winners && r.pots[0].elig.length > 1) ? `<ul class="small lg-pots">${r.pots.map((p, i) => `<li>${r.pots.length > 1 ? (i ? `Side pot ${r.pots.length > 2 ? i : ''}` : 'Main pot') : 'Pot'} ${lgBoth(p.amt, d)}: ${p.winners ? p.winners.map(w => esc(lgName(d, w))).join(' and ') + (p.winners.length > 1 ? ' split' : ' won') + (p.hand ? ` with ${p.hand.toLowerCase()}` : '') : 'not decided'}</li>`).join('')}</ul>` : ''}
      ${r.refunds.filter(x => x.amt > 0.001 && r.actors.length).map(x => `<p class="small muted">${esc(lgName(d, x.id))} got ${lgShow(x.amt, d)} back that nobody could call.</p>`).join('')}
      <p class="small muted">Worked out from the stacks and cards. Change them above to change the result.</p>`;
  }
  const inHand = r.actors.filter(a => !r.folded.has(a.id)), miss = [];
  if ((d.board || []).filter(c => c != null).length < 5) miss.push('the full board');
  const noCards = inHand.filter(a => (a.cards || []).filter(c => c != null).length < 2).map(a => lgName(d, a.id));
  if (noCards.length) miss.push(`the cards of ${noCards.join(', ')}`);
  return `<p class="small muted">To work out the result automatically, add ${miss.join(' and ')}. Or enter it yourself:</p>`;
}
const lgStackOf = (d, who) => who === 'hero' ? d.hero.stack : ((d.players.find(p => p.pid === who) || {}).stack);
function lgWireEditor() {
  const d = lgDraft, form = $('lg-form');
  ['lg-cancel', 'lg-cancel2'].forEach(id => $(id).onclick = () => lgGo(d.id ? 'hand' : 'list', d.id));
  form.querySelectorAll('[data-game]').forEach(b => b.onclick = () => { lgCollect(); d.game = b.dataset.game; lgRedraw(); });
  /* structural changes redraw; typing in amounts updates sizes on change */
  form.addEventListener('change', e => { if (e.target.matches('select')) { lgCollect(); lgRedraw(); } });
  let lgRevT = 0;
  form.addEventListener('input', e => { if (e.target.matches('input[inputmode="decimal"],input[inputmode="numeric"]')) { lgCollect(); lgCalc();
    clearTimeout(lgRevT); lgRevT = setTimeout(() => { const el = $('lg-review-ed'); if (el && lgDraft) el.innerHTML = lgReviewHTML(lgDraft, lgReplay(lgDraft)); }, 400); } });
  $('lg-addp').onclick = () => { lgCollect(); const taken = new Set([d.hero.pos, ...d.players.map(p => p.pos)]);
    d.players.push({ pid: '', pos: LG_POS.find(p => !taken.has(p)) || '', stack: '', cards: [] }); lgRedraw(); };
  form.querySelectorAll('[data-rmp]').forEach(b => b.onclick = () => { lgCollect(); const p = d.players.splice(+b.dataset.rmp, 1)[0];
    for (const s in d.streets) d.streets[s] = d.streets[s].filter(a => a.who !== p.pid); lgRedraw(); });
  form.querySelectorAll('[data-adda]').forEach(b => b.onclick = () => { lgCollect(); const st = b.dataset.adda, r = lgReplay(d).streets[st];
    const who = lgNextActor(d, st), inS = r.rows.filter(x => x.who === who).reduce((a, x) => a + x.add, 0) + (st === 'pre' ? (lgPosOf(d, who) === 'BB' ? +d.bb || 0 : lgPosOf(d, who) === 'SB' ? +d.sb || 0 : 0) : 0);
    if (!who) return;
    d.streets[st].push({ who, act: r.bet > inS ? 'call' : 'check', to: '' }); lgRedraw(); });
  form.querySelectorAll('[data-rma]').forEach(b => b.onclick = () => { lgCollect(); const [st, i] = b.dataset.rma.split('|'); d.streets[st].splice(+i, 1); lgRedraw(); });
  form.querySelectorAll('[data-slot]').forEach(b => b.onclick = () => { lgCollect(); const k = b.dataset.slot;
    lgPick(lgUsed(d), c => {
      if (k[0] === 'h') { const i = +k[1]; d.hero.cards[i] = c; d.hero.cards = d.hero.cards.slice(0, 2); if (c == null) d.hero.cards = d.hero.cards.filter(x => x != null); }
      else if (k[0] === 'b') d.board[+k.slice(1)] = c;
      else { const [pi, ci] = k.slice(1).split('-').map(Number); const p = d.players[pi]; p.cards = p.cards || []; p.cards[ci] = c; }
      const y = window.scrollY; lgRender(); window.scrollTo(0, y);
    }); });
  const inU = x => String(Math.round((d.units === 'bb' && +d.bb > 0 ? x / d.bb : x) * 100) / 100);
  $('lg-won').onclick = () => { lgCollect(); const r = lgReplay(d); d.netIn = inU(r.pot - (r.put.hero || 0)); $('lg-net').value = d.netIn; };
  $('lg-lost').onclick = () => { lgCollect(); const r = lgReplay(d); d.netIn = inU(-(r.put.hero || 0)); $('lg-net').value = d.netIn; };
  /* switch entry units: convert what's typed so the chips stay the same */
  form.querySelectorAll('[data-units]').forEach(b => b.onclick = () => { lgCollect(); const to = b.dataset.units, bb = +d.bb || 0;
    if (to === (d.units || 'chips')) return; if (!(bb > 0)) { $('lg-err').textContent = 'Enter the big blind first, so amounts can be converted.'; return; }
    const f = to === 'bb' ? x => x / bb : x => x * bb, cv = x => x === '' || x == null || isNaN(+x) ? x : String(Math.round(f(+x) * 100) / 100);
    d.hero.stack = cv(d.hero.stack); d.players.forEach(p => p.stack = cv(p.stack)); for (const st in d.streets) d.streets[st].forEach(a => a.to = cv(a.to)); d.netIn = cv(d.netIn);
    d.units = to; lgRedraw(); });
  form.addEventListener('change', e => { if (e.target.id === 'lg-antet') { lgCollect(); lgRedraw(); } });
  form.onsubmit = e => {
    e.preventDefault(); lgCollect();
    const err = m => { $('lg-err').textContent = m; };
    if (!(+d.bb > 0)) return err('Enter the big blind so pot sizes can be worked out.');
    for (const p of d.players) {
      if (lgIsUnk(p.pid)) continue;
      if (String(p.pid).startsWith('new:') && !(p.newName || '').trim()) return err('Give the new player a name, or remove that row.');
      if (!p.pid) return err('Choose a player for each row, or remove the empty row.');
    }
    /* create new players, then point their actions at the new ids */
    for (const p of d.players) if (String(p.pid).startsWith('new:')) {
      const name = p.newName.trim(), ex = lgPlayers.find(x => x.name.toLowerCase() === name.toLowerCase());
      const id = ex ? ex.id : newId();
      if (!ex) lgPlayers.push({ id, name, style: p.newStyle || 'Unknown', notes: [], t: Date.now() });
      for (const s in d.streets) d.streets[s].forEach(a => { if (a.who === p.pid) a.who = id; });
      p.pid = id; delete p.newName; delete p.newStyle;
    }
    lgSavePlayers();
    d.hero.cards = d.hero.cards.filter(c => c != null);
    for (const s in d.streets) d.streets[s] = d.streets[s].filter(a => a.who && a.act);
    { const r = lgReplay(d); d.net = r.net.hero != null ? String(Math.round(r.net.hero * 100) / 100) : d.netIn === '' || d.netIn == null ? '' : String(lgU(d, d.netIn)); }
    if (!d.id) { d.id = newId(); d.t = Date.now(); lgHands.push(d); } else { const i = lgHands.findIndex(x => x.id === d.id); lgHands[i] = d; }
    lgSaveHands(); lgDraft = null; lgGo('hand', d.id);
  };
}

/* ---------- players ---------- */
function lgStats(pid) { const hs = lgHands.filter(h => h.players.some(p => p.pid === pid)); return { hs, n: hs.length }; }
function lgPlayersList(el) {
  const list = lgPlayers.slice().sort((a, b) => a.name.localeCompare(b.name));
  el.innerHTML = `<div class="panel">
    <div class="row" style="justify-content:space-between"><h2 class="ph">Players</h2><button type="button" class="act ghost" id="lg-addpl">+ Add player</button></div>
    <form id="lg-plnew" class="lg-grid" hidden>
      <label class="field" for="lg-nn"><span>Name</span><input type="text" id="lg-nn" placeholder="Bill"></label>
      <label class="field" for="lg-ns"><span>Style</span><select id="lg-ns">${LG_STYLES.map(s => `<option>${s}</option>`).join('')}</select></label>
      <div class="field"><span>&nbsp;</span><button type="submit" class="act">Save player</button></div>
    </form>
    ${list.length ? `<div class="rp-list" style="max-height:none">${list.map(p => { const s = lgStats(p.id), last = (p.notes || []).slice(-1)[0];
      return `<button type="button" class="rp-item" data-player="${p.id}"><span class="lg-av">${esc(p.name.trim()[0] || '?').toUpperCase()}</span>
        <span><b>${esc(p.name)}</b><small>${esc(p.style || 'Unknown')}${typeof vlPredict === 'function' ? ` · predicted ${esc(VS[vlPredict(p.id).key].name)}` : ''} · ${s.n} hand${s.n === 1 ? '' : 's'} · ${(p.notes || []).length} note${(p.notes || []).length === 1 ? '' : 's'}${last ? ' · “' + esc(last.text.slice(0, 50)) + (last.text.length > 50 ? '…' : '') + '”' : ''}</small></span></button>`; }).join('')}</div>`
      : '<p class="small muted">No players yet. Add the people you play with, or add them while logging a hand.</p>'}
  </div>`;
  $('lg-addpl').onclick = () => { $('lg-plnew').hidden = false; $('lg-nn').focus(); };
  $('lg-plnew').onsubmit = e => { e.preventDefault(); const name = $('lg-nn').value.trim(); if (!name) return;
    lgPlayers.push({ id: newId(), name, style: $('lg-ns').value, notes: [], t: Date.now() }); lgSavePlayers(); lgRender(); };
}
function lgPlayerPage(el) {
  const p = lgPlayer(lg.id); if (!p) return lgGo('list');
  const { hs } = lgStats(p.id), sorted = hs.slice().sort((a, b) => (b.date + b.t) > (a.date + a.t) ? 1 : -1);
  const notes = (p.notes || []).slice().reverse();
  el.innerHTML = `<div class="panel">
    <div class="row"><button type="button" class="linkbtn" id="lg-pback">← All players</button></div>
    <div class="lg-grid">
      <label class="field" for="lg-pname"><span>Name</span><input type="text" id="lg-pname" value="${esc(p.name)}"></label>
      <label class="field" for="lg-pstyle"><span>Your label</span><select id="lg-pstyle">${LG_STYLES.map(s => `<option ${s === p.style ? 'selected' : ''}>${s}</option>`).join('')}</select></label>
    </div>
    ${typeof vlPredict === 'function' ? (() => { const pr = vlPredict(p.id); return `<div class="lg-pred"><span class="small muted">Predicted style from your logged hands</span>
      <button type="button" class="vl-predbtn" id="lg-pred" aria-expanded="false"><b>${VS[pr.key].name}</b> <span class="muted">· ${pr.conf === 'none' ? 'no hands yet' : pr.conf + ' confidence'} · tap for why</span></button>
      <div id="lg-predwhy" hidden>${vlReasonHTML(p.id)}</div></div>`; })() : ''}
    <h3>Notes</h3>
    <form id="lg-noteform" class="lg-noteform"><label class="field" for="lg-note"><span>Add a note</span><textarea id="lg-note" rows="2" placeholder="Opens wide on the button, folds to 3-bets"></textarea></label>
      <div class="row"><button type="submit" class="act">Add note</button></div></form>
    ${notes.length ? `<ul class="lg-notes">${notes.map(n => `<li><span class="small muted">${lgDate(n.d)}</span><p>${esc(n.text).replace(/\n/g, '<br>')}</p><button type="button" class="linkbtn lg-x" data-rmn="${n.id}">Delete</button></li>`).join('')}</ul>` : '<p class="small muted">No notes yet.</p>'}
    <h3>Hands with ${esc(p.name)}</h3>
    ${sorted.length ? `<div class="rp-list" style="max-height:none">${sorted.map(lgHandRow).join('')}</div>` : '<p class="small muted">No logged hands with this player yet.</p>'}
    <div class="row"><button type="button" class="act ghost" id="lg-pdel">${lg.confirm === p.id ? 'Tap again to delete this player' : 'Delete player'}</button></div>
  </div>`;
  $('lg-pback').onclick = () => lgGo('list');
  const pb = $('lg-pred'); if (pb) pb.onclick = () => { const w = $('lg-predwhy'); w.hidden = !w.hidden; pb.setAttribute('aria-expanded', !w.hidden); };
  $('lg-pname').onchange = () => { const v = $('lg-pname').value.trim(); if (v) { p.name = v; lgSavePlayers(); } };
  $('lg-pstyle').onchange = () => { p.style = $('lg-pstyle').value; lgSavePlayers(); };
  $('lg-noteform').onsubmit = e => { e.preventDefault(); const t = $('lg-note').value.trim(); if (!t) return;
    (p.notes = p.notes || []).push({ id: newId(), d: lgToday(), text: t }); lgSavePlayers(); lgRender(); };
  el.querySelectorAll('[data-rmn]').forEach(b => b.onclick = () => { p.notes = p.notes.filter(n => n.id !== b.dataset.rmn); lgSavePlayers(); lgRender(); });
  $('lg-pdel').onclick = () => {
    if (lg.confirm !== p.id) { lg.confirm = p.id; lgRender(); return; }
    lgPlayers = lgPlayers.filter(x => x.id !== p.id); lgSavePlayers(); lgGo('list');
  };
}
function lgInit() { lgRender(); }

/* ---------- review this hand: sizes, the price at each decision, equity against cards shown, all-ins ---------- */
function lgEq(hands, board, mc = 4000) {
  const deck = deckWithout([...hands.flat(), ...board]), need = 5 - board.length, sh = hands.map(() => 0); let n = 0;
  const run = b => { const sc = hands.map(x => evalHand(x.concat(b))), m = Math.max(...sc), w = sc.filter(v => v === m).length; sc.forEach((v, i) => { if (v === m) sh[i] += 1 / w; }); n++; };
  if (need <= 0) run(board);
  else if (need === 1) for (const c of deck) run(board.concat(c));
  else if (need === 2) { for (let i = 0; i < deck.length; i++) for (let j = i + 1; j < deck.length; j++) run(board.concat(deck[i], deck[j])); }
  else for (let t = 0; t < mc; t++) { const d = deck.slice(); for (let k = 0; k < need; k++) { const j = k + Math.floor(Math.random() * (d.length - k)); [d[k], d[j]] = [d[j], d[k]]; } run(board.concat(d.slice(0, need))); }
  return sh.map(x => x / Math.max(1, n));
}
const lgPct = x => `${Math.round(x * 100)}%`;
function lgReviewHTML(h, r) {
  if (!(+h.bb > 0)) return '';
  const items = [], add = (tone, title, text) => items.push({ tone, title, text }), bb = +h.bb, tour = h.game !== 'cash';
  const cardsOf = id => { const a = r.actors.find(x => x.id === id); return a ? (a.cards || []).filter(c => c != null) : []; };
  const heroCards = cardsOf('hero'), stackHero = lgU(h, h.hero.stack);
  const ipVs = (a, b) => LG_POST.indexOf(lgPosOf(h, a)) > LG_POST.indexOf(lgPosOf(h, b));
  /* stacks and stack-to-pot ratio */
  if (stackHero > 0) {
    const others = r.actors.filter(a => a.id !== 'hero' && a.stack > 0).map(a => a.stack), eff = others.length ? Math.min(stackHero, Math.max(...others)) : stackHero;
    const fl = r.streets.flop, sawFlop = fl.rows.length || (h.board || []).slice(0, 3).every(c => c != null);
    const heroLeftFlop = stackHero - ((r.streets.pre.rows.filter(x => x.who === 'hero').reduce((a, x) => a + x.add, 0)) + (h.hero.pos === 'SB' ? +h.sb : h.hero.pos === 'BB' ? bb : 0) + (lgAnte(h).type === 'each' ? lgAnte(h).a : 0));
    add('', 'Stacks', `You started with ${lgBoth(stackHero, h)}; effective stack ${lgBB(eff, h)}.${sawFlop && !r.folded.has('hero') && fl.startPot > 0 ? ` On the flop the pot was ${lgBB(fl.startPot, h)} with ${lgBB(Math.max(0, heroLeftFlop), h)} behind: a stack-to-pot ratio of <b>${fmtBB(Math.max(0, heroLeftFlop) / fl.startPot)}</b>${Math.max(0, heroLeftFlop) / fl.startPot < 3 ? ', low enough that a strong one-pair hand is usually committed' : ''}.` : ''}`);
  }
  LG_STREETS.forEach(([st, label], si) => {
    const rows = r.streets[st].rows, board = (h.board || []).slice(0, [0, 3, 4, 5][si]).filter(c => c != null);
    let raises = 0, lastTo = st === 'pre' ? bb : 0, raiser = null, callers = 0, limpers = 0, heroAgg = null;
    rows.forEach(x => {
      const aggr = (x.act === 'bet' || x.act === 'raise' || x.act === 'allin') && x.to > x.facing;
      if (x.who !== 'hero') {
        if (heroAgg && x.act === 'call' && x.need > 0) heroAgg.calls.push(`${esc(lgName(h, x.who))} called ${lgShow(x.need, h)} into ${lgShow(x.potBefore, h)}: they needed only ${lgPct(x.need / (x.potBefore + x.need))} equity`);
        if (aggr) { raises++; lastTo = x.to; raiser = x.who; callers = 0; heroAgg = null; }
        else if (x.act === 'call') { if (st === 'pre' && raises === 0) limpers++; else callers++; }
        return;
      }
      /* the hero acts */
      if (x.need > 0 && (x.act === 'call' || x.act === 'fold' || (aggr && x.allin))) {
        const win = Math.min(x.potBefore, x.winnable), price = x.need / (win + x.need), opp = x.liveBefore.filter(id => id !== 'hero'), oppCards = opp.map(cardsOf);
        let txt = `You faced ${lgShow(x.need, h)} to win ${lgShow(win, h)}${win < x.potBefore - 1e-6 ? ' (the most you could win with your stack)' : ''}: you needed <b>${lgPct(price)}</b> equity to ${x.act === 'fold' ? 'call' : 'break even'}.`, tone = '';
        const boardReady = si === 0 || board.length === [0, 3, 4, 5][si];
        let actual = null;
        if (heroCards.length === 2 && oppCards.every(c => c.length === 2) && boardReady) actual = lgEq([heroCards, ...oppCards], board)[0];
        if (heroCards.length === 2 && boardReady && typeof vlBlockHTML === 'function') { try { txt += vlBlockHTML(h, r, st, rows.indexOf(x), price, actual); } catch (e) { console.warn(e); } }
        if (tour && x.act !== 'fold' && x.allin) txt += ' In a tournament, calling for your whole stack needs more than chip math: close calls are folds when busting costs you the tournament.';
        add(tone, `${label}: ${x.act === 'fold' ? 'you folded' : x.act === 'call' ? 'you called' : 'you went all in'}`, txt);
      }
      if (aggr) {
        let txt = '', tone = '';
        if (st === 'pre' && raises === 0) {
          const lo = tour ? 2 : 2.5, hi = tour ? 2.5 : 3, extra = limpers, sz = x.to / bb;
          txt = `You opened to ${lgBB(x.to, h)}${extra ? ` over ${extra} limper${extra > 1 ? 's' : ''}` : ''}. A usual size is ${lo + extra}–${hi + extra} BB${extra ? ' (one more big blind for each limper)' : ''}.`;
          if (sz < lo + extra - .3) { tone = 'warn'; txt += ' Yours was small, which invites callers.'; } else if (sz > hi + extra + 1.5) { tone = 'warn'; txt += ' Yours was big: you risk more to win the same blinds.'; } else tone = 'good';
        } else if (st === 'pre' && raises === 1) {
          const oop = ['SB', 'BB'].includes(h.hero.pos) || !ipVs('hero', raiser), mult = (oop ? 4 : 3) + callers + limpers, target = lastTo * mult;
          txt = `You 3-bet to ${lgBB(x.to, h)}, <b>${fmtBB(x.to / lastTo)}x</b> the raise. ${oop ? 'Out of position' : 'In position'}${callers + limpers ? ` with ${callers + limpers} more player${callers + limpers > 1 ? 's' : ''} in the pot` : ''}, a usual size is about ${mult}x the raise (${oop ? 4 : 3}x, plus 1x for each other player in the pot): <b>${lgBB(target, h)}</b>.`;
          if (x.to < target * .75) { tone = 'bad'; txt += ' A small 3-bet gives everyone a cheap price to call, so you end up in a big multiway pot out of position instead of winning it now or playing one opponent.'; } else tone = 'good';
        } else if (st === 'pre') { txt = `You ${raises === 2 ? '4' : '5'}-bet to ${lgBB(x.to, h)} (${fmtBB(x.to / lastTo)}x).`; }
        else txt = `You ${x.facing > 0 ? 'raised' : 'bet'} ${lgShow(x.to, h)}${x.pct != null ? `, ${lgPct(x.pct)} of the pot` : x.x ? `, ${fmtBB(x.x)}x their bet` : ''}${x.allin ? ' (all in)' : ''}.${x.pct != null ? ` That offers a caller ${lgPct(x.add / (x.potBefore + 2 * x.add))} pot odds.` : ''}`;
        heroAgg = { tone, title: `${label}: you ${st === 'pre' ? (raises === 0 ? 'opened' : `made it ${lgBB(x.to, h)}`) : x.facing > 0 ? 'raised' : 'bet'}`, txt, calls: [] };
        items.push(heroAgg); raises++; lastTo = x.to; raiser = 'hero'; callers = 0;
      }
    });
  });
  for (const it of items) if (it.calls) { if (it.calls.length) it.text = it.txt + ` ${it.calls.join('; ')}.`; else it.text = it.txt; }
  /* the all-in: everyone's equity when the money went in */
  const inHand = r.actors.filter(a => !r.folded.has(a.id));
  if (r.closedAt != null && inHand.length >= 2 && inHand.every(a => cardsOf(a.id).length === 2)) {
    const n = [0, 3, 4, 5][r.closedAt], board = (h.board || []).slice(0, n).filter(c => c != null);
    if (board.length === n) {
      const eq = lgEq(inHand.map(a => cardsOf(a.id)), board);
      add('', `All in on the ${LG_STREETS[r.closedAt][1].toLowerCase()}`, `When the money went in: ${inHand.map((a, i) => `${esc(lgName(h, a.id))} <b>${lgPct(eq[i])}</b>`).join(', ')}${inHand.length > 2 ? ' (share of the pot, ties split)' : ''}.`);
    }
  }
  if (r.net.hero != null) {
    const n = r.net.hero, bust = tour && r.left.hero === 0 && n < 0;
    add(n >= 0 ? 'good' : 'bad', 'Result', `You ${n >= 0 ? 'won' : 'lost'} ${lgBoth(Math.abs(n), h)}${bust ? ' and were eliminated' : ''}.${r.pots.length > 1 ? ` ${r.pots.map((p, i) => `${i ? 'Side pot' : 'Main pot'} ${lgShow(p.amt, h)}: ${p.winners ? p.winners.map(w => esc(lgName(h, w))).join(' and ') : '?'}`).join('; ')}.` : ''}`);
  }
  if (!items.length) return `<div class="lg-review"><h3>Review this hand</h3><p class="small muted">Add your cards and the action to see a review.</p></div>`;
  return `<div class="lg-review"><h3>Review this hand</h3><ol>${items.map(i => `<li class="lg-rv ${i.tone || ''}"><b>${i.title}</b> <div class="lg-rvt">${i.text}</div></li>`).join('')}</ol>
    <p class="small muted">Ranges are models of each player type, built from the action, not facts. Sizes are guidelines, not rules.</p></div>`;
}
