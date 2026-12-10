import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parse,csv} from './public/parser.js';
test('人物、相对日期与来源偏移',()=>{const text='参会人：张三、李四\n张三负责明天提交方案。';const r=parse(text,'2026-11-06');assert.equal(r.items[0].owner,'张三');assert.equal(r.items[0].due,'2026-11-07');assert.equal(text.slice(r.items[0].offset,r.items[0].offset+r.items[0].source.length),r.items[0].source);});
test('多人和无日期必须核对',()=>{const r=parse('参会人：张三、李四\n张三和李四需要确认方案','2026-11-06');assert.ok(r.items[0].issues.length>=2);assert.equal(r.items[0].accepted,false);});
test('周与跨年日期',()=>{assert.equal(parse('张三负责下周一提交方案','2026-12-31').items[0].due,'2027-01-04');});
test('CSV 引号、逗号与换行',()=>assert.equal(csv([['表头','a,b','a"b','a\nb']]),'\uFEFF"表头","a,b","a""b","a\nb"'));

test('无效日期保持为空，闰年日期正常解析', () => {
  const invalid = parse('张三负责 2026-02-29 提交方案', '2026-01-01').items[0];
  assert.equal(invalid.due, '');
  assert.ok(invalid.issues.includes('日期无效，请填写截止日期'));
  const valid = parse('张三负责 2月29日 提交方案', '2028-01-01').items[0];
  assert.equal(valid.due, '2028-02-29');
});

test('不同形式的多个日期不会被任选为截止日期', () => {
  const item = parse('张三今天确认范围，下周五提交方案', '2026-11-06').items[0];
  assert.equal(item.due, '');
  assert.ok(item.issues.includes('发现多个日期表达，请确认截止日期'));
  assert.equal(item.accepted, false);
});
