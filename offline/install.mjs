import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, existsSync } from 'node:fs';
import { copyFile, lstat, mkdir, readdir, rename, statfs, unlink } from 'node:fs/promises';
import { dirname, join, parse, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(process.env.MEETING_TODO_HOME || (existsSync('D:\\MeetingTodo-Local\\models')
  ? 'D:\\MeetingTodo-Local' : fileURLToPath(new URL('./MeetingTodo-Local', import.meta.url))));
const downloads = join(root, 'downloads');
const bin = join(root, 'bin');
const models = join(root, 'models');
const temp = join(root, 'temp');
const runtimes = join(root, 'runtimes');
const transcripts = join(root, 'transcripts');

const whisper = {
  name: 'Whisper.cpp CPU runtime',
  url: 'https://github.com/ggml-org/whisper.cpp/releases/download/b5454/whisper-bin-x64.zip',
  path: join(downloads, 'whisper-bin-x64-b5454.zip'),
  hash: '6ba69e3482d7826214f90a6a9c84ca07782aec1e1d0c6a7c30c994fd5d816ccb',
};
const ffmpeg = {
  name: 'FFmpeg 8.1.2 for Windows',
  url: 'https://www.gyan.dev/ffmpeg/builds/packages/ffmpeg-8.1.2-essentials_build.zip',
  path: join(downloads, 'ffmpeg-8.1.2-essentials_build.zip'),
  hash: 'db580001caa24ac104c8cb856cd113a87b0a443f7bdf47d8c12b1d740584a2ec',
};
const model = {
  name: 'Whisper small multilingual Q8 model',
  url: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small-q8_0.bin',
  mirrors: [
    'https://hf-mirror.com/ggerganov/whisper.cpp/resolve/main/ggml-small-q8_0.bin',
    'https://file-store.openmandriva.org/api/v1/file_stores/bcad8a2083f4e53d648d586b7dbc0cd673d8afad',
  ],
  path: join(models, 'ggml-small-q8_0.bin'),
  hash: '49c8fb02b65e6049d5fa6c04f81f53b867b5ec9540406812c643f177317f779f',
};
const fallbackModel = {
  name: 'Whisper small multilingual Q5 model (GitHub fallback, 181 MiB)',
  url: 'https://github.com/AccessDevops/S2Tui/releases/download/models-v1/ggml-small.bin',
  path: join(models, 'ggml-small-q5_1.bin'),
  hash: 'ae85e4a935d7a567bd102fe55afc16bb595bdb618e11b2fc7591bc08120411bb',
};

const childEnvironment = { ...process.env, TEMP: temp, TMP: temp, TMPDIR: temp };

async function safeDirectory(path) {
  await mkdir(path, { recursive: true });
  if (!(await lstat(path)).isDirectory()) throw Error('Directory is not a regular directory: ' + path);
}

function run(executable, args) {
  const result = spawnSync(executable, args, { cwd: root, env: childEnvironment, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw Error(executable + ' failed with exit code ' + result.status);
}

async function digest(path) {
  try {
    if (!(await lstat(path)).isFile()) throw Error('Expected a regular file: ' + path);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

async function download(asset) {
  const existing = await digest(asset.path);
  if (existing === asset.hash) return console.log('Verified existing: ' + asset.name);
  if (existing) throw Error('Existing file does not match the publisher checksum. Move it aside: ' + asset.path);

  const partial = asset.path + '.' + process.pid + '.partial';
  for (const url of [...(asset.mirrors ?? []), asset.url]) {
    const host = new URL(url).hostname;
    console.log('Downloading: ' + asset.name + ' from ' + host);
    try {
      run('curl.exe', ['-q', '--fail', '--location', '--connect-timeout', '10',
        '--speed-time', '45', '--speed-limit', '1024', '--max-time', '1200',
        '--proto', '=https', '--proto-redir', '=https', '--output', partial, url]);
      if (await digest(partial) !== asset.hash) throw Error('SHA-256 checksum mismatch');
    } catch (error) {
      await unlink(partial).catch((cleanup) => {
        if (cleanup.code !== 'ENOENT') throw cleanup;
      });
      console.error(host + ': ' + error.message);
      continue;
    }
    await rename(partial, asset.path);
    return;
  }
  throw Error('Download sources exhausted for ' + asset.name + '. Save the verified file to ' + asset.path + ' and retry.');
}

async function installModel() {
  const installedHash = await digest(model.path);
  if (installedHash === model.hash) return console.log('Verified existing: ' + model.name);
  if (installedHash) throw Error('Existing model does not match the publisher checksum. Move it aside: ' + model.path);
  if (await digest(fallbackModel.path) === fallbackModel.hash) {
    return console.log('Verified existing: ' + fallbackModel.name);
  }
  try {
    await download(model);
  } catch (error) {
    console.error(error.message);
    console.log('Trying the smaller multilingual Q5 model from GitHub.');
    await download(fallbackModel);
  }
}

async function locate(rootPath, name) {
  for (const entry of await readdir(rootPath, { withFileTypes: true })) {
    const path = join(rootPath, entry.name);
    if (entry.isFile() && entry.name.toLowerCase() === name) return path;
    if (entry.isDirectory()) {
      const result = await locate(path, name);
      if (result) return result;
    }
  }
  return undefined;
}

async function extract(asset, folder, executable) {
  const target = join(runtimes, folder);
  await safeDirectory(target);
  run('tar.exe', ['-xf', asset.path, '-C', target]);
  const path = await locate(target, executable);
  if (!path) throw Error('Executable missing from archive: ' + executable);
  return path;
}

async function install() {
  if (process.platform !== 'win32' || process.arch !== 'x64') throw Error('Requires 64-bit Windows on an Intel or AMD processor.');
  if (Number(process.versions.node.split('.')[0]) < 20) throw Error('Requires Node.js 20 or newer.');
  if (process.argv.includes('--plan')) {
    for (const asset of [whisper, ffmpeg, model, fallbackModel]) console.log(asset.name + ' -> ' + asset.path);
    console.log('Temporary files: ' + temp + '\nTranscripts: ' + transcripts);
    return;
  }
  console.log('Install location: ' + root);
  const space = await statfs(parse(root).root, { bigint: true });
  if (space.bavail * space.bsize < 2n * 1024n ** 3n) throw Error('Installation needs 2 GiB free on the selected drive.');
  for (const directory of [root, downloads, bin, models, temp, runtimes, transcripts]) await safeDirectory(directory);
  for (const asset of [whisper, ffmpeg]) await download(asset);
  await installModel();

  const whisperPath = await extract(whisper, 'whisper-b5454', 'whisper-cli.exe');
  const decoderPath = await extract(ffmpeg, 'ffmpeg-8.1.2', 'ffmpeg.exe');
  const whisperDirectory = dirname(whisperPath);
  for (const entry of await readdir(whisperDirectory, { withFileTypes: true })) {
    if (entry.isFile() && /^(whisper-cli\.exe|.+\.dll)$/i.test(entry.name)) {
      await copyFile(join(whisperDirectory, entry.name), join(bin, entry.name));
    }
  }
  await copyFile(decoderPath, join(bin, 'ffmpeg.exe'));
  const portableRuntime = fileURLToPath(new URL('../runtime/', import.meta.url));
  if (existsSync(join(portableRuntime, 'node.exe'))) {
    const destination = join(root, 'runtime');
    await safeDirectory(destination);
    for (const file of ['node.exe', 'Node-LICENSE.rtf']) {
      await copyFile(join(portableRuntime, file), join(destination, file));
    }
  }
  run(join(bin, 'ffmpeg.exe'), ['-version']);
  run(join(bin, 'whisper-cli.exe'), ['--help']);
  for (const launcher of ['Transcribe-Local.cmd', 'transcribe.mjs']) {
    const source = fileURLToPath(new URL('./' + launcher, import.meta.url));
    const destination = join(root, launcher);
    if (source.toLowerCase() !== destination.toLowerCase()) await copyFile(source, destination);
  }
  console.log('\nInstalled and binaries checked: ' + root);
  console.log('Drag an audio file onto ' + join(root, 'Transcribe-Local.cmd') + ' to try offline transcription.');
}

try {
  await install();
} catch (error) {
  console.error('\nInstallation stopped: ' + error.message);
  console.error('Check the installation directory and network connection, then retry.');
  process.exitCode = 1;
}
