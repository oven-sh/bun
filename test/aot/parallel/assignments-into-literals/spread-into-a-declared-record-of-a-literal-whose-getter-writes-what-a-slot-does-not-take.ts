// The getter stores what the slots of `c` and `d` do not take. A spread into a record of a declared type read them behind it as what was stored (https://github.com/oven-sh/WebKit/pull/1107).
// STATISTIC: OwnKeyWalksExpanded >= 1
const show = (value: any) => JSON.stringify(value, (_, held) => held === undefined ? "undefined" : typeof held === "number" && held !== held ? "NaN" : held);
interface Line { a: number; readonly b: number; c: number; d: boolean }
interface Longer { a: number; b: number; c: number; d: boolean; y: number }
class Held implements Line {
  a = 1;
  get b() { return 1; }
  c: number;
  d: boolean;
  constructor(c: number, d: boolean) { this.c = c; this.d = d; }
}
const lines: Line[] = [new Held(1, true)];
function born(n: number, s: boolean): Line {
  const record: Line = { a: 1, get b() { record.c = n; record.d = s; return 2; }, c: 3.5, d: n > 1 };
  return record;
}
function longer(line: Line): Longer {
  const made: Longer = { ...line, y: 2 };
  return made;
}
function list(n: number, s: boolean) {
  const line = born(n, s);
  const made = longer(line);
  lines.push(line);
  return [line.c * 2, made, made.c * 2];
}
for (let i = 0; i < 3; i++) console.log(show(list(i + 0.5, i > 0)));
for (const b of [...JSON.parse('["str",1.5,null,true,[1],{"x":"q"},7]'), undefined, NaN]) console.log(show(list(b, b)));
console.log(lines.length, lines.map(line => line.c * line.c).join());
