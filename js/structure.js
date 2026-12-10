/* ---------- tournament structures and the level clock (live table) ----------
   Save a blind structure once (type it, paste it, or read it from a photo) and reuse it. With a structure in
   use, the level clock counts down and moves the live table's blinds and ante up on its own, breaks included.
   Structures: localStorage holdem-structures-v1 (synced). The clock lives in the live table state (lv.clk). */
const ST_KEY = 'holdem-structures-v1';
let stList = (() => { try { const s = JSON.parse(localStorage.getItem(ST_KEY)); return Array.isArray(s) ? s : []; } catch (e) { return []; } })();
const stSave = () => { try { localStorage.setItem(ST_KEY, JSON.stringify(stList)); } catch (e) {} };
const stGet = id => stList.find(s => s.id === id);
const stNum = x => Math.round(x).toLocaleString();
const stMMSS = ms => { const s = Math.max(0, Math.ceil(ms / 1000)), h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = s % 60; return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(x).padStart(2, '0'); };

/* ---------- reading a structure from text (typed, pasted, or from a photo) ----------
   Each line with blinds becomes a level: "1  25/50  50  20 min", "Level 3 100 200 200", "Break 15".
   Numbers may use commas or K (1.5K = 1,500). A leading level number is dropped when the line counts up. */
function stParse(text, defMin = 20) {
  const rows = [], lines = String(text).split(/\r?\n/);
  for (let raw of lines) {
    const line = raw.replace(/[|,]/g, m => m === ',' ? '' : ' ').trim(); if (!line) continue;
    const brk = /break|pause|dinner|color.?up/i.test(line);
    const nums = [...line.matchAll(/(\d+(?:\.\d+)?)\s*([kK](?![a-z])|[mM](?![a-z]))?/g)].map(m => +m[1] * (m[2] ? (/[kK]/.test(m[2]) ? 1000 : 1e6) : 1));
    const minM = line.match(/(\d+)\s*(?:min|mins|minutes|m\b|')/i);
    if (brk) { rows.push({ brk: true, min: minM ? +minM[1] : (nums.find(n => n >= 5 && n <= 90) || 10) }); continue; }
    let n = nums.slice();
    if (minM) { const k = n.lastIndexOf(+minM[1]); if (k >= 0) n.splice(k, 1); }
    /* drop a level number: small and one more than the last level, or labelled */
    const lvlNo = rows.filter(r => !r.brk).length + 1;
    if (n.length >= 3 && (n[0] === lvlNo || /^\s*(level|lvl|l)\s*\d/i.test(line)) && n[0] < n[1]) n.shift();
    else if (n.length >= 3 && Number.isInteger(n[0]) && n[0] < 100 && n[1] > n[0] * 3.5 && n[2] >= n[1] && n[2] <= n[1] * 3) n.shift();   /* "6  500  1000": 6 is the level */
    if (n.length < 2) continue;
    let [sb, bb, ...rest] = n;
    if (bb < sb) [sb, bb] = [bb, sb];
    if (bb > sb * 3.5 || bb < sb) continue;          /* not blinds */
    let ante = 0, min = minM ? +minM[1] : null;
    /* after the blinds: two numbers are ante then minutes; one number is the ante if it's labelled or
       at least half the big blind, otherwise the minutes */
    if (rest.length >= 2) { ante = rest[0]; if (min == null && rest[1] >= 1 && rest[1] <= 180) min = rest[1]; }
    else if (rest.length === 1) { const x = rest[0]; if (/ante/i.test(line) || x >= bb * .5 || min != null) ante = x; else if (x >= 1 && x <= 180) min = x; }
    rows.push({ sb, bb, ante, min: min || defMin });
  }
  return rows;
}
/* read text from a photo in the browser (Tesseract.js, loaded only when needed) */
function stOCR(file, onStatus) {
  const go = () => window.Tesseract.recognize(file, 'eng', { logger: m => m.status === 'recognizing text' && onStatus && onStatus(`Reading the photo… ${Math.round(m.progress * 100)}%`) }).then(r => r.data.text);
  if (window.Tesseract) return go();
  return new Promise((res, rej) => { const s = document.createElement('script'); s.src = 'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js'; s.onload = () => go().then(res, rej); s.onerror = () => rej(new Error('Couldn\'t load the photo reader. Check your connection.')); document.head.appendChild(s); });
}

/* ---------- the clock ---------- */
function stLevels() { const s = lv.clk && stGet(lv.clk.sid); return s ? s.levels : null; }
/* the blinds of level i (a break keeps the level before it) */
function stBlindsAt(L, i) { for (let k = i; k >= 0; k--) if (!L[k].brk) return L[k]; return L.find(x => !x.brk); }
function stApply() {
  const L = stLevels(); if (!L) return; const s = stGet(lv.clk.sid), b = stBlindsAt(L, lv.clk.i); if (!b) return;
  lv.game = 'tour'; lv.sb = b.sb; lv.bb = b.bb; lv.ante = b.ante || 0; lv.anteType = b.ante ? (s.anteType || 'bb') : 'none';
}
const stLeft = () => !lv.clk ? 0 : lv.clk.run ? lv.clk.end - Date.now() : lv.clk.left;
/* catch up: move through every level whose time has run out */
function stTick() {
  const L = stLevels(); if (!L || !lv.clk.run) return false; let moved = false;
  while (Date.now() >= lv.clk.end && lv.clk.i < L.length - 1) { lv.clk.i++; lv.clk.end += (L[lv.clk.i].min || 20) * 60000; moved = true; }
  if (Date.now() >= lv.clk.end && lv.clk.i >= L.length - 1) { lv.clk.run = false; lv.clk.left = 0; }
  if (moved) { stApply(); lvSave(); if (navigator.vibrate) navigator.vibrate([200, 100, 200]); }
  return moved;
}
function stStart(sid, i = 0) {
  const s = stGet(sid); if (!s) return; const L = s.levels;
  lv.clk = { sid, i, run: false, left: (L[i].min || 20) * 60000, end: 0 }; stApply(); lvSave();
}
function stGo(dir) { const L = stLevels(); if (!L) return; const i = Math.max(0, Math.min(L.length - 1, lv.clk.i + dir)); if (i === lv.clk.i) return;
  lv.clk.i = i; const ms = (L[i].min || 20) * 60000; if (lv.clk.run) lv.clk.end = Date.now() + ms; else lv.clk.left = ms; stApply(); lvSave(); lvRender(); }
function stPlay() { if (!lv.clk) return; if (lv.clk.run) { lv.clk.left = lv.clk.end - Date.now(); lv.clk.run = false; } else { lv.clk.end = Date.now() + lv.clk.left; lv.clk.run = true; } lvSave(); lvRender(); }
function stStop() { lv.clk = null; lvSave(); lvRender(); }
/* the strip above the table */
function stClockHTML() {
  if (lv.game !== 'tour') return '';
  if (!lv.clk || !stLevels()) return `<div class="st-bar st-none"><span class="small">No blind structure. </span><button type="button" class="linkbtn" data-st-open>Set up a structure</button></div>`;
  stTick();
  const s = stGet(lv.clk.sid), L = s.levels, i = lv.clk.i, cur = L[i], nb = L.slice(i + 1).find(x => !x.brk), lvlNo = L.slice(0, i + 1).filter(x => !x.brk).length;
  const blind = x => `${stNum(x.sb)}/${stNum(x.bb)}${x.ante ? ` · ante ${stNum(x.ante)}` : ''}`;
  return `<div class="st-bar${cur.brk ? ' brk' : ''}${lv.clk.run ? '' : ' paused'}">
    <div class="st-main"><span class="st-lvl">${cur.brk ? 'Break' : 'Level ' + lvlNo}</span><b class="st-time" id="st-time">${stMMSS(stLeft())}</b>
      <span class="st-bl">${cur.brk ? 'Next: ' + (nb ? blind(nb) : '–') : blind(cur)}</span></div>
    <div class="st-sub small">${cur.brk ? '' : nb ? `Next ${blind(nb)}` : 'Last level'} · ${esc(s.name)}</div>
    <div class="row st-ctl"><button type="button" class="act ghost" data-st-go="-1" aria-label="Previous level">◀</button>
      <button type="button" class="act${lv.clk.run ? ' ghost' : ''}" data-st-play>${lv.clk.run ? 'Pause' : lv.clk.left === (cur.min || 20) * 60000 ? 'Start clock' : 'Resume'}</button>
      <button type="button" class="act ghost" data-st-go="1" aria-label="Next level">▶</button><button type="button" class="linkbtn" data-st-open>Structure</button></div></div>`;
}
let stTimer = 0;
function stWire(root) {
  root.querySelectorAll('[data-st-open]').forEach(b => b.onclick = stManage);
  root.querySelectorAll('[data-st-go]').forEach(b => b.onclick = () => stGo(+b.dataset.stGo));
  root.querySelectorAll('[data-st-play]').forEach(b => b.onclick = stPlay);
  clearInterval(stTimer);
  if (lv.clk && lv.clk.run) stTimer = setInterval(() => {
    if (typeof currentView !== 'undefined' && currentView !== 'live') return;
    if (stTick() || !lv.clk || !lv.clk.run) return lvRender();
    const t = $('st-time'); if (t) t.textContent = stMMSS(stLeft());
  }, 1000);
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && lv.clk && lv.clk.run && typeof currentView !== 'undefined' && currentView === 'live' && stTick()) lvRender(); });

/* ---------- managing structures ---------- */
function stManage() {
  const dlg = $('lv-dlg'), body = $('lv-dlg-body');
  body.innerHTML = `<h2 class="ph">Blind structures</h2>
    ${stList.length ? `<div class="st-list">${stList.map(s => `<div class="st-item"><div><b>${esc(s.name)}</b><span class="small muted"> · ${s.levels.filter(x => !x.brk).length} levels, ${s.levels.filter(x => x.brk).length} breaks</span></div>
      <div class="row"><button type="button" class="act" data-st-use="${s.id}">Use</button><button type="button" class="act ghost" data-st-edit="${s.id}">Edit</button></div></div>`).join('')}</div>` : '<p class="small muted">No structures saved yet.</p>'}
    ${lv.clk ? `<p class="small">In use: <b>${esc((stGet(lv.clk.sid) || {}).name || '')}</b> <button type="button" class="linkbtn" id="st-stop">Stop using it</button></p>` : ''}
    <div class="row"><button type="button" class="act ghost" id="st-new">+ New structure</button><button type="button" class="act ghost" id="st-x">Close</button></div>`;
  body.querySelectorAll('[data-st-use]').forEach(b => b.onclick = () => stPickLevel(b.dataset.stUse));
  body.querySelectorAll('[data-st-edit]').forEach(b => b.onclick = () => stEdit(stGet(b.dataset.stEdit)));
  $('st-new').onclick = () => stEdit(null); $('st-x').onclick = () => dlg.close();
  const sp = $('st-stop'); if (sp) sp.onclick = () => { dlg.close(); stStop(); };
  if (!dlg.open) dlg.showModal();
}
/* using a structure: start from level 1, or from the level you're at now */
function stPickLevel(sid) {
  const s = stGet(sid), body = $('lv-dlg-body'); let n = 0;
  body.innerHTML = `<h2 class="ph">${esc(s.name)}</h2><p class="small">Which level is the tournament at now?</p>
    <label class="field"><span>Level</span><select id="st-at">${s.levels.map((x, i) => `<option value="${i}">${x.brk ? 'Break' : `Level ${++n}: ${stNum(x.sb)}/${stNum(x.bb)}${x.ante ? ' ante ' + stNum(x.ante) : ''}`}</option>`).join('')}</select></label>
    <label class="field"><span>Time left in that level (minutes, optional)</span><input type="text" inputmode="decimal" id="st-leftmin" placeholder="full level"></label>
    <label class="check"><input type="checkbox" id="st-run" checked> Start the clock now</label>
    <div class="row"><button type="button" class="act" id="st-go">Use this structure</button><button type="button" class="act ghost" id="st-back">Back</button></div>`;
  $('st-back').onclick = stManage;
  $('st-go').onclick = () => { const i = +$('st-at').value; stStart(sid, i); const m = parseFloat($('st-leftmin').value);
    if (m > 0) lv.clk.left = m * 60000; if ($('st-run').checked) { lv.clk.end = Date.now() + lv.clk.left; lv.clk.run = true; } lvSave(); $('lv-dlg').close(); lvRender(); };
}
/* the editor: a table of levels, plus paste or photo to fill it */
function stEdit(s) {
  const d = s ? JSON.parse(JSON.stringify(s)) : { id: null, name: '', anteType: 'bb', min: 20, levels: [] };
  const body = $('lv-dlg-body');
  const draw = () => {
    let n = 0;
    body.innerHTML = `<h2 class="ph">${s ? 'Edit structure' : 'New structure'}</h2>
      <div class="lg-grid"><label class="field"><span>Name</span><input type="text" id="st-name" value="${esc(d.name)}" placeholder="Thursday league"></label>
        <label class="field"><span>Level length (minutes)</span><input type="text" inputmode="numeric" id="st-min" value="${d.min}"></label>
        <label class="field"><span>Ante is</span><select id="st-at">${[['bb', 'Big-blind ante'], ['each', 'Paid by every player']].map(([v, t]) => `<option value="${v}" ${d.anteType === v ? 'selected' : ''}>${t}</option>`).join('')}</select></label></div>
      <div class="st-fill"><b class="small">Fill it in faster</b>
        <div class="row"><button type="button" class="act ghost" id="st-photobtn">Read a photo</button><input type="file" accept="image/*" id="st-file" hidden><button type="button" class="act ghost" id="st-pastebtn">Paste text</button></div>
        <div id="st-paste" hidden><textarea id="st-text" rows="6" placeholder="1  25/50  20 min&#10;2  50/100  ante 100&#10;Break 10&#10;3  100/200  200"></textarea>
          <div class="row"><button type="button" class="act" id="st-read">Read it</button><span class="small muted">Replaces the levels below. Check them before saving.</span></div></div>
        <p class="small" id="st-msg" role="status"></p></div>
      <div class="st-table"><div class="st-row st-head"><span>#</span><span>Small</span><span>Big</span><span>Ante</span><span>Min</span><span></span></div>
      ${d.levels.map((x, i) => x.brk ? `<div class="st-row brk" data-i="${i}"><span>☕</span><span class="st-brk">Break</span><input data-f="min" inputmode="numeric" value="${x.min}" aria-label="Break minutes"><button type="button" class="linkbtn" data-rm="${i}" aria-label="Remove">✕</button></div>`
        : `<div class="st-row" data-i="${i}"><span>${++n}</span><input data-f="sb" inputmode="decimal" value="${x.sb}" aria-label="Small blind"><input data-f="bb" inputmode="decimal" value="${x.bb}" aria-label="Big blind"><input data-f="ante" inputmode="decimal" value="${x.ante || ''}" placeholder="0" aria-label="Ante"><input data-f="min" inputmode="numeric" value="${x.min}" aria-label="Minutes"><button type="button" class="linkbtn" data-rm="${i}" aria-label="Remove">✕</button></div>`).join('')}</div>
      <div class="row"><button type="button" class="act ghost" id="st-addl">+ Level</button><button type="button" class="act ghost" id="st-addb">+ Break</button></div>
      <p class="small bad" id="st-err"></p>
      <div class="row"><button type="button" class="act" id="st-save">Save structure</button><button type="button" class="act ghost" id="st-cancel">Cancel</button>${s ? '<button type="button" class="linkbtn bad" id="st-del">Delete</button>' : ''}</div>`;
    const grab = () => { d.name = $('st-name').value; d.min = +$('st-min').value || 20; d.anteType = $('st-at').value;
      body.querySelectorAll('.st-row[data-i]').forEach(r => { const x = d.levels[+r.dataset.i]; r.querySelectorAll('[data-f]').forEach(f => { x[f.dataset.f] = +f.value.replace(/[^0-9.]/g, '') || 0; }); }); };
    body.querySelectorAll('[data-rm]').forEach(b => b.onclick = () => { grab(); d.levels.splice(+b.dataset.rm, 1); draw(); });
    $('st-addl').onclick = () => { grab(); const last = [...d.levels].reverse().find(x => !x.brk); d.levels.push(last ? { sb: last.sb * 2, bb: last.bb * 2, ante: last.ante ? last.ante * 2 : 0, min: d.min } : { sb: 25, bb: 50, ante: 0, min: d.min }); draw(); };
    $('st-addb').onclick = () => { grab(); d.levels.push({ brk: true, min: 10 }); draw(); };
    $('st-photobtn').onclick = () => $('st-file').click();
    $('st-pastebtn').onclick = () => { $('st-paste').hidden = !$('st-paste').hidden; };
    const fill = text => { grab(); const rows = stParse(text, d.min); if (!rows.filter(x => !x.brk).length) { $('st-msg').textContent = 'Couldn\'t find blind levels in that. Try typing them, one level a line.'; return; }
      d.levels = rows; draw(); $('st-msg').textContent = `Found ${rows.filter(x => !x.brk).length} levels and ${rows.filter(x => x.brk).length} breaks. Check them against the sheet before saving.`; };
    $('st-read').onclick = () => fill($('st-text').value);
    $('st-file').onchange = e => { const f = e.target.files[0]; if (!f) return; $('st-msg').textContent = 'Loading the photo reader…';
      stOCR(f, t => { const m = $('st-msg'); if (m) m.textContent = t; }).then(text => { fill(text); const ta = $('st-text'); if (ta) ta.value = text; }).catch(err => { $('st-msg').textContent = err.message || 'Couldn\'t read that photo.'; }); };
    $('st-cancel').onclick = stManage;
    const del = $('st-del'); if (del) del.onclick = () => { if (!confirm(`Delete "${d.name}"?`)) return; stList = stList.filter(x => x.id !== d.id); stSave(); if (lv.clk && lv.clk.sid === d.id) lv.clk = null, lvSave(); stManage(); lvRender(); };
    $('st-save').onclick = () => { grab();
      if (!d.name.trim()) return $('st-err').textContent = 'Give the structure a name.';
      const bad = d.levels.findIndex(x => !x.brk && !(x.bb > 0 && x.sb > 0)); if (bad >= 0) return $('st-err').textContent = `Level ${d.levels.slice(0, bad + 1).filter(x => !x.brk).length} needs its blinds.`;
      if (!d.levels.some(x => !x.brk)) return $('st-err').textContent = 'Add at least one level.';
      d.levels.forEach(x => { if (!(x.min > 0)) x.min = d.min; });
      if (!d.id) { d.id = newId(); stList.push(d); } else stList[stList.findIndex(x => x.id === d.id)] = d;
      stSave(); if (lv.clk && lv.clk.sid === d.id) { lv.clk.i = Math.min(lv.clk.i, d.levels.length - 1); stApply(); lvSave(); } stManage(); lvRender(); };
  };
  draw();
}
