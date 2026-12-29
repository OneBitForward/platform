import assert from 'node:assert/strict';
import { request } from 'node:http';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createGalleryServer, CSP, main, PACKAGE_DIR, resolveRequest } from '../scripts/gallery.mjs';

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

before(async () => {
  server = createGalleryServer();
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  port = server.address().port;
});
after(() => new Promise(r => server.close(r)));

describe('gallery server', () => {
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
});
