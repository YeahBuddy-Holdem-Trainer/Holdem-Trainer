/* ---------- live table: log a real game as it happens ----------
   A 9-seat table: add, move and remove players, mark your seat, then log each hand by tapping each
   player's action in turn (fold, check, call, bet, raise with ½ pot / pot / all-in presets and a slider).
   It asks for the board between streets, works out pots, side pots and the result, saves the hand to the
   Hand log (with its review), updates the stacks and moves the button. Access: admins, or everyone when an
   admin switches it on (APPCFG.liveAll). Table state: localStorage holdem-live-v1, synced to the account. */
const LV_KEY = 'holdem-live-v1';
const LV_NAMES = { 6: ['UTG', 'UTG+1', 'UTG+2', 'LJ', 'HJ', 'CO'], 5: ['UTG', 'UTG+1', 'LJ', 'HJ', 'CO'], 4: ['UTG', 'LJ', 'HJ', 'CO'], 3: ['UTG', 'HJ', 'CO'], 2: ['UTG', 'CO'], 1: ['UTG'], 0: [] };
const LV_DEF = { game: 'tour', sb: 50, bb: 100, ante: 0, anteType: 'none', chip: 1, show: 'chips', where: '', seats: Array(9).fill(null), btn: 0, h: null, hist: [], last: null };
let lv = (() => { try { return { ...LV_DEF, ...JSON.parse(localStorage.getItem(LV_KEY)) }; } catch (e) { return { ...LV_DEF }; } })();
if (!Array.isArray(lv.seats) || lv.seats.length !== 9) lv.seats = Array(9).fill(null);
const lvSave = () => { try { localStorage.setItem(LV_KEY, JSON.stringify(lv)); } catch (e) {} };
const lvCan = () => !!((typeof APPCFG !== 'undefined' && APPCFG.liveAll) || (window.cloud && cloud.user && cloud.admin));

/* ---------- amounts: stored in chips, shown as chips, dollars (cash) or big blinds ---------- */
const lvUnit = () => lv.show === 'bb' ? 'BB' : lv.show === 'money' && lv.game === 'cash' ? '$' : 'chips';
const lvBBnow = () => lv.h ? +lv.h.d.bb || lv.bb : lv.bb;   /* a hand keeps the blinds it was dealt with */
const lvToDisp = x => lv.show === 'bb' ? x / lvBBnow() : lv.show === 'money' && lv.game === 'cash' ? x * lv.chip : x;
const lvFromDisp = x => lv.show === 'bb' ? x * lvBBnow() : lv.show === 'money' && lv.game === 'cash' ? x / lv.chip : x;
function lvFmt(x) {
  if (x == null || !isFinite(x)) return '–';
  const v = lvToDisp(x), n = Math.round(v * 100) / 100, s = n.toLocaleString(undefined, { maximumFractionDigits: lv.show === 'bb' ? 1 : 2 });
  return lv.show === 'bb' ? `${s} BB` : lvUnit() === '$' ? `$${s}` : s;
}

/* ---------- seats, positions and who is in the hand ---------- */
const lvHeroSeat = () => lv.seats.findIndex(s => s && s.pid === 'hero');
const lvName = s => !s ? '' : s.pid === 'hero' ? 'You' : String(s.pid).startsWith('unk:') ? 'Unknown' : ((lgPlayer(s.pid) || {}).name || 'Player');
const lvDealt = () => lv.seats.map((s, i) => s && !s.out && (s.stack == null || s.stack > 0) ? i : -1).filter(i => i >= 0);
/* dealt seats clockwise from the button */
function lvFromBtn() {
  const d = lvDealt(); if (!d.length) return [];
  let b = lv.btn; if (!d.includes(b)) b = d.find(i => i > b) ?? d[0];
  const k = d.indexOf(b); return [...d.slice(k), ...d.slice(0, k)];
}
function lvPositions(L) {
  const n = L.length, m = {};
  if (n === 2) { m[L[0]] = 'SB'; m[L[1]] = 'BB'; return m; }
  m[L[0]] = 'BTN'; m[L[1]] = 'SB'; m[L[2]] = 'BB';
  (LV_NAMES[n - 3] || LV_NAMES[6]).forEach((p, i) => { m[L[3 + i]] = p; });
  return m;
}
const lvId = s => s.pid;   /* the actor id in the hand-log format: 'hero', a player id or unk:… */

/* ---------- start a hand: a hand-log draft with every dealt player in it ---------- */
function lvStart() {
  if (typeof stTick === 'function' && lv.clk) stTick();
  const L = lvFromBtn(), hs = lvHeroSeat();
  if (hs < 0) return lvMsg('Sit yourself at the table first: tap an empty seat and choose "You".');
  if (L.length < 2) return lvMsg('Seat at least two players.');
  if (!L.includes(hs)) return lvMsg('You are sitting out. Tap your seat to sit back in.');
  lv.btn = L[0];
  const pos = lvPositions(L), seatOf = {};
  const d = { id: null, date: lgToday(), game: lv.game, sb: String(lv.sb), bb: String(lv.bb), ante: lv.anteType === 'none' ? '' : String(lv.ante),
    anteType: lv.anteType === 'none' ? 'total' : lv.anteType, seats: L.length, units: 'chips', where: lv.where || '',
    hero: { pos: pos[hs], stack: lv.seats[hs].stack == null ? '' : String(lv.seats[hs].stack), cards: [] }, players: [],
    board: [null, null, null, null, null], streets: { pre: [], flop: [], turn: [], river: [] }, net: '', notes: '', live: true };
  for (const i of L) { const s = lv.seats[i]; seatOf[lvId(s)] = i; if (s.pid !== 'hero') d.players.push({ pid: s.pid, pos: pos[i], stack: s.stack == null ? '' : String(s.stack), cards: [] }); }
  lv.h = { d, L, pos, seatOf, st: 'pre', stage: 'act', winners: null };
  lv.hist = []; lv.last = null; lvSave(); lvRender();
  /* ask for your cards first */
  setTimeout(() => lvPickCards('hero', 2), 50);
}

/* ---------- whose turn, and is the street or hand over ---------- */
function lvStreetState() {
  const H = lv.h, d = H.d, st = H.st, r = lgReplay(d, st), S = r.streets[st], ids = (st === 'pre' ? lvPreOrder(H.L) : lvPostOrder(H.L)).map(i => lvId(lv.seats[i]));
  const inS = S.inS || {}, live = ids.filter(id => !r.folded.has(id)), canAct = live.filter(id => !r.allin.has(id));
  let bet = S.bet || 0, inc = st === 'pre' ? +d.bb : +d.bb, acted = new Set(), prevBet = st === 'pre' ? +d.bb : 0;
  for (const x of S.rows) {
    if (x.to > prevBet + 1e-9) { inc = Math.max(inc, x.to - prevBet); prevBet = x.to; acted = new Set([x.who]); } else acted.add(x.who);
  }
  const owes = id => (inS[id] || 0) < bet - 1e-9 && !r.allin.has(id);
  const pending = canAct.filter(id => !acted.has(id) || owes(id));
  let next = null;
  if (live.length > 1 && pending.length && !(canAct.length <= 1 && !canAct.some(owes))) {
    const last = S.rows.length ? S.rows[S.rows.length - 1].who : null, k = last ? ids.indexOf(last) : -1;
    for (let j = 1; j <= ids.length; j++) { const id = ids[(k + j + ids.length) % ids.length]; if (pending.includes(id)) { next = id; break; } }
    if (k < 0) next = ids.find(id => pending.includes(id));
  }
  return { r, S, bet, inc, inS, live, canAct, next, oneLeft: live.length <= 1, noMoreBets: live.length > 1 && canAct.length - (next ? 0 : 0) <= 1 && !next };
}
function lvPreOrder(L) { return L.length === 2 ? [L[0], L[1]] : [...L.slice(3), L[0], L[1], L[2]]; }
function lvPostOrder(L) { return [...L.slice(1), L[0]]; }

/* after each action: move on to the next player, the next street, the board, or the showdown */
function lvAdvance() {
  const H = lv.h; if (!H) return;
  const s = lvStreetState();
  if (s.oneLeft) { H.stage = 'end'; return; }
  if (s.next) { H.stage = 'act'; return; }
  const k = LG_STREETS.findIndex(x => x[0] === H.st);
  if (k === 3) { H.stage = 'show'; return; }
  H.st = LG_STREETS[k + 1][0]; H.stage = 'board';
}
function lvPush() { lv.hist.push(JSON.stringify(lv.h)); if (lv.hist.length > 300) lv.hist.shift(); }
function lvUndo() { if (!lv.hist.length) return; lv.h = JSON.parse(lv.hist.pop()); lvSave(); lvRender(); }
function lvAct(act, to) {
  const H = lv.h, s = lvStreetState(); if (!s.next) return;
  lvPush();
  const a = { who: s.next, act };
  if (act === 'bet' || act === 'raise') a.to = String(Math.round(to * 100) / 100);
  if (act === 'allin') a.to = String(Math.round(to * 100) / 100);
  H.d.streets[H.st].push(a);
  lvAdvance();
  /* all in and nobody left to bet: deal the rest of the board without asking for actions */
  lvSave(); lvRender();
  if (H.stage === 'board') setTimeout(() => lvDealPrompt(), 50);
}
/* ---------- fast logging ---------- */
/* everyone before you folds, in one step (one Undo puts them all back) */
function lvFoldToMe() {
  const H = lv.h; if (!H || H.stage !== 'act') return;
  let s = lvStreetState(); if (!s.next || s.next === 'hero') return;
  lvPush();
  while (H.stage === 'act' && s.next && s.next !== 'hero') { H.d.streets[H.st].push({ who: s.next, act: 'fold' }); lvAdvance(); s = lvStreetState(); }
  lvSave(); lvRender();
  if (H.stage === 'board') setTimeout(lvDealPrompt, 50);
  else if (H.stage === 'end') lvFinish();
}
/* you're out of the hand: pick who won, the rest is skipped and the hand saved */
function lvQuickWin(win) {
  const H = lv.h; if (!H) return;
  lvPush();
  const dlg = $('lg-cards'); if (dlg && dlg.open) { lgPickCb = null; dlg.close(); }
  for (let guard = 0; guard < 80; guard++) {
    if (H.stage === 'board') H.stage = 'act';
    if (H.stage !== 'act') break;
    const s = lvStreetState();
    if (s.oneLeft) { H.stage = 'end'; break; }
    if (!s.next) { lvAdvance(); continue; }
    const cur = s.inS[s.next] || 0;
    H.d.streets[H.st].push({ who: s.next, act: s.next === win ? (s.bet > cur + 1e-9 ? 'call' : 'check') : 'fold' });
    lvAdvance();
  }
  if (H.stage === 'show') { const r = lgReplay(H.d); H.winners = r.pots.map(p => p.elig.includes(win) ? win : p.elig[0]); }
  H.d.notes = (H.d.notes ? H.d.notes + ' ' : '') + 'Logged quickly: the action after you folded was skipped.';
  lvFinish();
}
/* skip a hand you don't want to log; the button still moves on */
function lvSkipHand() { const H = lv.h; if (!H) return; const L = H.L; lv.btn = L[1 % L.length]; lv.h = null; lv.hist = []; lv.last = null; lvSave(); lvRender(); if (lv.auto) setTimeout(lvStart, 50); }

/* the board: pick the flop (3), turn or river; skipping is fine */
function lvBoardIdx(st) { return st === 'flop' ? [0, 1, 2] : st === 'turn' ? [3] : st === 'river' ? [4] : []; }
function lvDealPrompt() {
  const H = lv.h; if (!H || H.stage !== 'board') return;
  const idx = lvBoardIdx(H.st).filter(k => H.d.board[k] == null);
  if (!idx.length) return lvBoardDone();
  lgPick(lgUsed(H.d), c => { if (c == null || lv.h !== H || H.stage !== 'board' || H.d.board[idx[0]] != null) return; H.d.board[idx[0]] = c; lvSave(); lvRender(); if (idx.length > 1) setTimeout(lvDealPrompt, 60); else lvBoardDone(); });
}
function lvBoardDone() {
  const H = lv.h; H.stage = 'act'; lvAdvance();
  /* nobody can bet (everyone all in): keep dealing */
  if (H.stage === 'act' && !lvStreetState().next) { const k = LG_STREETS.findIndex(x => x[0] === H.st); if (k < 3) { H.st = LG_STREETS[k + 1][0]; H.stage = 'board'; } else H.stage = 'show'; }
  lvSave(); lvRender(); if (H.stage === 'board') setTimeout(lvDealPrompt, 60);
}
function lvSkipBoard() { const H = lv.h; lvPush(); lvBoardDone(); }
/* cards for a player (hero's hole cards, or cards shown at showdown) */
function lvPickCards(id, n) {
  const H = lv.h; if (!H) return;
  const holder = id === 'hero' ? H.d.hero : H.d.players.find(p => p.pid === id); if (!holder) return;
  const k = (holder.cards || []).filter(c => c != null).length; if (k >= n) return;
  lgPick(lgUsed(H.d), c => { if (c == null || (holder.cards || []).filter(x => x != null).length >= n) return; holder.cards = [...(holder.cards || []).filter(x => x != null), c]; lvSave(); lvRender(); if (holder.cards.length < n) setTimeout(() => lvPickCards(id, n), 60); });
}

/* ---------- finish: result, stacks, save to the Hand log, move the button ---------- */
function lvFinish() {
  const H = lv.h, d = H.d; let r = lgReplay(d);
  const ids = r.actors.map(a => a.id);
  let net = null;
  if (r.decided) net = r.net;
  else {
    /* the player picked who won each pot */
    if (!H.winners || H.winners.length !== r.pots.length || H.winners.some(w => !w)) { H.stage = 'winners'; H.winners = r.pots.map(p => p.elig.length === 1 ? p.elig[0] : ''); lvSave(); return lvRender(); }
    const won = {}; ids.forEach(id => won[id] = 0);
    r.pots.forEach((p, i) => { const w = H.winners[i] === 'split' ? p.elig : [H.winners[i]]; w.forEach(id => won[id] += p.amt / w.length); });
    net = {}; ids.forEach(id => net[id] = won[id] - r.put[id]);
  }
  /* new stacks */
  for (const id of ids) { const s = lv.seats[H.seatOf[id]]; if (s && s.stack != null && net[id] != null) s.stack = Math.max(0, Math.round((s.stack + net[id]) * 100) / 100); }
  /* the saved hand: cash games in dollars when a chip is worth something other than $1 */
  const hand = JSON.parse(JSON.stringify(d)), m = d.game === 'cash' ? +lv.chip || 1 : 1;
  if (m !== 1) {
    const sc = x => x === '' || x == null || isNaN(+x) ? x : String(Math.round(+x * m * 100) / 100);
    hand.sb = sc(hand.sb); hand.bb = sc(hand.bb); hand.ante = sc(hand.ante); hand.hero.stack = sc(hand.hero.stack);
    hand.players.forEach(p => p.stack = sc(p.stack)); for (const st in hand.streets) hand.streets[st].forEach(a => a.to = sc(a.to));
  }
  hand.hero.cards = hand.hero.cards.filter(c => c != null);
  hand.net = net.hero == null ? '' : String(Math.round(net.hero * m * 100) / 100);
  hand.id = newId(); hand.t = Date.now();
  if (!r.decided) hand.winners = H.winners;
  lgHands.push(hand); lgSaveHands();
  /* the button moves one dealt seat */
  const L = H.L; lv.btn = L[1 % L.length];
  const busted = ids.filter(id => { const s = lv.seats[H.seatOf[id]]; return s && s.stack === 0 && d.game !== 'cash'; });
  lv.last = { id: hand.id, busted: busted.map(id => H.seatOf[id]) };
  lv.h = null; lv.hist = []; lvSave(); lvRender();
  if (lv.auto) setTimeout(lvStart, 50);
}
function lvCancel() { lv.h = null; lv.hist = []; lvSave(); lvRender(); }
function lvMoveBtn(dir) {
  const occ = lv.seats.map((s, i) => s ? i : -1).filter(i => i >= 0); if (!occ.length) return;
  let k = occ.indexOf(lv.btn); if (k < 0) k = 0; else k = (k + dir + occ.length) % occ.length;
  lv.btn = occ[k]; lv.last = null; lvSave(); lvRender();
}

/* ---------- drawing ---------- */
let lvNote = '';
function lvMsg(t) { lvNote = t; lvRender(); }
function lvRender() {
  const el = $('lv-body'); if (!el) return;
  if (!lvCan()) { el.innerHTML = `<div class="panel"><h2 class="ph">Live table</h2><p>The live table is open to the app's managers right now. An admin can open it to everyone in Settings.</p></div>`; return; }
  const H = lv.h, hs = lvHeroSeat(), anchor = hs >= 0 ? hs : 0;
  const s = H && (H.stage === 'act') ? lvStreetState() : null, r = H ? (s ? s.r : lgReplay(H.d, H.stage === 'act' ? H.st : null)) : null;
  const stIdx = H ? LG_STREETS.findIndex(x => x[0] === H.st) : 0;
  /* the table */
  let t = `<div class="rt-felt"><div class="rt-center">`;
  if (H) {
    const shownBoard = H.d.board.slice(0, [0, 3, 4, 5][stIdx]);
    t += `<div class="cards">${H.d.board.map((c, k) => k < (H.stage === 'board' ? [0, 3, 4, 5][stIdx] : shownBoard.length) ? (c == null ? `<button type="button" class="lg-slot" data-lvboard="${k}"><span class="card empty xs"></span></button>` : cardHTML(c, 'xs')) : '').join('')}</div>
      <b>${lvFmt(r.pot)}</b><span>${LG_STREETS[stIdx][1].toLowerCase()} · pot</span>`;
  } else t += `<b>${lv.game === 'cash' ? 'Cash' : 'Tournament'}</b><span>${lvFmt(lv.sb)} / ${lvFmt(lv.bb)}${lv.anteType !== 'none' && +lv.ante ? ` · ante ${lvFmt(lv.ante)}` : ''}</span>`;
  t += `</div>`;
  for (let i = 0; i < 9; i++) {
    const seat = lv.seats[i], k = (i - anchor + 9) % 9, xy = gSeatXY(k, 9);
    if (!seat) { t += `<button type="button" class="rt-seat lv-empty" data-seat="${i}" style="left:${xy.x}%;top:${xy.y}%">+ Seat ${i + 1}</button>`; continue; }
    const id = lvId(seat), inHand = H && id in H.seatOf, folded = inHand && r.folded.has(id), allin = inHand && r.allin.has(id);
    const acting = s && s.next === id, pos = inHand ? H.pos[i] : '', isBtn = H ? H.pos[i] === 'BTN' || (H.L.length === 2 && H.pos[i] === 'SB') : i === lv.btn;
    const stackNow = seat.stack == null ? null : inHand ? r.left[id] : seat.stack;
    const holder = inHand ? (id === 'hero' ? H.d.hero : H.d.players.find(p => p.pid === id)) : null, cards = holder ? (holder.cards || []).filter(c => c != null) : [];
    const showCards = inHand && !folded && (id === 'hero' || cards.length);
    t += `<button type="button" class="rt-seat${id === 'hero' ? ' me' : ''}${folded || seat.out ? ' out' : ''}${acting ? ' acting' : ''}" data-seat="${i}" style="left:${xy.x}%;top:${xy.y}%">
      <span class="rt-pos">${pos || (seat.out ? 'OUT' : `Seat ${i + 1}`)}${isBtn ? ' <i class="rt-d">D</i>' : ''}</span>
      <span class="rt-tag">${esc(lvName(seat))}</span>
      ${inHand && !folded ? `<span class="rt-cards">${showCards ? (cards.length ? cardsHTML(cards, 'xs') : '<span class="small">tap for cards</span>') : '<span class="rt-backs"><i></i><i></i></span>'}</span>` : ''}
      <span class="rt-stack">${allin ? 'ALL IN' : stackNow == null ? '' : lvFmt(stackNow)}</span></button>`;
    const bet = H && r.streets[H.st] && r.streets[H.st].inS ? r.streets[H.st].inS[id] : 0;
    if (inHand && bet > 0 && H.stage !== 'board') t += `<div class="rt-bet" style="left:${xy.bx}%;top:${xy.by}%"><i></i>${lvFmt(bet)}</div>`;
  }
  t += '</div>';
  /* top line and the panel under the table */
  const top = `<div class="lv-top"><span class="small"><b>${lv.game === 'cash' ? 'Cash' : 'Tournament'}</b> ${lvFmt(lv.sb)}/${lvFmt(lv.bb)}${lv.anteType !== 'none' && +lv.ante ? ` · ante ${lvFmt(lv.ante)}${lv.anteType === 'bb' ? ' (BB)' : ''}` : ''}${lv.where ? ' · ' + esc(lv.where) : ''}</span>
    <span class="row"><span class="seg lv-show" role="group" aria-label="Show amounts in">${[['chips', 'Chips'], ...(lv.game === 'cash' ? [['money', '$']] : []), ['bb', 'BB']].map(([v, l]) => `<button type="button" data-show="${v}" aria-pressed="${lv.show === v || (v === 'chips' && lv.show === 'money' && lv.game !== 'cash')}">${l}</button>`).join('')}</span>
    ${H ? '' : '<button type="button" class="linkbtn" id="lv-settings">Table settings</button>'}</span></div>`;
  el.innerHTML = `${top}${typeof stClockHTML === 'function' ? stClockHTML() : ''}<div class="rt rt-9 lv-table" id="lv-table">${t}</div><div id="lv-panel" class="panel lv-panel"></div>`;
  lvPanel(s, r);
  lvWire();
  if (typeof stWire === 'function') stWire(el);
}
function lvPanel(s, r) {
  const P = $('lv-panel'), H = lv.h, note = lvNote ? `<p class="small bad" role="alert">${esc(lvNote)}</p>` : ''; lvNote = '';
  if (!H) {
    const last = lv.last && lgHands.find(h => h.id === lv.last.id);
    P.innerHTML = `${note}<div class="row lv-btns"><button type="button" class="act" id="lv-deal">Deal a hand</button>
      <label class="lv-auto small"><input type="checkbox" id="lv-auto" ${lv.auto ? 'checked' : ''}> Deal the next hand as soon as one is saved</label>
      <span class="row lv-move"><span class="small muted">Button</span><button type="button" class="act ghost" data-mv="-1" aria-label="Move the button back">◀</button><button type="button" class="act ghost" data-mv="1" aria-label="Move the button on">▶</button></span></div>
      <p class="small muted">Tap an empty seat to add a player; tap a player to change their stack, move them, sit them out or remove them. The button moves on its own after each logged hand; use the arrows when a hand isn't logged.</p>
      ${last ? `<div class="lv-last"><h3>Last hand</h3>${lgAutoRes(last, lgReplay(last)).replace(/<p class="small muted">Worked out[^<]*<\/p>/, '')}${lgReviewHTML(last, lgReplay(last))}
        <div class="row"><button type="button" class="act ghost" id="lv-open">Open in Hand log</button>${lv.last.busted && lv.last.busted.length ? `<button type="button" class="act ghost" id="lv-clearbust">Remove busted players</button>` : ''}</div></div>` : ''}`;
    return;
  }
  const d = H.d, heroC = d.hero.cards.filter(c => c != null);
  const mine = `<div class="row lv-mine"><span class="small">Your cards</span><span class="cards">${[0, 1].map(k => heroC[k] != null ? cardHTML(heroC[k], 'sm') : `<button type="button" class="lg-slot" data-lvhero><span class="card empty sm"></span></button>`).join('')}</span></div>`;
  const log = LG_STREETS.map(([st, label], si) => { const rows = r.streets[st].rows; return rows.length ? `<p class="small"><b>${label}:</b> ${rows.map(x => lgActTxt(x, d).replace(/<span class="lg-size">([^<]*)<\/span>/g, '<span class="lg-size">$1</span>')).join(' · ')}</p>` : ''; }).join('');
  const tools = `<div class="row lv-tools"><button type="button" class="linkbtn" id="lv-undo" ${lv.hist.length ? '' : 'disabled'}>Undo</button><button type="button" class="linkbtn" id="lv-cancel">Don't log this hand</button></div>`;
  let main = '';
  if (H.stage === 'act' && s && s.next) {
    const seat = lv.seats[H.seatOf[s.next]], left = s.r.left[s.next], cur = s.inS[s.next] || 0, toCall = Math.min(Math.max(0, s.bet - cur), left);
    const heroIn = !r.folded.has('hero'), fastBtn = heroIn && s.next !== 'hero' ? `<button type="button" class="act ghost lv-fold2me" id="lv-f2m">Everyone folds to me <kbd>G</kbd></button>` : '';
    main = (heroIn ? '' : lvOutBox(s.r)) + `<p class="lv-who"><b>${esc(lvName(seat))}</b> <span class="muted">(${H.pos[H.seatOf[s.next]]})</span> to act${s.bet > cur ? ` · ${lvFmt(toCall)} to call` : ''}</p>${fastBtn}<div id="lv-bar"></div>`;
    P.innerHTML = note + mine + main + log + tools + LV_KEYS;
    lvBar($('lv-bar'), s, cur, left, toCall);
  } else if (H.stage === 'board') {
    const n = lvBoardIdx(H.st).length;
    P.innerHTML = note + mine + (r.folded.has('hero') ? lvOutBox(r) : '') + `<p class="lv-who">Deal the <b>${H.st}</b>: tap ${n > 1 ? 'the three cards' : 'the card'} on the table.</p><div class="row"><button type="button" class="act" id="lv-pickb">Pick ${n > 1 ? 'the flop' : `the ${H.st}`}</button><button type="button" class="act ghost" id="lv-skipb">Skip, I don't know it</button></div>` + log + tools;
  } else if (H.stage === 'show' || H.stage === 'end') {
    const left = r.actors.filter(a => !r.folded.has(a.id));
    P.innerHTML = note + mine + (H.stage === 'end' ? `<p class="lv-who"><b>${esc(lvName(lv.seats[H.seatOf[left[0].id]]))}</b> ${left[0].id === 'hero' ? 'win' : 'wins'} the pot.</p>` :
      `<p class="lv-who">Showdown. Add any cards that were shown, so the hand can be scored:</p><div class="lv-shows">${left.filter(a => a.id !== 'hero').map(a => { const p = d.players.find(x => x.pid === a.id), c = (p.cards || []).filter(x => x != null);
        return `<div class="row"><span>${esc(lvName(lv.seats[H.seatOf[a.id]]))} <span class="muted">(${H.pos[H.seatOf[a.id]]})</span></span><span class="cards">${[0, 1].map(k => c[k] != null ? cardHTML(c[k], 'sm') : `<button type="button" class="lg-slot" data-lvshow="${a.id}"><span class="card empty sm"></span></button>`).join('')}</span></div>`; }).join('')}</div>`) +
      `<div class="row"><button type="button" class="act" id="lv-finish">Save hand <kbd>Enter</kbd></button></div>` + log + tools;
  } else if (H.stage === 'winners') {
    P.innerHTML = note + `<p class="lv-who">Who won? Not every hand was shown, so pick the winner of each pot.</p>${r.pots.map((p, i) => `<label class="field"><span>${r.pots.length > 1 ? (i ? 'Side pot' : 'Main pot') : 'Pot'} ${lvFmt(p.amt)}</span><select data-win="${i}"><option value="">Choose…</option>${p.elig.map(id => `<option value="${id}" ${H.winners[i] === id ? 'selected' : ''}>${esc(lvName(lv.seats[H.seatOf[id]]))} (${H.pos[H.seatOf[id]]})</option>`).join('')}<option value="split" ${H.winners[i] === 'split' ? 'selected' : ''}>Split</option></select></label>`).join('')}
      <div class="row"><button type="button" class="act" id="lv-finish">Save hand</button><button type="button" class="linkbtn" id="lv-back">Back</button></div>` + log;
  }
}
/* the action bar: fold, check/call, bet/raise with presets and a slider, all in */
/* once you've folded: one tap for the winner saves the hand */
function lvOutBox(r) {
  const H = lv.h, left = r.actors.filter(a => !r.folded.has(a.id));
  return `<div class="lv-out"><p class="small"><b>You're out.</b> Who won? One tap saves the hand and skips the rest.</p><div class="row">${left.map(a => `<button type="button" class="act ghost" data-qwin="${a.id}">${esc(lvName(lv.seats[H.seatOf[a.id]]))} <span class="muted">${H.pos[H.seatOf[a.id]]}</span></button>`).join('')}<button type="button" class="linkbtn" id="lv-skiph">Don't log it, next hand</button></div></div>`;
}
const LV_KEYS = `<p class="small muted lv-keys">Keys: <kbd>F</kbd> fold · <kbd>C</kbd> check/call · type a number then <kbd>Enter</kbd> to bet/raise (in the units shown) · <kbd>H</kbd> ½ pot · <kbd>P</kbd> pot · <kbd>A</kbd> all in · <kbd>G</kbd> folds to you · <kbd>Z</kbd> undo · cards: type <kbd>K</kbd><kbd>S</kbd> for K♠, <kbd>T</kbd> for 10</p>`;
function lvBar(host, s, cur, left, toCall) {
  const total = cur + left, canCheck = s.bet <= cur + 1e-9, minTo = Math.min(total, Math.max(s.bet + s.inc, s.bet > 0 ? 0 : +lv.bb)), pot = s.S.pot;
  const canRaise = total > s.bet + 1e-9 && total > minTo + 1e-9;
  const nice = x => { const p = Math.pow(10, Math.floor(Math.log10(Math.max(x, 1e-9)))), f = x / p; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p; };
  const step = nice(Math.max(+lv.sb || 1, (total - minTo) / 250)), steps = [];
  if (canRaise) { steps.push(minTo); for (let v = Math.ceil(minTo / step) * step; v < total - 1e-9; v += step) if (v > minTo + 1e-9) steps.push(v); }
  const potTo = f => s.bet > 0 ? s.bet + f * (pot + (s.bet - cur)) : f * pot;
  const presets = canRaise ? [['½ pot', potTo(.5)], ['Pot', potTo(1)]].filter(([, v]) => v >= minTo - 1e-9 && v < total - 1e-9) : [];
  let i = 0; const word = s.bet > 0 ? 'Raise to' : 'Bet';
  host.innerHTML = `<div class="betbar"><div class="bb-main">${canCheck ? '' : '<button type="button" class="act ghost" data-lva="fold">Fold</button>'}
      <button type="button" class="act ghost" data-lva="${canCheck ? 'check' : 'call'}">${canCheck ? 'Check' : `Call ${lvFmt(toCall)}`}</button>
      ${canRaise ? '<button type="button" class="act" data-lva="raise"></button>' : ''}
      <button type="button" class="act bb-allin" data-lva="allin">All in ${lvFmt(total)}</button></div>
    ${canRaise ? `<div class="bb-slide"><button type="button" class="bb-step" data-st="-1" aria-label="Smaller">−</button><input type="range" min="0" max="${steps.length - 1}" step="1" value="0" aria-label="Amount"><button type="button" class="bb-step" data-st="1" aria-label="Bigger">+</button></div>
    <div class="bb-pre">${presets.map(([l, v]) => `<button type="button" data-to="${v}">${l}</button>`).join('')}<button type="button" data-to="${total}">All in</button><label class="lv-exact"><span class="sr-only">Exact amount</span><input type="text" inputmode="decimal" placeholder="Exact (${lvUnit()})" aria-label="Exact amount in ${lvUnit()}"></label></div>` : ''}</div>`;
  const rng = host.querySelector('input[type=range]'), rb = host.querySelector('[data-lva="raise"]'), ex = host.querySelector('.lv-exact input');
  let exact = null;
  const val = () => exact != null ? exact : steps[i];
  const paint = () => { if (!rb) return; rb.innerHTML = `${word} <b>${lvFmt(val())}</b>`; if (rng) rng.value = i; };
  const near = t => steps.reduce((a, v, k) => Math.abs(v - t) < Math.abs(steps[a] - t) ? k : a, 0);
  paint();
  if (rng) rng.oninput = () => { i = +rng.value; exact = null; if (ex) ex.value = ''; paint(); };
  // − / + move the bet by one big blind (snapping to whole big blinds), not by a slider notch
  host.querySelectorAll('[data-st]').forEach(b => b.onclick = () => {
    const bb = +lvBBnow() || +lv.bb || 1, d = +b.dataset.st, v = val();
    let t = d > 0 ? (Math.floor(v / bb + 1e-9) + 1) * bb : (Math.ceil(v / bb - 1e-9) - 1) * bb;
    t = Math.min(total, Math.max(minTo, t)); exact = Math.round(t * 100) / 100; i = near(exact); if (ex) ex.value = ''; paint();
  });
  host.querySelectorAll('[data-to]').forEach(b => b.onclick = () => { const t = +b.dataset.to; if (t >= total - 1e-9) return lvAct('allin', total); i = near(t); exact = Math.round(t * 100) / 100; if (ex) ex.value = ''; paint(); });
  if (ex) ex.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); if (rb && exact != null) rb.click(); } else if (e.key === 'Escape') { ex.value = ''; exact = null; ex.blur(); paint(); } };
  if (ex) ex.oninput = () => { const v = parseFloat(ex.value.replace(/[^0-9.]/g, '')); exact = isNaN(v) ? null : Math.min(total, Math.max(minTo, lvFromDisp(v))); if (exact != null) i = near(exact); paint(); };
  host.querySelectorAll('[data-lva]').forEach(b => b.onclick = () => {
    const k = b.dataset.lva;
    if (k === 'raise') { const v = val(); return v >= total - 1e-9 ? lvAct('allin', total) : lvAct(s.bet > 0 ? 'raise' : 'bet', v); }
    if (k === 'allin') return lvAct('allin', total);
    if (k === 'call' && toCall >= left - 1e-9) return lvAct('call');
    lvAct(k);
  });
}
function lvWire() {
  const el = $('lv-body');
  el.querySelectorAll('[data-show]').forEach(b => b.onclick = () => { lv.show = b.dataset.show; lvSave(); lvRender(); });
  const st = $('lv-settings'); if (st) st.onclick = lvSettings;
  el.querySelectorAll('[data-seat]').forEach(b => b.onclick = () => lvSeat(+b.dataset.seat));
  el.querySelectorAll('[data-lvboard]').forEach(b => b.onclick = e => { e.stopPropagation(); lvDealPrompt(); });
  el.querySelectorAll('[data-lvhero]').forEach(b => b.onclick = () => lvPickCards('hero', 2));
  el.querySelectorAll('[data-lvshow]').forEach(b => b.onclick = () => lvPickCards(b.dataset.lvshow, 2));
  el.querySelectorAll('[data-mv]').forEach(b => b.onclick = () => lvMoveBtn(+b.dataset.mv));
  el.querySelectorAll('[data-win]').forEach(sel => sel.onchange = () => { lv.h.winners[+sel.dataset.win] = sel.value; lvSave(); });
  const on = (id, f) => { const x = $(id); if (x) x.onclick = f; };
  on('lv-f2m', lvFoldToMe); on('lv-skiph', lvSkipHand);
  el.querySelectorAll('[data-qwin]').forEach(b => b.onclick = () => lvQuickWin(b.dataset.qwin));
  const au = $('lv-auto'); if (au) au.onchange = () => { lv.auto = au.checked; lvSave(); };
  on('lv-deal', lvStart); on('lv-undo', lvUndo); on('lv-pickb', lvDealPrompt); on('lv-skipb', lvSkipBoard); on('lv-finish', lvFinish);
  on('lv-back', () => { lv.h.stage = 'show'; lvSave(); lvRender(); });
  on('lv-cancel', () => { if (confirm('Stop this hand without logging it? Stacks stay as they were before it.')) lvCancel(); });
  on('lv-open', () => { lg = { ...lg, tab: 'hands', screen: 'hand', id: lv.last.id }; location.hash = 'log'; setTimeout(() => lgRender(), 0); });
  on('lv-clearbust', () => { (lv.last.busted || []).forEach(i => { lv.seats[i] = null; }); lv.last.busted = []; lvSave(); lvRender(); });
}

/* ---------- seat sheet: add, edit, move, sit out, remove ---------- */
function lvSeat(i) {
  const H = lv.h, seat = lv.seats[i], dlg = $('lv-dlg'), body = $('lv-dlg-body');
  if (H) { /* during a hand: tap a player still in to add cards they showed */
    if (seat && lvId(seat) in H.seatOf && (H.stage === 'show' || lvId(seat) === 'hero')) lvPickCards(lvId(seat), 2);
    return;
  }
  const u = lvUnit(), stackIn = x => x == null ? '' : String(Math.round(lvToDisp(x) * 100) / 100);
  if (!seat) {
    const hasHero = lvHeroSeat() >= 0, seated = new Set(lv.seats.filter(Boolean).map(s => s.pid));
    body.innerHTML = `<h2 class="ph">Seat ${i + 1}</h2>
      <label class="field"><span>Who's sitting here?</span><select id="lv-who">${hasHero ? '' : '<option value="hero">You</option>'}<option value="unk">Unknown player</option>
        ${lgPlayers.filter(p => !seated.has(p.id)).sort((a, b) => a.name.localeCompare(b.name)).map(p => `<option value="${p.id}">${esc(p.name)}</option>`).join('')}<option value="new">+ New player…</option></select></label>
      <div id="lv-newp" hidden><label class="field"><span>Name</span><input type="text" id="lv-nn" placeholder="Bill"></label>
        <label class="field"><span>Style</span><select id="lv-ns">${LG_STYLES.map(s => `<option>${s}</option>`).join('')}</select></label></div>
      <label class="field"><span>Stack (${u})</span><input type="text" inputmode="decimal" id="lv-stack" placeholder="optional"></label>
      <p class="small bad" id="lv-err"></p>
      <div class="row"><button type="button" class="act" id="lv-add">Sit them down</button><button type="button" class="act ghost" id="lv-x">Cancel</button></div>`;
    $('lv-who').onchange = () => { $('lv-newp').hidden = $('lv-who').value !== 'new'; };
    $('lv-add').onclick = () => {
      let pid = $('lv-who').value;
      if (pid === 'new') { const name = $('lv-nn').value.trim(); if (!name) return $('lv-err').textContent = 'Give the new player a name.';
        const ex = lgPlayers.find(x => x.name.toLowerCase() === name.toLowerCase()); pid = ex ? ex.id : newId();
        if (!ex) { lgPlayers.push({ id: pid, name, style: $('lv-ns').value, notes: [], t: Date.now() }); lgSavePlayers(); } }
      if (pid === 'unk') pid = 'unk:' + newId();
      const v = parseFloat($('lv-stack').value.replace(/[^0-9.]/g, ''));
      lv.seats[i] = { pid, stack: isNaN(v) ? null : Math.round(lvFromDisp(v) * 100) / 100, out: false };
      if (lv.seats.filter(Boolean).length === 1) lv.btn = i;
      lvSave(); dlg.close(); lvRender();
    };
  } else {
    const empty = lv.seats.map((s, k) => s ? -1 : k).filter(k => k >= 0), named = !String(seat.pid).startsWith('unk:') && seat.pid !== 'hero';
    body.innerHTML = `<h2 class="ph">${esc(lvName(seat))} <span class="muted small">Seat ${i + 1}</span></h2>
      <label class="field"><span>Stack (${u})</span><input type="text" inputmode="decimal" id="lv-stack" value="${stackIn(seat.stack)}" placeholder="unknown"></label>
      ${seat.pid !== 'hero' ? `<label class="field"><span>Player</span><select id="lv-swap"><option value="">${esc(lvName(seat))}</option>${lvHeroSeat() < 0 ? '<option value="hero">It\'s me</option>' : ''}${String(seat.pid).startsWith('unk:') ? lgPlayers.filter(p => !lv.seats.some(s => s && s.pid === p.id)).map(p => `<option value="${p.id}">${esc(p.name)}</option>`).join('') : ''}</select></label>` : ''}
      ${empty.length ? `<label class="field"><span>Move to</span><select id="lv-move"><option value="">Stay in seat ${i + 1}</option>${empty.map(k => `<option value="${k}">Seat ${k + 1}</option>`).join('')}</select></label>` : ''}
      <label class="check"><input type="checkbox" id="lv-out" ${seat.out ? 'checked' : ''}> Sitting out (not dealt in)</label>
      <div class="row"><button type="button" class="act" id="lv-ok">Done</button><button type="button" class="act ghost" id="lv-btnhere">Put the button here</button>
        ${named ? '<button type="button" class="act ghost" id="lv-notes">Notes</button>' : ''}<button type="button" class="linkbtn bad" id="lv-rm">Remove from table</button></div>`;
    $('lv-ok').onclick = () => {
      const v = parseFloat($('lv-stack').value.replace(/[^0-9.]/g, '')); seat.stack = isNaN(v) ? null : Math.round(lvFromDisp(v) * 100) / 100; seat.out = $('lv-out').checked;
      const sw = $('lv-swap'); if (sw && sw.value) seat.pid = sw.value;
      const mv = $('lv-move'); if (mv && mv.value !== '') { const k = +mv.value; lv.seats[k] = seat; lv.seats[i] = null; if (lv.btn === i) lv.btn = k; }
      lvSave(); dlg.close(); lvRender();
    };
    $('lv-btnhere').onclick = () => { lv.btn = i; lvSave(); dlg.close(); lvRender(); };
    $('lv-rm').onclick = () => { lv.seats[i] = null; lvSave(); dlg.close(); lvRender(); };
    if (named) $('lv-notes').onclick = () => { dlg.close(); lg = { ...lg, tab: 'players', screen: 'player', id: seat.pid }; location.hash = 'log'; setTimeout(() => lgRender(), 0); };
  }
  const x = $('lv-x'); if (x) x.onclick = () => dlg.close();
  dlg.showModal();
}
/* ---------- table settings ---------- */
function lvSettings() {
  const dlg = $('lv-dlg'), body = $('lv-dlg-body');
  body.innerHTML = `<h2 class="ph">Table settings</h2>
    <div class="field"><span>Game</span><div class="seg" role="group" aria-label="Game"><button type="button" data-lvg="tour" aria-pressed="${lv.game !== 'cash'}">Tournament</button><button type="button" data-lvg="cash" aria-pressed="${lv.game === 'cash'}">Cash</button></div></div>
    <div class="lg-grid"><label class="field"><span>Small blind (chips)</span><input type="text" inputmode="decimal" id="lv-sb" value="${lv.sb}"></label>
      <label class="field"><span>Big blind (chips)</span><input type="text" inputmode="decimal" id="lv-bb" value="${lv.bb}"></label>
      <label class="field"><span>Ante (chips)</span><input type="text" inputmode="decimal" id="lv-ante" value="${lv.ante || ''}" placeholder="0"></label>
      <label class="field"><span>Ante is</span><select id="lv-at">${[['none', 'No ante'], ['each', 'Paid by every player'], ['bb', 'Big-blind ante'], ['total', 'Total for the table']].map(([v, t]) => `<option value="${v}" ${lv.anteType === v ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
      <label class="field" id="lv-chipf" ${lv.game === 'cash' ? '' : 'hidden'}><span>One chip is worth ($)</span><input type="text" inputmode="decimal" id="lv-chip" value="${lv.chip}"></label>
      <label class="field"><span>Where</span><input type="text" id="lv-where" value="${esc(lv.where || '')}" placeholder="Thursday league"></label></div>
    <p class="small muted">Blinds, antes and stacks are counted in chips. In a cash game, set what a chip is worth and switch the table to $ to see dollars; hands are saved to the Hand log in dollars.</p>
    <div class="row"><button type="button" class="act" id="lv-sok">Save</button><button type="button" class="act ghost" id="lv-x">Cancel</button></div>
    <hr><h3>Moving tables</h3><p class="small muted">Clears every seat except yours. Your stack stays.</p>
    <button type="button" class="act ghost" id="lv-newtable">New table</button>`;
  let game = lv.game;
  body.querySelectorAll('[data-lvg]').forEach(b => b.onclick = () => { game = b.dataset.lvg; body.querySelectorAll('[data-lvg]').forEach(x => x.setAttribute('aria-pressed', x === b)); $('lv-chipf').hidden = game !== 'cash'; });
  const num = (id, d) => { const v = parseFloat($(id).value.replace(/[^0-9.]/g, '')); return isNaN(v) ? d : v; };
  $('lv-sok').onclick = () => { Object.assign(lv, { game, sb: num('lv-sb', lv.sb), bb: num('lv-bb', lv.bb), ante: num('lv-ante', 0), anteType: $('lv-at').value, chip: num('lv-chip', 1) || 1, where: $('lv-where').value.trim() });
    if (!(lv.bb > 0)) lv.bb = 100; if (lv.game !== 'cash' && lv.show === 'money') lv.show = 'chips'; lvSave(); dlg.close(); lvRender(); };
  $('lv-newtable').onclick = () => { if (!confirm('Clear every seat except yours?')) return; const hs = lvHeroSeat(), me = hs >= 0 ? lv.seats[hs] : null;
    lv.seats = Array(9).fill(null); if (me) { lv.seats[0] = me; } lv.btn = 0; lv.last = null; lvSave(); dlg.close(); lvRender(); };
  $('lv-x').onclick = () => dlg.close();
  dlg.showModal();
}
/* keyboard: for logging on a computer next to the game */
document.addEventListener('keydown', e => {
  const v = $('v-live'); if (!v || v.hidden || !lvCan() || e.ctrlKey || e.metaKey || e.altKey) return;
  if (document.querySelector('dialog[open]')) return;
  const t = e.target, typing = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT');
  if (typing) return;
  const k = e.key.toLowerCase(), H = lv.h, click = sel => { const b = document.querySelector('#lv-panel ' + sel); if (b && !b.disabled) { e.preventDefault(); b.click(); return true; } return false; };
  if (!H) { if (k === 'enter' || k === 'd' || k === 'n') { e.preventDefault(); lvStart(); } return; }
  if (k === 'z' || k === 'backspace') { e.preventDefault(); return lvUndo(); }
  if (H.stage === 'act') {
    if (k === 'f') return click('[data-lva="fold"]');
    if (k === 'c' || k === 'x' || k === 'k') return click('[data-lva="call"]') || click('[data-lva="check"]');
    if (k === 'a') return click('[data-lva="allin"]');
    if (k === 'g') return click('#lv-f2m');
    if (k === 'h') return click('.bb-pre button[data-to]:first-child') ;
    if (k === 'p') { const b = [...document.querySelectorAll('#lv-panel .bb-pre [data-to]')].find(x => x.textContent === 'Pot'); if (b) { e.preventDefault(); b.click(); } return; }
    if (k === 'enter') return click('[data-lva="raise"]');
    if (/^[0-9.]$/.test(k) || k === 'r' || k === 'b') {
      const ex = document.querySelector('#lv-panel .lv-exact input'); if (!ex) return;
      e.preventDefault(); ex.focus(); if (/^[0-9.]$/.test(k)) { ex.value += k; ex.dispatchEvent(new Event('input')); }
    }
    return;
  }
  if (H.stage === 'board' && k === 's') return click('#lv-skipb');
  if ((H.stage === 'show' || H.stage === 'end') && k === 'enter') return click('#lv-finish');
});
function lvInit() { lvRender(); }
window.addEventListener('appcfg', () => { if (typeof currentView !== 'undefined' && currentView === 'live') lvRender(); });
