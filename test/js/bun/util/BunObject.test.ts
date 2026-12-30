import { env } from "bun";
import { hasNonReifiedStatic } from "bun:internal-for-testing";
import { expect, test } from "bun:test";
import { bunEnv, bunExe } from "harness";
test("hasNonReifiedStatic", () => {
  expect(hasNonReifiedStatic(Bun), "do not eagerly initialize the Bun object. This will make Bun much slower.").toBe(
    true,
  );
  expect(env.a).toBeUndefined();
  expect(hasNonReifiedStatic(Bun), "do not eagerly initialize the Bun object. This will make Bun much slower.").toBe(
    true,
  );
  const a = { ...Bun };
  globalThis.a = a;
  expect(hasNonReifiedStatic(Bun)).toBe(false);
});

// A lazy static-table property builder that reifies another lazy property on
// Bun (transitioning the object) and then throws used to trip
// ASSERT(object->structure() == this) in JSC::Structure::storedPrototype,
// because JSObject::getPropertySlot kept using the pre-transition structure
// for the prototype step. Here the bun:sql module evaluation inside the
// Bun.sql builder reads Error.prototype, which the proxy intercepts.
test("lazy property builder that transitions Bun and throws does not abort", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `import { jscDescribe } from "bun:jsc";
const structureOf = object => jscDescribe(object).match(/StructureID: ([0-9]+)/)[1];
let fired = false;
let transitioned;
globalThis.Error = new Proxy(function () {}, {
  get(target, key, receiver) {
    if (key === "prototype" && !fired) {
      fired = true;
      const before = structureOf(Bun);
      Bun.semver;
      transitioned = structureOf(Bun) !== before;
      throw "boom";
    }
    return Reflect.get(target, key, receiver);
  },
});
let caught;
try {
  Bun.sql;
} catch (e) {
  caught = e;
}
console.log("caught:", caught, "transitioned:", transitioned);`,
    ],
    env: bunEnv,
    stderr: "pipe",
  });

  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

  // "transitioned: true" proves that the read of Bun.semver changed the structure of
  // Bun inside the builder. Any other value means that Bun.semver is no longer lazy, or
  // that the sql module no longer reads Error.prototype at evaluation time. This test
  // then no longer exercises the code path and needs a new trigger.
  expect({ stdout, stderr, exitCode }).toEqual({
    stdout: "caught: boom transitioned: true\n",
    stderr: "",
    exitCode: 0,
  });
});

test("require('bun')", () => {
  const str = eval("'bun'");
  expect(require(str)).toBe(Bun);
});

test("await import('bun')", async () => {
  const str = eval("'bun'");
  const BunESM = await import(str);

  // console.log it so that we iterate through all the fields and crash if it's
  // in an unexpected state.
  console.log(BunESM);

  for (let property in Bun) {
    expect(BunESM).toHaveProperty(property);
    expect(BunESM[property]).toBe(Bun[property]);
  }
  expect(BunESM.default).toBe(Bun);
});

test("{ ...Bun } and Object.entries(Bun) pass exception check validation", async () => {
  // Release builds ignore the option, so they only check that the copy is complete.
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `const spread = { ...Bun };
       const entries = Object.entries(Bun);
       const keys = Object.keys(Bun);
       const mismatched = keys.filter(key => !(key in spread) || spread[key] !== Bun[key]);
       console.log(JSON.stringify({ keys: keys.length > 0, entries: entries.length === keys.length, mismatched }));`,
    ],
    env: { ...bunEnv, BUN_JSC_validateExceptionChecks: "1" },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout: stdout.trim(), stderr, exitCode }).toEqual({
    stdout: JSON.stringify({ keys: true, entries: true, mismatched: [] }),
    stderr: "",
    exitCode: 0,
  });
});

test("a lazy property whose builtin fails to load throws from the read", async () => {
  // The shell builtin ($) and the sql module body (sql, SQL, postgres) call Symbol(), so
  // breaking it makes each builder throw. The read must throw that error (debug builds used to
  // report the still-pending exception from inside the sql builders and abort) and the slot
  // must stay unreified so a later read runs the builder again. On Windows the shell builtin also
  // builds process.env before it calls Symbol(), which reifies Bun.inspect, so there the throwing
  // read transitions the Bun object mid-lookup as well, the case the Error proxy test above sets
  // up by hand.
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `globalThis.Symbol = NaN;
       const results = {};
       for (const name of ["$", "sql", "SQL", "postgres"]) {
         results[name] = [];
         for (let i = 0; i < 2; i++) {
           try { Bun[name]; results[name].push("no throw"); } catch (e) { results[name].push(e.constructor.name); }
         }
       }
       console.log(JSON.stringify(results));`,
    ],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout: stdout.trim(), stderr, exitCode }).toEqual({
    stdout: JSON.stringify({
      $: ["TypeError", "TypeError"],
      sql: ["TypeError", "TypeError"],
      SQL: ["TypeError", "TypeError"],
      postgres: ["TypeError", "TypeError"],
    }),
    stderr: "",
    exitCode: 0,
  });
});
