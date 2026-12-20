// The server must survive connections that are cut off at any moment: if it
// stopped, the app window would close and unsaved work would be lost.
import { spawn } from 'node:child_process';
import { connect } from 'node:net';

const PORT = 47198;
const server = spawn(process.execPath, ['server/serve.mjs', '--no-open', `--port=${PORT}`], { stdio: ['ignore', 'pipe', 'pipe'] });
let errors = '';
server.stderr.on('data', (d) => (errors += d));
await new Promise((ok) => server.stdout.once('data', ok));

const requests = [
  'CONNECT example.com:443 HTTP/1.1\r\nHost: example.com:443\r\n\r\n',
  'GET http://example.com/ HTTP/1.1\r\nHost: example.com\r\n\r\n',
  `GET / HTTP/1.1\r\nHost: 127.0.0.1:${PORT}\r\n\r\n`,
  'nonsense\r\n\r\n',
];
const cut = (text, wait) => new Promise((done) => {
  const s = connect(PORT, '127.0.0.1', () => {
    s.write(text);
    setTimeout(() => s.resetAndDestroy(), wait);
  });
  s.on('error', () => {});
  s.on('close', done);
});
for (let round = 0; round < 60 && server.exitCode === null; round++) {
  await Promise.all(requests.flatMap((r) => [0, 1, 3].map((wait) => cut(r, wait))));
}
await new Promise((r) => setTimeout(r, 200));
const alive = server.exitCode === null && (await fetch(`http://127.0.0.1:${PORT}/`).then((r) => r.ok, () => false));
server.kill();
console.log(alive ? 'ok   server survives 720 dropped connections' : `FAIL the server stopped\n${errors.slice(0, 600)}`);
process.exit(alive ? 0 : 1);
