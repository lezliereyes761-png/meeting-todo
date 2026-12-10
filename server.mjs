import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';

const host = process.env.HOST || '127.0.0.1';
const port = Number(process.env.PORT || '3000');
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  console.error('PORT must be an integer from 1 to 65535.');
  process.exit(1);
}

const maxAudioBytes = 25 * 1024 * 1024;
const audioExtensions = new Map([
  ['audio/mpeg', 'mp3'],
  ['audio/mp3', 'mp3'],
  ['audio/m4a', 'm4a'],
  ['audio/x-m4a', 'm4a'],
  ['audio/mp4', 'mp4'],
  ['video/mp4', 'mp4'],
  ['audio/webm', 'webm'],
  ['video/webm', 'webm'],
  ['audio/ogg', 'ogg'],
  ['application/ogg', 'ogg'],
]);
const assets = new Map([
  ['/', ['index.html', 'text/html']],
  ['/app.js', ['app.js', 'text/javascript']],
  ['/parser.js', ['parser.js', 'text/javascript']],
  ['/style.css', ['style.css', 'text/css']],
]);

function sendText(response, status, message) {
  response.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' });
  response.end(message);
}

function rejectUpload(request, response, status, message) {
  request.resume();
  sendText(response, status, message);
}

async function transcribe(request, response) {
  const site = request.headers['sec-fetch-site'];
  if (site && site !== 'same-origin' && site !== 'none') {
    return rejectUpload(request, response, 403, '请从本工具页面提交音频');
  }
  const key = process.env.TRANSCRIPTION_API_KEY;
  if (!key) {
    return rejectUpload(request, response, 503, '请先设置 TRANSCRIPTION_API_KEY 并重启服务');
  }
  const type = (request.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  const extension = audioExtensions.get(type);
  if (!extension) {
    return rejectUpload(request, response, 415, '请选择 MP3、M4A、WebM、MP4 或 Ogg 音频');
  }
  if (Number(request.headers['content-length']) > maxAudioBytes) {
    return rejectUpload(request, response, 413, '音频超过 25 MB');
  }
  const chunks = [];
  let length = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    length += chunk.length;
    if (length > maxAudioBytes) {
      return rejectUpload(request, response, 413, '音频超过 25 MB');
    }
    chunks.push(chunk);
  }
  if (!length) return sendText(response, 400, '音频文件为空');

  const form = new FormData();
  const upstreamType = extension === 'm4a' ? 'audio/mp4' : type;
  form.append('file', new Blob(chunks, { type: upstreamType }), `meeting.${extension}`);
  form.append('model', process.env.TRANSCRIPTION_MODEL || 'whisper-1');
  try {
    const upstream = await fetch(
      process.env.TRANSCRIPTION_URL || 'https://api.openai.com/v1/audio/transcriptions',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}` },
        body: form,
        redirect: 'error',
        signal: AbortSignal.timeout(120_000),
      },
    );
    if (!upstream.ok) {
      await upstream.body?.cancel();
      return sendText(response, 502, `转写服务返回错误（${upstream.status}），请检查配置或稍后重试`);
    }
    const result = await upstream.json();
    if (typeof result.text !== 'string' || !result.text.trim()) {
      return sendText(response, 502, '转写服务没有返回可用文本，请检查音频或服务配置');
    }
    response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    response.end(JSON.stringify({ text: result.text }));
  } catch (error) {
    if (error.name === 'TimeoutError') return sendText(response, 504, '转写超时，请缩短音频后重试');
    return sendText(response, 502, '无法连接转写服务或读取结果，请检查配置后重试');
  }
}

const server = createServer(async (request, response) => {
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Cache-Control', 'no-store');
  const path = request.url.split('?')[0];
  try {
    if (path === '/api/transcribe') {
      if (request.method === 'POST') return await transcribe(request, response);
      response.setHeader('Allow', 'POST');
      return sendText(response, 405, 'Method Not Allowed');
    }

    if (request.method !== 'GET' && request.method !== 'HEAD') {
      response.setHeader('Allow', 'GET, HEAD');
      return sendText(response, 405, 'Method Not Allowed');
    }
    if (path === '/healthz') return sendText(response, 200, 'ok');
    const asset = assets.get(path);
    if (!asset) return sendText(response, 404, 'Not Found');
    const [file, mime] = asset;
    const body = await readFile(new URL(`./public/${file}`, import.meta.url));
    response.writeHead(200, { 'Content-Type': `${mime}; charset=utf-8` });
    response.end(request.method === 'HEAD' ? undefined : body);
  } catch (error) {
    if (request.aborted || response.destroyed) return;
    console.error(error);
    if (!response.headersSent) sendText(response, 500, '服务处理失败，请稍后重试');
    else response.end();
  }
});

server.on('error', (error) => {
  if (error.code === 'EADDRINUSE') {
    console.error(`Port ${port} is already in use. Stop the other service or change PORT.`);
  } else {
    console.error(error);
  }
  process.exitCode = 1;
});

server.listen(port, host, () => {
  const displayHost = host === '0.0.0.0' ? '127.0.0.1' : host.includes(':') ? `[${host}]` : host;
  console.log(`Meeting To-do is running at http://${displayHost}:${port}`);
});
