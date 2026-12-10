import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline/promises';
import { access, mkdir, mkdtemp, readFile, rmdir, stat, unlink } from 'node:fs/promises';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const home = resolve(process.env.MEETING_TODO_HOME || dirname(fileURLToPath(import.meta.url)));
const temp = join(home, 'temp');
const output = join(home, 'transcripts');
const ffmpeg = join(home, 'bin', 'ffmpeg.exe');
const whisper = join(home, 'bin', 'whisper-cli.exe');
const modelPaths = ['ggml-small-q8_0.bin', 'ggml-small-q5_1.bin'].map((file) => join(home, 'models', file));

function run(executable, args) {
  return new Promise((resolveRun, rejectRun) => {
    const child = spawn(executable, args, {
      cwd: home,
      env: { ...process.env, TEMP: temp, TMP: temp, TMPDIR: temp },
      stdio: 'inherit',
    });
    child.once('error', rejectRun);
    child.once('exit', (code, signal) => {
      if (code === 0) resolveRun();
      else rejectRun(new Error('处理进程退出（' + (signal || code) + '）。'));
    });
  });
}

async function chooseAudio() {
  if (process.argv.length > 3) throw new Error('请一次选择一个音频文件。');
  if (process.argv[2]) return resolve(process.argv[2]);
  if (!process.stdin.isTTY) throw new Error('请提供一个音频文件路径。');
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const value = (await prompt.question('将音频文件拖到本窗口并按回车：')).trim();
    if (!value) throw new Error('没有选择音频文件。');
    return resolve(value.replace(/^"(.*)"$/, '$1'));
  } finally {
    prompt.close();
  }
}

async function main() {
  const audio = await chooseAudio();
  const supported = ['.m4a', '.mp3', '.wav', '.mp4', '.webm', '.ogg'];
  if (!supported.includes(extname(audio).toLowerCase())) {
    throw new Error('请选择 M4A、MP3、WAV、MP4、WebM 或 Ogg 文件。');
  }
  const source = await stat(audio).catch(() => null);
  if (!source?.isFile() || !source.size) throw new Error('找不到该音频文件，或文件为空。');

  try {
    await Promise.all([ffmpeg, whisper].map((file) => access(file)));
  } catch {
    throw new Error('D 盘缺少转写程序或模型，请先运行 Install-on-D.cmd。');
  }
  let model;
  for (const path of modelPaths) {
    if ((await stat(path).catch(() => null))?.isFile()) {
      model = path;
      break;
    }
  }
  if (!model) throw new Error('D 盘缺少模型，请先运行 Install-on-D.cmd。');

  await mkdir(temp, { recursive: true });
  await mkdir(output, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const outputDirectory = join(output, stamp + '-' + randomUUID().slice(0, 8));
  await mkdir(outputDirectory);
  const outputPrefix = join(outputDirectory, 'transcript');
  const scratch = await mkdtemp(join(temp, 'audio-'));
  const wav = join(scratch, 'source.wav');
  try {
    console.log('正在解码音频，临时文件保存在 ' + temp);
    await run(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-nostdin', '-i', audio,
      '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', wav]);
    console.log('正在使用 CPU 转写中文。时间取决于录音长度，请保持窗口打开。');
    await run(whisper, ['-m', model, '-f', wav, '-ng', '-t', '4', '-l', process.env.MEETING_LANGUAGE || 'zh', '-pp',
      '-otxt', '-osrt', '-of', outputPrefix]);
    const textPath = outputPrefix + '.txt';
    const text = await readFile(textPath, 'utf8').catch(() => '');
    if (!text.trim()) throw new Error('转写结束，但未生成可用文本，请检查录音中的人声。');
    console.log('转写完成，文本可粘贴到待办工具：');
    console.log(textPath);
    console.log('带时间戳的字幕：' + outputPrefix + '.srt');
  } finally {
    await unlink(wav).catch(() => {});
    await rmdir(scratch).catch(() => {});
  }
}

main().catch((error) => {
  console.error('转写失败：' + error.message);
  process.exitCode = 1;
});
