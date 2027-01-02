// The edges of what the runtime does itself for headers, chunks, forms, clones and streams.

const show = (...all) => console.log(JSON.stringify(all));
function attempt(f) {
  try {
    return f();
  } catch (error) {
    return error.name;
  }
}

function headers() {
  for (const value of ["a", "", " a", "a ", "a\tb", "\ta", "a\nb", "a\0", "\xff", "\u0100", "a".repeat(40) + "\r", 1])
    show(attempt(() => [...new Headers({ b: "x", A: value, a: "y" })]));
  show(attempt(() => [...new Headers({ a: "b", [Symbol.for("c")]: "d" })]));
  show([...new Headers(Object.defineProperty({ a: "b" }, "c", { value: "d" }))], [...new Headers({ 2: "a", 10: "b" })]);
  for (const count of [19, 20, 21])
    show([...new Headers(Array.from({ length: count }, (_, n) => ["xa"[n % 2] + ((n * 7) % 23), ""])).keys()].join());
}

async function chunks() {
  const texts = ["", "a", "é", "文", "\ud83d", "\ufeffa", "😀".repeat(70), "x".repeat(300) + "é", "y".repeat(20000)];
  for (const first of texts) {
    const hashes = [];
    for (const second of texts) {
      const sink = new Bun.ArrayBufferSink();
      const all = [first, Buffer.from(second), second, new Uint16Array([1, 2])];
      hashes.push(
        all.map(chunk => sink.write(chunk)),
        Bun.hash.crc32(sink.end()),
      );
      hashes.push(Bun.hash.crc32(await new Blob(all).bytes()));
      hashes.push(Bun.hash.crc32(await ReadableStream.from([Buffer.from(first), Buffer.from(second)]).text()));
    }
    show(hashes.join());
  }
}

async function forms() {
  const headers = { "content-type": "application/x-www-form-urlencoded" };
  const fields = ["", "a", "=", "a=", "=b=c", "+%20%2b", "%", "%4", "%4g%41", "%C3%A9=%F0%9F%98%80", "%EF%BB%BFa"];
  for (const field of [...fields, "%00", "%E6%96", "%ED%A0%80", "é", "%61".repeat(300)])
    for (const body of [field, `&${field}&&z=1&${field}`])
      show([...(await new Response(body, { headers }).formData())].flat().map(text => text || 0));
}

function growth() {
  const sink = new Bun.ArrayBufferSink();
  sink.start({ stream: true, asUint8Array: true });
  const results = [0, 1, 256, 257, 30000, 65536, 0, 2 ** 20 + 1, 2 ** 22, 5e6].flatMap(size =>
    [1, 2, 5].map(count => {
      for (let n = 0; n < count; n++) sink.write(n % 2 ? "é".repeat(size / 2) : new Uint8Array(size).fill(n + count));
      return sink.flush();
    }),
  );
  show(results.map(bytes => [bytes.buffer.byteLength, Bun.hash.crc32(bytes)]).join());
  // Less may be written than room was made for.
  for (const size of [1, 256, 60000, 70000])
    for (const value of [3, 1000, 5e6]) {
      sink.write(new Uint8Array(size).fill(1));
      sink.write(Object.defineProperty(new Uint8Array(10).fill(2), "length", { value }));
      const bytes = sink.flush();
      show(bytes.length, Bun.hash.crc32(bytes));
    }
}

function clones() {
  const rows = Array.from({ length: 40 }, (_, n) => ({ n, text: `row ${n}`, list: [n / 2, , 1n, null, {}] }));
  rows[1].list[0] = rows[2].n = rows;
  const copy = structuredClone(rows);
  copy[0].text = copy[0].list[4].a = "changed";
  console.log(copy[1].list[0] === copy, copy[2].n === copy, 1 in copy[3].list, copy[3], rows[0]);
  const frozen = structuredClone(Object.freeze({ a: Object.freeze([1]) }));
  show(Object.getOwnPropertyDescriptors(frozen), Object.isExtensible(frozen), Object.isFrozen(frozen.a));
  show(Reflect.ownKeys(structuredClone({ a: 1, [Symbol.iterator]: 2 })));
  for (const value of [Symbol(), show, new WeakMap()]) show(attempt(() => structuredClone({ a: [value] })));
  for (const value of [new Date(5), new Map([[1, 2]]), new Set([1]), /a/g, Object(1)]) {
    Object.setPrototypeOf(value, Object.prototype);
    console.log(structuredClone(value), structuredClone([value], { transfer: [] }));
  }
  let chain = {};
  for (let n = 0; n < 5000; n++) chain = n % 2 ? { 0: chain } : [chain];
  show(Object.keys(structuredClone(chain)));
}

async function streams() {
  for (const fails of [false, true]) {
    const log = [];
    async function write(chunk) {
      log.push(chunk, await new Promise(setImmediate));
      if (fails && chunk === 2) throw new Error("refused");
    }
    const sink = new WritableStream({ write, close: () => void log.push("close") }, { highWaterMark: 5 });
    const piped = ReadableStream.from([1, 2, 3]).pipeTo(sink, { preventClose: !fails });
    show(await piped.catch(String), log, sink.locked);
  }
  const iterator = ReadableStream.from([1, 2, 3]).values();
  show(await Promise.all([iterator.next(), iterator.next(), iterator.return(7), iterator.next()]));
}

(headers(), growth(), clones());
chunks().then(forms).then(streams);
