import { expect, test } from "bun:test";
import { bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./schedules";

const subclass = "class Bytes extends Uint8Array {}";
const defineLength = (object: string) => `Object.defineProperty(${object}, "length", { value: 2 })`;

// Each read gives 1 before the write and 2 behind it. Each has a program of its own, since what one may do changes how all are compiled.
const reads: Record<string, { setup?: string; holder: string; read: string; write: string; isLocal?: boolean }> = {
  "a name that a string inherits": {
    setup: "String.prototype.extra = 1",
    holder: "String(one)",
    read: "h.extra",
    write: "String.prototype.extra = 2",
  },
  "a name that a string lacks": {
    holder: "String(one)",
    read: "(h.extra === undefined ? 1 : 2)",
    write: "String.prototype.extra = 2",
  },
  "the length of a view": { holder: "new Uint8Array(one)", read: "h.length", write: defineLength("held") },
  "the prototype of a view": {
    holder: "new Uint8Array(one)",
    read: "h.length",
    write: "Object.setPrototypeOf(held, { length: 2 })",
  },
  "the length of a view of a subclass": {
    setup: subclass,
    holder: "new Bytes(one)",
    read: "h.length",
    write: defineLength("held"),
  },
  "the class of a view": {
    setup: subclass,
    holder: "new Bytes(one)",
    read: "h.length",
    write: defineLength("Bytes.prototype"),
  },
  "the class of a view that no other thread has": {
    setup: subclass,
    holder: "new Bytes(one)",
    read: "h.length",
    write: defineLength("Bytes.prototype"),
    isLocal: true,
  },
};

const loops = {
  forOf: "let i = 0; for (const e of list) out[i++] = $ + e;",
  besideCall: "let i = 0; for (const e of list) { const isSet = flag.get(); out[i++] = $ + e === 1 && isSet ? 1 : 2; }",
  counted: "for (let i = 0; i < 2e6; i++) out[i] = $ + list[i];",
  overSharedList: "for (let i = 0; i < 2e6; i++) out[i] = $ + common[i];",
};

test.concurrent.each(Object.entries(reads))(
  "a loop sees a lasting write to %s",
  async (_, { setup, holder, read, write, isLocal }) => {
    const functions = Object.entries(loops).map(
      ([name, loop]) =>
        `function ${name}(list, common, flag, out, given) { const h = ${isLocal ? holder : "given"}; ${loop.replace("$", read)} }`,
    );
    const calls = Object.keys(loops)
      .map(name => `if (process.argv[2] === "${name}") ${name}(list, common, flag, out, held);`)
      .join("\n");
    using dir = tempDir("threads-compiled-lasting-writes", {
      "main.mjs": `
      const word = new Int32Array(new SharedArrayBuffer(8)), out = new Uint8Array(new SharedArrayBuffer(2e6));
      const one = word[0] + 1, list = [], common = [];
      for (let i = 0; i < 2e6; i++) { list.push(word[0]); common.push(word[0]); }
      class Flag { isSet = false; get() { return this.isSet; } }
      ${setup ?? ""};
      const held = ${isLocal ? 0 : holder}, flag = new Flag();
      ${functions.join("\n")}
      // This fills the caches of the reads.
      ${calls}
      out.fill(0);
      const writer = new Thread(() => {
        common[0] = word[0];
        Atomics.store(word, 1, 1);
        while (!Atomics.load(out, 9000));
        ${write};
        Atomics.add(word, 1, 1);
        flag.isSet = true;
        let turn = 0;
        while (turn < 2e6 && Atomics.load(out, turn)) turn += 10000;
        return turn;
      });
      while (!Atomics.load(word, 1));
      ${calls}
      // A burst sees it at its next pause.
      console.log(out.lastIndexOf(1) - writer.join() > 40000 ? "late" : "seen");`,
    });
    const executable = join(String(dir), isWindows ? "main.exe" : "main");
    expect(await run([bunExe(), "compile", join(String(dir), "main.mjs"), "--outfile", executable])).toMatchObject({
      exitCode: 0,
    });
    const results = await Promise.all(
      Object.keys(loops).map(async name => ({ name, ...(await run([executable, name])) })),
    );
    expect(results).toEqual(Object.keys(loops).map(name => ({ name, stdout: "seen\n", stderr: "", exitCode: 0 })));
  },
  120_000,
);
