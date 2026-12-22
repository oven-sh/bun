const show = (v: unknown): string =>
  typeof v === "function"
    ? "fn:" + v.name
    : typeof v === "symbol"
      ? String(v)
      : typeof v === "bigint"
        ? v + "n"
        : v === undefined
          ? "undefined"
          : JSON.stringify(v, (k: string, x: unknown) =>
              typeof x === "function"
                ? "fn:" + x.name
                : typeof x === "bigint"
                  ? x + "n"
                  : x === undefined
                    ? "undef"
                    : x,
            );
const said = (e: any): string =>
  "THROWS " +
  (e && e.name) +
  (e && e.code ? " " + e.code : "") +
  (e && /\(bun compile/.test(String(e.message))
    ? " [--aot: " + String(e.message).split(" (bun")[0]!.slice(0, 110) + "]"
    : "");
const t = (name: string, f: () => unknown): void => {
  try {
    console.log(name, show(f()));
  } catch (e) {
    console.log(name, said(e));
  }
};
const ta = async (name: string, f: () => unknown): Promise<void> => {
  try {
    console.log(name, show(await f()));
  } catch (e) {
    console.log(name, said(e));
  }
};
const keys = (o: object): string =>
  Object.keys(o)
    .filter(k => k !== "__esModule")
    .sort()
    .join();
function run(): unknown {
  const xs: number[] = [
    0,
    -0,
    1,
    -1,
    0.5,
    -0.5,
    1.5,
    2147483647,
    2147483648,
    -2147483648,
    -2147483649,
    4294967295,
    4294967296,
    4294967297,
    9007199254740991,
    9007199254740992,
    1e21,
    -1e21,
    NaN,
    Infinity,
    -Infinity,
    1e-7,
    123456789.987,
  ];
  const f: Record<string, (x: number) => number | string | boolean> = {
    or0: x => x | 0,
    ushr0: x => x >>> 0,
    notnot: x => ~~x,
    shl31: x => x << 31,
    shl32: x => x << 32,
    shl33: x => x << 33,
    shrNeg: x => x >> -1,
    trunc: x => Math.trunc(x),
    floor: x => Math.floor(x),
    round: x => Math.round(x),
    ceil: x => Math.ceil(x),
    sign: x => Math.sign(x),
    mod3: x => x % 3,
    modNeg: x => x % -3,
    div: x => x / 3,
    idiv: x => (x / 3) | 0,
    fdiv: x => Math.floor(x / 3),
    neg: x => -x,
    inc: x => x + 1,
    dec: x => x - 1,
    dbl: x => x * 2,
    sq: x => x * x,
    abs: x => Math.abs(x),
    fround: x => Math.fround(x),
    clz: x => Math.clz32(x),
    isInt: x => Number.isInteger(x),
    isSafe: x => Number.isSafeInteger(x),
    str: x => String(x),
    hex: x => x.toString(16),
    fixed: x => x.toFixed(2),
    is0: x => Object.is(x, 0),
    isNeg0: x => Object.is(x | 0, -0) || Object.is(x * 0, -0),
    min: x => Math.min(x, 0),
    max: x => Math.max(x, -0),
    u8: x => new Uint8Array([x])[0]!,
    i16: x => new Int16Array([x])[0]!,
    u8c: x => new Uint8ClampedArray([x])[0]!,
    f32: x => new Float32Array([x])[0]!,
  };
  return Object.entries(f).map(
    ([n, g]) =>
      n +
      ": " +
      xs
        .map(x => {
          const v = g(x);
          return Object.is(v, -0) ? "-0" : String(v);
        })
        .join(" "),
  );
}
for (const x of run() as unknown[]) console.log(show(x));
