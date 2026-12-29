// A loopback TCP listener for tools/test/run-tasks.test.mjs (kept outside test/, so the test runner never
// starts it on its own). It prints its port, then appends the first line of
// every request it receives to the log file named by argv[2], and never answers. Values arrive only through
// argv; nothing is built into source text.
'use strict';
const fs = require('node:fs');
const net = require('node:net');

const log = process.argv[2];
if (!log) {
  console.error('usage: node listener.cjs <log-file>');
  process.exit(2);
}
const server = net.createServer(socket => {
  socket.on('error', () => {});
  socket.once('data', data => {
    fs.appendFileSync(log, `${data.toString().split('\r\n')[0]}\n`);
    socket.destroy();
  });
});
server.listen(0, '127.0.0.1', () => console.log(server.address().port));
