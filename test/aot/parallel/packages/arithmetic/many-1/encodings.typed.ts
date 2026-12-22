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
function b64(bytes: number[]): string {
  const A = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  let s = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i]! << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    s +=
      A[(n >> 18) & 63]! +
      A[(n >> 12) & 63]! +
      (i + 1 < bytes.length ? A[(n >> 6) & 63]! : "=") +
      (i + 2 < bytes.length ? A[n & 63]! : "=");
  }
  return s;
}
function utf8(s: string): number[] {
  const r: number[] = [];
  for (let i = 0; i < s.length; i++) {
    let c = s.charCodeAt(i);
    if (c >= 0xd800 && c < 0xdc00 && i + 1 < s.length)
      c = 0x10000 + ((c - 0xd800) << 10) + (s.charCodeAt(++i) - 0xdc00);
    if (c < 0x80) r.push(c);
    else if (c < 0x800) r.push(0xc0 | (c >> 6), 0x80 | (c & 63));
    else if (c < 0x10000) r.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    else r.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
  }
  return r;
}
function varint(n: number): number[] {
  const r: number[] = [];
  while (n >= 0x80) {
    r.push((n % 128) | 0x80);
    n = Math.floor(n / 128);
  }
  r.push(n);
  return r;
}
function unvarint(b: number[]): number {
  let r = 0,
    m = 1;
  for (const x of b) {
    r += (x & 127) * m;
    m *= 128;
  }
  return r;
}
function varint32(n: number): number[] {
  const r: number[] = [];
  n >>>= 0;
  while (n > 127) {
    r.push((n & 127) | 128);
    n >>>= 7;
  }
  r.push(n);
  return r;
}
function zigzag(n: number): number {
  return ((n << 1) ^ (n >> 31)) >>> 0;
}
function view(): unknown {
  const d = new DataView(new ArrayBuffer(16));
  d.setFloat64(0, Math.PI);
  d.setInt32(8, -2, true);
  d.setUint16(12, 65535);
  d.setInt8(14, 200);
  return [
    d.getUint32(0),
    d.getUint32(4),
    d.getUint32(8),
    d.getInt32(8, true),
    d.getInt16(12),
    d.getInt8(14),
    d.getUint8(14),
    d.getFloat32(0),
    d.getBigInt64(0).toString(),
  ];
}
function hex(bytes: number[]): string {
  let s = "";
  for (const b of bytes) s += (b < 16 ? "0" : "") + b.toString(16);
  return s;
}
function run(): unknown {
  const s = "h\u00e9llo \u20ac \ud83d\ude00";
  return [
    b64(utf8(s)),
    hex(utf8(s)),
    b64([255]),
    b64([255, 254]),
    varint(300),
    varint(4294967296),
    varint(9007199254740991),
    unvarint(varint(9007199254740991)),
    varint32(-1),
    varint32(2147483648),
    [0, -1, 1, -2, 2147483647, -2147483648].map(zigzag),
    view(),
  ];
}
for (const x of run() as unknown[]) console.log(show(x));
