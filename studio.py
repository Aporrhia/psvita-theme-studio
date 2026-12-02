"""Vita Theme Studio launcher: serves the app on this computer only and converts music."""
import atexit, glob, http.server, json, os, secrets, shutil, subprocess, sys, tempfile, threading, urllib.parse, webbrowser

HERE = os.path.dirname(os.path.abspath(__file__))
PAGE = os.path.join(HERE, 'Vita Theme Studio.html')
TOKEN = secrets.token_urlsafe(24)
MAX_UPLOAD = 1 << 30
TMP = None


def tool(name):
    local = os.path.join(HERE, 'bin', name + '.exe')
    return local if os.path.exists(local) else shutil.which(name)


FFMPEG, AT9TOOL = tool('ffmpeg'), tool('at9tool')


class Problem(Exception):
    pass


def run(args, fail):
    r = subprocess.run(args, capture_output=True, stdin=subprocess.DEVNULL, creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
    if r.returncode:
        text = (r.stdout + r.stderr).decode('utf8', 'replace').strip().splitlines()
        print('\n'.join(text[-6:]))
        raise Problem(fail)
    return r


def make_temp():
    # Closing the window skips clean-up, so remove folders left by earlier runs first.
    for d in glob.glob(os.path.join(tempfile.gettempdir(), 'vita-studio-*')):
        try:
            if os.path.exists(os.path.join(d, 'in-use')):
                os.remove(os.path.join(d, 'in-use'))
            shutil.rmtree(d, ignore_errors=True)
        except OSError:
            pass
    d = tempfile.mkdtemp(prefix='vita-studio-')
    held = open(os.path.join(d, 'in-use'), 'w')
    atexit.register(lambda: (held.close(), shutil.rmtree(d, ignore_errors=True)))
    return d


def to_at9(data, start, length):
    """Any sound file -> ATRAC9 48 kHz stereo 144 kbit/s that loops, like the Vita's own themes."""
    if not AT9TOOL:
        raise Problem('Music conversion needs at9tool.exe in the bin folder.')
    d = tempfile.mkdtemp(dir=TMP)
    try:
        src, wav, out = (os.path.join(d, n) for n in ('in.snd', 'in.wav', 'out.at9'))
        open(src, 'wb').write(data)
        args = [FFMPEG, '-v', 'error', '-y', '-protocol_whitelist', 'file']
        if start > 0:
            args += ['-ss', f'{start:.3f}']
        args += ['-i', src]
        if length > 0:
            args += ['-t', f'{length:.3f}']
        run(args + ['-vn', '-map', '0:a:0', '-ar', '48000', '-ac', '2', '-c:a', 'pcm_s16le', wav], 'This file has no sound that can be read.')
        run([AT9TOOL, '-e', '-br', '144', '-wholeloop', wav, out], 'at9tool could not convert the music. The window shows its message.')
        if not os.path.exists(out):
            raise Problem('at9tool did not write a file.')
        return open(out, 'rb').read()
    finally:
        shutil.rmtree(d, ignore_errors=True)


def to_mp3(data):
    """Lets the browser play an .at9 file."""
    d = tempfile.mkdtemp(dir=TMP)
    try:
        src, out = os.path.join(d, 'in.at9'), os.path.join(d, 'out.mp3')
        open(src, 'wb').write(data)
        run([FFMPEG, '-v', 'error', '-y', '-protocol_whitelist', 'file', '-i', src, '-t', '600', '-c:a', 'libmp3lame', '-b:a', '160k', out], 'This music file could not be played.')
        return open(out, 'rb').read()
    finally:
        shutil.rmtree(d, ignore_errors=True)


class Handler(http.server.BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def send(self, code, body, kind):
        self.send_response(code)
        for k, v in (('Content-Type', kind), ('Content-Length', str(len(body))), ('Cache-Control', 'no-store'), ('X-Content-Type-Options', 'nosniff')):
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)

    def local(self):
        return self.headers.get('Host') in (f'127.0.0.1:{PORT}', f'localhost:{PORT}')

    def do_GET(self):
        if not self.local() or self.path.split('?')[0] != '/':
            return self.send(404, b'Not found', 'text/plain')
        html = open(PAGE, encoding='utf8').read()
        boot = 'window.STUDIO=' + json.dumps({'token': TOKEN, 'ffmpeg': bool(FFMPEG), 'at9': bool(FFMPEG and AT9TOOL)}) + ';'
        self.send(200, html.replace('</head>', f'<script>{boot}</script></head>', 1).encode('utf8'), 'text/html; charset=utf-8')

    def do_POST(self):
        # Only the page this program served knows the token.
        if not self.local() or not secrets.compare_digest(self.headers.get('X-Studio-Token', ''), TOKEN):
            return self.send(403, b'{"error":"Not allowed"}', 'application/json')
        url = urllib.parse.urlsplit(self.path)
        q = dict(urllib.parse.parse_qsl(url.query))
        n = int(self.headers.get('Content-Length') or 0)
        try:
            if n > MAX_UPLOAD:
                raise Problem('This file is too large.')
            if not FFMPEG:
                raise Problem('ffmpeg is not installed, so sound cannot be converted.')
            data = self.rfile.read(n)
            if len(data) < n:
                raise Problem('The upload was interrupted.')
            if url.path == '/api/at9':
                return self.send(200, to_at9(data, float(q.get('start', 0)), float(q.get('length', 0))), 'application/octet-stream')
            if url.path == '/api/listen':
                return self.send(200, to_mp3(data), 'audio/mpeg')
            self.send(404, b'{"error":"Not found"}', 'application/json')
        except Problem as e:
            self.send(400, json.dumps({'error': str(e)}).encode(), 'application/json')
        except (ValueError, OSError) as e:
            print('Error:', repr(e))
            self.send(400, json.dumps({'error': 'The sound could not be converted.'}).encode(), 'application/json')


if __name__ == '__main__':
    TMP = make_temp()
    for PORT in [int(a) for a in sys.argv[1:] if a.isdigit()] or range(7941, 7951):
        try:
            server = http.server.ThreadingHTTPServer(('127.0.0.1', PORT), Handler)
            break
        except OSError:
            continue
    else:
        sys.exit('No free port found.')
    print(f'Vita Theme Studio is running at http://127.0.0.1:{PORT}/')
    print('ffmpeg:', FFMPEG or 'not found (music conversion is off)')
    print('at9tool:', AT9TOOL or 'not found - put at9tool.exe in the bin folder to convert mp3 to .at9')
    print('Close this window when you are done.')
    if '--no-browser' not in sys.argv:
        webbrowser.open(f'http://127.0.0.1:{PORT}/')
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
