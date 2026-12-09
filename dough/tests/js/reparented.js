// Objects that get another prototype, again and again the same one
class Base { constructor(n) { this.a = n; this.b = n + 1; } who() { return "base"; } get sum() { return this.a + this.b; } }
const one = Object.create(Base.prototype, { who: { value() { return "one"; }, writable: true, configurable: true } });
const two = { who() { return "two"; }, set c(v) { this.seen = v; } };
const tell = o => `${o.who()} ${o.a} ${o.b} ${o.sum} ${o.c} ${o.seen} ${Object.keys(o)} ${o instanceof Base}`;
const said = new Map();
for (let i = 0; i < 30000; i++) {
  const o = new Base(i & 3);
  if (i % 7 === 0) Object.defineProperty(o, "hidden", { value: 1 });
  if (i % 11 === 0) o[3] = "index";
  if (i % 13 === 0) delete o.a;
  Object.setPrototypeOf(o, i % 1000 < 900 ? one : i % 3 === 0 ? null : i % 3 === 1 ? two : { who: () => "new" });
  if (Object.getPrototypeOf(o) === null) o.who = () => "none";
  o.c = i & 1;
  if (i % 5 === 0) o.__proto__ = two;
  if (i === 20000) one.who = () => "changed";
  if (i === 25000) Object.defineProperty(one, "c", { get: () => "inherited", set() {} });
  const text = tell(o);
  said.set(text, (said.get(text) ?? 0) + 1);
}
console.log([...said].sort().join("\n"));
