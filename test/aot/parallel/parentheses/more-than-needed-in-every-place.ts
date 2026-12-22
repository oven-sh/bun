// Parentheses that are not needed change nothing. `bun fmt` removes them from other programs.
const [one, two, list, record]: any[] = (JSON.parse('[1, 2, [4, 5], { "a": 6, "b": 7 }]'));
const made = ({ n: (one), cast: (two as number), read: (list[0]) });
const arrow = (() => (one)), named = (function (this: any) { return (this); }), Made = (class { n = (two as number); });
class Base { n = 1; static make() { return (new Base()); } get twice() { return (this.n * 2); } }
class Heir extends (Base) {}
class HeirOfACall extends ((() => Base)()) {}
class HeirOfAClass extends (class { n = 3; }) {}
class HeirOfAnElement extends ([Base][0]) {}

console.log((made).n, (made)["cast"], (made.read), ((made)).n, ("text").length, (7n).toString(), ([1, 2])[1]);
console.log((arrow)(), (made.n.toFixed)(1), new (Made)().n, new (Made)().n + (new (Base)).twice, (Base.make)().n);
console.log(arrow.name, named.name, Made.name, typeof (named)(), (function () { return 1; })["call"](null));
console.log(new Heir().n, new HeirOfACall().n, new HeirOfAClass().n, new HeirOfAnElement().n);
console.log((one), (one + two), (one as number), ([one]), ({ one }), (new Base()).n, (-one), (one ? two : one));
console.log([(1), (one + two), (() => 1), (one as number), ({ one }), ...(list), ...("ab")], { ...(record) });
console.log(!(one), !(!one), -(one), +(two), ~(two), typeof (one), void (one), !(made.n), !(arrow()));
console.log((one) + (two), (one * two) + (one / two), (one + two) === (two + one), (one < two) && (two > one));
console.log((one === two) ? (one) : (two), (one & two) ? (one + 1) : (two | 4), ("a" in record) ? ({}) : (null));
console.log(list[(0)], list[(one as number)], list[(arrow())], `${(one)}${(one + two)}`, new Set((new Set(list))).size);

let n = (one * 2), other: any = (null);
(n) = (n + 1);
(n) += (one as number);
n ^= (one << 2);
(n)++;
(made.n) = (5);
other ??= (two as number);
[(n), (made.cast)] = [n + 1, 8];
({ a: (made.read), b: (other) } = record);
console.log(n, other, made, delete (record.a), delete (record["b"]), record);

if ((n > 1)) console.log("if");
if ((arrow())) console.log("if a call");
for (const key in (made)) console.log(key);
for (const item of (list as number[])) console.log(item);
for (let i = (0); (i++, i < 3); (i)) console.log(i);
while ((true)) break;
do n--; while ((n > 5));
switch ((true)) {
  case (n > 100): console.log("large"); break;
  case (true as boolean): console.log("small");
}
function* hand() { yield (one + two); yield* (list); return (one); }
async function wait() { (await (one)); return (await (two)); }
try { throw (new RangeError("thrown")); } catch (error) { console.log((error as Error).message); }
(console.log([...hand()], await (wait())));
export {};
