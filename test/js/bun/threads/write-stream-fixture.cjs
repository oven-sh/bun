const assert = require("node:assert");
const { once } = require("node:events");
const fs = require("node:fs");
const { Readable } = require("node:stream");

const [THREADS, WRITES] = process.argv.slice(3).map(Number);
const refused = { name: "ConcurrentAccessError" };
const start = fn => Array.from({ length: THREADS }, (_, id) => new Thread(fn, id));
const joinAll = threads => Promise.all(threads.map(thread => thread.asyncJoin()));
const onThread = fn => new Thread(fn).join();
const nextTurn = () => new Promise(resolve => setImmediate(resolve));
const upTo = length => Array.from({ length }, (_, i) => i);
const contents = () => fs.readFileSync("out", "utf8");
const expectAtExit = text => process.on("exit", () => assert.strictEqual(contents(), text));

function expectLines(counts) {
  const found = counts.map(() => []);
  for (const line of contents().split("\n").slice(0, -1)) {
    const [id, i] = line.split(" ");
    found[id].push(Number(i));
  }
  assert.deepStrictEqual(found, counts.map(upTo));
}

const cases = {
  async "keeps the order of each thread"() {
    const out = fs.createWriteStream("out", { highWaterMark: 1 });
    const threads = start(id => {
      for (let i = 0; i < WRITES; i++) assert.strictEqual(out.write(`${id} ${i}\n`), true);
    });
    for (let i = 0; i < WRITES; i++) if (!out.write(`${THREADS} ${i}\n`)) await once(out, "drain");
    await joinAll(threads);
    await once(out.end(), "close");
    expectLines(Array(THREADS + 1).fill(WRITES));
  },

  async "does not wait for an owner in join()"() {
    const out = fs.createWriteStream("out", { highWaterMark: 1 });
    for (const thread of start(id => upTo(WRITES).forEach(i => out.write(`${id} ${i}\n`)))) thread.join();
    await once(out.end(), "close");
    expectLines(Array(THREADS).fill(WRITES));
  },

  async "keeps the order of a Lock"() {
    const out = fs.createWriteStream("out");
    const lock = new Lock();
    let next = 0;
    const write = () => lock.hold(() => out.write(`0 ${next++}\n`));
    const threads = start(() => upTo(WRITES).forEach(write));
    for (let i = 0; i < WRITES; i++) {
      write();
      if (i % 4 === 0) await nextTurn();
    }
    await joinAll(threads);
    await once(out.end(), "close");
    expectLines([(THREADS + 1) * WRITES]);
  },

  async "goes before what the owner does after join()"() {
    for (const method of ["end", "close", "destroySoon"]) {
      const out = fs.createWriteStream("out");
      out.write("a");
      onThread(() => out.write("b"));
      out.write("c");
      assert.throws(() => out.end(1), { code: "ERR_INVALID_ARG_TYPE" });
      onThread(() => out.write("d"));
      out[method]();
      await once(out, "close");
      assert.deepStrictEqual([contents(), out.bytesWritten], ["abcd", 4]);
    }
  },

  async "is written or throws when it races with end()"() {
    for (let round = 0; round < 3; round++) {
      const out = fs.createWriteStream("out");
      const hasBegun = new Int32Array(new SharedArrayBuffer(4));
      const threads = start(id => {
        let i = 0;
        try {
          for (; i < WRITES; i++) {
            if (i === round) (Atomics.store(hasBegun, 0, 1), Atomics.notify(hasBegun, 0));
            out.write(`${id} ${i}\n`);
          }
        } catch (error) {
          assert.strictEqual(error.code, "ERR_STREAM_WRITE_AFTER_END");
        }
        return i;
      });
      await Atomics.waitAsync(hasBegun, 0, 0).value;
      await once(out.end(), "close");
      expectLines(await joinAll(threads));
    }
  },

  async "checks and copies its chunk"() {
    const out = fs.createWriteStream("out", { encoding: "hex" });
    onThread(() => {
      const bytes = new Uint8Array([0, 0, 99, 100]);
      out.write("61");
      out.write("b", "utf8");
      out.write(new DataView(bytes.buffer, 2));
      out.write(new Uint16Array(bytes.buffer, 2));
      bytes.fill(0);
      assert.throws(() => out.write(null), { code: "ERR_STREAM_NULL_VALUES" });
      assert.throws(() => out.write(1), { code: "ERR_INVALID_ARG_TYPE" });
      assert.throws(() => out.write("", "nope"), { code: "ERR_UNKNOWN_ENCODING" });
    });
    await once(out.end(), "close");
    assert.strictEqual(contents(), "abcdcd");
  },

  async "refuses what would wait for the owner"() {
    const out = fs.createWriteStream("out");
    onThread(() => {
      assert.throws(() => out.write("x", assert.fail), refused);
      assert.throws(() => out.write("x", "utf8", assert.fail), refused);
      assert.throws(() => Readable.from(["x"]).pipe(out), refused);
      for (const method of ["end", "cork", "destroy"]) assert.throws(() => out[method](), refused);
      out.write("a");
    });
    const write = out.write.bind(out);
    Thread.restrict(out);
    assert.throws(() => onThread(() => write("x")), refused);
    await once(out.end(), "close");
    assert.strictEqual(contents(), "a");
  },

  async "is refused while something is piped to the stream"() {
    const out = fs.createWriteStream("out");
    const source = new Readable({ read() {} });
    source.pipe(out);
    assert.throws(() => onThread(() => out.write("x")), refused);
    source.unpipe(out);
    onThread(() => out.write("a"));
    await once(out.end(), "close");
    assert.strictEqual(contents(), "a");
  },

  async "leaves an error to the owner"() {
    const out = fs.createWriteStream("missing/out");
    onThread(() => out.write("a"));
    assert.strictEqual((await once(out, "error"))[0].code, "ENOENT");
    assert.throws(() => onThread(() => out.write("b")), { code: "ERR_STREAM_DESTROYED" });
  },

  async "throws when too much is waiting"() {
    const out = fs.createWriteStream("out");
    // Never touched, so it takes no memory.
    out.write(Buffer.allocUnsafeSlow(255 << 20));
    onThread(() => {
      out.write(Buffer.alloc(1 << 20));
      assert.throws(() => out.write("x"), { ...refused, message: /Too much data/ });
    });
    await once(out.destroy(), "close");
  },

  async "keeps the process alive"() {
    const out = fs.createWriteStream("out");
    await once(out, "ready");
    expectAtExit("ab");
    onThread(() => out.write("a"));
    new Thread(() => nextTurn().then(() => out.write("b")));
  },

  async "reaches the stream of a thread that has ended"() {
    const out = onThread(() => fs.createWriteStream("out"));
    expectAtExit("ab");
    onThread(() => out.write("a"));
    out.write("b");
  },
};

cases[process.argv[2]]().then(() => console.log("ok"));
