// Threads fail in many ways, joined and not.
import fs from "node:fs";
import assert from "node:assert";
import util from "node:util";
import net from "node:net";
import { once } from "node:events";
import { eq, ok, rounds } from "./lib/shared.ts";

const seen: string[] = [];
const lock = new Lock();
process.on("uncaughtException", e => {
  if (e.message.startsWith("FAIL")) {
    console.log(e);
    process.exit(1);
  }
  lock.hold(() => seen.push("ue:" + e.message));
});
process.on("unhandledRejection", (e: any) => lock.hold(() => seen.push("ur:" + e.message)));
const cases: [() => unknown, (e: any) => boolean][] = [
  [
    () => {
      throw "str";
    },
    e => e === "str",
  ],
  [
    () => {
      throw undefined;
    },
    e => e === undefined,
  ],
  [
    async () => {
      await Bun.sleep(1);
      throw null;
    },
    e => e === null,
  ],
  [() => JSON.parse("{"), e => e instanceof SyntaxError],
  [() => fs.readFileSync("/nope"), e => e.code == "ENOENT"],
  [() => Bun.file("/nope").text(), e => e.code == "ENOENT"],
  [
    function deep(): number {
      return deep() + 1;
    },
    e => e instanceof RangeError,
  ],
  [() => fetch("http://127.0.0.1:1"), e => /refused/i.test(e.code)],
  [() => once(net.connect(1, "127.0.0.1"), "connect"), e => e.code == "ECONNREFUSED"],
  [() => assert.deepStrictEqual({ a: [1] }, { a: [2] }), e => e instanceof assert.AssertionError && e.actual.a[0] == 1],
  [
    async () => await Bun.$`echo hi; exit 3`.quiet(),
    e => e.exitCode == 3 && e.text() == "hi\n" && e.stdout.length == 3,
  ],
  [
    () =>
      Promise.any([
        new Thread(() => {
          throw new Error("a");
        }).asyncJoin(),
      ]),
    e => e instanceof AggregateError && e.errors[0].message == "a",
  ],
  [() => atob("*"), e => e instanceof DOMException && e.name == "InvalidCharacterError" && e.code == 5],
  [
    () => {
      using a = {
        [Symbol.dispose]() {
          throw new Error("d");
        },
      };
      throw new Error("b");
    },
    e => e.error.message == "d" && e.suppressed.message == "b",
  ],
  [
    () =>
      lock.hold(() => {
        throw new Error("in");
      }),
    e => e.message == "in",
  ],
  [() => new URL("::"), e => e.code == "ERR_INVALID_URL"],
  [() => new Bun.Transpiler().transformSync("let = = 1"), e => typeof e.message == "string"],
  [() => Bun.TOML.parse("a = = 1"), e => typeof e.message == "string"],
  [() => Bun.YAML.parse("a: [1"), e => typeof e.message == "string"],
];
for await (const r of rounds()) {
  const res = await Promise.allSettled(cases.map(([f]) => new Thread(f).asyncJoin()));
  res.forEach((x: any, i) => {
    eq(x.status, "rejected", "case " + i);
    try {
      ok(cases[i][1](x.reason), "case " + i + " " + x.reason);
      util.inspect(x.reason);
      Bun.inspect(x.reason);
      String(x.reason);
      x.reason?.stack;
      JSON.stringify(x.reason);
    } catch (e) {
      console.log("case", i, String(e));
      process.exitCode = 1;
    }
  });
  new Thread(() => {
    throw new Error("1");
  });
  new Thread(async () => {
    await 0;
    throw new Error("2");
  });
  eq(
    await new Thread(() => {
      setTimeout(() => {
        throw new Error("3");
      });
      Promise.reject(new Error("4"));
      process.nextTick(() => {
        throw new Error("5");
      });
      return 7;
    }).asyncJoin(),
    7,
  );
  while (lock.hold(() => seen.length) < 5) await Bun.sleep(1);
  eq(
    lock.hold(() => seen.splice(0).sort().join()),
    "ue:1,ue:2,ue:3,ue:5,ur:4",
  );
}
