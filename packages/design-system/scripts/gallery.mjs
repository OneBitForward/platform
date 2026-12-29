// Serves the design system gallery on 127.0.0.1 with Node's built-in http.
// Static files only, from demo/ and dist/; no directory listings; anything
// that resolves outside those folders is refused. Every response carries a
// strict Content-Security-Policy with no inline script or style.
//
//   npm run design-system:gallery            (port 4173, or PORT)

import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { dirname, extname, join, normalize, resolve, sep } from 'node:path';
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
};

export const CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "font-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');

const SECURITY_HEADERS = {
  'Content-Security-Policy': CSP,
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
  res.writeHead(status, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8', ...headers });
  res.end(body);
}

export function createGalleryServer({ root = PACKAGE_DIR } = {}) {
  return createServer(async (req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method not allowed', { Allow: 'GET, HEAD' });
    const path = new URL(req.url, 'http://localhost').pathname;
    if (path === '/' || path === '/demo' || path === '/demo/') return send(res, 302, '', { Location: '/demo/index.html' });
    const file = resolveRequest(req.url, root);
    if (!file) return send(res, 404, 'Not found');
    try {
      const info = await stat(file);
      if (!info.isFile()) return send(res, 404, 'Not found'); // no directory listings
      const body = await readFile(file);
      return send(res, 200, req.method === 'HEAD' ? '' : body, { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream' });
    } catch {
      return send(res, 404, 'Not found');
    }
  });
}

export function main({ port = Number(process.env.PORT ?? 4173), log = console.log } = {}) {
  const server = createGalleryServer();
  server.listen(port, '127.0.0.1', () => log(`Design system gallery: http://127.0.0.1:${server.address().port}/demo/index.html`));
  return server;
}

if (import.meta.main) main();
