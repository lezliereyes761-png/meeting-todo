export function createId() {
  if (typeof globalThis.crypto.randomUUID === 'function') return globalThis.crypto.randomUUID();
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}

function calendarDate(year, month, day) {
  if (!Number.isInteger(year) || year < 1) return null;
  const date = new Date(2000, 0, 1, 12);
  date.setFullYear(year, month - 1, day);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null;
  return date;
}

function parseDue(text, base) {
  const expressions = text.match(/\d{4}(?:[-/]\d{1,2}[-/]\d{1,2}|年\d{1,2}月\d{1,2}日?)|\d{1,2}月\d{1,2}日?|今天|明天|后天|(?:本周|下周|周)[一二三四五六日天]/g) || [];
  if (expressions.length === 0) return { due: '', issue: '缺少明确截止时间' };
  if (expressions.length > 1) return { due: '', issue: '发现多个日期表达，请确认截止日期' };

  const [expression] = expressions;
  const meetingDate = new Date(`${base}T12:00:00`);
  const numbers = (expression.match(/\d+/g) || []).map(Number);
  let date;
  if (numbers.length === 3) {
    date = calendarDate(...numbers);
  } else if (numbers.length === 2) {
    date = calendarDate(meetingDate.getFullYear(), ...numbers);
  } else if (['今天', '明天', '后天'].includes(expression)) {
    date = meetingDate;
    date.setDate(date.getDate() + ['今天', '明天', '后天'].indexOf(expression));
  } else {
    date = meetingDate;
    const weekday = expression.at(-1).replace('天', '日');
    const target = '一二三四五六日'.indexOf(weekday) + 1;
    const nextWeek = expression.startsWith('下周') ? 7 : 0;
    date.setDate(date.getDate() - (date.getDay() || 7) + target + nextWeek);
  }

  if (!date || !Number.isFinite(date.getTime())) return { due: '', issue: '日期无效，请填写截止日期' };
  const year = String(date.getFullYear()).padStart(4, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return { due: `${year}-${month}-${day}`, issue: '' };
}

export function parse(text,base){
 const names=[...new Set((text.match(/(?:参会人|参会人员|参与人)[：:]([^\n]+)/)?.[1]||'').split(/[、,，\s]+/).filter(Boolean))];
 const out=[];const re=/[^\n。；;]+/g;let m;
 while((m=re.exec(text))){const s=m[0].trim();if(!s||/^(参会|会议时间)/.test(s)||!/(负责|完成|提交|跟进|准备|安排|确认|整理|修复|上线|需要|待办|TODO|发送|交付)/i.test(s))continue;
 const explicit=s.match(/(?:由)?([\u4e00-\u9fa5A-Za-z]{2,8})(?:负责|跟进)/)?.[1]||s.match(/^([\u4e00-\u9fa5A-Za-z]{2,8})[：:]/)?.[1];const owners=names.filter(n=>s.includes(n));if(explicit&&!owners.includes(explicit))owners.push(explicit);
 const {due,issue}=parseDue(s,base);const issues=[];if(owners.length!==1)issues.push(owners.length?'多个人名，请确认归属':'缺少负责人');if(issue)issues.push(issue);if(/尽快|月底|之前|下午|上午|点|或者|可能/.test(s))issues.push('时间或表述可能存在歧义，请核对');
 out.push({id:createId(),task:s,owner:owners.join('、'),due,notes:'',done:false,source:s,offset:m.index+m[0].indexOf(s),created:Date.now()+out.length,issues,accepted:false});}
 return {names,items:out};
}
export const csv=rows=>'\uFEFF'+rows.map(r=>r.map(v=>'"'+String(v??'').replaceAll('"','""')+'"').join(',')).join('\r\n');
