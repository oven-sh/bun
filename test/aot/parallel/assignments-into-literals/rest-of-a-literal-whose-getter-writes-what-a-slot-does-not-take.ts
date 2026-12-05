// The getter stores what the slots of `c`, `d` and `e` do not take. The rest of a pattern read them behind it as what was stored (https://github.com/oven-sh/WebKit/pull/1107).
// STATISTIC: OwnKeyWalksExpanded >= 1
const show = (value: any) => JSON.stringify(value, (_, held) => held === undefined ? "undefined" : typeof held === "number" && held !== held ? "NaN" : held);
interface Line { a: number; readonly b: number; c: number; d: boolean; e: { x: number } }
class Held implements Line {
  a = 1;
  get b() { return 1; }
  c: number;
  d: boolean;
  e: { x: number };
  constructor(c: number, d: boolean, e: { x: number }) { this.c = c; this.d = d; this.e = e; }
}
const lines: Line[] = [new Held(1, true, { x: 1 })];
function list(start: number, n: number, s: boolean, ob: { x: number }) {
  const record: Line = { a: start, get b() { record.c = n; record.d = s; record.e = ob; return 2; }, c: 3.5, d: start > 1, e: { x: start } };
  const out: any = (() => { const { a, ...rest } = record; return rest; })();
  const p = record.c * 2 * record.c;
  lines.push(record);
  return [p, out];
}
for (let i = 0; i < 3; i++) console.log(show(list(i, i + 0.5, i > 0, { x: i })));
const bad: any[] = [...JSON.parse('["str",1.5,null,true,[1],{"x":"q"},7]'), undefined, NaN];
for (const b of bad) console.log(show(list(1, b, b, b)));
console.log(lines.length, lines.map(r => r.c * r.c).join());
