// Asks Node's own resolver, for tools/test/boundaries-resolve.test.mjs (kept outside test/, so the test
// runner never starts it on its own). Usage: node resolve-probe.cjs <cases.json>
// with cases [{ "spec": "...", "mode": "import" | "require" }]. A copy of this file is placed in the folder that
// resolution starts from. Prints a JSON list: "ok" or the error code for each case.
'use strict';
const fs = require('node:fs');

if (!process.argv[2]) {
  console.error('usage: node resolve-probe.cjs <cases.json>');
  process.exit(2);
}
const cases = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
(async () => {
  const out = [];
  for (const c of cases) {
    try {
      if (c.mode === 'require') require.resolve(c.spec);
      else await import(c.spec);
      out.push('ok');
    } catch (e) {
      out.push(e.code || 'ERROR');
    }
  }
  process.stdout.write(JSON.stringify(out));
})();
