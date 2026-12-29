// Serves the design system gallery on 127.0.0.1 with Node's built-in http.
// Static files only, from demo/ and dist/; no directory listings; anything
// that resolves outside those folders (after following symbolic links) is
// refused. Requests must name this server in Host (127.0.0.1 or localhost on
// its port), which stops DNS rebinding. Every response carries a strict
// Content-Security-Policy with no inline script or style.
//
//   npm run design-system:gallery            (port 4173, or PORT)
//   npm run design-system:gallery -- --csp   serve with the policy a strict host uses,
//                                            exactly "default-src 'self'", to prove the
//                                            system needs nothing more (masks, icons,
//                                            copy.js, theme-switch.js and the fonts included)

import { createServer } from 'node:http';
import { readFile, realpath, stat } from 'node:fs/promises';
import { dirname, extname, join, normalize, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const PACKAGE_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ALLOWED = ['demo', 'dist'];
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.md': 'text/markdown; charset=utf-8',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
};

export const CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self'",
  "font-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');

/** The policy of a strict host: everything from the same origin, nothing else. */
export const HOST_CSP = "default-src 'self'";

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Cache-Control': 'no-store',
};

/**
 * Map a request path to a file inside demo/ or dist/, or null.
 * Rejects encoded slashes, NUL bytes, dot segments and dotfiles.
 */
export function resolveRequest(urlPath, root = PACKAGE_DIR) {
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(urlPath, 'http://localhost').pathname);
  } catch {
    return null;
  }
  if (pathname.includes('\0') || pathname.includes('\\')) return null;
  const segments = pathname.split('/').filter(Boolean);
  if (segments.some(s => s === '..' || s.startsWith('.'))) return null;
  if (!ALLOWED.includes(segments[0])) return null;
  const file = normalize(join(root, ...segments));
  const allowedRoot = resolve(root, segments[0]) + sep;
  return file.startsWith(allowedRoot) ? file : null;
}

function send(res, status, body, headers = {}) {
  res.writeHead(status, { ...SECURITY_HEADERS, 'Content-Security-Policy': res.csp ?? CSP, 'Content-Type': 'text/plain; charset=utf-8', ...headers });
  res.end(body);
}

/** True when the Host header names this server: 127.0.0.1:<port> or localhost:<port>. */
export function allowedHost(host, port) {
  return typeof host === 'string' && (host === `127.0.0.1:${port}` || host.toLowerCase() === `localhost:${port}`);
}

/** True when file, after resolving symbolic links, is inside folder (also resolved). */
export async function containedIn(file, folder) {
  const [real, base] = await Promise.all([realpath(file), realpath(folder)]);
  return real.startsWith(base + sep);
}

async function handle(req, res, root) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method not allowed', { Allow: 'GET, HEAD' });
  if (!allowedHost(req.headers.host, req.socket.localPort)) return send(res, 421, 'Misdirected request');
  if (typeof req.url !== 'string' || !req.url.startsWith('/') || req.url.startsWith('//')) return send(res, 400, 'Bad request');
  let path;
  try {
    path = new URL(req.url, 'http://localhost').pathname;
  } catch {
    return send(res, 400, 'Bad request');
  }
  if (path === '/' || path === '/demo' || path === '/demo/') return send(res, 302, '', { Location: '/demo/index.html' });
  const file = resolveRequest(path, root);
  if (!file) return send(res, 404, 'Not found');
  try {
    if (!(await containedIn(file, join(root, relative(root, file).split(sep)[0])))) return send(res, 404, 'Not found');
    const info = await stat(file);
    if (!info.isFile()) return send(res, 404, 'Not found'); // no directory listings
    const body = await readFile(file);
    return send(res, 200, req.method === 'HEAD' ? '' : body, { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream' });
  } catch {
    return send(res, 404, 'Not found');
  }
}

export function createGalleryServer({ root = PACKAGE_DIR, csp = 'gallery' } = {}) {
  // Only the two fixed policies: no caller text ever reaches the header.
  const policy = csp === 'gallery' ? CSP : csp === 'host' ? HOST_CSP : null;
  if (!policy) throw new TypeError(`Unknown CSP mode: ${String(csp)}. Use gallery or host.`);
  // The handler never rejects: any unexpected error becomes a 500 (or a closed socket).
  return createServer((req, res) => {
    res.csp = policy;
    handle(req, res, root).catch(() => {
      try {
        if (!res.headersSent) send(res, 500, 'Server error'); else res.destroy();
      } catch {
        res.destroy();
      }
    });
  });
}

/** Parse the command line: only --csp is accepted. */
export function parseArgs(argv = []) {
  const unknown = argv.filter(a => a !== '--csp');
  if (unknown.length) throw new TypeError(`Unknown option: ${unknown[0]}. Usage: gallery.mjs [--csp]`);
  return { csp: argv.includes('--csp') ? 'host' : 'gallery' };
}

export function main({ argv = [], port = Number(process.env.PORT ?? 4173), log = console.log } = {}) {
  const { csp } = parseArgs(argv);
  const server = createGalleryServer({ csp });
  server.listen(port, '127.0.0.1', () => log(`Design system gallery: http://127.0.0.1:${server.address().port}/demo/index.html${csp === 'host' ? ` (Content-Security-Policy: ${HOST_CSP})` : ''}`));
  return server;
}

if (import.meta.main) main({ argv: process.argv.slice(2) });
