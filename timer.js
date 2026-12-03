/* Pomodoro nella barra in alto: resta visibile mentre studi, in ogni pagina dell'app.
   Lo stato è in localStorage (sopravvive a ricarica e cambi di pagina; si allinea tra schede aperte). */
const POMO_KEY = 'studio-pomodoro', POMO_CFG = 'studio-pomodoro-cfg';
const POMO_DEFAULT = { study: 25, short: 5, long: 15, every: 4 };
const POMO_PHASES = {
  study: { icon: '📖', name: 'Studio' },
  short: { icon: '☕', name: 'Pausa' },
  long: { icon: '🌿', name: 'Pausa lunga' }
};

function pomoCfg() {
  let c = {};
  try { c = JSON.parse(localStorage.getItem(POMO_CFG) || '{}') || {}; } catch (e) { /* ok */ }
  const n = (v, d, min, max) => (Number.isFinite(+v) && +v >= min && +v <= max ? Math.round(+v) : d);
  return {
    study: n(c.study, POMO_DEFAULT.study, 1, 180), short: n(c.short, POMO_DEFAULT.short, 1, 60),
    long: n(c.long, POMO_DEFAULT.long, 1, 90), every: n(c.every, POMO_DEFAULT.every, 0, 12) // every 0 = niente pausa lunga
  };
}
const pomoLen = phase => pomoCfg()[phase] * 60000;
const pomoToday = () => new Date().toISOString().slice(0, 10);

function pomoLoad() {
  let s = null;
  try { s = JSON.parse(localStorage.getItem(POMO_KEY) || 'null'); } catch (e) { /* ok */ }
  if (!s || !POMO_PHASES[s.phase]) s = { phase: 'study', running: false, remaining: pomoLen('study'), cycle: 0, ended: false };
  if (!s.today || s.today.date !== pomoToday()) s.today = { date: pomoToday(), count: 0, minutes: 0 };
  return s;
}
function pomoSave(s) { try { localStorage.setItem(POMO_KEY, JSON.stringify(s)); } catch (e) { /* ok */ } }
const pomoLeft = s => Math.max(0, s.running ? s.endAt - Date.now() : s.remaining);
const pomoFmt = ms => { const t = Math.ceil(ms / 1000); return String(Math.floor(t / 60)).padStart(2, '0') + ':' + String(t % 60).padStart(2, '0'); };

/* Suono breve (generato, niente file): due note morbide */
let pomoAudio = null;
function pomoUnlockAudio() {
  try {
    pomoAudio = pomoAudio || new (window.AudioContext || window.webkitAudioContext)();
    if (pomoAudio.state === 'suspended') pomoAudio.resume();
  } catch (e) { /* niente audio */ }
}
function pomoBeep(breakNext) {
  if (!pomoAudio) return;
  const notes = breakNext ? [660, 880] : [880, 660];
  notes.forEach((f, i) => {
    const t = pomoAudio.currentTime + i * 0.22, o = pomoAudio.createOscillator(), g = pomoAudio.createGain();
    o.type = 'sine'; o.frequency.value = f;
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.25, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.5);
    o.connect(g).connect(pomoAudio.destination); o.start(t); o.stop(t + 0.55);
  });
}

function pomoNextPhase(s) {
  const c = pomoCfg();
  if (s.phase === 'study') return c.every && s.cycle % c.every === 0 ? 'long' : 'short';
  return 'study';
}

// Fine studio: la pausa parte da sola. Fine pausa: lo studio è pronto ma aspetta un tuo clic (il quadratino lampeggia).
function pomoFinish(s, silent) {
  const wasStudy = s.phase === 'study', endedAt = s.endAt || Date.now();
  if (wasStudy) {
    s.cycle = (s.cycle || 0) + 1;
    s.today.count++; s.today.minutes += Math.round((s.length || pomoLen('study')) / 60000);
  }
  const next = pomoNextPhase(s);
  if (!silent) pomoBeep(next !== 'study');
  if (next === 'long') s.cycle = 0;
  if (wasStudy) {
    // La pausa conta da quando sono scaduti i minuti di studio (anche se l'app era chiusa in quel momento).
    Object.assign(s, { phase: next, running: true, remaining: pomoLen(next), endAt: endedAt + pomoLen(next), ended: false, length: pomoLen(next) });
  } else {
    Object.assign(s, { phase: next, running: false, remaining: pomoLen(next), endAt: null, ended: true, length: 0 });
  }
  pomoSave(s);
}

function pomoStart(s) {
  pomoUnlockAudio();
  const left = s.remaining > 0 ? s.remaining : pomoLen(s.phase);
  Object.assign(s, { running: true, endAt: Date.now() + left, ended: false });
  if (!s.length || s.length < left) s.length = left;
  pomoSave(s);
}
function pomoPause(s) { Object.assign(s, { running: false, remaining: pomoLeft(s), endAt: null }); pomoSave(s); }

let pomoEl = null, pomoMenuOpen = false;
function pomoRender() {
  if (!pomoEl) return;
  const s = pomoLoad();
  // (se l'app è rimasta chiusa a lungo, possono essere finite sia lo studio sia la pausa)
  for (let i = 0; i < 2 && s.running && pomoLeft(s) <= 0; i++) pomoFinish(s, i > 0);
  const ph = POMO_PHASES[s.phase], left = pomoLeft(s);
  pomoEl.className = `pomo ${s.phase === 'study' ? 'is-study' : 'is-break'}${s.running ? ' running' : ''}${s.ended ? ' ended' : ''}`;
  pomoEl.querySelector('.pomo-ic').textContent = ph.icon;
  pomoEl.querySelector('.pomo-time').textContent = pomoFmt(left);
  const tg = pomoEl.querySelector('.pomo-toggle');
  tg.textContent = s.running ? '⏸' : '▶';
  tg.setAttribute('aria-label', s.running ? 'Metti in pausa il timer' : `Avvia ${ph.name.toLowerCase()}`);
  pomoEl.querySelector('.pomo-main').title = `${ph.name}: ${pomoFmt(left)}${s.ended ? ' (tocca ▶ per iniziare)' : ''}`;
  if (pomoMenuOpen) pomoRenderMenu(s);
  document.title = s.running ? `${pomoFmt(left)} ${ph.icon} Studio` : 'Studio';
}

function pomoRenderMenu(s) {
  const m = pomoEl.querySelector('.pomo-menu'), c = pomoCfg(), ph = POMO_PHASES[s.phase];
  const next = POMO_PHASES[s.phase === 'study' ? pomoNextPhase({ ...s, cycle: (s.cycle || 0) + 1 }) : 'study'];
  const dots = c.every ? Array.from({ length: c.every }, (_, i) => `<i class="${i < (s.cycle || 0) ? 'on' : ''}"></i>`).join('') : '';
  m.innerHTML = `
    <div class="pomo-m-head"><b>${ph.icon} ${ph.name}</b><span class="muted">${s.ended ? 'pronta: premi ▶' : s.running ? 'in corso' : 'ferma'}</span></div>
    ${dots ? `<div class="pomo-m-row"><span class="muted small">Verso la pausa lunga</span><span class="pomo-dots">${dots}</span></div>` : ''}
    <div class="pomo-m-row"><span class="muted small">Oggi</span><b>${s.today.count} 🍅 · ${s.today.minutes} min</b></div>
    <div class="pomo-m-actions">
      <button type="button" data-a="skip">⏭ Vai a: ${next.name.toLowerCase()}</button>
      <button type="button" data-a="reset">↺ Ricomincia questa fase</button>
    </div>
    <a href="#/impostazioni" class="small" data-a="cfg">Durate: ${c.study}/${c.short} min${c.every ? `, lunga ${c.long} ogni ${c.every}` : ''} · Cambia</a>`;
}

function pomoMount() {
  const nav = document.querySelector('.topbar nav');
  if (!nav || document.querySelector('.pomo')) return;
  pomoEl = document.createElement('div');
  pomoEl.innerHTML = `
    <button type="button" class="pomo-main" aria-haspopup="true" aria-expanded="false"><span class="pomo-ic"></span><span class="pomo-time"></span></button>
    <button type="button" class="pomo-toggle"></button>
    <div class="pomo-menu" role="menu" hidden></div>`;
  nav.insertBefore(pomoEl, nav.firstChild);
  const menu = pomoEl.querySelector('.pomo-menu'), main = pomoEl.querySelector('.pomo-main');
  const setMenu = on => {
    pomoMenuOpen = on; menu.hidden = !on; main.setAttribute('aria-expanded', on);
    if (on) pomoRenderMenu(pomoLoad());
  };
  pomoEl.querySelector('.pomo-toggle').onclick = () => {
    const s = pomoLoad();
    s.running ? pomoPause(s) : pomoStart(s);
    pomoRender();
  };
  main.onclick = () => setMenu(!pomoMenuOpen);
  menu.addEventListener('click', e => {
    const a = e.target.closest('[data-a]');
    if (!a) return;
    const s = pomoLoad();
    if (a.dataset.a === 'skip') {
      const next = s.phase === 'study' ? pomoNextPhase({ ...s, cycle: (s.cycle || 0) + 1 }) : 'study';
      if (s.phase === 'study') s.cycle = next === 'long' ? 0 : (s.cycle || 0) + 1;
      Object.assign(s, { phase: next, running: false, remaining: pomoLen(next), endAt: null, ended: false, length: 0 });
      pomoSave(s);
    } else if (a.dataset.a === 'reset') {
      Object.assign(s, { running: false, remaining: pomoLen(s.phase), endAt: null, ended: false, length: 0 });
      pomoSave(s);
    } else if (a.dataset.a === 'cfg') setMenu(false);
    pomoRender();
  });
  document.addEventListener('pointerdown', e => { if (pomoMenuOpen && !pomoEl.contains(e.target)) setMenu(false); });
  document.addEventListener('keydown', e => { if (pomoMenuOpen && e.key === 'Escape') setMenu(false); });
  window.addEventListener('storage', e => { if (e.key === POMO_KEY || e.key === POMO_CFG) pomoRender(); });
  setInterval(pomoRender, 500);
  pomoRender();
}

/* ⚙︎ Impostazioni: durate */
function pomoSettingsHtml() {
  const c = pomoCfg();
  const f = (id, label, v, min, max) => `<label class="inline pomo-cfg">${label}<input type="number" id="${id}" min="${min}" max="${max}" value="${v}" inputmode="numeric"></label>`;
  return `<div class="card">
    <h2 style="margin-top:0">🍅 Timer di studio</h2>
    <p class="muted small">Il timer è nella barra in alto e ti segue in tutta l'app. Finito lo studio suona e la pausa parte da sola; finita la pausa suona e lampeggia: lo studio riparte quando premi ▶.</p>
    <div class="row" style="gap:10px 18px">
      ${f('pomo-study', 'Studio (min)', c.study, 1, 180)}
      ${f('pomo-short', 'Pausa (min)', c.short, 1, 60)}
      ${f('pomo-long', 'Pausa lunga (min)', c.long, 1, 90)}
      ${f('pomo-every', 'Pausa lunga ogni (sessioni, 0 = mai)', c.every, 0, 12)}
    </div>
    <div class="row" style="margin-top:10px"><button class="primary" id="pomo-save">Salva durate</button><button class="link" id="pomo-def">Torna a 25/5</button><span class="muted small" id="pomo-status"></span></div>
  </div>`;
}
function wirePomoSettings() {
  const st = document.getElementById('pomo-status');
  if (!st) return;
  const apply = cfg => {
    try { localStorage.setItem(POMO_CFG, JSON.stringify(cfg)); } catch (e) { st.textContent = '✗ ' + e.message; return; }
    // Se il timer è fermo a inizio fase, prende subito la nuova durata.
    const s = pomoLoad();
    if (!s.running && (s.ended || !s.length)) { s.remaining = pomoLen(s.phase); pomoSave(s); }
    pomoRender();
    const c = pomoCfg();
    ['study', 'short', 'long', 'every'].forEach(k => { document.getElementById('pomo-' + k).value = c[k]; });
    st.textContent = '✓ Salvato';
  };
  document.getElementById('pomo-save').onclick = () => apply({
    study: +document.getElementById('pomo-study').value, short: +document.getElementById('pomo-short').value,
    long: +document.getElementById('pomo-long').value, every: +document.getElementById('pomo-every').value
  });
  document.getElementById('pomo-def').onclick = () => apply({ ...POMO_DEFAULT });
}

pomoMount();
