import { below, pick, report, text } from "../hosts/random.js";

const number = () => pick(below(1e7) / 777, -below(9), 1e300, 1e-8, 0, below(9) ? 1 : pick(NaN, Infinity));
const cells = new Int32Array(2);
const { get: sharedLength } = Object.getOwnPropertyDescriptor(SharedArrayBuffer.prototype, "byteLength");
const old = new Error("of the build");
for (let i = 0; i < 200; i++) {
  const xs = Array.from({ length: below(7) }, number);
  const s = text(
    9,
    "a",
    "I",
    "i",
    "Σ",
    " ",
    '"',
    pick(".", "\n", "-", "ά", "\u2028", "\ufeff", "\ud800", "😀", "1️⃣", "1", "©️", "🇯🇵", "և", "_"),
  );
  report(`math ${xs}`, () => `${[Math.hypot(...xs), Math.sumPrecise(xs), Math.f16round(xs[0])]}`);
  const locale = pick("tr", "de", "en-US", "el", "az", "tr-TR", "hy", "lt");
  report(`text ${locale}`, () => [
    s.toLowerCase(),
    s.toLocaleUpperCase(locale),
    s.toLocaleLowerCase(locale),
    s.bold(),
    s.link(s),
    RegExp.escape(s),
  ]);
  report("patterns", () => [
    /(?i:A)i/.exec(s),
    s.match(/\p{RGI_Emoji}/gv),
    /(\w)\1/iu.exec(s),
    s.replace(new RegExp(`\\p{${pick("Lu", "Ll")}}`, "gu"), "[$&]"),
  ]);
  report("atomics", () => [
    Atomics.add(cells, 0, i),
    Atomics.store(cells, 1, -i),
    Atomics.compareExchange(cells, 1, -5, 9),
    Atomics.xor(cells, 1, 3),
    Atomics.load(cells, 1),
  ]);
}
report("sum", () => Math.sumPrecise([1, "a"]));
report("nothing", () => Math.sumPrecise());
report("escape", () => RegExp.escape(1));
report("bold", () => "".bold.call(null));
report("shared", () => sharedLength.call(new ArrayBuffer(below(9))));
const error = new AggregateError(new Set([below(9)]), "all", { cause: 1 });
report("errors", () => [
  `${error}`,
  error.errors,
  error.cause,
  Object.keys(error),
  [error, old, {}, 1].map(x => Error.isError(x)),
]);
const [o, frozen] = [{ a: below(9), b: 2 }, Object.freeze({ a: below(9) })];
report("reflect", () =>
  [o, frozen].map(x => [
    Reflect.deleteProperty(x, "a"),
    Reflect.deleteProperty(x, "c"),
    Reflect.isExtensible(x),
    x.toLocaleString(),
    x,
  ]),
);
report("primitive", () => Reflect.deleteProperty(below(9), "a"));
