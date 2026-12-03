#!/usr/bin/env python3
"""Studio + ponte verso Claude (il tuo piano mensile).

Fa due cose sullo stesso indirizzo (http://localhost:8000):
  1. apre lo Studio, come faceva `python3 -m http.server 8000`;
  2. riceve le richieste AI dello Studio (flashcard, SUM, chat, ritaglio) e le passa a Claude Code,
     che risponde usando il tuo abbonamento invece della chiave API.

Sicurezza
  - Claude Code parte SENZA strumenti: non può eseguire comandi né leggere o scrivere file sul Mac.
    Riceve solo il testo della richiesta e risponde con del testo.
  - Dal Mac stesso: accetta solo richieste che arrivano dallo Studio (controllo dell'origine).
  - Dalla Wi-Fi di casa (solo se avvii con --wifi): serve anche il codice del ponte, che trovi stampato
    all'avvio e salvato in ~/.studio-ponte-codice (fuori dalla cartella dell'app, non va su GitHub).

Uso:  python3 ponte.py            (solo questo Mac)
      python3 ponte.py --wifi     (anche telefono sulla stessa Wi-Fi)
"""
import glob
import hmac
import http.server
import json
import os
import secrets
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
from urllib.parse import urlparse

PORT = int(os.environ.get('STUDIO_PORT') or 8000)
APP_DIR = os.path.dirname(os.path.abspath(__file__))
TOKEN_FILE = os.path.expanduser('~/.studio-ponte-codice')
MODEL = 'claude-opus-5-5'
MODELS = {'claude-opus-5-5', 'claude-sonnet-5-5'}  # quelli che lo Studio può chiedere
MAX_BODY = 30 * 1024 * 1024
TIMEOUT = 15 * 60
WIFI = '--wifi' in sys.argv
busy = threading.Semaphore(2)  # al massimo 2 richieste a Claude insieme


def find_claude():
    """Il comando `claude`: quello installato (consigliato), altrimenti quello dentro l'app Claude."""
    for p in [shutil.which('claude'), os.path.expanduser('~/.local/bin/claude'),
              '/opt/homebrew/bin/claude', '/usr/local/bin/claude']:
        if p and os.path.isfile(p) and os.access(p, os.X_OK):
            return p
    bundled = sorted(glob.glob(os.path.expanduser(
        '~/Library/Application Support/Claude/claude-code/*/*/claude.app/Contents/MacOS/claude')), key=os.path.getmtime)
    return bundled[-1] if bundled else None


def load_token():
    if os.path.exists(TOKEN_FILE):
        with open(TOKEN_FILE) as f:
            t = f.read().strip()
            if t:
                return t
    t = '-'.join(secrets.token_hex(2) for _ in range(3))  # es. 4f2a-9c1e-07bd: facile da scrivere sul telefono
    with open(TOKEN_FILE, 'w') as f:
        f.write(t)
    os.chmod(TOKEN_FILE, 0o600)
    return t


def local_name():
    """Nome del Mac nella rete di casa (es. MacBook-Air.local): non cambia, a differenza dell'IP."""
    try:
        n = subprocess.run(['scutil', '--get', 'LocalHostName'], capture_output=True, text=True, timeout=3).stdout.strip()
        return n + '.local' if n else None
    except (OSError, subprocess.SubprocessError):
        return None


def lan_ip():
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(('10.255.255.255', 1))
        ip = s.getsockname()[0]
        s.close()
        return ip
    except OSError:
        return None


CLAUDE = find_claude()
TOKEN = load_token()
WORKDIR = tempfile.mkdtemp(prefix='studio-ponte-')  # cartella vuota: Claude non vede i tuoi file


def claude_cmd(system, effort, schema=None, stream=False, model=None):
    cmd = [CLAUDE, '-p', '--tools', '', '--strict-mcp-config', '--no-session-persistence',
           '--model', model if model in MODELS else MODEL, '--effort', effort or 'medium', '--system-prompt', system]
    if schema:
        cmd += ['--json-schema', json.dumps(schema)]
    if stream:
        cmd += ['--output-format', 'stream-json', '--verbose', '--include-partial-messages']
    else:
        cmd += ['--output-format', 'json']
    return cmd


def claude_env():
    env = dict(os.environ)
    env.pop('ANTHROPIC_API_KEY', None)  # così usa l'accesso col tuo account (il piano), non una chiave API
    return env


def explain(result):
    """Messaggio comprensibile dagli errori di Claude Code."""
    msg = (result.get('result') or result.get('api_error') or 'errore sconosciuto') if isinstance(result, dict) else str(result)
    if 'login' in msg.lower() or (isinstance(result, dict) and result.get('api_error') == 'no_credential'):
        return 'Claude Code non ha fatto l\'accesso: apri il Terminale, scrivi claude e fai /login col tuo account.'
    if 'limit' in msg.lower():
        return 'hai raggiunto il limite di utilizzo del tuo piano: riprova più tardi. (' + msg + ')'
    return msg


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=APP_DIR, **kw)

    def log_message(self, fmt, *args):
        if self.path.startswith('/ponte/'):
            sys.stderr.write('  %s  %s\n' % (self.log_date_time_string(), fmt % args))

    def end_headers(self):
        if not self.path.startswith('/ponte/'):
            self.send_header('Cache-Control', 'no-cache')
        super().end_headers()

    # ---- file dell'app: solo lettura, niente file nascosti né il ponte stesso
    def do_GET(self):
        if self.path.startswith('/ponte/'):
            return self.api_get()
        name = urlparse(self.path).path
        if any(part.startswith('.') for part in name.split('/') if part):
            return self.send_error(404)
        return super().do_GET()

    def do_POST(self):
        if not self.path.startswith('/ponte/'):
            return self.send_error(405)
        if not self.allowed():
            return self.reply(403, {'error': 'richiesta non autorizzata: controlla il codice del ponte in ⚙︎ Impostazioni'})
        n = int(self.headers.get('Content-Length') or 0)
        if n <= 0 or n > MAX_BODY:
            return self.reply(413, {'error': 'richiesta troppo grande'})
        try:
            body = json.loads(self.rfile.read(n))
        except ValueError:
            return self.reply(400, {'error': 'richiesta non valida'})
        if self.path == '/ponte/chiedi':
            return self.ask(body)
        return self.send_error(404)

    # ---- sicurezza
    def allowed(self):
        if (self.headers.get('Content-Type') or '').split(';')[0].strip() != 'application/json':
            return False  # un sito qualsiasi non può mandare JSON qui senza un controllo che rifiutiamo
        host = self.headers.get('Host') or ''
        origin = self.headers.get('Origin') or ''
        if urlparse(origin).netloc != host:
            return False  # la richiesta deve venire dallo Studio stesso
        local = self.client_address[0] in ('127.0.0.1', '::1')
        if local:
            # Solo con l'indirizzo vero del Mac (un sito che si spaccia per localhost avrebbe un altro nome)
            return host in (f'localhost:{PORT}', f'127.0.0.1:{PORT}')
        given = self.headers.get('X-Ponte-Codice') or ''
        return WIFI and hmac.compare_digest(given.strip().lower(), TOKEN)

    def reply(self, code, obj):
        data = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def api_get(self):
        if self.path == '/ponte/stato':
            local = self.client_address[0] in ('127.0.0.1', '::1')
            return self.reply(200, {'ok': bool(CLAUDE), 'claude': bool(CLAUDE), 'serveCodice': not local, 'modello': MODEL})
        return self.send_error(404)

    # ---- richiesta a Claude
    def ask(self, body):
        system, prompt = body.get('system') or '', body.get('prompt') or ''
        if not prompt:
            return self.reply(400, {'error': 'richiesta vuota'})
        if not CLAUDE:
            return self.reply(500, {'error': 'non trovo Claude Code sul Mac: installalo (vedi PONTE.md)'})
        if not busy.acquire(timeout=1):
            return self.reply(429, {'error': 'il ponte sta già lavorando a due richieste: riprova tra poco'})
        try:
            if body.get('stream'):
                return self.ask_stream(system, prompt, body.get('effort'))
            cmd = claude_cmd(system, body.get('effort'), body.get('schema'), model=body.get('model'))
            try:
                p = subprocess.run(cmd, input=prompt, capture_output=True, text=True, cwd=WORKDIR, env=claude_env(), timeout=TIMEOUT)
            except subprocess.TimeoutExpired:
                return self.reply(504, {'error': 'Claude ci ha messo troppo: prova con meno pagine'})
            try:
                res = json.loads(p.stdout)
            except ValueError:
                return self.reply(502, {'error': 'risposta di Claude Code non leggibile: ' + (p.stderr or p.stdout)[-400:]})
            if res.get('is_error'):
                return self.reply(502, {'error': explain(res)})
            out = {'text': res.get('result') or ''}
            if 'structured_output' in res:
                out['json'] = res['structured_output']
            return self.reply(200, out)
        finally:
            busy.release()

    def ask_stream(self, system, prompt, effort):
        """Risposta che arriva man mano (chat): una riga JSON per pezzo di testo."""
        self.send_response(200)
        self.send_header('Content-Type', 'application/x-ndjson')
        self.send_header('Cache-Control', 'no-cache')
        self.end_headers()

        def send(obj):
            self.wfile.write((json.dumps(obj) + '\n').encode())
            self.wfile.flush()

        p = subprocess.Popen(claude_cmd(system, effort, stream=True), stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                             stderr=subprocess.PIPE, text=True, cwd=WORKDIR, env=claude_env())
        timer = threading.Timer(TIMEOUT, p.kill)
        timer.start()
        try:
            p.stdin.write(prompt)
            p.stdin.close()
            final = None
            for line in p.stdout:
                try:
                    ev = json.loads(line)
                except ValueError:
                    continue
                if ev.get('type') == 'stream_event':
                    e = ev.get('event') or {}
                    d = e.get('delta') or {}
                    if e.get('type') == 'content_block_delta' and d.get('type') == 'text_delta':
                        send({'t': d.get('text', '')})
                elif ev.get('type') == 'result':
                    final = ev
            p.wait()
            if not final:
                send({'error': 'Claude Code si è fermato: ' + (p.stderr.read() or '')[-300:]})
            elif final.get('is_error'):
                send({'error': explain(final)})
            else:
                send({'done': True, 'text': final.get('result') or ''})
        except (BrokenPipeError, ConnectionResetError):
            p.kill()  # hai chiuso la pagina: fermo Claude
        finally:
            timer.cancel()


class Server(http.server.ThreadingHTTPServer):
    daemon_threads = True


def main():
    bind = '0.0.0.0' if WIFI else '127.0.0.1'
    try:
        srv = Server((bind, PORT), Handler)
    except OSError:
        print(f'\nLa porta {PORT} è già occupata: forse lo Studio è già aperto in un\'altra finestra del Terminale.')
        print('Chiudila (Ctrl+C) e riprova.\n')
        sys.exit(1)
    print('\n  Studio + ponte verso Claude (il tuo piano)')
    print(f'  Apri lo Studio:      http://localhost:{PORT}')
    if WIFI:
        ip, name = lan_ip(), local_name()
        if name:
            print(f'  Dal telefono (Wi-Fi): http://{name}:{PORT}   <- usa sempre questo: non cambia')
            print(f'     (se non si apre:   http://{ip or "<IP del Mac>"}:{PORT})')
        else:
            print(f'  Dal telefono (Wi-Fi): http://{ip or "<IP del Mac>"}:{PORT}')
        print(f'  Codice del ponte:     {TOKEN}   (scrivilo una volta in ⚙︎ Impostazioni sul telefono)')
    print(f'  Claude Code:          {CLAUDE or "NON TROVATO: installalo (vedi PONTE.md)"}')
    print('  Per spegnere: chiudi questa finestra o premi Ctrl+C.\n')
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        print('\nPonte spento.')


if __name__ == '__main__':
    main()
