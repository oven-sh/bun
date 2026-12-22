// COUNTER: operationAOTNewSettledResult >= 60
// The jobs of Promise.allKeyed and Promise.allSettledKeyed run between functions that wait, in the order of plain jobs.
// The loop of jobs takes the elements before the last and leaves the last to the engine, which makes the object of the keys: the loop fulfills a promise with the list that holds keys and values in turn.
import { AsyncLocalStorage } from "node:async_hooks";

const out = [];
const log = text => out.push(String(text));
const storage = new AsyncLocalStorage();
const later = value => new Promise(resolve => setImmediate(() => resolve(value)));
const laterFails = text => new Promise((_, reject) => setImmediate(() => reject(new Error(text))));
const kind = result => (Array.isArray(result) ? "list" : Object.getPrototypeOf(result) === null ? "bare" : "object");
const outcome = x =>
  (x.status === "fulfilled" ? "+" + x.value : "-" + (x.reason instanceof Error ? x.reason.message : x.reason)) +
  Object.keys(x).join("");
const describe = result =>
  kind(result) +
  Reflect.ownKeys(result)
    .map(
      key =>
        " " +
        String(key) +
        "=" +
        (result[key] !== null && typeof result[key] === "object" ? outcome(result[key]) : result[key]),
    )
    .join("");

async function ticks(name, count) {
  for (let tick = 0; tick < count; tick++) {
    await 0;
    log(name + tick);
  }
}

// The engine settles the first list of a program. From then on the loop fulfills a promise with a list by itself.
async function lists() {
  let sum = 0;
  for (let k = 0; k < 10; k++) sum += (await Promise.all([Promise.resolve(k), Promise.resolve(1)]))[0];
  log("lists " + sum);
}

async function keyed() {
  let sum = 0;
  for (let k = 0; k < 40; k++) {
    const { first, second } = await Promise.allKeyed({ first: Promise.resolve(k), second: Promise.resolve(100) });
    sum += first + second;
  }
  log("keyed " + sum);
  log(
    describe(
      await Promise.allKeyed({
        value: 1,
        promise: Promise.resolve("two"),
        later: later(3),
        thenable: {
          then(f) {
            f("four");
          },
        },
        5: "five",
        [Symbol("symbol")]: Promise.resolve("six"),
      }),
    ),
  );
  log(describe(await Promise.allKeyed({})));
  try {
    await Promise.allKeyed({ kept: Promise.resolve(1), broken: Promise.reject(new Error("rejected")) });
  } catch (e) {
    log(e.message);
  }
  try {
    await Promise.allKeyed({ late: later(1), broken: laterFails("rejected later") });
  } catch (e) {
    log(e.message);
  }
  try {
    await Promise.allKeyed(1);
  } catch (e) {
    log(e.constructor.name);
  }
  const held = Promise.resolve(7);
  const same = await Promise.allKeyed({ a: held, b: held, c: held });
  log(kind(same) + (same.a + same.b + same.c));
  const many = await Promise.allKeyed(
    Object.fromEntries(Array.from({ length: 60 }, (_, k) => ["key" + k, k % 3 ? Promise.resolve(k) : k])),
  );
  log(kind(many) + Object.keys(many).length + " " + Object.values(many).reduce((a, b) => a + b, 0));
}

async function settlements() {
  let sum = 0;
  for (let k = 0; k < 40; k++) {
    const { kept, broken } = await Promise.allSettledKeyed({ kept: Promise.resolve(k), broken: Promise.reject(k) });
    sum += kept.value + broken.reason;
    kept.status = "changed";
  }
  log("settled " + sum);
  log(
    describe(
      await Promise.allSettledKeyed({
        value: 1,
        promise: Promise.resolve("two"),
        rejected: Promise.reject("three"),
        later: later(4),
        fails: laterFails("five"),
        thenable: {
          then(f, r) {
            r("six");
          },
        },
      }),
    ),
  );
  log(describe(await Promise.allSettledKeyed({})));
  const result = await Promise.allSettledKeyed({ kept: Promise.resolve(1), broken: Promise.reject(2) });
  log(
    JSON.stringify(result) +
      (Object.getPrototypeOf(result.kept) === Object.prototype) +
      Object.isExtensible(result.broken),
  );
  const many = await Promise.allSettledKeyed(
    Object.fromEntries(
      Array.from({ length: 60 }, (_, k) => ["key" + k, k % 3 ? Promise.resolve([k]) : Promise.reject({ k })]),
    ),
  );
  log(
    kind(many) +
      Object.values(many)
        .map(x => (x.value ? x.value[0] : -x.reason.k))
        .join(),
  );
}

async function contexts() {
  await storage.run("a", async () => {
    log(describe(await Promise.allKeyed({ now: Promise.resolve(1), later: later(2) })) + storage.getStore());
    log(describe(await Promise.allSettledKeyed({ now: Promise.resolve(1), later: later(2) })) + storage.getStore());
  });
  log(String(storage.getStore()));
}

// A package lays its own function over the engine's: the table says that packages replace the two, so nothing locks the names.
async function replaced() {
  const engine = Promise.allKeyed;
  Promise.allKeyed = function (promises) {
    log("replaced");
    return engine.call(this, promises);
  };
  log(describe(await Promise.allKeyed({ one: Promise.resolve(1) })));
  Promise.allKeyed = engine;
  log(describe(await Promise.allKeyed({ two: Promise.resolve(2) })));
}

await Promise.all([lists(), ticks("l", 10)]);
await Promise.all([keyed(), ticks("k", 30)]);
await Promise.all([settlements(), ticks("s", 30)]);
await contexts();
await replaced();
console.log(out.join("\n"));
