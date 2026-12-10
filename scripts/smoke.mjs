import { once } from 'node:events';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';

const dirname = process.argv[2];
const expected = '张三负责明天提交方案。';
let upstreamRequests = 0;
let m4aRequests = 0;
const upstream = createServer(async (request, response) => {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  const body = Buffer.concat(chunks).toString('utf8');
  assert.equal(request.headers.authorization, 'Bearer test-only');
  assert.match(body, /name="model"\r\n\r\nmock-model/);
  assert.match(body, /Content-Type: audio\/(mpeg|webm|mp4|ogg)/);
  assert.match(body, /filename="meeting\.(mp3|webm|mp4|m4a|ogg)"/);
  if (body.includes('filename="meeting.m4a"')) {
    assert.match(body, /filename="meeting\.m4a"\r\nContent-Type: audio\/mp4\r\n/);
    m4aRequests++;
  }
  upstreamRequests++;
  response.writeHead(200, { 'Content-Type': 'application/json' });
  response.end(JSON.stringify({ text: expected }));
});
upstream.listen(0, '127.0.0.1');
await once(upstream, 'listening');

async function withApp(port, configured, run) {
  const child = spawn(process.execPath, ['server.mjs'], {
    cwd: dirname,
    env: {
      ...process.env,
      HOST: '127.0.0.1',
      PORT: String(port),
      TRANSCRIPTION_API_KEY: configured ? 'test-only' : '',
      TRANSCRIPTION_URL: `http://127.0.0.1:${upstream.address().port}/transcriptions`,
      TRANSCRIPTION_MODEL: 'mock-model',
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  try {
    await Promise.race([
      once(child.stdout, 'data'),
      once(child, 'exit').then(([code]) => { throw Error(`app exited: ${code}`); }),
    ]);
    await run(`http://127.0.0.1:${port}`);
  } finally {
    child.kill();
  }
}

try {
  await withApp(18743, false, async (url) => {
    const page = await fetch(url + '/');
    assert.equal(page.status, 200);
    const html = await page.text();
    assert.match(html, /会议记录/);
    assert.match(html, /accept="[^"]*\.m4a/);
    for (const asset of ['/app.js', '/parser.js', '/style.css', '/healthz']) {
      assert.equal((await fetch(url + asset)).status, 200);
    }
    assert.equal((await fetch(url + '/server.mjs')).status, 404);
    const result = await fetch(url + '/api/transcribe', { method: 'POST', body: 'dummy' });
    assert.equal(result.status, 503);
    assert.match(await result.text(), /TRANSCRIPTION_API_KEY/);
  });
  await withApp(18744, true, async (url) => {
    for (const type of ['audio/mpeg', 'audio/m4a', 'audio/x-m4a', 'audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg']) {
      const result = await fetch(url + '/api/transcribe', {
        method: 'POST', headers: { 'Content-Type': type }, body: 'fake audio',
      });
      assert.equal(result.status, 200);
      assert.deepEqual(await result.json(), { text: expected });
    }
    const blocked = await fetch(url + '/api/transcribe', {
      method: 'POST', headers: { 'Sec-Fetch-Site': 'cross-site' }, body: 'dummy',
    });
    assert.equal(blocked.status, 403);
    const unsupported = await fetch(url + '/api/transcribe', { method: 'POST', body: 'dummy' });
    assert.equal(unsupported.status, 415);
    assert.equal(upstreamRequests, 6);
    assert.equal(m4aRequests, 2);
  });
  console.log('Smoke checks passed: pages, health, missing key, audio proxy including M4A, invalid uploads.');
} finally {
  upstream.close();
}
