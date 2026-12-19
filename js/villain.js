/* ---------- opponent ranges by player type ----------
   Builds what an opponent could hold from the actions in a logged hand, assuming you can't see his cards.
   Preflop: a share of hands by type and action (limp, open, call a raise, 3-bet, shove).
   Each later street keeps the hands that type would play the way he did (bet or raise = strong hands
   plus some draws and bluffs, call = made hands and draws, check = fewer strong hands).
   These are models, not facts: the point is which zone a decision falls in, not the decimal. */
const VS = {
  typical: { name: 'Typical player', vpip: .30, pfr: .12, three: .05, shove: .22, bet: .35, raise: .15, bDraw: .35, bAir: .08, call: .40, dCall: .85, slow: .6, limpPrem: .3 },
  nit: { name: 'Tight passive (nit)', vpip: .14, pfr: .08, three: .03, shove: .12, bet: .25, raise: .10, bDraw: .15, bAir: .02, call: .55, dCall: .5, slow: .7, limpPrem: .2 },
  tag: { name: 'Tight aggressive (TAG)', vpip: .20, pfr: .16, three: .06, shove: .20, bet: .40, raise: .18, bDraw: .5, bAir: .12, call: .45, dCall: .8, slow: .4, limpPrem: 0 },
  lag: { name: 'Loose aggressive (LAG)', vpip: .35, pfr: .26, three: .10, shove: .30, bet: .50, raise: .25, bDraw: .7, bAir: .25, call: .35, dCall: 1, slow: .35, limpPrem: 0 },
  station: { name: 'Loose passive (calling station)', vpip: .50, pfr: .07, three: .03, shove: .25, bet: .22, raise: .08, bDraw: .15, bAir: .03, call: .15, dCall: 1, slow: .85, limpPrem: .6 },
  maniac: { name: 'Maniac', vpip: .60, pfr: .40, three: .15, shove: .45, bet: .65, raise: .40, bDraw: .9, bAir: .5, call: .30, dCall: 1, slow: .3, limpPrem: 0 },
  rec: { name: 'Recreational', vpip: .40, pfr: .10, three: .04, shove: .25, bet: .30, raise: .12, bDraw: .3, bAir: .06, call: .25, dCall: .95, slow: .7, limpPrem: .4 },
};
const VS_PICK = ['nit', 'tag', 'lag', 'station', 'maniac', 'rec'];
const VS_FROM_LABEL = { 'Tight aggressive (TAG)': 'tag', 'Loose aggressive (LAG)': 'lag', 'Tight passive (nit)': 'nit', 'Loose passive (calling station)': 'station', 'Maniac': 'maniac', 'Recreational': 'rec' };
/* what most players in your league do, used until a player has enough hands of his own */
const VL_PRIOR = { vpip: .40, pfr: .10, agg: .40, n: 15, nAgg: 8 };
/* short-handed tables play more hands: how loose a normal player is at each table size, compared with 6 players */
const VL_BASE = { 2: .65, 3: .5, 4: .42, 5: .36, 6: .30, 7: .28, 8: .27, 9: .26, 10: .25 };
const vlSeatF = n => (VL_BASE[Math.min(10, Math.max(2, +n || 9))] || .26) / VL_BASE[6];

/* all 1,326 two-card hands, and where each sits in a preflop ranking (0 = best) */
let VC = null, VC_PRE = null;
function vlInit() {
  if (VC) return;
  VC = []; for (let a = 0; a < 52; a++) for (let b = a + 1; b < 52; b++) VC.push([b, a]);
  const lab = c => { const r1 = c[0] >> 2, r2 = c[1] >> 2, hi = Math.max(r1, r2), lo = Math.min(r1, r2); return hi === lo ? R[hi] + R[lo] : R[hi] + R[lo] + ((c[0] & 3) === (c[1] & 3) ? 's' : 'o'); };
  const order = typeof LB_ORDER !== 'undefined' ? LB_ORDER : [];
  const mid = {}; let cum = 0;
  for (const l of order) { const n = combosOf(l); mid[l] = (cum + n / 2) / 1326; cum += n; }
  VC_PRE = new Float32Array(1326); VC.forEach((c, i) => { VC_PRE[i] = mid[lab(c)] ?? 1; });
}
const vlTop = (p, f) => p <= f ? 1 : p <= f + .03 ? 1 - (p - f) / .03 : 0;

/* hand strength on a board: each hand's rank among all hands he could hold (0..1), plus its draw */
function vlStrength(board, dead) {
  const live = [], sc = [];
  VC.forEach((c, i) => { if (dead.has(c[0]) || dead.has(c[1])) return; live.push(i); sc.push(evalHand([c[0], c[1], ...board])); });
  const idx = live.map((_, k) => k).sort((a, b) => sc[a] - sc[b]);
  const pct = new Float32Array(1326).fill(-1), draw = new Array(1326).fill(null);
  let k = 0;
  while (k < idx.length) { let j = k; while (j + 1 < idx.length && sc[idx[j + 1]] === sc[idx[k]]) j++;
    const p = idx.length > 1 ? ((k + j) / 2) / (idx.length - 1) : .5; for (let t = k; t <= j; t++) pct[live[idx[t]]] = p; k = j + 1; }
  if (board.length < 5) for (const i of live) { const d = rvbClassify(VC[i], board).draw; draw[i] = d === 'air' ? null : d; }
  const score = new Float64Array(1326).fill(-1); live.forEach((i, k) => { score[i] = sc[k]; });
  const order = idx.map(k => live[k]);   /* weakest to strongest */
  return { pct, draw, score, order };
}
/* where each hand sits inside his current range (0 = weakest of what he holds, 1 = strongest), ties share */
function vlRel(w, S) {
  const out = new Float32Array(1326).fill(-1), o = S.order; let tot = 0;
  for (const i of o) tot += w[i];
  if (tot <= 0) return S.pct;
  let cum = 0, k = 0;
  while (k < o.length) { let j = k, grp = 0; while (j < o.length && S.score[o[j]] === S.score[o[k]]) { grp += w[o[j]]; j++; }
    const p = (cum + grp / 2) / tot; for (let t = k; t < j; t++) out[o[t]] = p; cum += grp; k = j; }
  return out;
}

/* each opponent's range at one decision of the hero: rows up to (not including) row `upto` of street `st` */
function vlRanges(h, r, st, upto, styleOf) {
  vlInit();
  const sts = ['pre', 'flop', 'turn', 'river'], stop = sts.indexOf(st), heroC = (h.hero.cards || []).filter(c => c != null);
  const nB = [0, 3, 4, 5], bb = +h.bb || 1;
  const opps = [...new Set(r.streets[st].rows[upto] ? r.streets[st].rows[upto].liveBefore.filter(id => id !== 'hero') : [])];
  const W = {}; opps.forEach(id => { W[id] = new Float32Array(1326).fill(1); });
  const deadPre = new Set(heroC);
  const mult = (id, f) => { const w = W[id], keep = Float32Array.from(w); let s = 0;
    for (let i = 0; i < 1326; i++) { w[i] *= f(i); s += w[i]; }
    if (s < 1e-6) for (let i = 0; i < 1326; i++) w[i] = f(i) * (keep[i] > 0 ? 1 : .0001); };
  for (let si = 0; si <= stop; si++) {
    const name = sts[si], rows = r.streets[name].rows, lim = si === stop ? upto : rows.length;
    const board = (h.board || []).slice(0, nB[si]).filter(c => c != null);
    if (si > 0 && board.length < nB[si]) continue;
    const dead = new Set([...heroC, ...board]);
    let S = null, raises = 0;
    for (let k = 0; k < lim; k++) {
      const x = rows[k], aggr = (x.act === 'bet' || x.act === 'raise' || x.act === 'allin') && x.to > x.facing + 1e-9;
      if (W[x.who]) {
        const s = VS[styleOf(x.who)] || VS.typical;
        if (si === 0) {
          const pl = h.players.find(p => p.pid === x.who), stk = pl ? lgU(h, pl.stack) : null, sBB = stk ? stk / bb : 100;
          let f;
          if (x.act === 'check') f = p => p <= s.three ? .3 : 1;
          else if (x.act === 'call') f = raises === 0 ? (p => vlTop(p, s.vpip) * (p <= s.pfr ? s.limpPrem : 1))
            : raises === 1 ? (p => vlTop(p, s.vpip * .8) * (p <= s.three ? .35 : 1)) : (p => vlTop(p, Math.max(s.three * 1.8, .05)));
          else if (aggr) {
            const shoveF = Math.min(.7, s.shove * (sBB <= 12 ? 1.4 : sBB <= 20 ? 1 : .6));
            f = x.allin && raises === 0 ? (p => vlTop(p, shoveF)) : raises === 0 ? (p => vlTop(p, s.pfr))
              : raises === 1 ? (p => vlTop(p, x.allin ? Math.max(s.three * 1.6, shoveF * .6) : s.three)) : (p => vlTop(p, s.three * .5));
          }
          if (f) mult(x.who, i => f(VC_PRE[i]));
        } else {
          if (!S) S = vlStrength(board, dead);
          const P = vlRel(W[x.who], S);   /* bets and raises come from the top of what he still holds */
          const strongDraw = d => d === 'fd' || d === 'oesd' || d === 'combo';
          let f = null;
          if (aggr) { const v = raises === 0 ? s.bet : s.raise;
            f = i => { const p = P[i], d = S.draw[i]; return p >= 1 - v ? 1 : p >= 1 - v - .15 ? .35 : strongDraw(d) ? s.bDraw : d === 'gut' ? s.bDraw * .5 : s.bAir; }; }
          else if (x.act === 'call') f = i => { const p = P[i], d = S.draw[i];
            const base = p >= s.call ? 1 : strongDraw(d) ? s.dCall : d === 'gut' ? s.dCall * .5 : p >= s.call - .15 ? .3 : .04;
            return base * (p >= 1 - s.raise * .6 ? 1 - (1 - s.slow) * .6 : 1); };
          else if (x.act === 'check') f = i => P[i] >= 1 - s.bet ? s.slow : 1;
          if (f) mult(x.who, i => S.pct[i] < 0 ? 0 : f(i));
        }
      }
      if (aggr) raises++;
    }
  }
  /* cards he can't hold: yours and the board at this decision */
  const bNow = (h.board || []).slice(0, nB[stop]).filter(c => c != null), dead = new Set([...heroC, ...bNow]);
  for (const id of opps) { const w = W[id]; VC.forEach((c, i) => { if (dead.has(c[0]) || dead.has(c[1])) w[i] = 0; }); }
  return { opps, W, board: bNow };
}

/* your equity against the ranges (ties split); exact on the river against one player, a seeded simulation otherwise */
function vlEquity(hero, board, ranges, n = 2500) {
  vlInit();
  if (ranges.length === 1 && board.length === 5) {
    const hv = evalHand([...hero, ...board]), w = ranges[0], dead = new Set([...hero, ...board]); let tot = 0, got = 0;
    for (let i = 0; i < 1326; i++) { if (!w[i] || dead.has(VC[i][0]) || dead.has(VC[i][1])) continue; const v = evalHand([...VC[i], ...board]); tot += w[i]; got += w[i] * (hv > v ? 1 : hv === v ? .5 : 0); }
    return tot ? got / tot : null;
  }
  let seed = 12345; const rnd = () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  const cums = ranges.map(w => { const c = new Float64Array(1326); let s = 0; for (let i = 0; i < 1326; i++) { s += w[i]; c[i] = s; } return c; });
  if (cums.some(c => c[1325] <= 0)) return null;
  const pickIdx = c => { const x = rnd() * c[1325]; let lo = 0, hi = 1325; while (lo < hi) { const m = (lo + hi) >> 1; if (c[m] < x) lo = m + 1; else hi = m; } return lo; };
  let got = 0, done = 0;
  for (let t = 0; t < n * 3 && done < n; t++) {
    const used = new Set([...hero, ...board]), hands = []; let ok = true;
    for (const c of cums) { const i = pickIdx(c), hc = VC[i]; if (used.has(hc[0]) || used.has(hc[1])) { ok = false; break; } used.add(hc[0]); used.add(hc[1]); hands.push(hc); }
    if (!ok) continue;
    const b = board.slice(); while (b.length < 5) { const c = Math.floor(rnd() * 52); if (!used.has(c)) { used.add(c); b.push(c); } }
    const hv = evalHand([...hero, ...b]); let best = hv, nb = 1;
    for (const hc of hands) { const v = evalHand([...hc, ...b]); if (v > best) { best = v; nb = 0; } else if (v === best) nb++; }
    if (hv === best) got += 1 / nb; done++;
  }
  return done ? got / done : null;
}

/* a 13 x 13 picture of a range, and what it holds on this board */
function vlGridHTML(w, board) {
  vlInit();
  const cell = {}; VC.forEach((c, i) => { const r1 = c[0] >> 2, r2 = c[1] >> 2, hi = Math.max(r1, r2), lo = Math.min(r1, r2), suited = (c[0] & 3) === (c[1] & 3);
    const l = hi === lo ? R[hi] + R[lo] : R[hi] + R[lo] + (suited ? 's' : 'o'); const o = cell[l] || (cell[l] = { w: 0, n: 0 }); o.n++; o.w += w[i]; });
  let tot = 0; for (let i = 0; i < 1326; i++) tot += w[i];
  let mx = 0; for (const l in cell) mx = Math.max(mx, cell[l].w / cell[l].n);
  let g = '<div class="vl-grid" role="img" aria-label="Range grid">';
  for (let i = 12; i >= 0; i--) for (let j = 12; j >= 0; j--) { const l = gridLabel(i, j), o = cell[l] || { w: 0, n: 1 }, f = mx > 0 ? o.w / o.n / mx : 0;
    g += `<span style="--f:${f.toFixed(2)}" class="${f > .5 ? 'hi' : ''}" title="${l}">${l}</span>`; }
  g += '</div>';
  let groups = '';
  if (board.length >= 3 && typeof rdGroup === 'function' && tot > 0) {
    const m = {}; VC.forEach((c, i) => { if (w[i] > 0) { const k = rdGroup(c, board); m[k] = (m[k] || 0) + w[i]; } });
    groups = `<p class="small vl-groups">${Object.keys(RD_GROUPS).filter(k => m[k]).map(k => `${RD_GROUPS[k]} <b>${Math.round(m[k] / tot * 100)}%</b>`).join(' · ')}</p>`;
  }
  return `<p class="small muted">Darker = more likely, compared with his most likely hands.</p>${g}${groups}`;
}

/* ---------- a player's predicted style from the hands you logged ---------- */
let vlCache = { key: '', map: null };
function vlProfiles() {
  const key = lgHands.length + ':' + lgHands.reduce((a, h) => a + (h.t || 0) % 997, 0);
  if (vlCache.key === key) return vlCache.map;
  const m = {};
  const get = id => m[id] || (m[id] = { dealt: 0, f: 0, vp: 0, pfr: 0, limp: 0, aggPost: 0, callPost: 0, foldPost: 0, sd: [] });
  for (const h of lgHands) {
    let r; try { r = lgReplay(h); } catch (e) { continue; }
    const pre = r.streets.pre.rows;
    for (const p of h.players) {
      if (lgIsUnk(p.pid)) continue;
      const s = get(p.pid), mine = pre.filter(x => x.who === p.pid);
      if (!mine.length) continue;          /* we don't know what he did: don't count the hand */
      s.dealt++; s.f += vlSeatF(h.seats);
      let raises = 0, vp = false, pr = false, lp = false;
      for (const x of pre) { const aggr = (x.act === 'bet' || x.act === 'raise' || x.act === 'allin') && x.to > x.facing + 1e-9;
        if (x.who === p.pid) { if (aggr) { vp = pr = true; } else if (x.act === 'call') { vp = true; if (raises === 0) lp = true; } }
        if (aggr) raises++; }
      if (vp) s.vp++; if (pr) s.pfr++; if (lp && !pr) s.limp++;
      for (const st of ['flop', 'turn', 'river']) for (const x of r.streets[st].rows) if (x.who === p.pid) {
        const aggr = (x.act === 'bet' || x.act === 'raise' || x.act === 'allin') && x.to > x.facing + 1e-9;
        if (aggr) s.aggPost++; else if (x.act === 'call') s.callPost++; else if (x.act === 'fold') s.foldPost++; }
      if ((p.cards || []).filter(c => c != null).length === 2) {
        const line = ['pre', 'flop', 'turn', 'river'].map(st => r.streets[st].rows.filter(x => x.who === p.pid).map(x => x.act === 'allin' ? 'all in' : x.act === 'call' && st === 'pre' && !pre.slice(0, pre.indexOf(x)).some(y => y.act === 'raise' || y.act === 'allin') ? 'limp' : x.act).join('/')).filter(Boolean);
        s.sd.push({ id: h.id, date: h.date, cards: p.cards, line: line.join(', ') });
      }
    }
  }
  for (const id in m) {
    const s = m[id];
    s.vpipB = (s.vp + VL_PRIOR.vpip * VL_PRIOR.n) / (s.f + VL_PRIOR.n);
    s.pfrB = (s.pfr + VL_PRIOR.pfr * VL_PRIOR.n) / (s.f + VL_PRIOR.n);
    const acts = s.aggPost + s.callPost; s.aggB = (s.aggPost + VL_PRIOR.agg * VL_PRIOR.nAgg) / (acts + VL_PRIOR.nAgg);
    s.key = vlClassify(s.vpipB, s.pfrB, s.aggB);
    s.conf = s.dealt < 10 ? 'very low' : s.dealt < 30 ? 'low' : s.dealt < 100 ? 'medium' : 'high';
  }
  vlCache = { key, map: m };
  return m;
}
function vlClassify(vpip, pfr, agg) {
  const loose = vpip >= .28, aggressive = pfr / Math.max(vpip, .01) >= .4 || agg >= .55;
  if (vpip >= .5 && aggressive && agg >= .65) return 'maniac';
  return loose ? (aggressive ? 'lag' : 'station') : (aggressive ? 'tag' : 'nit');
}
const VL_DEFAULT = vlClassify(VL_PRIOR.vpip, VL_PRIOR.pfr, VL_PRIOR.agg);
function vlPredict(pid) {
  if (lgIsUnk(pid)) return { key: VL_DEFAULT, conf: 'none', dealt: 0, unknown: true };
  return vlProfiles()[pid] || { key: VL_DEFAULT, conf: 'none', dealt: 0, vp: 0, pfr: 0, limp: 0, aggPost: 0, callPost: 0, foldPost: 0, sd: [], vpipB: VL_PRIOR.vpip, pfrB: VL_PRIOR.pfr, aggB: VL_PRIOR.agg };
}
function vlReasonHTML(pid) {
  const s = vlPredict(pid), P = x => Math.round(x * 100) + '%';
  if (s.unknown) return `<p class="small">Unknown players get your league's usual read: <b>${VS[VL_DEFAULT].name}</b>.</p>`;
  const acts = s.aggPost + s.callPost;
  const why = [];
  const adj = Math.abs(s.f - s.dealt) > .5;
  why.push(`<li><b>Plays ${P(s.vpipB)} of hands${adj ? ' at a 6-player table' : ''}.</b> Put chips in voluntarily before the flop in ${s.vp} of ${s.dealt} logged hands${s.limp ? ` (${s.limp} of them limps)` : ''}${adj ? `, ${P(s.vp / Math.max(s.dealt, 1))} as logged. Short-handed tables play more hands, so it's scaled to a 6-player table` : ''}. ${s.vpipB >= .28 ? 'Loose' : 'Tight'}: the line is about 28%.</li>`);
  why.push(`<li><b>Raises ${P(s.pfrB)} before the flop${adj ? ' (scaled the same way)' : ''}.</b> Raised in ${s.pfr} of ${s.dealt}. That's ${Math.round(s.pfrB / Math.max(s.vpipB, .01) * 100)}% of the hands he plays; 40% or more reads as aggressive.</li>`);
  why.push(`<li><b>After the flop he bets or raises ${P(s.aggB)} of the time he puts chips in.</b> ${s.aggPost} bets or raises, ${s.callPost} calls${s.foldPost ? `, ${s.foldPost} folds` : ''}. 55% or more reads as aggressive.</li>`);
  const sd = s.sd.slice(-6).reverse();
  return `<div class="vl-why"><p class="small">Predicted <b>${VS[s.key].name}</b> from ${s.dealt} hand${s.dealt === 1 ? '' : 's'} where his action was logged · confidence: <b>${s.conf}</b>.</p>
    <ul class="small">${why.join('')}</ul>
    ${sd.length ? `<p class="small"><b>Hands he showed</b></p><ul class="small">${sd.map(x => `<li>${cardsHTML(x.cards.filter(c => c != null), 'xs')} ${esc(x.line)} <span class="muted">· ${lgDate(x.date)}</span></li>`).join('')}</ul>` : ''}
    <p class="small muted">Each number starts from your league's usual player (plays ${P(VL_PRIOR.vpip)}, raises ${P(VL_PRIOR.pfr)}) counted as ${VL_PRIOR.n} hands, so with few hands the read stays close to that and moves as more hands are logged. Only hands where his action was logged count. ${acts < 10 ? 'There are few hands after the flop yet, so that part is mostly the league default.' : ''}</p></div>`;
}

/* ---------- the equity block under each call or fold in a hand review ---------- */
const VL_DEC = {}; let vlN = 0;
function vlZone(e, price) { if (e == null) return ''; const m = .04; return e >= price + m ? '<span class="vl-z call">Call</span>' : e <= price - m ? '<span class="vl-z fold">Fold</span>' : '<span class="vl-z close">Close</span>'; }
function vlLine(key, style) {
  const d = VL_DEC[key]; if (!d) return { e: null, R: null };
  const so = style === 'pred' ? (id => vlPredict(id).key) : (() => style);
  const R = vlRanges(d.h, d.r, d.st, d.idx, so);
  const e = vlEquity(d.hero, R.board, R.opps.map(id => R.W[id]));
  return { e, R };
}
function vlRowHTML(key, style, label) {
  const { e } = vlLine(key, style), d = VL_DEC[key];
  return `<span class="vl-lab">${label}</span><button type="button" class="vl-v" data-vk="${key}" data-vs="${style}" title="Show this range">${e == null ? '–' : lgPct(e)}</button>${vlZone(e, d.price)}`;
}
function vlBlockHTML(h, r, st, idx, price, actual) {
  const key = 'd' + (++vlN), x = r.streets[st].rows[idx], heroC = (h.hero.cards || []).filter(c => c != null);
  if (heroC.length !== 2) return '';
  VL_DEC[key] = { h, r, st, idx, price, hero: heroC };
  const opps = x.liveBefore.filter(id => id !== 'hero');
  const first = opps[0], lab = first && !lgIsUnk(first) ? VS_FROM_LABEL[(lgPlayer(first) || {}).style] : null;
  const pick = lab || 'nit';
  VL_DEC[key].pick = pick;
  const who = opps.length > 1 ? 'they' : 'he';
  const predLab = opps.length === 1 ? (() => { const p = vlPredict(first); return `Predicted: ${VS[p.key].name}${p.conf !== 'none' ? ` <span class="muted">(${p.conf} confidence)</span>` : ''}`; })() : 'Predicted read for each player';
  return `<div class="vl-eq" data-vb="${key}">
    <p class="small"><b>Your equity, assuming you can't see ${opps.length > 1 ? 'their' : 'his'} cards</b> (need ${lgPct(price)}). Tap a number to see the range.</p>
    <div class="vl-row">${vlRowHTML(key, 'typical', 'Typical player')}</div>
    <div class="vl-row" data-vrow="pick"><span class="vl-lab"><select class="vl-sel" data-vk="${key}" aria-label="Player type">${VS_PICK.map(k => `<option value="${k}" ${k === pick ? 'selected' : ''}>${VS[k].name}${k === lab ? ' (your label)' : ''}</option>`).join('')}</select></span>${vlRowHTML(key, pick, '').replace('<span class="vl-lab"></span>', '')}</div>
    <div class="vl-row">${vlRowHTML(key, 'pred', predLab)}</div>
    ${actual != null ? `<div class="vl-row vl-hind"><span class="vl-lab">Cards ${who} actually had <span class="muted">(hindsight: how it turned out)</span></span><b class="vl-v0">${lgPct(actual)}</b>${vlZone(actual, price)}</div>` : ''}
    <div class="vl-range" hidden></div></div>`;
}
document.addEventListener('change', e => {
  const s = e.target.closest('.vl-sel'); if (!s) return;
  const key = s.dataset.vk, row = s.closest('.vl-row'), d = VL_DEC[key]; if (!d) return;
  d.pick = s.value;
  row.querySelectorAll('.vl-v,.vl-z').forEach(n => n.remove());
  row.insertAdjacentHTML('beforeend', vlRowHTML(key, s.value, '').replace('<span class="vl-lab"></span>', ''));
  const box = row.closest('.vl-eq').querySelector('.vl-range'); if (!box.hidden && box.dataset.vs !== 'typical' && box.dataset.vs !== 'pred') vlShowRange(key, s.value, box, true);
});
document.addEventListener('click', e => {
  const b = e.target.closest('.vl-v[data-vk]'); if (!b) return;
  const box = b.closest('.vl-eq').querySelector('.vl-range');
  if (!box.hidden && box.dataset.vs === b.dataset.vs) { box.hidden = true; return; }
  vlShowRange(b.dataset.vk, b.dataset.vs, box);
});
function vlShowRange(key, style, box) {
  const d = VL_DEC[key]; if (!d) return;
  const { R } = vlLine(key, style);
  const name = style === 'pred' ? 'predicted read' : VS[style].name;
  box.dataset.vs = style; box.hidden = false;
  box.innerHTML = `<p class="small"><b>Range as a ${esc(name)}</b> after the action so far${R.board.length ? '' : ' (before the flop)'}.</p>` +
    R.opps.map(id => `${R.opps.length > 1 ? `<p class="small"><b>${esc(lgName(d.h, id))}</b>${style === 'pred' ? ` · ${VS[vlPredict(id).key].name}` : ''}</p>` : style === 'pred' ? `<p class="small">${esc(lgName(d.h, id))} · ${VS[vlPredict(id).key].name}</p>` : ''}${vlGridHTML(R.W[id], R.board)}`).join('');
}
