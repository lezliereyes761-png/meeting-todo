import { createId, parse, csv } from './parser.js';

const $ = (id) => document.getElementById(id);
const STORAGE_KEY = 'meeting-actions-v1';
const AUDIO_LIMIT = 25 * 1024 * 1024;
const editableMeetingFields = ['title', 'date', 'text', 'transcript'];
const filters = ['owner', 'due', 'status', 'search'];

let meetings = [];
let activeId;
let playbackUrl;
let recording;
let extracting = false;
const sessionAudio = new Map();
const transcribing = new Set();

function today() {
  const date = new Date();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

function message(text) {
  $('message').textContent = text;
}

function save() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(meetings));
    $('storageWarning').textContent = '';
  } catch {
    $('storageWarning').textContent = '浏览器未能保存数据，请及时导出待办。';
  }
}

function activeMeeting() {
  return meetings.find((meeting) => meeting.id === activeId);
}

function newMeeting(fields = {}) {
  const meeting = {
    id: createId(), title: '未命名会议', date: today(), text: '',
    transcript: '', names: [], items: [], ...fields,
  };
  meetings.push(meeting);
  showMeeting(meeting.id);
  save();
  return meeting;
}

function updateMeetingOptions() {
  const select = $('meetings');
  select.replaceChildren(...meetings.map(({ id, title }) => new Option(title || '未命名会议', id)));
  select.value = activeId;
}

function showMeeting(id) {
  activeId = id;
  const meeting = activeMeeting();
  message('');
  $('file').value = '';
  for (const field of editableMeetingFields) $(field).value = meeting[field] || '';
  updateMeetingOptions();
  refreshAudio();
  render();
}

function updateOwnerFilter(items) {
  const select = $('owner');
  const selected = select.value;
  const owners = [...new Set(items.flatMap((item) => item.owner.split('、').filter(Boolean)))];
  select.replaceChildren(new Option('全部负责人', ''), ...owners.map((name) => new Option(name, name)));
  select.value = owners.includes(selected) ? selected : '';
}

function matchesFilters(item) {
  const owner = $('owner').value;
  const date = $('due').value;
  const status = $('status').value;
  const search = $('search').value.trim().toLowerCase();
  if (owner && !item.owner.split('、').includes(owner)) return false;
  if (date && item.due !== date) return false;
  if (status === 'pending' && item.accepted) return false;
  if (status === 'open' && (!item.accepted || item.done)) return false;
  if (status === 'done' && !item.done) return false;
  return [item.task, item.owner, item.notes].join(' ').toLowerCase().includes(search);
}

function compareItems(a, b) {
  const sort = $('sort').value;
  if (sort === 'created') return a.created - b.created;
  if (sort === 'task') return a.task.localeCompare(b.task, 'zh-CN');
  return (a.due || '9999').localeCompare(b.due || '9999') || a.created - b.created;
}

function updateCompletion(items) {
  const done = items.filter((item) => item.done).length;
  $('count').textContent = `${done} / ${items.length}`;
  $('completion').textContent = done > 0 && done === items.length ? '✓ 全部完成' : '';
}

function button(label, onclick) {
  const control = document.createElement('button');
  control.textContent = label;
  control.addEventListener('click', onclick);
  return control;
}

function locateSource(item) {
  const input = $(item.sourceType === 'audio' ? 'transcript' : 'text');
  let offset = item.offset;
  if (input.value.slice(offset, offset + item.source.length) !== item.source) {
    offset = input.value.indexOf(item.source);
    if (offset === -1 || input.value.indexOf(item.source, offset + 1) !== -1) {
      message('原文已编辑，无法定位唯一匹配。待办中已保留来源片段。');
      return;
    }
  }
  if (item.sourceType === 'audio') $('audioInput').open = true;
  input.focus();
  input.setSelectionRange(offset, offset + item.source.length);
  input.scrollIntoView({ block: 'center' });
  message('已定位原文');
}

function itemCard(item, meeting) {
  const card = document.createElement('section');
  const actions = document.createElement('div');
  const warning = document.createElement('p');
  const completion = document.createElement('input');
  const completionLabel = document.createElement('label');
  actions.className = 'actions';
  warning.className = 'warning';
  completion.type = 'checkbox';
  completionLabel.append(completion, '已完成');

  const accept = button('确认并采纳', () => {
    if (!item.task.trim()) {
      message('任务描述不能为空');
      card.querySelector('input').focus();
      return;
    }
    if ((!item.owner.trim() || !item.due) && !confirm('负责人或日期缺失，确认按当前内容采纳？')) return;
    item.accepted = true;
    message('');
    save();
    render();
  });

  function updateCard() {
    card.classList.toggle('pending', !item.accepted);
    card.classList.toggle('done', item.done);
    warning.hidden = item.accepted;
    accept.hidden = item.accepted;
    completion.checked = item.done;
    completion.disabled = !item.accepted;
    if (!item.accepted) {
      const issues = new Set(item.issues);
      if (!item.owner.trim()) issues.add('缺少负责人');
      if (!item.due) issues.add('缺少明确截止时间');
      warning.textContent = issues.size ? `待确认 · ${[...issues].join('；')}` : '待确认 · 请核对当前内容';
    }
  }

  function field(labelText, name, type = 'text') {
    const label = document.createElement('label');
    label.textContent = labelText;
    const input = document.createElement(type === 'textarea' ? 'textarea' : 'input');
    if (type === 'textarea') input.rows = 2;
    else input.type = type;
    input.value = item[name];
    input.addEventListener('input', () => {
      item[name] = input.value;
      item.accepted = false;
      item.done = false;
      save();
      // Keep the card mounted while editing, including when the next click confirms the task.
      updateCard();
      updateCompletion(meeting.items);
    });
    label.append(input);
    return label;
  }

  completion.addEventListener('change', () => {
    item.done = completion.checked;
    message('');
    save();
    render();
  });
  actions.append(completionLabel, accept, button('删除', () => {
    if (!confirm('删除此待办？')) return;
    meeting.items = meeting.items.filter(({ id }) => id !== item.id);
    message('');
    save();
    render();
  }));

  const fields = document.createElement('div');
  fields.className = 'fields';
  fields.append(field('负责人', 'owner'), field('截止日期', 'due', 'date'));
  card.className = 'card';
  card.append(field('任务描述', 'task'), fields, field('备注', 'notes', 'textarea'), warning, actions);
  if (item.source) {
    const source = button(`↗ 原文：${item.source}`, () => locateSource(item));
    source.className = 'source';
    card.append(source);
  }
  updateCard();
  return card;
}

function render(focusId) {
  const meeting = activeMeeting();
  const items = meeting.items;
  $('people').textContent = `参会人：${meeting.names.join('、') || '尚未识别'}`;
  updateOwnerFilter(items);
  updateCompletion(items);
  let nextFocus;
  const cards = items.filter(matchesFilters).sort(compareItems).map((item) => {
    const card = itemCard(item, meeting);
    if (item.id === focusId) nextFocus = card.querySelector('input');
    return card;
  });
  const list = $('list');
  list.replaceChildren(...cards);
  if (!cards.length) {
    const empty = document.createElement('div');
    empty.className = 'empty';
    empty.textContent = items.length ? '没有匹配的待办项' : '还没有行动项。输入记录或手动新增。';
    list.append(empty);
  }
  nextFocus?.focus();
}

async function extract(fromAudio = false) {
  if (extracting) return;
  const meeting = activeMeeting();
  const source = fromAudio ? meeting.transcript : meeting.text;
  const date = meeting.date || today();
  if (!source.trim()) {
    message('请先输入会议记录或完成音频转写');
    return;
  }
  extracting = true;
  $('parse').disabled = $('audioParse').disabled = $('demo').disabled = true;
  message('正在解析记录…');
  try {
    await new Promise((resolve) => setTimeout(resolve, 50));
    if (!meetings.includes(meeting)) return;
    const result = parse(source, date);
    meeting.names = [...new Set([...meeting.names, ...result.names])];
    meeting.items.push(...result.items.map((item) => ({ ...item, sourceType: fromAudio ? 'audio' : 'text' })));
    save();
    if (meeting === activeMeeting()) {
      render();
      message(result.items.length
        ? `生成 ${result.items.length} 条待办，请核对后采纳。`
        : '未找到明确的行动句，请补充负责人、任务和时间，或手动新增。');
    }
  } catch {
    if (meeting === activeMeeting()) message('解析失败，请检查文本并重试');
  } finally {
    extracting = false;
    $('parse').disabled = $('audioParse').disabled = $('demo').disabled = false;
  }
}

function resetFilters() {
  for (const field of filters) $(field).value = '';
  $('sort').value = 'due';
}

function addItem() {
  const item = {
    id: createId(), task: '', owner: '', due: '', notes: '', done: false,
    source: '', offset: 0, created: Date.now(), issues: [], accepted: false,
  };
  activeMeeting().items.push(item);
  if (!matchesFilters(item)) resetFilters();
  message('');
  save();
  render(item.id);
}

function deleteMeeting() {
  if (!confirm('删除当前会议及其清单？')) return;
  sessionAudio.delete(activeId);
  meetings = meetings.filter((meeting) => meeting.id !== activeId);
  if (meetings.length) {
    showMeeting(meetings[0].id);
    save();
  } else {
    newMeeting();
  }
}

function clearMeetings() {
  if (!confirm('永久清空所有会议和待办？建议先导出。')) return;
  sessionAudio.clear();
  meetings = [];
  resetFilters();
  newMeeting();
  message('全部数据已清空');
}

function escapeMarkdown(value) {
  return String(value).replace(/[\\`*_{}\[\]<>#|]/g, '\\$&').replace(/\r?\n/g, ' / ');
}

function download(format) {
  const meeting = activeMeeting();
  const items = meeting.items.filter((item) => item.accepted);
  if (!items.length) {
    message('尚无已采纳条目，请先确认待办');
    return;
  }
  const rows = [
    ['任务描述', '负责人', '截止时间', '备注', '完成状态', '来源原文'],
    ...items.map((item) => [item.task, item.owner, item.due, item.notes, item.done ? '已完成' : '未完成', item.source]),
  ];
  const markdown = () => `# ${escapeMarkdown(meeting.title)}\n\n` + items.map((item) => [
    `- [${item.done ? 'x' : ' '}] ${escapeMarkdown(item.task)}`,
    `  - 负责人：${escapeMarkdown(item.owner)}；截止：${item.due || '未指定'}`,
    `  - 备注：${escapeMarkdown(item.notes)}`,
    `  - 原文：${escapeMarkdown(item.source)}`,
  ].join('\n')).join('\n\n');
  const mime = format === 'csv' ? 'text/csv' : 'text/markdown';
  const text = format === 'csv' ? csv(rows) : markdown();
  const url = URL.createObjectURL(new Blob([text], { type: mime + ';charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = (meeting.title.trim() || '会议待办').replace(/[\\/:*?"<>|]/g, '_') + '.' + format;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function updateAudioControls() {
  const button = $('record');
  button.disabled = !!recording && (recording.meetingId !== activeId || recording.state !== 'recording');
  button.textContent = recording?.state === 'recording' && recording.meetingId === activeId
    ? '■ 停止录音' : '● 开始录音';
  $('transcribe').disabled = transcribing.has(activeId);
}

function refreshAudio() {
  const audio = $('audio');
  if (playbackUrl) URL.revokeObjectURL(playbackUrl);
  const clip = sessionAudio.get(activeId);
  playbackUrl = clip ? URL.createObjectURL(clip) : undefined;
  if (playbackUrl) audio.src = playbackUrl;
  else {
    audio.removeAttribute('src');
    audio.load();
  }
  audio.hidden = !clip;
  updateAudioControls();
}

function uploadAudio() {
  const file = $('file').files[0];
  if (!file) return;
  if (!file.size || file.size > AUDIO_LIMIT || !/\.(mp3|m4a)$/i.test(file.name)) {
    $('file').value = '';
    message('请选择非空的 MP3 或 M4A 文件，大小不超过 25 MB。');
    return;
  }
  const playbackType = /\.m4a$/i.test(file.name) ? 'audio/mp4' : 'audio/mpeg';
  sessionAudio.set(activeId, new File([file], file.name, { type: playbackType }));
  refreshAudio();
  message(`已选择音频：${file.name}`);
}

async function recordAudio() {
  if (recording) {
    if (recording.meetingId === activeId && recording.state === 'recording') {
      recording.state = 'stopping';
      recording.recorder.stop();
      updateAudioControls();
    }
    return;
  }
  const meetingId = activeId;
  recording = { meetingId, state: 'starting' };
  updateAudioControls();
  let stream;
  function release() {
    stream?.getTracks().forEach((track) => track.stop());
    recording = undefined;
    updateAudioControls();
  }
  try {
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
      release();
      message('录音需要支持麦克风的浏览器，并通过 localhost 或 HTTPS 访问。');
      return;
    }
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    if (meetingId !== activeId) {
      release();
      return;
    }
    const recorder = new MediaRecorder(stream);
    const chunks = [];
    let bytes = 0;
    let failed = false;
    recorder.ondataavailable = ({ data }) => {
      bytes += data.size;
      if (bytes <= AUDIO_LIMIT) chunks.push(data);
      else if (recorder.state === 'recording') recorder.stop();
    };
    recorder.onerror = () => {
      failed = true;
      if (meetingId === activeId) message('录音失败，请重试或上传 MP3、M4A 文件。');
    };
    recorder.onstop = () => {
      release();
      if (failed) return;
      if (!bytes || bytes > AUDIO_LIMIT) {
        if (meetingId === activeId) message('录音为空或超过 25 MB，请重新录制。');
        return;
      }
      if (!meetings.some(({ id }) => id === meetingId)) return;
      const clip = new Blob(chunks, { type: recorder.mimeType || chunks[0].type });
      sessionAudio.set(meetingId, clip);
      if (meetingId === activeId) {
        $('file').value = '';
        refreshAudio();
        message('录音完成，可试听或转写。');
      }
    };
    recorder.start(1000);
    recording = { meetingId, state: 'recording', recorder };
    updateAudioControls();
    message('正在录音…');
  } catch {
    release();
    if (meetingId === activeId) message('无法录音，请允许麦克风权限，或上传 MP3、M4A 文件。');
  }
}

async function transcribeAudio() {
  const meeting = activeMeeting();
  const clip = sessionAudio.get(meeting.id);
  if (!clip) {
    message('请先上传或录制音频');
    return;
  }
  if (transcribing.has(meeting.id)) return;
  const original = meeting.transcript;
  transcribing.add(meeting.id);
  updateAudioControls();
  message('正在转写音频…');
  try {
    const response = await fetch('/api/transcribe', {
      method: 'POST',
      headers: { 'Content-Type': /\.m4a$/i.test(clip.name ?? '') ? 'audio/m4a' : clip.type || 'audio/mpeg' },
      body: clip,
    });
    if (!response.ok) throw new Error((await response.text()).trim() || `转写请求失败（${response.status}）`);
    const { text } = await response.json();
    if (typeof text !== 'string' || !text.trim()) throw new Error('未识别到可用的语音内容');
    if (!meetings.includes(meeting)) return;
    if (meeting.transcript !== original && meeting === activeMeeting()
      && !confirm('转写期间编辑了文本，是否用新的转写结果替换？')) {
      message('已保留当前转写文本');
      return;
    }
    if (meeting.transcript !== original && meeting !== activeMeeting()) return;
    meeting.transcript = text;
    save();
    if (meeting === activeMeeting()) {
      $('transcript').value = text;
      message('音频转写完成，请核对后生成待办。');
    }
  } catch (error) {
    if (meeting === activeMeeting()) message(error.message || '音频转写失败');
  } finally {
    transcribing.delete(meeting.id);
    updateAudioControls();
  }
}

for (const field of editableMeetingFields) {
  $(field).addEventListener('input', () => {
    activeMeeting()[field] = $(field).value;
    if (field === 'title') updateMeetingOptions();
    save();
  });
}

$('meetings').onchange = () => showMeeting($('meetings').value);
$('new').onclick = () => newMeeting();
$('importText').onchange = async () => {
  const file = $('importText').files[0];
  if (!file) return;
  try {
    const text = await file.text();
    if (!text.trim()) return message('文件中没有文本');
    newMeeting({ title: file.name.replace(/\.txt$/i, ''), text });
    message('已导入转写稿。请核对会议日期，再提取待办。');
  } catch {
    message('读取失败，请重新选择 UTF-8 文本文件。');
  } finally {
    $('importText').value = '';
  }
};
$('parse').onclick = () => extract();
$('audioParse').onclick = () => extract(true);
$('add').onclick = addItem;
$('reset').onclick = () => {
  resetFilters();
  message('');
  render();
};
$('remove').onclick = deleteMeeting;
$('clear').onclick = clearMeetings;
$('csv').onclick = () => download('csv');
$('md').onclick = () => download('md');
$('demo').onclick = () => {
  newMeeting({
    title: '产品周会 · 行动跟进',
    text: [
      '参会人：张三、李四、王敏',
      '张三负责明天提交首页设计稿。',
      '李四负责下周五完成接口联调。',
      '王敏和张三需要确认发布方案。',
    ].join('\n'),
  });
  extract();
};
$('file').onchange = uploadAudio;
$('record').onclick = recordAudio;
$('transcribe').onclick = transcribeAudio;
for (const field of [...filters, 'sort']) {
  $(field).oninput = () => {
    message('');
    render();
  };
}

if (matchMedia('(max-width: 800px)').matches) document.querySelector('.filters').open = false;
try {
  meetings = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
  if (!Array.isArray(meetings)) throw new Error('无效的本地数据');
} catch {
  meetings = [];
  $('storageWarning').textContent = '无法读取本地数据，已打开空白工作区。';
}
if (meetings.length) showMeeting(meetings[0].id);
else newMeeting();
