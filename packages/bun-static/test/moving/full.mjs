// Each case runs in a process of its own. Without an argument, this lists them.
import assert from "node:assert";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import { StringDecoder } from "node:string_decoder";
import { parseEnv, promisify } from "node:util";
import vm from "node:vm";
import zlib from "node:zlib";

const MB = 2 ** 20;
const zero = +(process.argv.length > 99);
const nextJob = () => new Promise(resolve => setImmediate(resolve));
const ballast = [];
/** Fills the heap with pages that are never touched. */
function leave(megabytes) {
  try {
    while (ballast.length < 256) ballast.push(new Uint8Array(16 * MB));
  } catch {}
  ballast.fill(null, -megabytes / 16);
}
const leaveExactly = megabytes => (Bun.gc(true), leave(megabytes), Bun.gc(true));
const assignments = (length, separator) => Array.from({ length }, (_, n) => `_${n}=a`).join(separator);
// A repetition takes no room until it is read.
const written = text => (text.includes("\0") ? "" : text);
const textOf = (n, length) => written((n + (n % 2 ? "é\n" : "字\n")).padEnd(16, ".").repeat(length / 16));
function refuses(...actions) {
  for (const action of actions) {
    let error;
    try {
      ballast.push(action());
    } catch (caught) {
      error = caught;
    }
    assert.equal(error?.name, "RangeError", "action " + actions.indexOf(action));
  }
}

const cases = {
  async "more text than fits"() {
    leave(256);
    const kept = [];
    for (let n = 0; n < 24; n++) (kept.push(textOf(n, 17 * MB).slice(n % 3)), await nextJob());
    for (let n = 0; n < 48; n++) {
      assert(kept[n % 24].indexOf("\n") < 9 && kept[n % 24] === textOf(n % 24, 17 * MB).slice(n % 3));
      await nextJob();
    }
  },
  async "text stays readable after a refusal"() {
    const text = Buffer.alloc(80 * MB, "ab").toString("latin1");
    leave(32);
    for (let n = 0; n < 3; n++) await nextJob();
    refuses(() => new Uint8Array(400 * MB));
    ballast.push(new Uint8Array(16 * MB));
    assert(/^abab/.test(text));
  },
  "more JSON than fits, in one job"() {
    leave(128);
    const kept = Array.from({ length: 200 }, (_, n) => JSON.parse(JSON.stringify({ text: textOf(n, MB) })));
    for (let n = 0; n < 200; n++) assert(kept[n].text === textOf(n, MB));
  },
  "JSON of a long string in a heap of garbage"() {
    const text = Buffer.alloc(20 * MB, "ab\n").toString();
    Bun.gc(true);
    leave(128);
    assert(JSON.parse(JSON.stringify({ text })).text === text);
  },
  "JSON of long strings without room"() {
    const text = Buffer.alloc(20 * MB, "ab\n").toString();
    leaveExactly(32);
    refuses(() => /x/.test(JSON.stringify([text, text, text, text])));
  },
  "JSON without room"() {
    const json = (start, item, count, end) => Buffer.from(start + item.repeat(count) + end).toString();
    const texts = [
      json("[", '{"a":[1]},', 2 * MB, "1]"),
      json("[", "1,", 12 * MB, "1]"),
      json('"', "a", 96 * MB, '\\n"'),
      json("[", Array.from({ length: MB / 2 }, (_, n) => `"${n}`.padEnd(200) + '"').join(), 1, "]"),
      json("{", Array.from({ length: 2 * MB }, (_, n) => `"k${n}":1`).join(), 1, "}"),
    ];
    const plain = json('"', "a", 96 * MB, '"');
    Bun.gc(true);
    leave(32);
    // Gaps would take small cells.
    const room = ballast.findIndex(Boolean);
    assert.throws(() => {
      for (;;) ballast.push(new Uint8Array(2 * MB));
    }, RangeError);
    ballast.fill(null, room, room + 2);
    for (const reviver of [undefined, (_, value) => value])
      refuses(...texts.map(text => () => JSON.parse(text, reviver)));
    assert.equal(JSON.parse(plain).length, 96 * MB);
    ballast.fill(null);
    assert.equal(JSON.parse(texts[0]).length + JSON.parse(texts[2]).length, 98 * MB + 2);
  },
  "sources of JSON without room"() {
    const long = JSON.stringify("a".repeat(90 * MB) + "\n");
    const texts = ["[" + long + "]", "{" + long + ":1}"].map(text => Buffer.from(text).toString());
    Bun.gc(true);
    leave(128);
    for (const text of texts) refuses(() => JSON.parse(text, (key, value, { source }) => source));
  },
  "JSON in the gaps of the heap"() {
    const text = Buffer.from(JSON.stringify(Array.from({ length: 12 }, (_, n) => textOf(2 * n + 1, 1e5)))).toString();
    Bun.gc(true);
    assert.throws(() => {
      for (;;) ballast.push(new Uint8Array(3 * MB));
    }, RangeError);
    for (let n = 16; n < ballast.length - 16; n += 2) ballast[n] = null;
    for (const reviver of [undefined, (_, value) => value]) assert.equal(JSON.parse(text, reviver).length, 12);
  },
  "sums with one long operand"() {
    leave(512);
    const [name, kept] = [textOf(1, 8000), []];
    for (let n = 0; n < 300000; n++) kept.push(n % 2 ? name + "." + n : `${n}:${name}`);
    assert(kept.at(-1) === [name, 299999].join(".") && kept.at(-2) === [299998, name].join(":"));
    // They have left room for other things.
    assert(process.memoryUsage.rss() < 448 * MB);
  },
  "several appends to one long operand"() {
    leave(512);
    const [name, kept] = [textOf(1, 3008), []];
    for (let n = 0; n < 300000; n++) {
      let text = name;
      for (let k = 0; k < 6; k++) text += "." + (n + k);
      kept.push(text);
    }
    for (let n = 0; n < 300000; n += 9999) assert(kept[n] === [name, n, n + 1, n + 2, n + 3, n + 4, n + 5].join("."));
  },
  async "an array that has been cut short"() {
    const lists = [[]];
    leave(512);
    try {
      while (lists[0].length < 512) lists[0].push(new Uint8Array(8 * MB));
    } catch {}
    lists[0].length = 0;
    await nextJob();
    const refill = list => {
      for (let n = 0; n < 32; n++) ballast.push(new Uint8Array(8 * MB));
      return list.length;
    };
    assert.equal(refill(lists.pop()), 0);
  },
  doubling() {
    leave(256);
    for (let text of ["abc", "字".repeat(15)])
      refuses(() => {
        for (;;) text += text;
      });
  },
  "replacing without room"() {
    const text = Buffer.alloc(96 * MB, "abcdefghijklmnopqrstuvwxyz012%20").toString();
    const start = text.slice(0, 12 * MB);
    const expected = start.split("b").join("xy");
    Bun.gc(true);
    leave(32);
    assert(start.replace(/b/g, "xy") === expected);
    refuses(
      () => text.replace(/b/g, "xy"),
      () => text.replace(/b/g, found => found + "字"),
      () => text.replaceAll("b", "$&$&"),
      () => decodeURIComponent(text),
    );
    ballast.fill(null);
    assert.equal(text.replace(/b/g, "xy").length + decodeURIComponent(text).length, 189 * MB);
  },
  "splitting without room"() {
    const text = Buffer.alloc(48 * MB, "abc, ").toString();
    leave(32);
    refuses(...["", ",", ", ", /,/, /(a)(b)/].map(separator => () => text.split(separator)));
    refuses(() => Array.from({ length: 64 }, () => text.slice(0, MB / 2).split("")));
    assert.equal(text.split(",", 1e5).length, 1e5);
    ballast.fill(null);
    assert.equal(text.split(",").join(), text);
  },
  "cloning without room"() {
    const lists = Array.from({ length: 2 * MB }, () => []);
    Bun.gc(true);
    leave(64);
    Bun.gc(true);
    refuses(() => structuredClone(lists));
    ballast.fill(null);
    assert.equal(structuredClone(lists).length, 2 * MB);
  },
  "a set without room"() {
    const [distinct, same] = [Array.from({ length: 6 * MB }, (_, n) => n), Array(6 * MB).fill(1)];
    leaveExactly(32);
    refuses(() => new Set(distinct));
    assert.equal(new Set(same).size, 1);
    ballast.fill(null);
    assert.equal(new Set(distinct).size, 6 * MB);
  },
  "a cookie with many attributes"() {
    const text = `a=b${Buffer.alloc(3 * MB, ";")}Secure`;
    leaveExactly(112);
    assert(Bun.Cookie.parse(text).secure);
  },
  "cookies without room"() {
    const cookies = new Bun.CookieMap(assignments(2 * MB, ";"));
    leaveExactly(64);
    refuses(() => cookies.toJSON());
    ballast.fill(null);
    assert.equal(cookies.toJSON()._7, "a");
  },
  "variables without room"() {
    const text = assignments(1.2e6, "\n");
    leaveExactly(96);
    refuses(() => parseEnv(text));
    ballast.fill(null);
    assert.equal(parseEnv(text)._7, "a");
  },
  "long lengths of arrays"() {
    leave(128);
    const lists = [[], [1, 2]];
    for (const list of lists) ((list.length = 1e8), (list[5] = "five"), list.push("last"));
    assert.equal(
      lists.map(list => [list.length, list[1], list[5], list.pop()]).join(),
      "100000001,,five,last,100000001,2,five,last",
    );
  },
  "results that are too long"() {
    let text = "a".repeat(MB + zero);
    for (let n = 0; n < 10; n++) text += text;
    refuses(
      () => `${text}-${text}`,
      () => `${text}-${text}`.indexOf("b"),
      () => `${text}1${text}2${text}3${text}4${text}5${text}6${text}7${text}8${text}9${text}`,
      () => text + text.slice(0, -2) + (12345 + zero),
      () => Array(2400).fill("a").join("b".repeat(MB)),
    );
  },
  "encodings that are too long"() {
    const bytes = Buffer.alloc(1600 * MB);
    for (const encoding of ["hex", "base64"])
      assert.throws(() => bytes.toString(encoding), { code: "ERR_STRING_TOO_LONG" });
    assert.throws(() => new StringDecoder("hex").write(bytes), { code: "ERR_STRING_TOO_LONG" });
    refuses(
      () => bytes.toBase64(),
      () => Bun.escapeHTML('"'.repeat(360 * MB)),
    );
  },
  "results without room"() {
    const [wide, narrow, bytes] = ["字 ".repeat(32 * MB), "A ".repeat(48 * MB), Buffer.alloc(128 * MB)];
    const [list, ligatures] = [Array(MB).fill("b".repeat(128)), "\ufdfa".repeat(4 * MB)];
    const address = Buffer.from("http://a/".padEnd(16 * MB, "é")).toString();
    leave(48);
    assert(URL.canParse(address));
    refuses(
      () => new URL(address),
      () => URL.parse(address),
      () => new Float64Array(16 * MB),
      () => new Uint16Array(bytes),
      () => Buffer.from({ length: 128 * MB }),
      () => randomBytes(128 * MB),
      () => new ArrayBuffer(128 * MB),
      () => Buffer.alloc(128 * MB),
      () => Buffer.from(wide),
      () => Buffer.from(narrow, "utf16le"),
      () => new TextEncoder().encode(wide),
      () => new TextDecoder().decode(bytes),
      () => bytes.toString(),
      () => "a".repeat(128 * MB),
      () => "a".padEnd(128 * MB),
      () => list.join(),
      () => JSON.stringify(list, null, 1),
      () => narrow.toLowerCase(),
      () => encodeURIComponent(narrow),
      () => ligatures.normalize("NFKD"),
    );
    ballast.fill(null);
    assert.equal(Buffer.from(wide).length + narrow.toLowerCase().length + bytes.toString().length, 352 * MB);
  },
  async "decoding and copying without room"() {
    const bytes = Buffer.alloc(128 * MB, "abcd");
    const [text, cut] = [bytes.toString(), Buffer.from([0xe5])];
    const numbers = new Float64Array(MB / 2);
    leave(32);
    refuses(
      () => Buffer.from(bytes),
      () => Buffer.from(text, "latin1"),
      () => Buffer.from(text, "base64"),
      () => atob(text),
      () => btoa(text),
      () => new Uint8Array(bytes.buffer).slice(),
      () => new SharedArrayBuffer(128 * MB),
      () => new TextDecoder("latin1").decode(bytes),
      () => new TextDecoder("utf-16le").decode(bytes),
      () => Array.from({ length: 64 }, () => new Float64Array(MB / 2)),
      () => Array.from({ length: 64 }, () => new Float64Array(numbers)),
      () => Array.from({ length: 64 }, () => numbers.slice()),
    );
    const decode = () => Array.fromAsync(ReadableStream.from([cut, bytes]).pipeThrough(new TextDecoderStream()));
    await assert.rejects(decode(), RangeError);
    ballast.fill(null);
    assert.equal((await decode())[0].length, 128 * MB + 1);
  },
  "decoded text that only fits in pieces"() {
    const bytes = Buffer.alloc(96 * MB + 1, "a");
    bytes[96 * MB - 8] = 0x80;
    leave(208);
    for (const decode of [
      () => new TextDecoder("latin1").decode(bytes),
      () => new TextDecoder("utf-16le").decode(bytes.subarray(2)),
      () => new StringDecoder("base64url").end(bytes),
    ])
      try {
        assert(!/b$/y.test(decode()));
      } catch (error) {
        assert.equal(error.name, "RangeError");
      }
  },
  "a decoder whose last call has found no room"() {
    const bytes = Buffer.alloc(96 * MB);
    leave(32);
    for (const encoding of ["utf-8", "utf-16le"]) {
      const decoder = new TextDecoder(encoding);
      decoder.decode(Buffer.from("aé", encoding).subarray(0, -1), { stream: true });
      refuses(() => decoder.decode(bytes));
      assert.equal(decoder.decode(Buffer.from("\ufeffnew", encoding)), "new");
    }
  },
  "short strings of the engine in a large heap"() {
    const holder = vm.runInThisContext("({ get text() { return 'a'.repeat(5000); } })");
    leave(256);
    let total = 0;
    for (let n = 0; n < 2e5; n++) total += holder.text.length;
    assert.equal(total, 1e9);
  },
  async "more output of a codec than fits"() {
    const many = pack => Buffer.concat(Array(400).fill(pack(Buffer.alloc(MB))));
    const [gzip, zstd] = [many(zlib.gzipSync), zlib.zstdCompressSync(Buffer.alloc(400 * MB))];
    Bun.gc(true);
    leave(128);
    // Either the pieces or their sum find no room, depending on the gaps.
    assert.throws(() => zlib.gunzipSync(gzip), { message: "Out of memory" });
    assert.throws(() => zlib.zstdDecompressSync(zstd), { message: "Out of memory" });
    await assert.rejects(promisify(zlib.gunzip)(gzip), { message: "Out of memory" });
    let size = 0;
    for await (const chunk of zlib.createGunzip().end(gzip)) size += chunk.length;
    assert.equal(size, 400 * MB);
  },
  async "output of a codec that only fits in pieces"() {
    const gzip = Buffer.concat(Array(300).fill(zlib.gzipSync(Buffer.alloc(MB))));
    leave(512);
    await assert.rejects(promisify(zlib.gunzip)(gzip), RangeError);
  },
  "a buffer that would take the last page"() {
    leave(16);
    for (let size = 32 * MB; size >= MB; size -= 8192)
      try {
        ballast.push(new Uint8Array(size));
      } catch {}
    ballast.push(new Uint8Array(100_000));
    ballast.fill(null);
  },
  async "pieces in a heap that has only gaps"() {
    const gzip = zlib.gzipSync(Buffer.alloc(4 * MB));
    try {
      while (ballast.length < 2048) ballast.push(new Uint8Array(2 * MB));
    } catch {}
    for (let n = 0; n < ballast.length; n++) if (n % 4) ballast[n] = null;
    Bun.gc(true);
    let size = 0;
    for await (const chunk of zlib.createGunzip().end(gzip)) size += chunk.length;
    assert.equal(size, 4 * MB);
    assert.equal((await new Response(ReadableStream.from(Array(20).fill(Buffer.from("a")))).text()).length, 20);
  },
  async "results of native functions without room"() {
    const bytes = Buffer.alloc(96 * MB, "a");
    const [gzip, zstd] = [Bun.gzipSync(bytes), Bun.zstdCompressSync(bytes)];
    (fs.writeFileSync("large", ""), fs.truncateSync("large", bytes.length));
    const decoder = new TextDecoder("shift_jis");
    leave(32);
    refuses(
      () => fs.readFileSync("large"),
      () => fs.readFileSync("large", "utf8"),
      () => Bun.gunzipSync(gzip),
      () => Bun.spawnSync(["cat", "large"]),
      () => decoder.decode(bytes),
    );
    assert.equal(decoder.decode(bytes.subarray(-2)), "aa");
    await assert.rejects(Bun.zstdDecompress(zstd), RangeError);
    await assert.rejects(fs.promises.readFile("large"), { code: "ENOMEM" });
    await assert.rejects(Bun.file("large").bytes(), { code: "ENOMEM" });
    ballast.fill(null);
    assert.equal((await fs.promises.readFile("large")).length, bytes.length);
  },
  "queries without room"() {
    const text = Buffer.alloc(8 * MB, "a&").toString();
    const url = new URL("http://a/?b=c");
    const { searchParams } = url;
    leave(160);
    refuses(
      () => new URLSearchParams(text),
      () => new URL("http://a/?" + text).searchParams,
      () => (url.search = text),
    );
    ballast.fill(null);
    assert(url.search === "?b=c" && searchParams.size === 1);
    assert.equal(new URLSearchParams(text).size, 4 * MB);
  },
  async "forms without room"() {
    const field = '--z\r\nContent-Disposition: form-data; name="a"\r\n\r\n' + "a".repeat(MB / 2) + "\r\n";
    const formOf = (body, type) => new Response(body, { headers: { "content-type": type } }).formData();
    const body = new Blob([...Array(192).fill(Buffer.from(field)), "--z--\r\n"]);
    for (const type of ["multipart/form-data; boundary=z", "application/x-www-form-urlencoded"]) {
      leave(128);
      await assert.rejects(formOf(body, type), RangeError);
      ballast.fill(null).length = 0;
      assert.equal([...(await formOf(body, type))].length, type[0] === "m" ? 192 : 1);
    }
  },
  async "a body without end"() {
    leave(128);
    for (const coding of ["identity", "gzip"]) {
      const [piece, closed] = [
        zlib.gzipSync(Buffer.alloc(MB), { level: +(coding === "gzip") }),
        Promise.withResolvers(),
      ];
      const server = net.createServer(socket => {
        const more = error => error || socket.write(piece, error => setImmediate(more, error));
        socket.on("error", () => {}).on("close", closed.resolve);
        socket.once("data", () => socket.write(`HTTP/1.1 200 OK\r\nContent-Encoding: ${coding}\r\n\r\n`, more));
      });
      await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
      await assert.rejects((await fetch(`http://127.0.0.1:${server.address().port}`)).text(), RangeError);
      await closed.promise;
      server.close();
    }
  },
  async "text stays readable after a stream without end"() {
    const text = Buffer.alloc(32 * MB, "ab").toString("latin1");
    leave(512);
    const stream = new ReadableStream({ pull: controller => controller.enqueue(new Uint8Array(MB)) });
    await assert.rejects(new Response(stream).bytes(), RangeError);
    assert(/^abab/.test(text));
  },
  "garbage after a cell that takes most of the room"() {
    ballast.push(new Uint8Array(64 * MB));
    for (const size of [64 * MB, 8 * MB, MB + 1])
      assert.throws(() => {
        for (;;) ballast.push(new Uint8Array(size));
      }, RangeError);
    ballast[2] = null;
    Bun.gc(true);
    ballast[2] = new Uint8Array(63 * MB);
    for (let n = 0; n < 2e6; n++) ballast[ballast.length - 1].last = { n, text: "n" + n };
  },
  "stores to a buffer of the engine"() {
    const values = [0, -0, 1.5, 2.5, -1, 255.5, 70000, 2 ** 31, -(2 ** 40) - 3, 1e300, NaN, "7", true];
    const huge = new Uint8Array(2100 * MB);
    for (const View of [
      Int8Array,
      Uint8Array,
      Uint8ClampedArray,
      Int16Array,
      Uint32Array,
      Float32Array,
      Float64Array,
    ]) {
      const view = new View(huge.buffer);
      values.forEach((value, n) => (view[n] = view[-1] = view[view.length] = value));
      assert.deepStrictEqual(
        values.map((_, n) => view[n]),
        [...View.from(values)],
      );
      assert.equal(vm.runInThisContext("view => view[6]")(view), view[6]);
    }
    // Only the sum is exact.
    const cpuTime = ({ user, system } = process.cpuUsage()) => user + system;
    const timeOf = action => {
      const start = cpuTime();
      for (let n = 0; n < 4e6; n++) action(n);
      return cpuTime() - start;
    };
    assert(timeOf(n => (huge[n] = n)) < 8 * timeOf(n => huge[n]));
  },
};
// A timeout would leave its time on the stack, and the lower half of that may keep a list that has been refused.
if (process.argv[2]) setImmediate(async () => (await cases[process.argv[2]](), console.log("done")));
else console.log(Object.keys(cases).join("\n"));
