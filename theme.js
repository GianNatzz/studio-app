'use strict';
/* Tema chiaro / scuro.
   - Automatico (di base): segue il Mac o il telefono (quando il sistema diventa scuro la sera, l'app lo segue).
   - Chiaro o Scuro scelto a mano in ⚙︎ Impostazioni: vale fino al prossimo cambio del sistema
     (es. lo metti scuro di pomeriggio → la mattina dopo, quando il Mac torna chiaro, torna Automatico).
   La scelta sta nei dati (db.theme = {mode, at}) e quindi è uguale su Mac e telefono.
   Questo file sta nell'<head>: applica il tema prima che la pagina si disegni (niente lampo bianco). */
const THEME_MIRROR = 'studio-theme';        // copia veloce della scelta, letta all'avvio prima dei dati
const THEME_SEEN = 'studio-theme-seen';     // {dark, at}: ultimo tema di sistema visto su questo dispositivo e quando è cambiato
const themeMq = window.matchMedia ? matchMedia('(prefers-color-scheme: dark)') : null;

function systemDark() { return !!(themeMq && themeMq.matches); }

// Quando è cambiato l'ultima volta il tema del sistema su questo dispositivo.
function themeSysChangedAt() {
  let seen = null;
  try { seen = JSON.parse(localStorage.getItem(THEME_SEEN) || 'null'); } catch (e) { /* niente */ }
  const dark = systemDark();
  if (!seen || seen.dark !== dark) {
    // Mai visto, o cambiato mentre l'app era chiusa: lo segno adesso.
    seen = { dark, at: seen ? Date.now() : 0 };
    try { localStorage.setItem(THEME_SEEN, JSON.stringify(seen)); } catch (e) { /* ok */ }
  }
  return seen.at;
}

// La scelta salvata: da db.theme se i dati sono già caricati, altrimenti dalla copia veloce.
function themeChoice() {
  if (typeof db !== 'undefined' && db) return db.theme || null;
  try { return JSON.parse(localStorage.getItem(THEME_MIRROR) || 'null'); } catch (e) { return null; }
}

// 'auto' | 'light' | 'dark' attualmente in vigore (la scelta a mano scade al cambio del sistema).
function themeMode() {
  const c = themeChoice();
  if (!c || (c.mode !== 'light' && c.mode !== 'dark')) return 'auto';
  return (c.at || 0) > themeSysChangedAt() ? c.mode : 'auto';
}

function themeIsDark() {
  const m = themeMode();
  return m === 'auto' ? systemDark() : m === 'dark';
}

function themeApply() {
  const dark = themeIsDark();
  const root = document.documentElement;
  if (dark) root.setAttribute('data-theme', 'dark'); else root.removeAttribute('data-theme');
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', dark ? '#111118' : '#4f46e5');
  try { localStorage.setItem(THEME_MIRROR, JSON.stringify(themeChoice())); } catch (e) { /* ok */ }
}

// Scelta dalle Impostazioni.
function themeSet(mode) {
  if (typeof db === 'undefined') return;
  themeSysChangedAt();                       // registra il tema di sistema attuale prima di scegliere
  db.theme = mode === 'auto' ? null : { mode, at: Date.now() };
  if (!db.theme) delete db.theme;
  save({ undo: false });
  themeApply();
}

if (themeMq) {
  const onSys = () => {
    // Il sistema ha appena cambiato tema: la scelta fatta a mano prima di adesso scade.
    try { localStorage.setItem(THEME_SEEN, JSON.stringify({ dark: systemDark(), at: Date.now() })); } catch (e) { /* ok */ }
    themeApply(); if (typeof refreshThemeCard === 'function') refreshThemeCard(); };
  if (themeMq.addEventListener) themeMq.addEventListener('change', onSys); else themeMq.addListener(onSys);
}
themeApply();
