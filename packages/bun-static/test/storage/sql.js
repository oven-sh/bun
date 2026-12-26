// Bun.SQL against small servers. Its own tests, with real ones, are in test/js/sql: see conformance/run.ts.
import { SQL } from "bun";
import { inspect } from "node:util";
import { checkpoint } from "./common.js";
import { URLS, settings } from "./sql-servers.mjs";

const shown = x =>
  inspect(x instanceof Error ? [x.constructor.name, x.message, x.code, { ...x }] : x, {
    breakLength: Infinity,
    depth: 9,
    compact: true,
  });
async function log(label, f) {
  try {
    const result = await f();
    console.log(label, shown(result), shown(result?.columns));
  } catch (error) {
    console.log(label, "fails", shown(error));
  }
}

// prettier-ignore
const VALUES = [
  -0, 2 ** 40, 1.5, NaN, 5n, 2n ** 64n, true, null, undefined, "é\ud800", new String("s"), new Number(1), new Date(1), new Date(NaN), Buffer.from("b"),
  new Int32Array(1), new ArrayBuffer(1), [1, "a"], { a: 1 }, { toString: () => "own" }, { toJSON() { throw new Error("thrown"); } }, Symbol(), new Proxy({}, {}),
];
for (const url of URLS) {
  await using sql = new SQL(url, { max: 1 });
  await log("simple", () => sql.unsafe("select"));
  await log("prepared", () => sql`select ${1}`);
  checkpoint();
  await log("values", () => sql`select ${1}`.values());
  await log("raw", () => sql.unsafe("select").raw());
  await log("error", () => sql.unsafe("wrong"));
  for (const value of [...VALUES, "long".repeat(1e6)])
    await log("value", async () => (await sql.unsafe("select ?", [value])).count);
  await log("cancelled", () => sql`select ${1}`.cancel());
  await using renaming = new SQL(url, { max: 1, bigint: true, transform: { column: { from: name => name.length } } });
  await log("renamed", () => renaming`select ${1}`);
  if (url === URLS[0]) {
    await log("copy", () => Array.fromAsync(sql`copy to stdout`.readable()));
    await log("long", async () => Bun.hash(JSON.stringify(await sql.unsafe("long"))));
    const writer = sql`copy from stdin`.writable().getWriter();
    await log("copy", () => Promise.all([writer.write("é"), writer.write(Buffer.of(1)), writer.close()]));
  }

  settings.isQuiet = true;
  await log(
    "many",
    async () => (await Promise.all(Array.from({ length: 200 }, (_, n) => sql`select ${n}`))).flat().length,
  );
  {
    await using one = new SQL(url, { max: 1 });
    const many = Array.from({ length: 40 }, (_, n) => (n % 2 ? n : 0.5));
    const both = () => Promise.all([0, 1].map(async () => (await one.unsafe("select ?", many)).statement));
    await log("many parameters", () => both().then(([a, b]) => [a === b, a.string, a.types]));
  }
  // A result that is cut off or has a wrong byte.
  for (let at = 0; at < 800; at += +process.argv[2] || 13) {
    settings.spoil = bytes =>
      at % 5 ? bytes.with(at % bytes.length, [0, 1, 127, 255][(at % 5) - 1]) : bytes.subarray(0, at % bytes.length);
    for (const values of [[], [1]]) {
      await using once = new SQL(url, { max: 1 });
      await log(`spoiled ${at}`, () => once.unsafe("select ?", values));
    }
  }
  // One that begins again before its end.
  for (let missing = 1; missing < 16; missing++) {
    settings.spoil = bytes => Buffer.concat([bytes.subarray(0, -missing), bytes]);
    await using once = new SQL(url, { max: 1 });
    await log(`again ${missing}`, () => once.unsafe("select ?"));
  }
  settings.spoil = settings.isQuiet = false;
}

let rename = name => name;
await using sql = new SQL("sqlite://:memory:", { transform: { column: { from: name => rename(name) } } });
await log("several", () => sql`create table t (a, b); insert into t values (1, 'é'), (2, x'00'); -- end`);
await log("parameters", () => sql`insert into t values (${3}, null); update t set a = a + 1`);
await log("later parameters", () => sql.unsafe("select 1; select ?"));
await log("later error", () => sql.unsafe("select 1; wrong"));
await log("rolled back", () => sql.begin(async sql => (await sql`delete from t`, sql`wrong`)));
for (rename of [rename, name => name.toUpperCase(), () => "__proto__", name => +(name === "a"), () => Symbol()]) {
  await log("renamed", () => sql`select * from t`);
  await log("no rows", () => sql`select * from t where 0`);
}
