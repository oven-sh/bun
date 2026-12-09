// A ledger, a calendar, records and texts: what programs usually ask of numbers, dates, buffers, strings and patterns.
let seed = 11,
  sum = 0;
const upTo = n => ((seed = (Math.imul(seed, 48271) + 11) | 0) >>> 9) % n;
const keep = v => void (sum = (sum * 31 + (typeof v === "number" ? v : typeof v === "string" ? v.length : v ? 1 : 0)) | 0);
const often = (n, each) => {
  for (let i = 0; i < n; i++) keep(each(i));
};
const WORDS = "amber Birch cedar dune ember fjord glen Über naïve harbor 日本 ivy 😀 jade kelp Lark moss".split(" ");
const word = () => WORDS[upTo(WORDS.length)],
  line = n => Array.from({ length: n }, word).join(" ");
const N = 20000;

function ledger() {
  let cents = 0n,
    wide = 10n ** 40n + 7n;
  often(N, i => (cents += BigInt(upTo(90000)) - 400n) > 5000000n);
  often(N, i => Number(((cents * 119n) / 100n) % 1000n));
  often(N, i => (wide = (wide * 6364136223846793005n + 1442695040888963407n) % (1n << 200n)) < cents);
  often(N, i => (wide / (BigInt(i) + 3n) - (wide % 1000003n)).toString());
  often(N, i => (wide >> BigInt(i & 63)).toString(16) + (-wide & 0xffffn).toString(2) + (wide | 5n).toString(36));
  often(N, i => BigInt(String(i) + "000000000000000000017") + BigInt("0x" + i.toString(16)) + BigInt(" -" + i + " ") !== 0n);
  often(N, i => BigInt.asUintN(64, wide * BigInt(i)) ^ BigInt.asIntN(32, wide) ^ ~cents);
  often(N, i => (i < cents) + (wide == String(wide)) + (cents >= 2.5) + (BigInt(i) == i) + Number(wide) / 1e50);
  often(N, i => (3n ** BigInt(i & 31)) << 7n > wide || -cents < 0n);
  for (let turn = 0; turn < 12; turn++) {
    let product = 1n,
      a = 1n,
      b = 1n;
    for (let k = 2n; k < 900n; k++) ((product *= k), ([a, b] = [b, a + b]));
    keep(((product * product) / (b * a + 1n)).toString());
    keep(BigInt(product.toString()) === product);
  }
}

function figures() {
  often(N, i => (i / 7).toFixed(i % 5) + (i * 1e-7).toExponential(2) + (i * 13.7).toPrecision(4) + (i / 3).toString(2) + i.toString(36));
  often(
    N,
    i =>
      parseFloat(i + "." + upTo(999) + "em") +
      parseInt(i + "px") +
      parseInt("ff" + (i & 7), 16) +
      Number(" " + i + "e2 ") +
      +("0b1" + (i & 1)),
  );
  often(N, i => String(i / 8) + i * 1e21 + -i + 1 / (i + 1));
  often(
    N,
    i =>
      Number.isInteger(i / 2) +
      Number.isSafeInteger(i * 1e12) +
      Number.isFinite(1 / i) +
      Number.isNaN(0 / i) +
      isNaN("x" + i) +
      isFinite(i),
  );
  often(
    N,
    i =>
      Math.hypot(i, 3) +
      Math.cbrt(i) +
      Math.log2(i + 1) +
      Math.log10(i + 1) +
      Math.log1p(i) +
      Math.expm1(-i) +
      Math.atan2(i, 2) +
      Math.log(i + 2) +
      Math.exp(-i / N),
  );
  often(
    N,
    i =>
      Math.sin(i) +
      Math.cos(i) +
      Math.tan(i) +
      Math.asin(i / N) +
      Math.acos(i / N) +
      Math.atan(i) +
      Math.sinh(i / N) +
      Math.cosh(i / N) +
      Math.tanh(i),
  );
  often(
    N,
    i =>
      Math.asinh(i) +
      Math.acosh(i + 1) +
      Math.atanh(i / N) +
      Math.fround(i / 3) +
      Math.f16round(i / 5) +
      Math.clz32(i) +
      Math.sign(5 - i) +
      Math.trunc(-i / 3),
  );
  often(
    N,
    i =>
      Math.round(i / 4) +
      Math.ceil(i / 9) +
      Math.floor(-i / 9) +
      Math.pow(i, 0.3) +
      (i ** 2 % 7.5) +
      Math.max(i, 9, upTo(N)) +
      Math.min(...[i, 4, 8]) +
      Math.abs(9 - i) +
      Math.sqrt(i),
  );
  often(N, i => Math.sumPrecise([i / 10, 0.2, -0.1, 1e9]) + Math.random());
}

function calendar() {
  const day = new Date(Date.UTC(2021, 2, 9));
  often(N, i => new Date(1.6e12 + i * 7e7).toISOString());
  often(N, i => new Date(2000 + (i % 40), i % 12, 1 + (i % 28), i % 24, i % 60).getTime());
  often(
    N,
    i =>
      Date.parse(`20${10 + (i % 80)}-0${1 + (i % 9)}-1${i % 10}T0${i % 10}:15:00${i & 1 ? "Z" : "+02:00"}`) +
      Date.parse(`March ${1 + (i % 28)}, 2019 10:00`),
  );
  often(
    N,
    i =>
      day.setDate(day.getDate() + 1) +
      day.setMonth(i % 12) +
      day.setFullYear(2000 + (i % 50)) +
      day.setHours(i % 24, 5) +
      day.setMinutes(i % 60) +
      day.setSeconds(3) +
      day.setMilliseconds(i % 999),
  );
  often(
    N,
    i =>
      day.setUTCDate(1 + (i % 28)) +
      day.setUTCMonth(i % 12) +
      day.setUTCFullYear(1999) +
      day.setUTCHours(i % 24) +
      day.setUTCMinutes(1) +
      day.setUTCSeconds(2) +
      day.setUTCMilliseconds(3) +
      day.setTime(i * 1e8),
  );
  often(N, i => {
    const d = new Date(i * 9e7);
    return (
      d.getFullYear() +
      d.getMonth() +
      d.getDay() +
      d.getHours() +
      d.getMinutes() +
      d.getSeconds() +
      d.getMilliseconds() +
      d.getTimezoneOffset()
    );
  });
  often(N, i => {
    const d = new Date(i * 9e7);
    return (
      d.getUTCFullYear() +
      d.getUTCMonth() +
      d.getUTCDate() +
      d.getUTCDay() +
      d.getUTCHours() +
      d.getUTCMinutes() +
      d.getUTCSeconds() +
      d.getUTCMilliseconds()
    );
  });
  often(N, i => {
    const d = new Date(i * 9e7);
    return `${d}` + d.toUTCString() + d.toDateString() + d.toTimeString() + d.toJSON();
  });
  often(N, i => new Date() - new Date(day) + Date.now() + (new Date("no day") > day) + day.valueOf());
}

function records() {
  const room = new ArrayBuffer(4096),
    view = new DataView(room),
    bytes = new Uint8Array(room);
  often(N, i => {
    const at = i & 1023;
    view.setUint8(at, i);
    view.setInt16(at + 1, -i);
    view.setUint32(at + 3, i * 99, true);
    view.setFloat32(at + 7, i / 3);
    view.setFloat64(at + 11, i / 7, true);
    return (
      view.getInt8(at) + view.getUint16(at + 1, true) + view.getInt32(at + 3) + view.getFloat32(at + 7) + view.getFloat64(at + 11, true)
    );
  });
  often(N, i => {
    const at = i & 1023;
    view.setInt8(at, i);
    view.setUint16(at, i);
    view.setInt32(at, i);
    view.setFloat16(at + 4, i / 9);
    return view.getUint8(at) + view.getInt16(at) + view.getUint32(at) + view.getFloat16(at + 4);
  });
  often(N, i => {
    view.setBigInt64(i & 511, BigInt(-i) * 4294967311n);
    view.setBigUint64(600, BigInt(i), true);
    return view.getBigUint64(i & 511) > view.getBigInt64(600, true);
  });
  often(
    N,
    i =>
      new DataView(room, i & 63, 40).byteLength +
      new ArrayBuffer(i & 127).byteLength +
      room.slice(i & 31, 90).byteLength +
      ArrayBuffer.isView(view) +
      view.byteOffset,
  );
  often(N, i => {
    const grows = new ArrayBuffer(8, { maxByteLength: 64 });
    grows.resize(8 + (i & 31));
    return (
      grows.resizable +
      grows.maxByteLength +
      grows.transfer(16).byteLength +
      grows.detached +
      new ArrayBuffer(8).transferToFixedLength().byteLength
    );
  });
  for (const Kind of [
    Uint8Array,
    Int8Array,
    Uint8ClampedArray,
    Int16Array,
    Uint16Array,
    Int32Array,
    Uint32Array,
    Float16Array,
    Float32Array,
    Float64Array,
  ]) {
    const row = Kind.from({ length: 48 }, () => upTo(120)),
      other = new Kind(64),
      n = N / 3;
    often(
      n,
      i =>
        row.subarray(i & 7, 30).length +
        row.slice(i & 7).length +
        new Kind(row).length +
        new Kind([i, 2, 3]).length +
        new Kind(room, 8, 5).byteOffset +
        Kind.of(i, 1).length,
    );
    often(
      n,
      i => (other.fill(i & 63, 4, 40), other.set(row, i & 15), other.set([1, 2, i]), other.copyWithin(2, 9, 30), other.reverse()[3]),
    );
    often(
      n,
      i =>
        row.indexOf(i & 127) +
        row.lastIndexOf(i & 63) +
        row.includes(i & 31) +
        row.at(-1 - (i & 7)) +
        row.findIndex(x => x > i % 120) +
        row.findLastIndex(x => x < 9) +
        row.find(x => x > 50) +
        row.findLast(x => x > 50),
    );
    often(
      n,
      i =>
        row.map(x => x + 1)[2] +
        row.filter(x => x > 60).length +
        row.reduce((a, x) => a + x, 0) +
        row.reduceRight((a, x) => a - x) +
        row.some(x => x === i) +
        row.every(x => x < 200),
    );
    often(
      n / 4,
      i =>
        row.toSorted()[i & 7] +
        row.slice().sort((a, b) => b - a)[0] +
        row.toReversed()[1] +
        row.with(3, i)[3] +
        row.join().length +
        [...row].length +
        Array.from(row).length +
        row.toString().length,
    );
    often(n / 4, i => {
      let t = 0;
      row.forEach(x => (t += x));
      for (const x of row) t += x;
      for (const [k, x] of row.entries()) t += k * x;
      for (const k of row.keys()) t -= k;
      return t;
    });
  }
  const longs = new BigInt64Array(32),
    words = new BigUint64Array(32),
    shared = new Int32Array(new SharedArrayBuffer(64));
  often(N, i => ((longs[i & 31] = BigInt(i) * -77n), (words[i & 31] = longs[(i + 5) & 31]), words[(i + 1) & 31] + longs[3] > 9n));
  often(
    N,
    i =>
      Atomics.add(shared, 1, i) +
      Atomics.sub(shared, 2, 1) +
      Atomics.load(shared, 1) +
      Atomics.store(shared, 3, i) +
      Atomics.exchange(shared, 4, i) +
      Atomics.compareExchange(shared, 5, 0, i) +
      Atomics.and(shared, 6, i) +
      Atomics.or(shared, 6, i) +
      Atomics.xor(shared, 7, i) +
      Atomics.notify(shared, 0),
  );
  often(N, i => {
    const part = bytes.subarray(0, 8 + (i & 31));
    return (
      Uint8Array.fromBase64(part.toBase64()).length +
      Uint8Array.fromHex(part.toHex()).length +
      part.setFromHex("a0b1").written +
      part.setFromBase64("aGk=").read
    );
  });
}

function texts() {
  const lines = Array.from({ length: 64 }, () => line(2 + upTo(12))),
    at = i => lines[i & 63];
  often(
    N,
    i =>
      at(i).toUpperCase() +
      at(i).toLowerCase() +
      at(i).toLocaleUpperCase() +
      at(i).toLocaleLowerCase() +
      ` ${at(i)}\t`.trim() +
      " x ".trimStart() +
      " y ".trimEnd(),
  );
  often(
    N,
    i =>
      at(i).indexOf("ber") +
      at(i).lastIndexOf("e", 20) +
      at(i).includes(word()) +
      at(i).startsWith("a", 1) +
      at(i).endsWith("ss") +
      at(i).search(/[A-Z]/),
  );
  often(
    N,
    i =>
      at(i).slice(2, -2) +
      at(i).substring(9, 3) +
      at(i).substr(-6, 4) +
      at(i).at(-1) +
      at(i).charAt(3) +
      at(i)[1] +
      at(i).charCodeAt(2) +
      at(i).codePointAt(4),
  );
  often(N, i => at(i).padStart(50, "-=") + String(i).padEnd(9) + word().repeat(i & 7) + at(i).concat("/", i, word()));
  often(
    N,
    i =>
      at(i).split(" ").reverse().join("_") +
      at(i).split("").length +
      at(i).split(/\s+/, 3) +
      at(i).split(/( )/).length +
      [...at(i)].length +
      Array.from(at(i)).length,
  );
  often(
    N,
    i =>
      at(i).replace("e", "$&$&") +
      at(i).replaceAll(" ", "  ") +
      at(i).replace(/(\w)(\w*)/g, "$2$1") +
      at(i).replace(/[aeiou]/gi, c => c.toUpperCase()) +
      at(i).replaceAll(/(?<a>m)/g, "[$<a>]"),
  );
  often(
    N,
    i =>
      String.fromCharCode(65 + (i % 26), 0x100 + (i & 255)) +
      String.fromCodePoint(0x1f600 + (i & 31), 97) +
      String.raw`a\n${i}` +
      at(i).normalize("NFD") +
      at(i).normalize() +
      at(i).toWellFormed() +
      at(i).isWellFormed(),
  );
  often(
    N,
    i =>
      at(i).localeCompare(at(i + 1)) +
      (at(i) < at(i + 2)) +
      (at(i) === at(i + 64)) +
      new String(at(i)).length +
      Object(at(i)).valueOf().length,
  );
  often(
    N,
    i =>
      decodeURIComponent(encodeURIComponent(at(i))) + decodeURI(encodeURI("/a b?" + at(i))) + unescape(escape(at(i))) + atob(btoa("n" + i)),
  );
  const token = /\s*(?:(\d+)|(\p{L}+)|(.))/uy,
    date = /^(?<y>\d{4})-(?<m>\d\d)$/d,
    greek = /[\p{L}--[a-z]]/v,
    twice = /(\w)\1|(?<=a)m(?!z)|^x$/im,
    any = /a.+?s/s;
  often(N, i => {
    let n = 0;
    token.lastIndex = 0;
    while (token.exec(at(i)) !== null) n++;
    return n;
  });
  often(
    N,
    i =>
      date.exec("20" + (10 + (i % 80)) + "-11").indices.groups.m[0] +
      greek.test(at(i)) +
      twice.test(at(i)) +
      any.test(at(i)) +
      (at(i).match(/\w+/g)?.length ?? 0) +
      (at(i).match(/(e)(m)/)?.index ?? 0),
  );
  often(
    N,
    i =>
      [...at(i).matchAll(/(\w)\w*/g)].length +
      new RegExp(WORDS[i % 7] + "+", i & 1 ? "g" : "iu").test(at(i)) +
      RegExp.escape(at(i)).length +
      new RegExp(any, "g").source.length,
  );
  often(
    N,
    i =>
      twice.flags +
      twice.source +
      String(date) +
      twice.global +
      twice.ignoreCase +
      twice.multiline +
      any.dotAll +
      token.sticky +
      token.unicode +
      greek.unicodeSets +
      date.hasIndices,
  );
  const tag = (parts, ...values) => parts.raw.length + values.length;
  often(N, i => tag`a${i}b${at(i)}` + `${i}:${at(i)}:${i / 2}:${null}:${[i]}`.length);
  often(200, () => {
    let all = "";
    for (let k = 0; k < 300; k++) all += k & 1 ? at(k) : k;
    return all.charCodeAt(99);
  });
}

function json() {
  const item = i => ({
    id: i,
    name: word(),
    price: i / 4,
    tags: [word(), word()],
    at: new Date(i * 1e7),
    none: null,
    skip: undefined,
    deep: { ok: i & 1 ? true : false, text: 'a"\n\\' },
  });
  often(N, i => JSON.parse(JSON.stringify(item(i))).id);
  often(
    N / 2,
    i =>
      JSON.stringify(item(i), null, 2) +
      JSON.stringify(item(i), ["id", "tags"]) +
      JSON.stringify(item(i), (k, v) => (typeof v === "number" ? v + 1 : v), "\t"),
  );
  often(
    N / 2,
    i =>
      JSON.parse(`{"a":[${i},2.5e1,"\\u00e9"],"b":{"c":null}}`, (k, v, { source }) => source ?? v).a.length +
      JSON.stringify({ n: JSON.rawJSON(String(i)) }) +
      JSON.isRawJSON(i),
  );
  often(N / 2, i => {
    try {
      return JSON.parse("{" + i);
    } catch (e) {
      return e.message;
    }
  });
  often(300, () => JSON.parse(JSON.stringify(Array.from({ length: 80 }, (_, k) => item(k)))).length);
}

for (const part of [ledger, figures, calendar, records, texts, json]) part();
console.log(typeof sum);
