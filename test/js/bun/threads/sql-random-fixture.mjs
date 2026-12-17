// Runs the scripts of a seed and prints every result and the tables: `threads` at once, or `alone` one after another.
// A script only reads its own rows, so the two have to print the same.
import { SQL } from "bun";

const [url, way] = process.argv.slice(2);
const [seed, max, numberOfScripts] = process.argv.slice(4).map(Number);
const leftOut = process.env.LEAVE_OUT?.split(",") ?? [];
const isMySQL = url.startsWith("mysql");

let state = seed;
function below(limit) {
  state = (state + 0x6d2b79f5) | 0;
  let bits = Math.imul(state ^ (state >>> 15), state | 1);
  bits ^= bits + Math.imul(bits ^ (bits >>> 7), bits | 61);
  return ((bits ^ (bits >>> 14)) >>> 0) % limit;
}
const pick = list => list[below(list.length)];

const simple = ["write", "write", "read", "insert", "count", "busy", "blocked"];
const kindsIn = {
  client: [...simple, "failure", "transaction", "transaction", "reservation", ...(max === 1 ? ["manual"] : [])],
  reservation: [...simple, "failure", "transaction"],
  transaction: [...simple, "savepoint"],
  savepoint: [...simple, "savepoint"],
};

let lastID = 0;
function generate(scope, kind = pick(kindsIn[scope])) {
  const step = { id: ++lastID, kind, variant: below(12) };
  if (kind in kindsIn) step.steps = Array.from({ length: 1 + below(4) }, () => generate(kind));
  // Without an await, only one connection keeps an order, and only the client keeps it around a transaction.
  const mayOverlap = scope === "client" ? max === 1 || kind === "insert" || kind === "count" : !step.steps;
  step.isAwaited = !mayOverlap || kind === "manual" || below(2) === 0;
  return step;
}

const scripts = Array.from({ length: numberOfScripts }, () => Array.from({ length: 16 }, () => generate("client")));
// Too slow to be left to chance: a long turn, with a transaction and a write waiting.
const waiting = ["transaction", "write"].map(kind => ({ ...generate("client", kind), isAwaited: max !== 1 }));
waiting[0].steps.unshift(generate("transaction", "read"));
scripts[1].splice(below(16), 0, ...waiting, generate("client", "long"));

const sql = new SQL(url, { max });
const suffix = crypto.randomUUID().replaceAll("-", "");
const [values, entries] = [sql("values_" + suffix), sql("entries_" + suffix)];
const write = (handle, key, id) => handle`UPDATE ${values} SET v = (v * 31 + ${id}) % 1000003 WHERE k = ${key}`;
const summarize = query => query.then(rows => [rows.count, ...rows]);

async function runScript(key) {
  const results = {};

  /** Starts it before it returns. */
  function start(handle, { id, kind, variant, steps }) {
    switch (leftOut.includes(kind) ? "nothing" : kind) {
      case "write":
        return summarize(write(handle, key, id).execute());
      case "read":
        return summarize(handle`SELECT v FROM ${values} WHERE k = ${key}`.execute());
      case "insert":
        return summarize(handle`INSERT INTO ${entries} ${sql({ id, k: key })}`.execute());
      case "count":
        // All scripts compete for this row.
        return summarize(handle`UPDATE ${values} SET v = v + ${id} WHERE k = -1`.execute());
      case "failure":
        return summarize(handle`INSERT INTO ${entries} VALUES (${id}, NULL)`.execute());
      case "transaction":
      case "savepoint":
        return handle[kind](async inner => {
          const pending = await startAll(inner, steps);
          if (variant % 2) await Promise.all(pending);
          if (variant < 2) throw { errno: "rolled back" };
          if (variant < 4) await start(inner, { id, kind: "failure" });
        });
      case "reservation":
        return handle.reserve().then(async reserved => {
          const pending = await startAll(reserved, steps);
          reserved.release();
          await Promise.all(pending);
        });
      case "manual":
        return writeByHand(id, variant);
      case "busy":
        if (way === "threads") for (const end = performance.now() + variant; performance.now() < end;);
        return;
      case "blocked":
      case "long":
        if (way === "threads") new Thread(() => Bun.sleepSync(kind === "long" ? 600 : variant)).join();
    }
  }

  /** It may be refused, but must then have had no effect. */
  async function writeByHand(id, variant) {
    await Promise.all(all);
    const begin = isMySQL && variant < 8 ? "SET autocommit=0" : "BEGIN";
    const update = `UPDATE values_${suffix} SET v = (v * 31 + ${id}) % 1000003 WHERE k = ${key}`;
    try {
      await sql.unsafe(`${variant % 2 ? "SELECT 1; " : ""}${begin}; ${update}`);
    } catch (error) {
      if (!error.code.endsWith("UNSAFE_TRANSACTION")) throw error;
      return void (await sql.begin(tx => write(tx, key, id)));
    }
    await sql.unsafe(isMySQL ? "COMMIT; SET autocommit=1" : "COMMIT");
  }

  const all = [];
  async function startAll(handle, steps) {
    const pending = [];
    for (const step of steps) {
      const note = result => (results[step.id] = [step.kind, result]);
      const done = start(handle, step)?.then(note, error => note(error.errno ?? { unexpected: String(error) }));
      pending.push(done);
      all.push(done);
      if (step.isAwaited) await done;
    }
    return pending;
  }

  await Promise.all(await startAll(sql, scripts[key]));
  await Promise.all(all);
  return results;
}

await sql`CREATE TABLE ${values} (k int PRIMARY KEY, v int)`;
await sql`CREATE TABLE ${entries} (id int PRIMARY KEY, k int NOT NULL)`;
try {
  const keys = [...scripts.keys()];
  await sql`INSERT INTO ${values} ${sql([-1, ...keys].map(k => ({ k, v: 1 })))}`;
  const results = [];
  if (way === "alone") {
    for (const key of keys) results.push(await runScript(key));
  } else {
    const threads = keys.slice(1).map(key => new Thread(runScript, key));
    results.push(await runScript(0));
    results.push(...(await Promise.all(threads.map(thread => (seed % 2 ? thread.join() : thread.asyncJoin())))));
  }
  const tables = [await sql`SELECT * FROM ${values} ORDER BY k`, await sql`SELECT * FROM ${entries} ORDER BY id`];
  console.log(JSON.stringify({ results, tables }));
} finally {
  await sql`DROP TABLE ${values}, ${entries}`;
  await sql.close();
}
