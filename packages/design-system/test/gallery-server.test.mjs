import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { allowedHost, createGalleryServer, CSP, HOST_CSP, main, PACKAGE_DIR, parseArgs, resolveRequest } from '../scripts/gallery.mjs';

let server;
let port;

// Raw requests, so paths reach the server exactly as written (no client normalisation).
function get(path, method = 'GET') {
  return new Promise((resolvePromise, reject) => {
    const req = request({ host: '127.0.0.1', port, path, method }, res => {
      let body = '';
      res.on('data', chunk => { body += chunk; });
      res.on('end', () => resolvePromise({ status: res.statusCode, headers: res.headers, body }));
    });
    req.on('error', reject);
    req.end();
  });
}

// A raw HTTP/1.1 request over a socket: exact request line and headers. Resolves with the status code.
function raw(text, toPort = port) {
  return new Promise((resolvePromise, reject) => {
    const socket = connect(toPort, '127.0.0.1', () => socket.write(text));
    let data = '';
    socket.on('data', chunk => { data += chunk; });
    socket.on('end', () => resolvePromise(Number(/^HTTP\/1\.[01] (\d{3})/.exec(data)?.[1] ?? 0)));
    socket.on('error', reject);
  });
}
const line = (target, host = `127.0.0.1:${port}`) => `GET ${target} HTTP/1.1\r\n${host === null ? '' : `Host: ${host}\r\n`}Connection: close\r\n\r\n`;

before(async () => {
  server = createGalleryServer();
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  port = server.address().port;
});
after(() => new Promise(r => server.close(r)));

describe('gallery server', () => {
  it('serves the fonts as font/woff2 with nosniff, the fonts stylesheet and the licences, also under the host policy', async () => {
    const font = await get('/dist/fonts/inter-latin.woff2');
    assert.equal(font.status, 200);
    assert.equal(font.headers['content-type'], 'font/woff2');
    assert.equal(font.headers['x-content-type-options'], 'nosniff');
    assert.equal(font.headers['cross-origin-resource-policy'], 'same-origin');
    assert.match(CSP, /font-src 'self'/);
    for (const path of ['/dist/fonts.css', '/dist/fonts-inter.css', '/dist/fonts-soft.css', '/dist/fonts-editorial.css']) {
      const css = await get(path);
      assert.equal(css.status, 200, path);
      assert.equal(css.headers['content-type'], 'text/css; charset=utf-8', path);
    }
    const licence = await get('/dist/fonts/OFL-PlusJakartaSans.txt');
    assert.equal(licence.headers['content-type'], 'text/plain; charset=utf-8');
    assert.match(licence.body, /SIL OPEN FONT LICENSE/);
    const strict = createGalleryServer({ csp: 'host' });
    await new Promise(r => strict.listen(0, '127.0.0.1', r));
    try {
      const res = await new Promise((resolvePromise, reject) => {
        const req = request({ host: '127.0.0.1', port: strict.address().port, path: '/dist/fonts/plus-jakarta-sans-latin-ext.woff2', method: 'HEAD' }, resolvePromise);
        req.on('error', reject);
        req.end();
      });
      res.resume();
      assert.equal(res.statusCode, 200);
      assert.equal(res.headers['content-type'], 'font/woff2');
      assert.equal(res.headers['content-security-policy'], HOST_CSP);
    } finally {
      await new Promise(r => strict.close(r));
    }
  });

  it('serves the gallery and the built CSS with a strict CSP', async () => {
    const page = await get('/demo/index.html');
    assert.equal(page.status, 200);
    assert.equal(page.headers['content-type'], 'text/html; charset=utf-8');
    assert.equal(page.headers['content-security-policy'], CSP);
    assert.doesNotMatch(CSP, /unsafe-inline|unsafe-eval|\*/);
    assert.equal(page.headers['x-content-type-options'], 'nosniff');
    assert.match(page.body, /Design system gallery/);
    const styles = await get('/dist/design-system.css');
    assert.equal(styles.status, 200);
    assert.equal(styles.headers['content-type'], 'text/css; charset=utf-8');
    const script = await get('/demo/gallery.js', 'HEAD');
    assert.equal(script.status, 200);
    assert.equal(script.body, '');
  });

  it('redirects the root to the gallery', async () => {
    for (const path of ['/', '/demo', '/demo/']) {
      const res = await get(path);
      assert.equal(res.status, 302, path);
      assert.equal(res.headers.location, '/demo/index.html');
    }
  });

  it('refuses traversal, other folders, dotfiles, directories and missing files', async () => {
    for (const path of ['/demo/../package.json', '/demo/%2e%2e/package.json', '/dist/..%2f..%2fpackage.json', '/demo/..%5c..%5cpackage.json',
      '/tokens/foundation.tokens.json', '/package.json', '/demo/.hidden', '/.git/config', '/dist', '/demo/missing.html', '/demo/%00.html', '/demo/%E0%A4%A']) {
      const res = await get(path);
      assert.equal(res.status, 404, path);
      assert.equal(res.headers['content-security-policy'], CSP);
    }
  });

  it('only allows GET and HEAD', async () => {
    const res = await get('/demo/index.html', 'POST');
    assert.equal(res.status, 405);
    assert.equal(res.headers.allow, 'GET, HEAD');
  });

  it('maps paths inside the allowed folders only', () => {
    assert.equal(resolveRequest('/demo/index.html'), join(PACKAGE_DIR, 'demo', 'index.html'));
    assert.equal(resolveRequest('/dist/x/../../package.json'), null);
    assert.equal(resolveRequest('/src/base.css'), null);
  });

  it('starts on 127.0.0.1 and prints the URL', async () => {
    const lines = [];
    const started = main({ port: 0, log: line => lines.push(line) });
    await new Promise(r => started.on('listening', r));
    await new Promise(r => setImmediate(r));
    assert.equal(started.address().address, '127.0.0.1');
    assert.match(lines[0], /^Design system gallery: http:\/\/127\.0\.0\.1:\d+\/demo\/index\.html$/);
    await new Promise(r => started.close(r));
  });

  it('serves with exactly the strict host policy under --csp, and only accepts the fixed modes', async () => {
    assert.equal(HOST_CSP, "default-src 'self'");
    assert.doesNotMatch(CSP, /data:/);
    assert.deepEqual(parseArgs([]), { csp: 'gallery' });
    assert.deepEqual(parseArgs(['--csp']), { csp: 'host' });
    for (const bad of [['--csp=script-src *'], ['--port', '1'], ["--csp\r\nX-Evil: 1"]]) assert.throws(() => parseArgs(bad), TypeError);
    assert.throws(() => createGalleryServer({ csp: "default-src *" }), TypeError);
    assert.throws(() => createGalleryServer({ csp: '__proto__' }), TypeError);
    const lines = [];
    const host = main({ argv: ['--csp'], port: 0, log: l => lines.push(l) });
    await new Promise(r => host.on('listening', r));
    await new Promise(r => setImmediate(r));
    const hostPort = host.address().port;
    const fetchHost = path => new Promise((resolvePromise, reject) => {
      request({ host: '127.0.0.1', port: hostPort, path }, res => { res.resume(); res.on('end', () => resolvePromise(res)); }).on('error', reject).end();
    });
    assert.match(lines[0], /Content-Security-Policy: default-src 'self'/);
    for (const [path, type] of [['/demo/index.html', 'text/html; charset=utf-8'], ['/dist/masks/chevron.svg', 'image/svg+xml'], ['/dist/copy.js', 'text/javascript; charset=utf-8'], ['/dist/theme-switch.js', 'text/javascript; charset=utf-8'], ['/demo/favicon.svg', 'image/svg+xml']]) {
      const res = await fetchHost(path);
      assert.equal(res.statusCode, 200, path);
      assert.equal(res.headers['content-security-policy'], "default-src 'self'", path);
      assert.equal(res.headers['content-type'], type, path);
      assert.equal(res.headers['x-content-type-options'], 'nosniff', path);
    }
    assert.equal((await fetchHost('/nope')).headers['content-security-policy'], "default-src 'self'");
    await new Promise(r => host.close(r));
    assert.throws(() => main({ argv: ['--bogus'], port: 0, log: () => {} }), TypeError);
  });

  it('answers 400 to request targets URL parsing rejects, and keeps serving', async () => {
    for (const target of ['//', '//evil.test/demo/index.html', '///demo/index.html', 'http://evil.test/demo/index.html', '*']) {
      assert.equal(await raw(line(target)), 400, target);
    }
    assert.equal((await get('/demo/index.html')).status, 200);
  });

  it('refuses requests for another host (DNS rebinding) with 421', async () => {
    assert.equal(await raw(line('/demo/index.html', `evil.test:${port}`)), 421);
    assert.equal(await raw(line('/demo/index.html', '127.0.0.1:1')), 421);
    assert.equal(await raw(line('/demo/index.html', '127.0.0.1')), 421);
    assert.equal(await raw(line('/demo/index.html', `127.0.0.1:${port}.evil.test`)), 421);
    assert.equal(await raw(`GET /demo/index.html HTTP/1.0\r\n\r\n`), 421);
    assert.equal(await raw(line('/demo/index.html', `localhost:${port}`)), 200);
    assert.equal(await raw(line('/demo/index.html', `LocalHost:${port}`)), 200);
    assert.equal(allowedHost(undefined, 80), false);
    assert.equal(allowedHost(['127.0.0.1:80'], 80), false);
  });

  it('refuses files that a symbolic link places outside the served folders', async () => {
    const root = mkdtempSync(join(tmpdir(), 'ob-gallery-'));
    const outside = mkdtempSync(join(tmpdir(), 'ob-outside-'));
    try {
      mkdirSync(join(root, 'demo'));
      writeFileSync(join(root, 'demo', 'ok.html'), 'ok');
      writeFileSync(join(outside, 'secret.txt'), 'secret');
      symlinkSync(join(outside, 'secret.txt'), join(root, 'demo', 'leak.txt'));
      symlinkSync(outside, join(root, 'demo', 'dir'));
      const other = createGalleryServer({ root });
      await new Promise(r => other.listen(0, '127.0.0.1', r));
      const otherPort = other.address().port;
      try {
        assert.equal(await raw(line('/demo/ok.html', `127.0.0.1:${otherPort}`), otherPort), 200);
        assert.equal(await raw(line('/demo/leak.txt', `127.0.0.1:${otherPort}`), otherPort), 404);
        assert.equal(await raw(line('/demo/dir/secret.txt', `127.0.0.1:${otherPort}`), otherPort), 404);
      } finally {
        await new Promise(r => other.close(r));
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it('never rejects, even when writing the response throws', async () => {
    const rejections = [];
    const onRejection = reason => rejections.push(reason);
    process.on('unhandledRejection', onRejection);
    try {
      let destroyed = 0;
      const res = { headersSent: false, writeHead() { throw new Error('boom'); }, end() {}, destroy() { destroyed += 1; } };
      const req = { method: 'GET', url: '/demo/index.html', headers: { host: '127.0.0.1:1' }, socket: { localPort: 1 } };
      server.emit('request', req, res);
      await new Promise(r => setTimeout(r, 50));
      assert.equal(destroyed, 1);
      const sent = { headersSent: true, writeHead() {}, end() {}, destroy() { destroyed += 1; } };
      server.emit('request', { ...req, get method() { throw new Error('bad request object'); } }, sent);
      await new Promise(r => setTimeout(r, 20));
      assert.equal(destroyed, 2);
      assert.deepEqual(rejections, []);
    } finally {
      process.off('unhandledRejection', onRejection);
    }
  });
});
