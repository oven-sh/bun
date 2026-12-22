// Decimal of https://tc39.es/proposal-decimal/, which is off by default. Its value is in an internal slot and it has no
// own properties, so code that walks the properties of an object takes every Decimal for {}.
// The tests that build executables are in test/bundler/compile-aot-decimal.test.ts.
import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, tempDir } from "harness";
import { readdirSync } from "node:fs";
import path from "node:path";

const env = { ...bunEnv, BUN_JSC_useDecimal: "1", NO_COLOR: "1" };
const { BUN_JSC_useDecimal: _, ...off } = env;

async function run(code: string, extraEnv: Record<string, string> = {}) {
  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", code],
    env: { ...env, ...extraEnv },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

// Prints each expression of `expressions` as JSON, or the name of what it throws.
const evaluate = async (setup: string, expressions: string[], extraEnv?: Record<string, string>) => {
  const { stdout, stderr, exitCode } = await run(
    `
    const d = text => new Decimal(text);
    const exact = value => value instanceof Decimal ? value.toExponential() : "not a Decimal";
    ${setup}
    const results = [];
    for (const f of [${expressions.map(e => `async () => (${e})`).join(",\n")}]) {
      try {
        results.push(await f());
      } catch (error) {
        results.push("throws " + error.name);
      }
    }
    console.write(JSON.stringify(results));
  `,
    extraEnv,
  );
  expect(stderr).toBe("");
  const results = JSON.parse(stdout);
  expect(exitCode).toBe(0);
  return results;
};

const clones = {
  "structuredClone": `const clone = async x => structuredClone(x);`,
  "bun:jsc": `const jsc = require("bun:jsc"); const clone = async x => jsc.deserialize(jsc.serialize(x));`,
  "node:v8": `const v8 = require("node:v8"); const clone = async x => v8.deserialize(v8.serialize(x));`,
  "MessageChannel": `const clone = async x => {
    const { port1, port2 } = new MessageChannel(), { promise, resolve, reject } = Promise.withResolvers();
    port2.onmessage = event => resolve(event.data);
    port2.onmessageerror = () => reject(new Error("messageerror"));
    try { port1.postMessage(x); return await promise; } finally { port1.close(); port2.close(); }
  };`,
  "BroadcastChannel": `let channels = 0; const clone = async x => {
    const name = "decimal" + channels++, from = new BroadcastChannel(name), to = new BroadcastChannel(name);
    const { promise, resolve, reject } = Promise.withResolvers();
    to.onmessage = event => resolve(event.data);
    to.onmessageerror = () => reject(new Error("messageerror"));
    try { from.postMessage(x); return await promise; } finally { from.close(); to.close(); }
  };`,
  "performance.mark": `const clone = async x => performance.mark("a", { detail: x }).detail;`,
};

const formats = [
  `JSON.stringify({ a: x })`,
  `Bun.YAML.stringify({ a: x })`,
  `Bun.YAML.stringify({ a: [x] }, null, 2)`,
  `Bun.YAML.stringify(x)`,
  `Bun.JSON5.stringify({ a: x })`,
  `Bun.JSON5.stringify([{ a: [x] }], null, 2)`,
  `Bun.TOML.stringify({ a: x })`,
  `Bun.TOML.stringify({ a: [x] })`,
  `Bun.TOML.stringify({ a: { b: x } })`,
  `Bun.XML.stringify({ root: { a: x } })`,
  `Bun.XML.stringify({ root: { "@a": x } })`,
  `Bun.XML.stringify({ root: { a: [x] } })`,
  `Bun.XML.stringify({ name: "a", children: [x] })`,
];
const indents = ["YAML", "JSON5", "XML"].map(
  name => `Bun.${name}.stringify(x, null, d("2")) === Bun.${name}.stringify(x, null, {})`,
);

describe("Decimal", () => {
  describe.concurrent("equality", () => {
    test("Bun.deepEquals", async () => {
      const all: string[] = [];
      const expected: boolean[] = [];
      for (const strict of [true, false]) {
        for (const wrap of [(x: string) => x, (x: string) => `{ a: [${x}] }`, (x: string) => `new Set([${x}])`]) {
          const add = (a: string, b: string, equal: boolean) => {
            all.push(`Bun.deepEquals(${wrap(a)}, ${wrap(b)}, ${strict})`);
            expected.push(equal);
          };
          add(`d("1.5")`, `d("1.50")`, true);
          add(`d("NaN")`, `d("NaN")`, true);
          add(`d("1")`, `d("2")`, false);
          add(`d("0")`, `d("-0")`, false);
          add(`d("1")`, `d("1.000000000000000000000000000000001")`, false);
          add(`d("1")`, `d("NaN")`, false);
          add(`d("Infinity")`, `d("-Infinity")`, false);
          add(`d("1")`, `1`, false);
          add(`d("1")`, `"1"`, false);
          add(`d("1")`, `{}`, false);
          add(`{}`, `d("1")`, false);
          add(`[]`, `d("1")`, false);
          add(`d("1")`, `new Date(1)`, false);
          add(`Object(1n)`, `d("1")`, false);
        }
      }
      expect(await evaluate("", all)).toEqual(expected);
    });

    test("node:assert and node:util", async () => {
      expect(
        await evaluate(`const assert = require("node:assert"), util = require("node:util");`, [
          `assert.deepStrictEqual(d("1"), d("1.0")) ?? "ok"`,
          `assert.deepStrictEqual(d("1"), d("2"))`,
          `assert.deepEqual({ a: d("1") }, { a: d("2") })`,
          `assert.notDeepStrictEqual(d("1"), d("2")) ?? "ok"`,
          `util.isDeepStrictEqual([d("1")], [d("1")])`,
          `util.isDeepStrictEqual([d("1")], [d("2")])`,
          `assert.partialDeepStrictEqual({ a: d("1"), b: 1 }, { a: d("1") }) ?? "ok"`,
          `assert.partialDeepStrictEqual({ a: d("1"), b: 1 }, { a: d("2") })`,
          `assert.partialDeepStrictEqual({ a: d("1") }, { a: {} })`,
        ]),
      ).toEqual([
        "ok",
        "throws AssertionError",
        "throws AssertionError",
        "ok",
        true,
        false,
        "ok",
        "throws AssertionError",
        "throws AssertionError",
      ]);
    });

    test("expect()", async () => {
      using dir = tempDir("decimal-expect", {
        "a.test.ts": `
          import { test, expect } from "bun:test";
          const d = (text: string) => new Decimal(text);
          test("equal", () => {
            expect(d("1")).toEqual(d("1.0"));
            expect({ a: [d("1")] }).toStrictEqual({ a: [d("1")] });
            expect({ a: d("1"), b: 2 }).toMatchObject({ a: d("1") });
            expect([d("1")]).toContainEqual(d("1"));
            expect({ a: d("1") }).toEqual(expect.objectContaining({ a: d("1") }));
          });
          test("not equal", () => {
            expect(d("1")).not.toEqual(d("2"));
            expect(d("1")).not.toEqual({});
            expect({}).not.toEqual(d("1"));
            expect({ a: [d("1")] }).not.toStrictEqual({ a: [d("2")] });
            expect({ a: d("1"), b: 2 }).not.toMatchObject({ a: d("2") });
            expect([d("1")]).not.toContainEqual(d("2"));
            expect({ a: d("1") }).not.toEqual(expect.objectContaining({ a: d("2") }));
          });
          test("own properties", () => {
            class Money extends Decimal { currency = "EUR" }
            const money = new Money("1");
            expect(money).toMatchObject({ currency: "EUR" });
            expect({ a: money }).toMatchObject({ a: { currency: "EUR" } });
            expect(money).toEqual(expect.objectContaining({ currency: "EUR" }));
            expect(money).not.toMatchObject({ currency: "USD" });
            expect(money).toEqual(new Money("1"));
            expect(money).not.toEqual(new Money("2"));
            expect(money).not.toStrictEqual(d("1"));
            expect(() => expect(money).toEqual(new Money("2"))).toThrow("[Decimal (Money): 2]");
            expect(() => expect(Object.assign(d("1.5"), { a: 1 })).toEqual(Object.assign(d("2.5"), { a: 1 }))).toThrow("[Decimal: 2.5]");
          });
          test.each([[d("1.5"), d("2.5"), d("3.5"), d("4.5")]])("title %d %i %f %s;", () => {});
          test.each([[d("1.5")], [{ a: d("1.5") }]])("title %j;", () => {});
          test("snapshots", () => {
            class Money extends Decimal { currency = "EUR" }
            const read = (value: unknown) => {
              try {
                expect(value).toMatchInlineSnapshot("no");
              } catch (error) {
                return error.message;
              }
            };
            for (const [value, text] of [
              [d("1.5"), "[Decimal: 1.5]"],
              [{ a: d("1.5") }, '"a": [Decimal: 1.5],'],
              [new Money("3"), "[Decimal (Money): 3] {"],
              [{ m: new Money("3") }, '"m": [Decimal (Money): 3] {'],
            ] as const) {
              const message = read(value);
              expect(message).toContain(text);
              expect(message).not.toContain("Money {");
              expect(message).not.toContain("Decimal {");
            }
          });
          test("message", () => {
            expect(() => expect(d("1.5")).toEqual(d("2.5"))).toThrow("[Decimal: 2.5]");
          });
        `,
      });
      await using proc = Bun.spawn({
        cmd: [bunExe(), "test", "a.test.ts"],
        env,
        cwd: String(dir),
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
      expect(stderr.match(/title .*;/g)).toEqual([
        "title 1.5 2 3.5 4.5;",
        "title [Decimal: 1.5];",
        "title { a: [Decimal: 1.5] };",
      ]);
      expect(stderr).toContain(" 8 pass");
      expect(stderr).toContain(" 0 fail");
      expect(exitCode).toBe(0);
    });
  });

  test.concurrent("vitest snapshots and titles", async () => {
    using dir = tempDir("decimal-vitest", {
      "a.test.ts": `
        import { test, expect } from "vitest";
        test.each([["1.5", "2.5", "3.5", "4.5", "5.5"].map(text => new Decimal(text))])("title %d %i %f %s %o;", () => {});
        test("%j throws, as for a BigInt", () => expect(thrown).toBe("Decimal cannot be serialized as JSON"));
        let thrown;
        try {
          test.each([[new Decimal("1.5")]])("%j", () => {});
        } catch (error) {
          thrown = error.message;
        }
        test("snapshot", () => {
          class Money extends Decimal { currency = "EUR" }
          expect({ a: new Decimal("1.5"), m: new Money("2"), n: [new (class Plain extends Decimal {})("3")] }).toMatchSnapshot();
        });
      `,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "test", "a.test.ts"],
      env: { ...env, CI: "false" },
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
    expect(stderr).toContain("title 1.5 2 3.5 4.5 [Decimal: 5.5];");
    expect(stderr).toContain(" 3 pass");
    expect(await Bun.file(`${dir}/__snapshots__/a.test.ts.snap`).text()).toMatchInlineSnapshot(`
      "// Vitest Snapshot v1, https://vitest.dev/guide/snapshot.html

      exports[\`snapshot 1\`] = \`
      {
        "a": [Decimal: 1.5],
        "m": [Decimal (Money): 2] {
          "currency": "EUR",
        },
        "n": [
          [Decimal (Plain): 3],
        ],
      }
      \`;
      "
    `);
    expect(exitCode).toBe(0);
  });

  test.concurrent.each(Object.entries(clones))("%s throws, and does not make an empty object", async (_, setup) => {
    const holders = [
      "x",
      "[x]",
      "{ a: x }",
      "[{ a: x }, { a: x }]",
      "new Map([[1, x]])",
      "new Set([x])",
      "{ get a() { return x; } }",
      "new (class extends Decimal {})(1)",
      "Object.setPrototypeOf(x, Object.prototype)",
      "Object.setPrototypeOf(x, null)",
    ];
    expect(
      await evaluate(
        `${setup} const x = d("1.5");`,
        holders.map(holder => `clone(${holder})`),
      ),
    ).toEqual(holders.map(() => "throws DataCloneError"));
  });

  describe.concurrent("formats", () => {
    test("XML attributes", async () => {
      expect(await evaluate("", [`Bun.XML.stringify({ name: "a", attributes: d("1"), children: [] })`])).toEqual([
        "throws Error",
      ]);
    });

    test("throw, and do not write an empty object", async () => {
      expect(await evaluate(`const x = d("1.5");`, formats)).toEqual(formats.map(() => "throws TypeError"));
    });

    test.each(["() => 1", "() => undefined", "() => Symbol()", "() => { throw new Error() }", "1"])(
      "call no toJSON of the program: %s",
      async toJSON => {
        expect(await evaluate(`Decimal.prototype.toJSON = ${toJSON}; const x = d("1.5");`, formats.slice(1))).toEqual(
          formats.slice(1).map(() => "throws TypeError"),
        );
      },
    );

    test("a Decimal is not an indent", async () => {
      expect(await evaluate(`const x = { a: { b: 1 } };`, indents)).toEqual([true, true, true]);
    });
  });

  // The tests of the engine run on ICU4C, not on src/icu. No Number or string takes exponents like these there.
  test.concurrent("Intl", async () => {
    const max = "9.999999999999999999999999999999999e6144";
    const third = "0." + Buffer.alloc(34, "3");
    const cases: [string, unknown][] = [
      [`d("1234567.891").toLocaleString("de-DE")`, "1.234.567,891"],
      [`["NaN", "Infinity", "-Infinity", "-0"].map(x => format(x))`, ["NaN", "∞", "-∞", "-0"]],
      [`format("${third}", { maximumFractionDigits: 40 })`, third],
      [`format("${third}", { style: "percent", maximumFractionDigits: 2 })`, "33.33%"],
      [`format("${third}", { ...cents, roundingIncrement: 25 })`, "0.25"],
      [`format("9007199254740993.995", { style: "currency", currency: "USD" })`, "$9,007,199,254,740,994.00"],
      [`format("9007199254740993.5", { style: "unit", unit: "meter" })`, "9,007,199,254,740,993.5 m"],
      [`format("${max}", { useGrouping: false })`, "" + Buffer.alloc(34, "9") + Buffer.alloc(6111, "0")],
      [`format("${max}", { notation: "scientific" })`, "1E6145"],
      [`format("-1e6144", { notation: "engineering" })`, "-1E6144"],
      [`format("1e400", { notation: "compact", useGrouping: false })`, "1" + Buffer.alloc(388, "0") + "T"],
      [`format("1e-6176", { notation: "scientific" })`, "1E-6176"],
      [`format("1e-6176", { maximumSignificantDigits: 1 })`, "0." + Buffer.alloc(6175, "0") + "1"],
      [`["ceil", "floor"].map(roundingMode => format("1e-6176", { ...cents, roundingMode }))`, ["0.01", "0.00"]],
      [`["ceil", "floor"].map(roundingMode => format("-1e-6176", { ...cents, roundingMode }))`, ["-0.00", "-0.01"]],
      [`scientific.formatToParts(d("-1.5e-400")).map(part => part.value)`, ["-", "1", ".", "5", "E", "-", "400"]],
      [`scientific.formatRange(d("1e-400"), d("1e400")).split(/\\s*–\\s*/)`, ["1E-400", "1E400"]],
      [`scientific.formatRange(d("NaN"), d("1"))`, "throws RangeError"],
      [`["1", "1.5", "1e400"].map(x => new Intl.PluralRules("en").select(d(x)))`, ["one", "other", "other"]],
      [`new Intl.PluralRules("en").selectRange(d("1.0001"), d("1"))`, "one"],
      [`new Intl.PluralRules("sl").selectRange(d("101"), d("3"))`, "few"],
      [`new Intl.PluralRules("en").selectRange(d("1e400"), d("1e401"))`, "other"],
    ];
    const setup = `
      const format = (text, options) => new Intl.NumberFormat("en-US", options).format(d(text));
      const cents = { minimumFractionDigits: 2, maximumFractionDigits: 2 };
      const scientific = new Intl.NumberFormat("en-US", { notation: "scientific" });
    `;
    const expressions = cases.map(([expression]) => expression);
    expect(await evaluate(setup, expressions)).toEqual(cases.map(([, expected]) => expected));
  });

  describe.concurrent("databases", () => {
    test("bun:sqlite and node:sqlite bind it as text", async () => {
      const text = "1.234567890123456789012345678901234";
      expect(
        await evaluate(
          `const { Database } = require("bun:sqlite"), { DatabaseSync } = require("node:sqlite");
           const db = new Database(":memory:"), node = new DatabaseSync(":memory:");
           for (const x of [db, node]) x.exec("create table t (a text, b)");
           const x = d("${text}");`,
          [
            `(db.query("insert into t values (?, 0)").run(x), db.query("select a, typeof(a) as t from t").get())`,
            `(db.query("insert into t values (?, ?)").run([x, x]), db.query("select a, b, typeof(b) as t from t where b <> 0").get())`,
            `(db.query("insert into t values ($a, 7)").run({ $a: x }), db.query("select a from t where b = 7").get())`,
            `(node.prepare("insert into t values (?, 0)").run(x), node.prepare("select a from t").get())`,
          ],
        ),
      ).toEqual([{ a: text, t: "text" }, { a: text, b: text, t: "text" }, { a: text }, { a: text }]);
    });
  });

  test.concurrent(
    "sql.array() of Postgres has the text of an element, whatever the program made of toString()",
    async () => {
      expect(
        await evaluate(`Decimal.prototype.toString = () => "replaced";`, [
          `new Bun.SQL("postgres://localhost:1").array([d("1.5"), null, d("-0")], "NUMERIC").serializedValues`,
        ]),
      ).toEqual([`{"1.5",NULL,"-0"}`]);
    },
  );

  // The mocks answer what a server would, and the real ones do not show what they received.
  test.concurrent(
    "Postgres and MySQL get the text of a parameter, whatever the program made of toString()",
    async () => {
      const wireFrames = path.join(import.meta.dir, "../../sql/wire-frames.ts");
      const { stdout, stderr, exitCode } = await run(`
      import { SQL } from "bun";
      import * as wire from ${JSON.stringify(wireFrames)};
      Decimal.prototype.toString = () => "replaced";
      const text = "-1.234567890123456789012345678901234", values = [new Decimal(text), new Decimal("NaN")];

      const NUMERIC = 1700, bound = [];
      const postgres = await wire.pgMockServer((type, body) => {
        switch (type) {
          case "P": return wire.pgParseComplete();
          case "D": return [wire.pgParameterDescription([NUMERIC, NUMERIC]), wire.pgNoData()];
          case "B": bound.push(...wire.pgBindParameters(body).map(String)); return wire.pgBindComplete();
          case "E": return wire.pgCommandComplete("SELECT 0");
          case "S": return wire.pgReadyForQuery();
        }
      });
      const pg = new SQL({ url: "postgres://postgres@127.0.0.1:" + postgres.port + "/db", max: 1 });
      await pg\`select \${values[0]}, \${values[1]}\`;
      await pg.close();
      postgres.server.close();

      let executed;
      const mysql = await wire.listeningServer(socket => {
        let buffered = Buffer.alloc(0), authenticated = false;
        socket.write(wire.mysqlHandshakeV10());
        socket.on("data", chunk => {
          buffered = wire.mysqlReadPackets(Buffer.concat([buffered, chunk]), (seq, payload) => {
            if (!authenticated) {
              authenticated = true;
              socket.write(wire.mysqlOkPacket(seq + 1));
            } else if (wire.mysqlAckSessionSetup(socket, payload)) {
            } else if (payload[0] === 0x16) {
              const parameter = seq => wire.mysqlColumnDefinition(seq, { name: "?", type: 0xfd });
              socket.write(Buffer.concat([wire.mysqlStmtPrepareOk(1, 1, 0, 2), parameter(2), parameter(3)]));
            } else if (payload[0] === 0x17) {
              executed = payload.toString("latin1");
              socket.write(wire.mysqlOkPacket(seq + 1));
            }
          });
        });
        socket.on("error", () => {});
      });
      const my = new SQL({ url: "mysql://root@127.0.0.1:" + mysql.port + "/db", max: 1 });
      await my\`select \${values[0]}, \${values[1]}\`;
      await my.close();
      mysql.server.close();

      // Each with its length in front, at the end of COM_STMT_EXECUTE.
      const inMySQL = executed.endsWith(String.fromCharCode(text.length) + text + "\\x03NaN");
      console.write(JSON.stringify({ bound, inMySQL }));
    `);
      expect(stderr).toBe("");
      expect(JSON.parse(stdout)).toEqual({ bound: ["-1.234567890123456789012345678901234", "NaN"], inMySQL: true });
      expect(exitCode).toBe(0);
    },
  );

  test.concurrent.each([
    ["run", `{ a: new Decimal("1.5") }`],
    ["build", `{ a: new Decimal("1.5") }`],
    ["run", `[Bun.sleep(1).then(() => new Decimal("1.5"))]`],
  ])("a macro cannot return one: bun %s, %s", async (command, value) => {
    using dir = tempDir("decimal-macro", {
      "macro.ts": `export const price = () => (${value});`,
      "main.ts": `import { price } from "./macro.ts" with { type: "macro" }; console.log(price());`,
    });
    const { stdout, stderr, exitCode } = await spawn([bunExe(), command, "main.ts"], String(dir));
    expect(stderr).toContain("A macro cannot return a Decimal");
    expect(stdout).not.toContain("{");
    expect(exitCode).toBe(1);
  });

  test.concurrent("the context of a macro, which is a clone, cannot hold one", async () => {
    expect(await evaluate("", [`new Bun.Transpiler().transformSync("f()", { a: d("1.5") })`])).toEqual([
      "throws DataCloneError",
    ]);
  });

  describe.concurrent("printing", () => {
    test("console.log and Bun.inspect", async () => {
      const { stdout, exitCode } = await run(`
        const d = text => new Decimal(text);
        console.log(d("1.5"));
        console.log([d("-0"), d("NaN")]);
        console.log({ price: d("19.90") });
        console.log(new Map([[d("1"), d("2")]]));
        console.log(Bun.inspect(d("1e40")));
        console.log("%s %o %d %i %f", d("1.5"), d("2.5"), d("3.5"), d("-4.5"), d("5.5"));
        console.log("%d %i %f %f", d("NaN"), d("Infinity"), d("Infinity"), d("-Infinity"));
        console.log("%d %i %d %i", d("1.99999999999999999999"), d("-1.99999999999999999999"), d("12345678901234567890.5"), d("1e21"));
        console.log("%d %i %d %i", d("-0.5"), d("-Infinity"), d("2e-400"), d("3e400"));
        console.log([{ order: { price: d("19.90") } }]);
        console.log(Bun.inspect({ a: d("1") }, { depth: 0 }));
        console.log(Object.setPrototypeOf(d("4"), null), new (class extends Decimal {})("5"));
        class Money extends Decimal { currency = "EUR"; method() {} }
        console.log(new Money("2"), new (class Plain extends Decimal {})("3"), Object.assign(d("1"), { a: 1 }));
        console.log(require("node:vm").runInNewContext(\`new (class Alien extends Decimal { a = 1 })("6")\`));
        console.log(Object.setPrototypeOf(d("4"), Object.prototype));
        console.log(Array.from({ length: 20 }, (_, i) => d("1.234567890123456789" + i)));
        const shared = { a: d("1") };
        console.log({ ...shared, b: shared.a, c: { d: { e: { f: { g: d("9") } } } } });
        Decimal.prototype.toString = () => "replaced";
        console.log(d("3"));
        delete Decimal.prototype.toJSON;
        console.log(d("6"), [d("7")]);
        console.log({}, Object.create(null), new (class A {})());
      `);
      expect(stdout).toMatchInlineSnapshot(`
        "[Decimal: 1.5]
        [
          [Decimal: -0], [Decimal: NaN]
        ]
        {
          price: [Decimal: 19.9],
        }
        Map(1) {
          [Decimal: 1]: [Decimal: 2],
        }
        [Decimal: 1e40]
        1.5 [Decimal: 2.5] 3 -4 5.5
        NaN NaN Infinity -Infinity
        1 -1 12345678901234567890 1000000000000000000000
        -0 NaN 2 3
        [
          {
            order: {
              price: [Decimal: 19.9],
            },
          }
        ]
        {
          a: [Decimal: 1],
        }
        [Decimal: 4] [Decimal: 5]
        [Decimal (Money): 2] {
          currency: "EUR",
          method: [Function: method],
        } [Decimal (Plain): 3] [Decimal: 1] {
          a: 1,
        }
        [Decimal (Alien): 6] {
          a: 1,
        }
        [Decimal: 4]
        [
          [Decimal: 1.234567890123456789], [Decimal: 1.2345678901234567891], [Decimal: 1.2345678901234567892],
          [Decimal: 1.2345678901234567893], [Decimal: 1.2345678901234567894], [Decimal: 1.2345678901234567895],
          [Decimal: 1.2345678901234567896], [Decimal: 1.2345678901234567897], [Decimal: 1.2345678901234567898],
          [Decimal: 1.2345678901234567899], [Decimal: 1.2345678901234567891], [Decimal: 1.23456789012345678911],
          [Decimal: 1.23456789012345678912], [Decimal: 1.23456789012345678913], [Decimal: 1.23456789012345678914],
          [Decimal: 1.23456789012345678915], [Decimal: 1.23456789012345678916], [Decimal: 1.23456789012345678917],
          [Decimal: 1.23456789012345678918], [Decimal: 1.23456789012345678919]
        ]
        {
          a: [Decimal: 1],
          b: [Decimal: 1],
          c: {
            d: {
              e: [Object ...],
            },
          },
        }
        [Decimal: 3]
        [Decimal: 6] [
          [Decimal: 7]
        ]
        {} [Object: null prototype] {} A {}
        "
      `);
      expect(exitCode).toBe(0);
    });

    // With the second, the space behind a comma is what fills the line.
    test.each([
      ["123456789.25", 4],
      ["1234567890.25", 4],
    ])("a list of %s breaks its lines, also at the limit of the depth", async (text, inLine) => {
      const setup = `const list = Array.from({ length: ${3 * inLine} }, () => d("${text}"));`;
      const line = "  " + Array(inLine).fill(`[Decimal: ${text}]`).join(", ");
      const expected = `[\n${line},\n${line},\n${line}\n]`;
      const results = await evaluate(setup, [`Bun.inspect(list)`, `Bun.inspect(list, { depth: 0 })`]);
      expect(results).toEqual([expected, expected]);
    });

    test("colors", async () => {
      const results = await evaluate("", [
        `Bun.inspect(d("1"), { colors: true })`,
        `Bun.inspect(Object.assign(d("2"), { a: null }), { colors: true, compact: true }).split("{")[0]`,
        `Bun.inspect(new Set([Object.assign(d("3"), { a: null })]), { colors: true, depth: 0 }).split("\\n")[1]`,
      ]);
      expect(results).toEqual([
        "\x1b[0m\x1b[33m[Decimal: 1]\x1b[0m",
        "\x1b[0m\x1b[33m[Decimal: 2]\x1b[0m ",
        "  \x1b[0m\x1b[33m[Decimal: 3]\x1b[0m\x1b[0m\x1b[2m,\x1b[0m",
      ]);
    });

    test("tables", async () => {
      const { stdout, exitCode } = await run(`
        const d = text => new Decimal(text);
        class Money extends Decimal {
          currency = "EUR";
          rate = { to: 2 };
          note = [1];
          method() {}
          [Bun.inspect.custom]() { throw new Error("is not called"); }
        }
        const stream = new (require("node:stream").Writable)({
          write(chunk, _, done) { console.write(chunk); done(); },
        });
        const inspected = (...args) => console.write(Bun.inspect.table(...args));
        for (const table of [console.table, inspected, new console.Console(stream).table]) {
          table({ total: d("19.90"), count: 2 });
          table(new Set([d("3")]));
          table([{ price: d("4") }, new Money("5")]);
          table([new Money("6"), d("7")], ["currency"]);
        }
        console.write(JSON.stringify(Bun.inspect.table([d("8"), 9], { colors: true }).split("\\n").slice(3, 5)));
      `);
      expect(stdout.replace(/^[┌├└].*\n/gm, "")).toMatchInlineSnapshot(`
        "│       │ Values          │
        │ total │ [Decimal: 19.9] │
        │ count │ 2               │
        │   │ Values       │
        │ 0 │ [Decimal: 3] │
        │   │ price        │ currency │ rate      │ note  │ Values               │
        │ 0 │ [Decimal: 4] │          │           │       │                      │
        │ 1 │              │ EUR      │ { to: 2 } │ [ 1 ] │ [Decimal (Money): 5] │
        │   │ currency │
        │ 0 │ EUR      │
        │ 1 │          │
        │       │ Values          │
        │ total │ [Decimal: 19.9] │
        │ count │ 2               │
        │   │ Values       │
        │ 0 │ [Decimal: 3] │
        │   │ price        │ currency │ rate      │ note  │ Values               │
        │ 0 │ [Decimal: 4] │          │           │       │                      │
        │ 1 │              │ EUR      │ { to: 2 } │ [ 1 ] │ [Decimal (Money): 5] │
        │   │ currency │
        │ 0 │ EUR      │
        │ 1 │          │
        │ (index) │     Values      │
        │  total  │ [Decimal: 19.9] │
        │  count  │        2        │
        │ (iteration index) │    Values    │
        │         0         │ [Decimal: 3] │
        │ (index) │    price     │ currency │   rate    │ note  │        Values        │
        │    0    │ [Decimal: 4] │          │           │       │                      │
        │    1    │              │  'EUR'   │ { to: 2 } │ [ 1 ] │ [Decimal (Money): 5] │
        │ (index) │ currency │
        │    0    │  'EUR'   │
        │    1    │          │
        ["│ 0 │ \\u001b[0m\\u001b[33m[Decimal: 8]\\u001b[0m │","│ 1 │ \\u001b[0m\\u001b[33m9\\u001b[0m            │"]"
      `);
      expect(exitCode).toBe(0);
    });

    test("node:util inspect", async () => {
      expect(
        await evaluate(`const { inspect } = require("node:util");`, [
          `inspect(d("1.5"))`,
          `inspect({ a: [d("-0")] })`,
          `inspect(new (class Money extends Decimal {})("2"))`,
          `inspect(Object.assign(d("1"), { a: 1 }))`,
          `inspect({ a: Object.assign(d("1"), { a: 1 }) }, { depth: 0 })`,
          `inspect(Object.setPrototypeOf(d("1"), null))`,
          `inspect(Object.setPrototypeOf(d("1.5"), Object.prototype))`,
          `inspect({}) + inspect(new (class A {})())`,
          `inspect(Object.getPrototypeOf(Object(1n)))`,
          `inspect(new Proxy(d("1"), {}))`,
          `Bun.inspect(Object.assign(d("1"), { a: 1 }), { colors: true }).split(" {")[0]`,
          `(() => { const x = d("8"); delete globalThis.Decimal; return inspect(x); })()`,
        ]),
      ).toMatchInlineSnapshot(`
        [
          "[Decimal: 1.5]",
          "{ a: [ [Decimal: -0] ] }",
          "[Decimal (Money): 2]",
          "[Decimal: 1] { a: 1 }",
          "{ a: [Decimal: 1] }",
          "[Decimal (null prototype): 1]",
          "[Decimal (Object): 1.5]",
          "{}A {}",
          "Object [BigInt] {}",
          "[Decimal: 1]",
          "\x1B[0m\x1B[33m[Decimal: 1]\x1B[0m",
          "[Decimal: 8]",
        ]
      `);
    });
  });
});

test("Decimal is off by default", async () => {
  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", "console.write(typeof Decimal)"],
    env: off,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr }).toEqual({ stdout: "undefined", stderr: "" });
  expect(exitCode).toBe(0);
});

async function spawn(cmd: string[], cwd: string, variables: Record<string, string | undefined> = env) {
  await using proc = Bun.spawn({ cmd, cwd, env: variables, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

test.concurrent("bun lint knows the global where there is one", async () => {
  using dir = tempDir("decimal-lint", { "a.js": `export const a = new Decimal("1.5"), b = Bun;\nDecimal = 1;\n` });
  const rules = async (variables: Record<string, string | undefined>) => {
    const { stdout } = await spawn([bunExe(), "lint", "--format=json", "a.js"], String(dir), variables);
    return JSON.parse(stdout)[0].messages.map(({ line, ruleId }) => [line, ruleId]);
  };
  expect(await Promise.all([rules(env), rules(off)])).toEqual([
    [[2, "no-global-assign"]],
    [
      [1, "no-undef"],
      [2, "no-undef"],
    ],
  ]);
});

test.concurrent("there is no literal without its option", async () => {
  using dir = tempDir("decimal-literal", { "a.js": "f(1.5m);" });
  for (const command of ["run", "build", "fmt"]) {
    const { stderr, exitCode } = await spawn([bunExe(), command, "a.js"], String(dir));
    expect(stderr).toContain("error: ");
    expect(exitCode).not.toBe(0);
  }
  expect(await evaluate("", [`(0, eval)("1.5m")`])).toEqual(["throws SyntaxError"]);
});

describe.concurrent("BUN_JSC_useDecimalStructuredClone", () => {
  const option = { BUN_JSC_useDecimalStructuredClone: "1" };
  const values = ["NaN", "Infinity", "-Infinity", "0", "-0", "1", "-1.5", "1e-7", "1e34", "-1e6144", "1e-6176"];
  values.push("1.234567890123456789012345678901234", "-1.234567890123456789012345678901234e-6143");

  test.each(Object.entries(clones))("%s", async (_, setup) => {
    const expressions: string[] = [];
    const expected: unknown[] = [];
    for (const text of values) {
      expressions.push(`clone(d("${text}")).then(exact)`, `clone({ a: [d("${text}")] }).then(x => exact(x.a[0]))`);
      expressions.push(`exact(d("${text}"))`);
    }
    expressions.push(
      // Identity, and that the numbering of other objects stays right.
      `(async () => {
        const x = d("1.5"), o = {}, big = Object(1n);
        const c = await clone([x, o, x, d("1.5"), big, o, x, big, new Map([[x, x]])]);
        const [[key, value]] = [...c[8]];
        return [c[0] === c[2], c[0] === c[6], c[0] !== c[3], c[1] === c[5], c[4] === c[7], key === c[0], value === c[0]];
      })()`,
      `clone(Object.assign(new (class extends Decimal {})("2"), { own: 1 })).then(x => [exact(x), x.constructor === Decimal, "own" in x])`,
      `clone([null, Object.prototype].map(it => Object.setPrototypeOf(d("3"), it))).then(it => it.map(exact))`,
      // structuredClone() copies directly, and starts again with bytes at an Error, at a getter, and 1000 levels down.
      ...[
        ["0", "{ a: x }", 10],
        ["0", "{ a: x }", 1500],
        [`new Error("e")`, "{ a: x }", 10],
        ["0", "{ get a() { return x; } }", 10],
      ].map(
        ([second, holder, levels]) => `(async () => {
          const x = d("1.5"), o = {};
          let deep = [x, o];
          for (let i = 0; i < ${levels}; i++) deep = [deep];
          const c = await clone([x, ${second}, o, ${holder}, new Set([x]), deep]);
          let found = c[5];
          while (found.length === 1) found = found[0];
          return [exact(c[0]), c[0] !== x, c[3].a === c[0], c[4].has(c[0]), found[0] === c[0], found[1] === c[2]];
        })()`,
      ),
    );
    const results = await evaluate(setup, expressions, option);
    for (let i = 0; i < values.length; i++) {
      expected.push(results[3 * i + 2], results[3 * i + 2], results[3 * i + 2]);
      expect(results[3 * i + 2]).not.toBe("not a Decimal");
    }
    expected.push([true, true, true, true, true, true, true], ["2e0", true, false]);
    expected.push(["3e0", "3e0"], ...Array(4).fill(["1.5e0", true, true, true, true, true]));
    expect(results).toEqual(expected);
  });

  test("Worker", async () => {
    using dir = tempDir("decimal-worker", {
      "main.js": `
        const worker = new Worker(new URL("./worker.js", import.meta.url));
        worker.onmessage = event => {
          console.write(event.data.sum instanceof Decimal ? event.data.sum.toString() : "not a Decimal");
          worker.terminate();
        };
        worker.postMessage({ a: new Decimal("0.1"), b: new Decimal("0.2") });
      `,
      "worker.js": `onmessage = event => postMessage({ sum: event.data.a.add(event.data.b) });`,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "main.js"],
      env: { ...env, ...option },
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(stdout).toBe("0.3");
    expect(exitCode).toBe(0);
  });

  test("the context of a macro", async () => {
    using dir = tempDir("decimal-macro", {
      "macro.ts": `export const sum = ({ a, b }) => a.add(b).toString();`,
      "main.ts": `
        const code = 'import { sum } from "./macro.ts" with { type: "macro" }; f(sum());';
        console.log(new Bun.Transpiler().transformSync(code, { a: new Decimal("0.1"), b: new Decimal("0.2") }));
      `,
    });
    const { stdout, stderr, exitCode } = await spawn([bunExe(), "main.ts"], String(dir), { ...env, ...option });
    expect(stderr).toBe("");
    expect(stdout).toContain(`f("0.3");`);
    expect(exitCode).toBe(0);
  });

  test("bytes cut short or changed are rejected", async () => {
    const invalid = "TypeError: Unable to deserialize data.";
    expect(
      await evaluate(
        `const { serialize, deserialize } = require("bun:jsc");`,
        [
          `(() => {
          const bytes = new Uint8Array(serialize({ a: d("12345.6789") }));
          let accepted = 0;
          for (let length = 1; length < bytes.length; length++) {
            try { deserialize(bytes.slice(0, length).buffer); accepted++; } catch {}
          }
          return accepted;
        })()`,
          `(() => {
          const bytes = new Uint8Array(serialize(d("12345.6789")));
          const text = Buffer.from("1.23456789e4");
          const at = Buffer.from(bytes).indexOf(text);
          bytes[at] = 0x78;
          return [at > 0, (() => { try { deserialize(bytes.buffer); return "accepted"; } catch { return "rejected"; } })()];
        })()`,
          // No Decimal has a text of more than 42 characters.
          `[0, 1, 42, 43, 5000].map(length => {
          const bytes = Buffer.alloc(9 + length, "0");
          bytes.set(new Uint8Array(serialize(d("1")), 0, 5));
          bytes.writeUInt32LE(length, 5);
          try { return exact(deserialize(bytes)); } catch (error) { return String(error); }
        })`,
        ],
        option,
      ),
    ).toEqual([0, [true, "rejected"], [invalid, "0e+0", "0e+0", invalid, invalid]]);
  });

  test.each([
    ["Decimal", { ...off, ...option }],
    ["the option", env],
  ])("bytes with a Decimal are rejected by a process without %s", async (_, variables) => {
    const { stdout } = await run(
      `console.write(Buffer.from(require("bun:jsc").serialize({ a: new Decimal("1.5") })).toString("hex"))`,
      option,
    );
    expect(stdout.length).toBeGreaterThan(20);
    const read = `try { console.write(String(require("bun:jsc").deserialize(Buffer.from("${stdout}", "hex")))) } catch { console.write("rejected") }`;
    expect(await spawn([bunExe(), "-e", read], import.meta.dir, variables)).toEqual({
      stdout: "rejected",
      stderr: "",
      exitCode: 0,
    });
  });
});

describe.concurrent("BUN_JSC_useDecimalToJSON", () => {
  const option = { BUN_JSC_useDecimalToJSON: "1" };

  test("the formats write the exact value", async () => {
    const text = "1.234567890123456789012345678901234";
    const results = await evaluate(`const x = d("${text}");`, formats, option);
    for (const result of results) expect(result).toContain(text);
  });

  test("a Decimal is still not an indent", async () => {
    expect(await evaluate(`const x = { a: { b: 1 } };`, indents, option)).toEqual([true, true, true]);
  });
});

test.concurrent.each(["Operators", "Literals"])(
  "bytecode is used with the BUN_JSC_useDecimal%s it was made with",
  async option => {
    using dir = tempDir("decimal-bytecode", {
      "write.js": `require("fs").writeFileSync(process.argv[2], new (require("vm").Script)("1 + 1").createCachedData());`,
      "read.js": `
      const isRejected = file => new (require("vm").Script)("1 + 1", { cachedData: require("fs").readFileSync(file) }).cachedDataRejected;
      console.write(isRejected("0") + " " + isRejected("1"));
    `,
    });
    const runWith = (value: string, ...args: string[]) =>
      spawn([bunExe(), ...args], String(dir), { ...env, ["BUN_JSC_useDecimal" + option]: value });
    await Promise.all([runWith("0", "write.js", "0"), runWith("1", "write.js", "1")]);
    expect(await Promise.all([runWith("0", "read.js"), runWith("1", "read.js")])).toEqual([
      { stdout: "false true", stderr: "", exitCode: 0 },
      { stdout: "true false", stderr: "", exitCode: 0 },
    ]);
  },
);

// 1.5m. It is not in the proposal.
const literals = { ...env, BUN_JSC_useDecimalLiterals: "1" };

async function transform(source: string, name = "in.js", flags = ["--minify-syntax", "--minify-whitespace"]) {
  using dir = tempDir("decimal-literal", { [name]: source });
  return await spawn([bunExe(), "build", "--no-bundle", ...flags, name], String(dir), literals);
}

const invalid = ["010m", "08m", "08.5m", "00m", "0_1m", "0x1m", "0b1m", "0o1m", "1_m", "1.5_m", "1em", "1M", "1mm"];
invalid.push("1m1", "1mn", "1nm", "1m\\u0061", "1m = 2", "1m++", "-1m ** 2m", "({ 1m: 2 })", "class A { 1m }");
invalid.push("var { 1m: a } = b");

describe.concurrent("literals, in the front ends", () => {
  test.each([
    ["1m, 1.50m, .5m, 1.m, 0m, 0.5m, 1e3m, 1E-3m", "1m,1.50m,.5m,1.m,0m,0.5m,1e3m,1E-3m"],
    ["1_000.000_1m, 1e1_0m", "1000.0001m,1e10m"],
    ["12345678901234567890.12345678901234m", "12345678901234567890.12345678901234m"],
    [
      "-1m, - -1m, -(1m), (-1m).a, -1m.a, (-1m) ** a, a - -1m, a - 1m",
      "-1m,- -1m,-1m,(-1m).a,-1m.a,(-1m)**a,a- -1m,a-1m",
    ],
    ["(1m).a, 1m['a'], 1m?.a, new (1m).a, 1m in a, a in 1m", "1m.a,1m.a,1m.a,new 1m.a,1m in a,a in 1m"],
    ["-(0, 1m), -(1 ? -1m : a), -(a, 1m)", "-(0,1m),-(0,-1m),(a,-(0,1m))"],
    // It is an object.
    ["typeof 1m, !0m, 0m ? a : b, 0m ?? a, 0m || a, 0m && a, void 1m", '"object",!1,a,0m,0m,a,void 0'],
    ["typeof -1m, !-0m, -0m ? a : b", "typeof-1m,!-0m,-0m?a:b"],
    ["1m === 1m, 1m == 1m, 1m !== 1m, -1m === -1m, 1m == 1", "1m===1m,1m==1m,1m!==1m,-1m===-1m,1m==1"],
    ["1m + 2m, 1m * 2, +1m, ~1m, 'a' + 1m, 1m + '', `${1.50m}`", '1m+2m,1m*2,+1m,~1m,"a"+1m,1m+"",`${1.50m}`'],
    ["{ [1.50m]: a }, a[1m], [1.50m] + ''", '{[1.50m]:a},a[1m],[1.50m]+""'],
  ])("prints %s", async (source, expected) => {
    const { stdout, stderr, exitCode } = await transform(`f(${source})`);
    expect({ stdout, stderr }).toEqual({ stdout: `f(${expected});`, stderr: "" });
    expect(exitCode).toBe(0);
  });

  test("a statement of one goes, with any number of signs", async () => {
    const { stdout, exitCode } = await transform("1m; -1m; - -1m; -(0, 2m);", "in.js", ["--minify-whitespace"]);
    expect(stdout).toBe("-(0,2m);");
    expect(exitCode).toBe(0);
  });

  test("a constant stays one object", async () => {
    const { stdout, exitCode } = await transform(`function f() { const a = 1m; return [a, a]; }`);
    expect(stdout).toBe("function f(){const a=1m;return[a,a]}");
    expect(exitCode).toBe(0);
  });

  test.each([
    ["const a = 1m; return -a;", "return-(0,1m)"],
    ["const a = -1m; return -a;", "return-(0,-1m)"],
    ["const a = [1m]; return -a[0];", "return-(0,1m)"],
    ["const a = { b: 1m }; return -a.b;", "return-(0,1m)"],
    ["const a = [-1m]; return a[0] ** 2m;", "return(-1m)**2m"],
    ["const a = (g(), 1m); return -a;", "return g(),-(0,1m)"],
    ["const a = (g(), -1m); return -a;", "return g(),-(0,-1m)"],
    ["const a = (g(), 1m); return - -a;", "return g(),- -(0,1m)"],
    ["const a = 1m; return void -a;", "return void-(0,1m)"],
    ["const a = 1m; return !-a;", "return!-(0,1m)"],
  ])("a constant that is used once and the operator around it stay apart: %s", async (source, expected) => {
    const { stdout, exitCode } = await transform(`function f() { ${source} }`);
    expect(stdout).toBe(`function f(){${expected}}`);
    expect(exitCode).toBe(0);
  });

  test("behind keywords", async () => {
    const source = `export default 1m; async function* f() { yield 1m; await 2m; switch (a) { case 3m: throw 4m; } return 5m; }`;
    const { stdout, exitCode } = await transform(source);
    expect(stdout).toBe("export default 1m;async function*f(){yield 1m;await 2m;switch(a){case 3m:throw 4m}return 5m}");
    expect(exitCode).toBe(0);
  });

  test("TypeScript and JSX", async () => {
    const source = `const a: unknown = 1m as any, b = 2m!, c = f<T>(3m), d = e < g > 4m, h = <i j={5m}>6m{7m}</i>;`;
    const { stdout, exitCode } = await transform(source, "in.tsx", ["--minify-whitespace", "--jsx-runtime=classic"]);
    expect(stdout).toBe(`const a=1m,b=2m,c=f(3m),d=e<g>4m,h=React.createElement("i",{j:5m},"6m",7m);`);
    expect(exitCode).toBe(0);
  });

  test("the bundler removes those that are not used", async () => {
    using dir = tempDir("decimal-literal", {
      "main.js": `import { used } from "./rates.js"; console.log(used);`,
      "rates.js": `export const used = 1.5m, unused = 2.5m, negative = -3.5m, twice = - -6.5m, nested = { a: [4.5m] }, throws = +5.5m;`,
    });
    const { stdout, exitCode } = await spawn([bunExe(), "build", "main.js"], String(dir), literals);
    expect(stdout.match(/\d\.5m/g)).toEqual(["1.5m", "5.5m"]);
    expect(exitCode).toBe(0);
  });

  test("--minify-restructure puts one behind a sign without making a literal of both", async () => {
    using dir = tempDir("decimal-literal", {
      "main.js": `
        import { yes, same, nothing } from "./lib.js";
        f(-same(1m), -same(-1m), same(-1m) ** a, same(-1m).a, -(yes ? 1m : 0), !same(0m), nothing(1m, -1m));
        f(() => { \`\${-1m}\${+a}\`; }, () => { if (a) return -1m; return -(0, 1m); }, -1m === -1m);
      `,
      "lib.js": `export const yes = true; export function same(value) { return value; } export function nothing() {}`,
    });
    const flags = ["--minify-restructure", "--minify-whitespace"];
    const { stdout, exitCode } = await spawn([bunExe(), "build", ...flags, "main.js"], String(dir), literals);
    expect(stdout).toBe(
      "f(-(0,1m),-(0,-1m),(-1m)**a,(-1m).a,-(0,1m),!1,void 0);f(()=>{`${-1m}`,+a},()=>a?-1m:-(0,1m),-1m===-1m);\n",
    );
    expect(exitCode).toBe(0);
  });

  test.each(invalid)("bun build rejects %s", async source => {
    const { stdout, stderr, exitCode } = await transform(source);
    expect(stdout).toBe("");
    expect(stderr).toContain("error: ");
    expect(exitCode).toBe(1);
  });

  test("bun fmt rejects the same", async () => {
    // It leaves the targets of assignments to others.
    const sources = invalid.filter(source => !/^1m( = 2|\+\+)$/.test(source));
    using dir = tempDir("decimal-literal", Object.fromEntries(sources.map((source, i) => [`${i}.js`, source])));
    const { stderr, exitCode } = await spawn([bunExe(), "fmt"], String(dir), literals);
    expect(sources.filter((_, i) => !stderr.includes(`at ${i}.js:`))).toEqual([]);
    expect(exitCode).not.toBe(0);
  });

  test("bun fmt", async () => {
    using dir = tempDir("decimal-literal", {
      "a.ts": `f(1.50m,.5m,1.m,1E+3m,1_000m,(-1m).abs(),(1m).add(2m),- -1m,-(1m), 12345678901234567890.123m)`,
    });
    const { exitCode } = await spawn([bunExe(), "fmt", "a.ts"], String(dir), literals);
    expect(await Bun.file(path.join(String(dir), "a.ts")).text()).toBe(
      "f(\n  1.5m,\n  0.5m,\n  1m,\n  1e3m,\n  1_000m,\n  (-1m).abs(),\n  1m.add(2m),\n  -(-1m),\n  -1m,\n  12345678901234567890.123m,\n);\n",
    );
    expect(exitCode).toBe(0);
  });

  test("bun lint", async () => {
    using dir = tempDir("decimal-literal", {
      "a.js": `export const a = 1m.add(-2m);\nif (0m) a === 1m.abs();\nexport const b = a === 1m, c = a !== - -1m, d = a === -b;\n`,
    });
    const { stdout, stderr } = await spawn([bunExe(), "lint", "a.js"], String(dir), literals);
    expect((stdout + stderr).match(/no-constant-[a-z-]+/g)).toEqual([
      "no-constant-condition",
      "no-constant-binary-expression",
      "no-constant-binary-expression",
    ]);
  });

  test("bun lint takes two for the same by their text", async () => {
    using dir = tempDir("decimal-literal", {
      "eslint.config.js": `export default [{ rules: { "no-self-assign": "error", "no-dupe-else-if": "error" } }];`,
      "a.js": [
        "a[1m] = a[1m];",
        "a[1m] = a[2m];",
        "if (a.equals(1m)) {}",
        "else if (a.equals(2m)) {}",
        "else if (a.equals(3m)) {}",
        "else if (a.equals(4m)) {}",
        "else if (a.equals(2m)) {}",
      ].join("\n"),
    });
    const { stdout } = await spawn([bunExe(), "lint", "--format=json", "a.js"], String(dir), literals);
    expect(JSON.parse(stdout)[0].messages.map(({ line, ruleId }) => [line, ruleId])).toEqual([
      [1, "no-self-assign"],
      [7, "no-dupe-else-if"],
    ]);
  });

  test.each([
    [".oxlintrc.json", `{ "rules": { "no-implicit-coercion": "error" } }`],
    ["eslint.config.js", `export default [{ files: ["*.ts"], rules: { "no-implicit-coercion": "error" } }];`],
  ])("bun lint takes the signs of one for no coercion, with %s", async (name, configuration) => {
    const source = "f(- -1m);\nf(- - -1m);\nf(- -(1m as any));\nf(- -a);\n";
    using dir = tempDir("decimal-literal", { [name]: configuration, "a.ts": source });
    const { stdout } = await spawn([bunExe(), "lint", "--format=unix", "a.ts"], String(dir), literals);
    expect(stdout.match(/a\.ts:\d/g)).toEqual(["a.ts:4"]);
  });

  test("bun lint, the rules of plugins that ask for a literal", async () => {
    using dir = tempDir("decimal-literal", {
      "eslint.config.js": `
        const plugin = (name, version, rule) => ({ meta: { name, version }, rules: { [rule]: { create: () => ({}) } } });
        export default [{
          plugins: {
            import: plugin("eslint-plugin-import", "2.32.0", "order"),
            "react-hooks": plugin("eslint-plugin-react-hooks", "7.1.1", "exhaustive-deps"),
          },
          rules: { "import/order": "error", "react-hooks/exhaustive-deps": "error" },
        }];`,
      "a.js": `const b = require("./b");\nconst c = require(1m);\nconst fs = require("fs");\nconst A = () => useEffect(f => f, [1m]);\n`,
    });
    const { stdout } = await spawn([bunExe(), "lint", "--format=json", "--fix-dry-run", "a.js"], String(dir), literals);
    const [{ messages, output }] = JSON.parse(stdout);
    expect({ messages: messages.map(({ message }) => message), output }).toEqual({
      messages: ["The 1m literal is not a valid dependency because it never changes. You can safely remove it."],
      output: `const fs = require("fs");\nconst b = require("./b");\nconst c = require(1m);\nconst A = () => useEffect(f => f, [1m]);\n`,
    });
  });

  test("bun check", async () => {
    using dir = tempDir("decimal-literal", {
      "tsconfig.json": `{ "compilerOptions": { "strict": true, "skipLibCheck": true, "types": [], "lib": ["es5"] } }`,
      "a.ts": `export const a = 1m.add(2m), b = (-1m).abs(), c = (- -1m).abs();\nexport const d = a === 1m, e = a == 1m, f = (-(1m as number)).abs(), g = a !== -1m, h = a === -a;\n`,
    });
    const { stdout, stderr, exitCode } = await spawn([bunExe(), "check"], String(dir), literals);
    expect((stdout + stderr).match(/TS\d+/g)).toEqual(["TS2839", "TS2839", "TS2839"]);
    expect(exitCode).toBe(1);
  });

  // The word in a comment ahead of a token is a second reason for the file to be in the program.
  test("bun check takes one for a token", async () => {
    using dir = tempDir("decimal-literal", {
      "tsconfig.json": `{ "compilerOptions": { "composite": true, "module": "esnext", "types": [] }, "files": ["a.ts"] }`,
      "a.ts": `import("./b", /* import */ 1m);`,
      "b.ts": `export {};`,
    });
    const { stdout, stderr, exitCode } = await spawn([bunExe(), "check"], String(dir), literals);
    expect((stdout + stderr).match(/TS\d+|Imported via/g)).toEqual(["TS6307", "Imported via", "Imported via"]);
    expect(exitCode).toBe(1);
  });

  test.each([[[]], [["--no-follow-imports", "use.ts"]]])(
    "bun check %j, one in a list that gets values from the loop that fills it",
    async flags => {
      using dir = tempDir("decimal-literal", {
        "tsconfig.json": `{ "compilerOptions": { "strict": true, "skipLibCheck": true, "types": [], "lib": ["es5"] } }`,
        "build.ts": `export function build() {
          const rows = [];
          let before = null;
          while (rows.length < 3) {
            rows.push({ before, price: 1.5m, change: -1.5m });
            before = rows.length;
          }
          return rows;
        }`,
        "use.ts": `import { build } from "./build";
          type IsSame<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
          type Row = { before: number | null; price: any; change: any };
          export const isSame: IsSame<ReturnType<typeof build>, Row[]> = true;`,
      });
      const { stdout, stderr, exitCode } = await spawn([bunExe(), "check", ...flags], String(dir), literals);
      expect((stdout + stderr).match(/TS\d+/g)).toBeNull();
      expect(exitCode).toBe(0);
    },
  );

  test.each([
    [undefined, "1"],
    ["0", "1"],
    ["false", "1"],
    ["1", "0"],
    ["1", "false"],
  ])("a syntax error with BUN_JSC_useDecimal=%s and BUN_JSC_useDecimalLiterals=%s", async (decimal, literal) => {
    const variables = { ...off, BUN_JSC_useDecimal: decimal, BUN_JSC_useDecimalLiterals: literal };
    using dir = tempDir("decimal-literal", { "a.js": "f(1.5m);" });
    for (const command of ["build", "fmt"]) {
      const { stderr, exitCode } = await spawn([bunExe(), command, "a.js"], String(dir), variables);
      expect(stderr).toContain("error: ");
      expect(exitCode).not.toBe(0);
    }
  });
});

// A debug build gives up on the depth.
describe.skipIf(isDebug || isASAN).concurrent("literals don't take quadratic time", () => {
  async function cpu(command: string, name: string, source: string, variables: typeof off) {
    using dir = tempDir("decimal-literal", {
      "tsconfig.json": `{ "compilerOptions": { "skipLibCheck": true, "types": [], "lib": ["es5"] } }`,
      "eslint.config.js": `export default [{ rules: { "no-dupe-else-if": "error" } }];`,
      [name]: source,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), command, name],
      cwd: String(dir),
      env: variables,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ output: exitCode ? stdout + stderr : "", exitCode }).toEqual({ output: "", exitCode: 0 });
    // Windows counts in 64ths of a second.
    return Math.max(Number(proc.resourceUsage()!.cpuTime.total) / 1e6, 4 / 64);
  }
  const list = (length: number, item: (i: number) => string) => Array.from({ length }, (_, i) => item(i)).join("");

  test.each([
    ["without the option", off, "a", ""],
    ["beside one", literals, "a", "export const b = 1m;"],
    ["in front of one", literals, "1m", ""],
  ])("bun check, many signs %s", async (_, variables, operand, rest) => {
    const signs = (sign: string) => {
      const chain = Buffer.alloc(8_000, sign + " ").toString();
      return `declare const a: number;\n${list(100, i => `export const a${i} = ${chain}${operand};\n`)}${rest}`;
    };
    const plain = await cpu("check", "a.ts", signs("~"), variables);
    expect((await cpu("check", "a.ts", signs("-"), variables)) / plain).toBeLessThan(5);
  });

  test("bun lint, many `else if`", async () => {
    const chain = (suffix: string) => list(4_000, i => `if (a.equals(${i}${suffix})) {} else `) + "{}";
    const plain = await cpu("lint", "a.js", chain(""), literals);
    expect((await cpu("lint", "a.js", chain("m"), literals)) / plain).toBeLessThan(5);
  });
});

describe.concurrent("literals", () => {
  // The bytecode has the code of a function for calls only, so `new` would be the first to meet the syntax.
  test("--bytecode does not start without the variable", async () => {
    using dir = tempDir("decimal-literal", {
      "main.js": `function Money() { this.value = 0m; } console.log("started"); new Money();`,
    });
    const flags = ["--target=bun", "--outdir=out", "--format=cjs", "--bytecode"];
    expect((await spawn([bunExe(), "build", ...flags, "main.js"], String(dir), literals)).stderr).toBe("");
    const { stdout, stderr, exitCode } = await spawn([bunExe(), "out/main.js"], String(dir), env);
    expect(stdout).toBe("");
    expect(stderr).toContain("SyntaxError");
    expect(exitCode).toBe(1);
  });

  test.each(["--minify", "--minify-restructure"])("with operators, also behind %s", async flag => {
    using dir = tempDir("decimal-literal", {
      "main.js": `const a = 0.1m; console.log([a + 0.2m, -a, a * a, 1m == 1.0m, 1m === 1m, 1m < 2m, typeof (a - a)].join());`,
    });
    const variables = { ...literals, BUN_JSC_useDecimalOperators: "1" };
    const expected = { stdout: "0.3,-0.1,0.01,true,false,true,object\n", stderr: "", exitCode: 0 };
    expect(await spawn([bunExe(), "main.js"], String(dir), variables)).toEqual(expected);
    const built = await spawn([bunExe(), "build", flag, "--outdir=out", "main.js"], String(dir), variables);
    expect({ stderr: built.stderr, exitCode: built.exitCode }).toEqual({ stderr: "", exitCode: 0 });
    expect(await spawn([bunExe(), "out/main.js"], String(dir), variables)).toEqual(expected);
  });

  test("with operators, bun check lets == compare one", async () => {
    using dir = tempDir("decimal-literal", {
      "tsconfig.json": `{ "compilerOptions": { "strict": true, "skipLibCheck": true, "types": [], "lib": ["es5"] } }`,
      "a.ts": `export const f = (a: any) => [a == 1m, 1m != a, a == -1m, a === 1m, a == {}, 1m == {}];\n`,
    });
    const variables = { ...literals, BUN_JSC_useDecimalOperators: "1" };
    const { stdout, stderr, exitCode } = await spawn([bunExe(), "check"], String(dir), variables);
    expect((stdout + stderr).match(/TS\d+/g)).toEqual(["TS2839", "TS2839", "TS2839"]);
    expect(exitCode).toBe(1);
  });

  test.each([
    ["0", "===", "no-constant-binary-expression"],
    ["1", "==", "eqeqeq"],
  ])("bun lint --fix and == between two, BUN_JSC_useDecimalOperators=%s", async (operators, fixed, left) => {
    using dir = tempDir("decimal-literal", {
      "eslint.config.js": `export default [{ rules: { "eqeqeq": "error", "no-constant-binary-expression": "error" } }];`,
      "a.js": "f(1m == 1.0m);\nf(1m == null);\nf(1m == {});\n",
    });
    const variables = { ...literals, BUN_JSC_useDecimalOperators: operators };
    const { stdout } = await spawn([bunExe(), "lint", "--fix", "--format=json", "a.js"], String(dir), variables);
    expect(await Bun.file(path.join(String(dir), "a.js")).text()).toBe(
      `f(1m ${fixed} 1.0m);\nf(1m === null);\nf(1m == {});\n`,
    );
    expect(JSON.parse(stdout)[0].messages.map(({ line, ruleId }) => [line, ruleId])).toEqual([
      [1, left],
      [2, "no-constant-binary-expression"],
      [3, "no-constant-binary-expression"],
      [3, "eqeqeq"],
    ]);
  });

  test("with operators, bun lint reports == where one side is never a Decimal", async () => {
    const compared = ["-1m != 1m", "(a ? 1m : {}) == 1m", "(a, 1m) == (b = -1m)"];
    const reported = ["1m == []", "[] == -1m", "(a ? 1m : {}) != []", "1m === -1m"];
    using dir = tempDir("decimal-literal", {
      "eslint.config.js": `export default [{ rules: { "no-constant-binary-expression": "error" } }];`,
      "a.js": [...compared, ...reported].map(it => `f(${it});`).join("\n"),
    });
    const lines = async (operators: string) => {
      const variables = { ...literals, BUN_JSC_useDecimalOperators: operators };
      const { stdout } = await spawn([bunExe(), "lint", "--format=json", "a.js"], String(dir), variables);
      return JSON.parse(stdout)[0].messages.map(it => it.line);
    };
    expect(await Promise.all([lines("0"), lines("1")])).toEqual([
      [1, 2, 3, 4, 5, 6, 7],
      [4, 5, 6, 7],
    ]);
  });

  const binary = ["+", "-", "*", "/", "%", "+=", "-=", "*=", "/=", "%="].map(operator => `a ${operator} b`);
  const arithmetic = [...binary, "-a", "- -a", "++a", "--a", "a++", "a--"];

  test("with operators, a comparison that is not used still throws, whatever the transpiler cache holds", async () => {
    const values = [...arithmetic, "a - b ?? 1", "b ? a - b : 1", "b, a - b", "a = a - b"];
    using dir = tempDir("decimal-literal", {
      "main.js": `
        const one = process.argv[2] ? new Decimal(1) : 1;
        const throws = f => { try { f(one, one); } catch { return true; } return false; };
        console.log([${values.map(value => `(a, b) => { (${value}) < 1; }`)}].filter(throws).length);
        // ${Buffer.alloc(60_000, "x")}`,
    });
    const variables = {
      ...env,
      BUN_RUNTIME_TRANSPILER_CACHE_PATH: path.join(String(dir), "cache"),
      BUN_DEBUG_ENABLE_RESTORE_FROM_TRANSPILER_CACHE: "1",
    };
    const without = await spawn([bunExe(), "main.js"], String(dir), variables);
    expect(without).toEqual({ stdout: "0\n", stderr: "", exitCode: 0 });
    expect(readdirSync(variables.BUN_RUNTIME_TRANSPILER_CACHE_PATH)).toHaveLength(1);
    const operators = { ...variables, BUN_JSC_useDecimalOperators: "1" };
    const result = await spawn([bunExe(), "main.js", "Decimal"], String(dir), operators);
    expect(result).toEqual({ stdout: values.length + "\n", stderr: "", exitCode: 0 });
  });

  test.each([
    ["0", "f(()=>{a-b,~a,a**b,a*2,2*a});"],
    ["1", "f(()=>{`${a-b}`,~a,a**b,a*2,2*a});"],
  ])("--minify-restructure and a text that is not used, BUN_JSC_useDecimalOperators=%s", async (operators, printed) => {
    using dir = tempDir("decimal-literal", { "in.js": "f(() => { `${a - b}${~a}${a ** b}${a * 2}${2 * a}`; });" });
    const cmd = [bunExe(), "build", "--no-bundle", "--minify-restructure", "--minify-whitespace", "in.js"];
    const result = await spawn(cmd, String(dir), { ...env, BUN_JSC_useDecimalOperators: operators });
    expect(result).toEqual({ stdout: printed, stderr: "", exitCode: 0 });
  });

  test("with operators, bun lint --fix leaves - -a", async () => {
    using dir = tempDir("decimal-literal", {
      ".oxlintrc.json": `{ "rules": { "no-implicit-coercion": "error" } }`,
      "a.js": "f(- -a, +a);",
    });
    await spawn([bunExe(), "lint", "--fix", "a.js"], String(dir), { ...env, BUN_JSC_useDecimalOperators: "1" });
    expect(await Bun.file(path.join(String(dir), "a.js")).text()).toBe("f(- -a, Number(a));");
  });

  test.each([
    ["0", []],
    ["1", ["2 todo", "3 todo", "4 todo", "5 todo"]],
  ])("bun lint and the rules of the React Compiler, BUN_JSC_useDecimalOperators=%s", async (operators, lacking) => {
    const rules = { "react/todo": "error", "react/purity": "error", "react/immutability": "error" };
    using dir = tempDir("decimal-literal", {
      ".oxlintrc.json": JSON.stringify({ plugins: ["react"], categories: { correctness: "off" }, rules }),
      "a.jsx": [
        "export const A = ({ a }) => <b c={-1} d={a * -1} e={a > -1} />;",
        "export const B = ({ a }) => <b c={-a} />;",
        "export const C = ({ a }) => <b c={Date.now() - a} />;",
        "export const D = props => { props.a += props.b; return <b />; };",
        "export const E = props => { props.a++; return <b />; };",
      ].join("\n"),
    });
    const variables = { ...env, BUN_JSC_useDecimalOperators: operators };
    const { stdout } = await spawn([bunExe(), "lint", "--format=unix", "a.jsx"], String(dir), variables);
    const found = [...stdout.matchAll(/a\.jsx:(\d).*react\((\w+)\)/g)].map(([, line, rule]) => `${line} ${rule}`);
    expect(found.sort()).toEqual(["3 purity", "4 immutability", "5 immutability", ...lacking].sort());
  });

  test.each(["0", "1"])("the React Compiler, BUN_JSC_useDecimalOperators=%s", async operators => {
    const onDecimals = [...arithmetic, "a < b", "a > b", "a <= b", "a >= b", "a.value++", "a.value += b"];
    onDecimals.push("() => a * b", "`${a * b}`", "a?.[a * b]", "<b c={a * b} />", "{ ...(a * b) }");
    onDecimals.push("() => { for (let c = b; c; c--); }", "() => { switch (a * b) { case 1: return a; } }");
    onDecimals.push("() => { const { c = -rate } = b; return c; }");
    const others = ["a + 1", "2 * a", "a < 1", "a.value += 1", "a == b", "a === b", "a ** b", "~a", "!a"];
    const hook = (value: string, i: number) =>
      `export function useValue${i}(one) { "use memo"; let a = { value: one }, b = one; return [${value}]; }`;
    using dir = tempDir("decimal-literal", { "in.jsx": [...onDecimals, ...others].map(hook).join("\n") });
    const cmd = [bunExe(), "build", "--react-compiler", "--target=browser", "--external=react/*", "in.jsx"];
    const { stdout, exitCode } = await spawn(cmd, String(dir), { ...env, BUN_JSC_useDecimalOperators: operators });
    const isCompiled = stdout.split("function useValue").map(text => text.includes("$["));
    expect([...onDecimals, ...others].filter((_, i) => !isCompiled[i + 1])).toEqual(+operators ? onDecimals : []);
    expect(exitCode).toBe(0);
  });

  test("the highlighter colors the suffix, but not without the variable", async () => {
    const code = [`require("bun:internal-for-testing").highlightJavaScript("1.5m")`];
    const [[on], [off]] = await Promise.all([
      evaluate("", code, { BUN_JSC_useDecimalLiterals: "1" }),
      evaluate("", code),
    ]);
    expect(on).toContain("\x1b[33m1.5m\x1b[0m");
    expect(off).toContain("\x1b[33m1.5\x1b[0mm");
  });

  test("Bun.Transpiler, eval and node:vm", async () => {
    using dir = tempDir("decimal-literal", {
      "main.js": `
        console.write(new Bun.Transpiler({ loader: "ts" }).transformSync("f(1_0.5m as any)"));
        console.log(String(eval("-1.50m")), String(require("node:vm").runInNewContext("2.50m")));
      `,
    });
    expect(await spawn([bunExe(), "main.js"], String(dir), literals)).toEqual({
      stdout: "f(10.5m);\n-1.5 2.5\n",
      stderr: "",
      exitCode: 0,
    });
  });

  test.each(["run", "build"])("in a macro, under bun %s", async command => {
    using dir = tempDir("decimal-literal", {
      "macro.ts": `export const sum = () => 0.1m.add(0.2m).toString();`,
      "main.ts": `import { sum } from "./macro.ts" with { type: "macro" }; console.log([sum()]);`,
    });
    const { stdout, stderr, exitCode } = await spawn([bunExe(), command, "main.ts"], String(dir), literals);
    expect(stderr).toBe("");
    expect(stdout).toContain(`"0.3"`);
    expect(exitCode).toBe(0);
  });

  test.each(["main.ts", "out.js"])("as the default for what a macro leaves undefined, in %s", async file => {
    using dir = tempDir("decimal-literal", {
      "macro.ts": `export const object = () => ({ a: undefined, b: 2 }), array = () => [undefined, 2];`,
      "main.ts": `import { object, array } from "./macro.ts" with { type: "macro" };
        const { a = 1.5m, b = 1m } = object(), [c = -1.5m, d = 1m] = array();
        let { a: e = 2m } = object();
        e = e.add(1m);
        console.log([a, b, c, d, e, a === a, c === c].join());`,
    });
    if (file === "out.js") {
      const build = await spawn([bunExe(), "build", "main.ts", "--minify", "--outfile=out.js"], String(dir), literals);
      expect(build).toMatchObject({ stderr: "", exitCode: 0 });
    }
    const { stdout, stderr, exitCode } = await spawn([bunExe(), file], String(dir), literals);
    expect(stderr).toBe("");
    expect(stdout).toEndWith("1.5,2,-1.5,2,3,true,true\n");
    expect(exitCode).toBe(0);
  });

  test("such a default cannot be handed to another macro", async () => {
    using dir = tempDir("decimal-literal", {
      "macro.ts": `export const object = () => ({ a: undefined }), same = value => value;`,
      "main.ts": `import { object, same } from "./macro.ts" with { type: "macro" };
        const { a = 1.5m } = object();
        console.log(same(a));`,
    });
    const { stderr, exitCode } = await spawn([bunExe(), "main.ts"], String(dir), literals);
    expect(stderr).toContain("Cannot convert identifier to JS");
    expect(exitCode).toBe(1);
  });

  test("the transpiler cache does not hand them to a process without the option", async () => {
    using dir = tempDir("decimal-literal", { "main.js": `console.log(String(1.5m)); // ${Buffer.alloc(60_000, "x")}` });
    const cache = {
      BUN_RUNTIME_TRANSPILER_CACHE_PATH: path.join(String(dir), "cache"),
      BUN_DEBUG_ENABLE_RESTORE_FROM_TRANSPILER_CACHE: "1",
    };
    for (let i = 0; i < 2; i++) {
      const { stdout } = await spawn([bunExe(), "main.js"], String(dir), { ...literals, ...cache });
      expect(stdout).toBe("1.5\n");
    }
    const { stderr, exitCode } = await spawn([bunExe(), "main.js"], String(dir), { ...env, ...cache });
    expect(stderr).toContain("error: Syntax Error");
    expect(exitCode).toBe(1);
  });
});
