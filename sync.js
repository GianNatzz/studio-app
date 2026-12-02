'use strict';
/* Sincronizzazione tra dispositivi con Supabase.
   L'app lavora sempre sui dati del dispositivo (funziona anche offline);
   quando c'è internet e hai fatto l'accesso, manda e riceve le modifiche.
   Regola: vince la copia modificata per ultima. */

const SB_URL = 'https://yxqrxgpwhjoljirdulav.supabase.co';
const SB_KEY = 'sb_publishable_hX28zEjKQvCuP6bZyBE36A_0dyVOQX3'; // chiave pubblica: è fatta per stare nell'app
const SB_LIB = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/dist/umd/supabase.min.js';
const SYNC_LAST = 'studio-last-sync';

let sb = null, syncUser = null, syncing = false, syncAgain = false, syncTimer = null;
const sync = { status: 'off', msg: '' }; // off | ok | syncing | offline | error

async function sbClient() {
  if (!sb) {
    await loadScript(SB_LIB);
    sb = supabase.createClient(SB_URL, SB_KEY, { auth: { persistSession: true, autoRefreshToken: true } });
  }
  return sb;
}

function setSync(status, msg = '') {
  sync.status = status; sync.msg = msg;
  const el = document.getElementById('sync-badge');
  if (el) {
    const icons = { off: '', ok: '☁︎✓', syncing: '☁︎…', offline: '☁︎ offline', error: '☁︎⚠︎' };
    el.textContent = icons[status] || '';
    el.title = { off: 'Sincronizzazione non attiva', ok: 'Sincronizzato', syncing: 'Sincronizzo…', offline: 'Sei offline: sincronizzo appena torna internet', error: 'Errore di sincronizzazione: ' + msg }[status];
    el.className = 'sync-badge ' + status;
  }
  const box = document.getElementById('sync-status');
  if (box) box.textContent = syncStatusText();
}
function syncStatusText() {
  const last = Number(localStorage.getItem(SYNC_LAST) || 0);
  const when = last ? new Date(last).toLocaleString('it-IT', { dateStyle: 'short', timeStyle: 'short' }) : 'mai';
  return { ok: `✓ Sincronizzato (ultima volta: ${when})`, syncing: 'Sincronizzo…', offline: `Sei offline. Ultima sincronizzazione: ${when}`,
    error: '⚠︎ ' + sync.msg, off: '' }[sync.status] || '';
}

function scheduleSync(delay = 2500) {
  if (!syncUser) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(syncNow, delay);
}

async function syncNow() {
  if (!syncUser) { setSync('off'); return; }
  if (!navigator.onLine) { setSync('offline'); return; }
  try { await sbClient(); } catch (e) { setSync('offline'); return; }
  if (syncing) { syncAgain = true; return; }
  syncing = true;
  setSync('syncing');
  try {
    const { data: row, error } = await sb.from('studio').select('data').eq('user_id', syncUser.id).maybeSingle();
    if (error) throw error;
    const localT = db.updatedAt || 0;
    const remoteT = row ? (row.data.updatedAt || 0) : -1;
    const localEmpty = !db.subjects.length && !db.docs.length && !db.cards.length;
    if (row && (remoteT > localT || (localEmpty && !db.updatedAt))) {
      replaceDb(row.data);                      // un altro dispositivo ha dati più nuovi (o qui è tutto vuoto)
    } else if (!row || localT > remoteT || !remoteT) {
      if (!db.updatedAt) {                      // dati mai datati: li dato ora, così gli altri dispositivi capiscono che sono questi
        db.updatedAt = Date.now();
        lastSaved = JSON.stringify(db);
        localStorage.setItem(STORAGE_KEY, lastSaved);
      }
      const { error: e2 } = await sb.from('studio').upsert({ user_id: syncUser.id, data: db, updated_at: new Date().toISOString() });
      if (e2) throw e2;
    }
    const downloaded = await syncFiles();
    if (downloaded) refreshView();              // es. un PDF appena arrivato
    localStorage.setItem(SYNC_LAST, String(Date.now()));
    setSync('ok');
  } catch (e) {
    console.error(e);
    setSync(navigator.onLine ? 'error' : 'offline', syncErrorText(e));
  }
  syncing = false;
  if (syncAgain) { syncAgain = false; syncNow(); }
}

/* File (PDF, Word, immagini, testo riconosciuto) nella cartella personale su Supabase. */
const toPath = (k, isBuf) => `${syncUser.id}/${String(k).replace(/:/g, '__')}${isBuf ? '.bin' : '.json'}`;
const fromName = n => n.replace(/\.(bin|json)$/, '').replace(/__/g, ':');

async function syncFiles() {
  const bucket = sb.storage.from('files');
  const remote = new Map(); // chiave → nome del file online
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await bucket.list(syncUser.id, { limit: 1000, offset });
    if (error) throw error;
    data.forEach(o => remote.set(fromName(o.name), o.name));
    if (data.length < 1000) break;
  }
  const local = new Set((await IDB.keys()).map(String));
  const used = fileIsUsed();
  let downloaded = 0;
  // Carico quelli che ho solo qui.
  for (const k of local) {
    if (!used(k) || remote.has(k)) continue;
    const v = await IDB.get(k);
    const isBuf = v instanceof ArrayBuffer;
    const blob = isBuf ? new Blob([v], { type: 'application/octet-stream' }) : new Blob([JSON.stringify(v)], { type: 'application/json' });
    setSync('syncing', '');
    const { error } = await bucket.upload(toPath(k, isBuf), blob, { upsert: true, contentType: blob.type });
    if (error) throw error;
  }
  // Scarico quelli che ho solo online.
  for (const [k, name] of remote) {
    if (!used(k) || local.has(k)) continue;
    const { data, error } = await bucket.download(`${syncUser.id}/${name}`);
    if (error) throw error;
    await IDB.set(k, name.endsWith('.bin') ? await data.arrayBuffer() : JSON.parse(await data.text()));
    downloaded++;
  }
  // Tolgo dall'online i file dei documenti eliminati.
  const unused = [...remote].filter(([k]) => !used(k)).map(([, name]) => `${syncUser.id}/${name}`);
  if (unused.length) await bucket.remove(unused);
  return downloaded;
}

function syncErrorText(e) {
  const m = (e && (e.message || e.error_description)) || String(e);
  if (/Invalid login credentials/i.test(m)) return 'email o password sbagliate';
  if (/Email not confirmed/i.test(m)) return 'devi prima confermare l’email: apri il link che ti è arrivato per posta';
  if (/User already registered/i.test(m)) return 'esiste già un account con questa email: usa "Accedi"';
  if (/Password should be/i.test(m)) return 'la password deve avere almeno 6 caratteri';
  if (/permission denied|row-level security/i.test(m)) return 'permessi mancanti sul database (' + m + ')';
  if (/Failed to fetch|NetworkError|Load failed/i.test(m)) return 'connessione assente';
  return m;
}

/* ---------- Riquadro in Impostazioni ---------- */
function syncCardHtml() {
  if (!syncReady && !syncUser) return `<div class="card" id="sync-card"><p class="small muted" style="margin:0">☁︎ Controllo l'accesso…</p></div>`;
  return `
    <div class="card" id="sync-card">
      <h2 style="margin-top:0">☁︎ Sincronizzazione (Mac, tablet, telefono)</h2>
      ${syncUser ? `
        <p class="small">Collegato come <b>${esc(syncUser.email || '')}</b>. Le modifiche si salvano sul dispositivo e si sincronizzano da sole quando c'è internet.</p>
        <p class="small" id="sync-status">${esc(syncStatusText())}</p>
        <div class="row">
          <button class="primary" id="sync-now">Sincronizza ora</button>
          <button class="link" id="sync-out">Esci</button>
        </div>`
      : `
        <p class="small">Accedi con lo <b>stesso account</b> su ogni dispositivo: vedrai ovunque gli stessi documenti e flashcard. Senza accesso l'app funziona lo stesso, ma solo su questo dispositivo.</p>
        <label for="sy-email">Email</label>
        <input type="email" id="sy-email" autocomplete="username">
        <label for="sy-pass">Password (almeno 6 caratteri)</label>
        <input type="password" id="sy-pass" autocomplete="current-password">
        <div class="row" style="margin-top:10px">
          <button class="primary" id="sy-in">Accedi</button>
          <button id="sy-up">Crea account</button>
        </div>
        <p class="small" id="sy-msg"></p>`}
    </div>`;
}

function wireSyncCard() {
  const now = document.getElementById('sync-now');
  if (now) now.onclick = () => syncNow();
  const out = document.getElementById('sync-out');
  if (out) out.onclick = async () => {
    if (!confirm('Uscire? I dati restano su questo dispositivo, ma non si sincronizzano più finché non rientri.')) return;
    try { const c = await sbClient(); await c.auth.signOut({ scope: 'local' }); } catch (e) { /* offline: tolgo solo l'accesso salvato */ }
    try { localStorage.removeItem(SB_SESSION); } catch (e) { /* ok */ }
    syncUser = null; setSync('off'); viewSettings();
  };
  const $msg = document.getElementById('sy-msg');
  const creds = () => ({ email: document.getElementById('sy-email').value.trim(), password: document.getElementById('sy-pass').value });
  const inBtn = document.getElementById('sy-in');
  if (inBtn) inBtn.onclick = async () => {
    $msg.textContent = 'Accedo…';
    try {
      const client = await sbClient();
      const { data, error } = await client.auth.signInWithPassword(creds());
      if (error) throw error;
      syncUser = data.user;
      viewSettings();
      toast('Accesso fatto: sincronizzo…');
      syncNow();
    } catch (e) { $msg.textContent = '✗ ' + syncErrorText(e); }
  };
  const upBtn = document.getElementById('sy-up');
  if (upBtn) upBtn.onclick = async () => {
    const c = creds();
    if (!c.email || c.password.length < 6) { $msg.textContent = 'Scrivi email e una password di almeno 6 caratteri.'; return; }
    $msg.textContent = 'Creo l’account…';
    try {
      const client = await sbClient();
      const { data, error } = await client.auth.signUp({ ...c, options: { emailRedirectTo: location.origin + location.pathname } });
      if (error) throw error;
      if (data.session) { syncUser = data.user; viewSettings(); syncNow(); }
      else $msg.innerHTML = '✓ Account creato. <b>Apri l’email</b> che ti ha mandato Supabase e clicca il link di conferma, poi torna qui e premi <b>Accedi</b>.';
    } catch (e) { $msg.textContent = '✗ ' + syncErrorText(e); }
  };
}

/* ---------- Avvio ---------- */
// L'accesso salvato su questo dispositivo (resta finché non premi "Esci").
const SB_SESSION = 'sb-' + new URL(SB_URL).hostname.split('.')[0] + '-auth-token';
function savedUser() {
  try { const s = JSON.parse(localStorage.getItem(SB_SESSION) || 'null'); return s && s.user ? s.user : null; }
  catch (e) { return null; }
}
let syncReady = false;

async function initSync() {
  syncUser = savedUser();             // così risulti collegato subito, anche offline
  if (syncUser) setSync(navigator.onLine ? 'syncing' : 'offline');
  try {
    const client = await sbClient();
    const { data } = await client.auth.getSession();
    if (data.session) syncUser = data.session.user;
    else if (navigator.onLine) syncUser = null; // senza internet tengo l'accesso salvato
    client.auth.onAuthStateChange((event, session) => {
      if (session) syncUser = session.user;
      else if (event === 'SIGNED_OUT') { syncUser = null; setSync('off'); }
    });
  } catch (e) {
    console.warn('Sincronizzazione non disponibile per ora:', e.message);
  }
  syncReady = true;
  if (location.hash.startsWith('#/impostazioni')) viewSettings(); // la pagina è stata disegnata prima che questo file fosse pronto
  // Questi controlli valgono anche se accedi più tardi (syncNow non fa nulla senza accesso).
  window.addEventListener('online', () => syncNow());
  window.addEventListener('offline', () => { if (syncUser) setSync('offline'); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') syncNow(); });
  setInterval(() => { if (document.visibilityState === 'visible') syncNow(); }, 120000);
  syncNow();
}

initSync();
