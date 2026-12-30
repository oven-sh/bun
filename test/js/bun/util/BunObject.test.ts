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
  // must stay unreified so a later read runs the builder again.
  //
  // process.env is read first because the shell builtin reads it before calling Symbol(), and
  // building it on Windows reifies another property of the Bun object; doing that in the middle
  // of the throwing read trips a separate structure assertion in debug builds.
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `process.env;
       globalThis.Symbol = NaN;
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

test.concurrent("a lazy property builder that throws is not recorded as a missing property", async () => {
  // Each access site sees many object shapes first, so it is megamorphic when it sees Bun and the
  // access takes the megamorphic slow path. That path must not cache this lookup. A builder that
  // throws stores nothing, so Bun keeps its structure, and a cached "not present" for that
  // structure makes every later megamorphic access return undefined (false for `in`) without
  // running the builder again. So the second access of each site has to throw like the first one.
  // Symbol stays broken for both accesses because the three sql properties share one module, which
  // stops throwing once any of them has loaded it. Each site reads its own property from Bun (the
  // first of its keys) because the cache is per property name. A by_val site gets its key as an
  // argument and sees two keys. A key that is a constant is compiled as a by_id access, and the
  // optimizing JIT does the same for a site that has seen one key. The validator is on so that a
  // debug build also aborts if one of these paths leaves the builder's exception unchecked.
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `const sites = [
         { name: "get_by_id", read: o => typeof o.sql, keys: [undefined] },
         { name: "get_by_val", read: (o, key) => typeof o[key], keys: ["postgres", "sql"] },
         { name: "in_by_id", read: o => "SQL" in o, keys: [undefined] },
         { name: "in_by_val", read: (o, key) => key in o, keys: ["$", "SQL"] },
       ];
       const shapes = [];
       for (let i = 0; i < 32; i++) {
         const o = { sql: 0, postgres: 0, SQL: 0, $: 0 };
         o["shape" + i] = i;
         shapes.push(o);
       }
       for (let i = 0; i < 200; i++) {
         for (const o of shapes) for (const site of sites) for (const key of site.keys) site.read(o, key);
       }
       const access = site => { try { return site.read(Bun, site.keys[0]); } catch (e) { return e.constructor.name; } };
       const RealSymbol = Symbol;
       globalThis.Symbol = NaN;
       const results = {};
       for (const site of sites) results[site.name] = [access(site), access(site)];
       globalThis.Symbol = RealSymbol;
       results.afterwards = typeof Bun.sql;
       console.log(JSON.stringify(results));`,
    ],
    env: { ...bunEnv, BUN_JSC_validateExceptionChecks: "1" },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout: stdout.trim(), stderr, exitCode }).toEqual({
    stdout: JSON.stringify({
      get_by_id: ["TypeError", "TypeError"],
      get_by_val: ["TypeError", "TypeError"],
      in_by_id: ["TypeError", "TypeError"],
      in_by_val: ["TypeError", "TypeError"],
      afterwards: "function",
    }),
    stderr: "",
    exitCode: 0,
  });
});

// After a builder throws, the lookup goes on to Bun's prototype with the exception pending. A
// Proxy there has its own getOwnPropertySlot, and debug builds with
// BUN_JSC_validateExceptionChecks=1 abort in it unless the builder has checked its own exception
// scope. A plain receiver walks in JSObject::getPropertySlot. A function receiver sends the walk
// through JSObject::getNonIndexPropertySlot, which owns a scope. That scope also has to be clean
// after the second read, where the builder succeeds.
test.concurrent.each([
  ["Bun itself", "Bun"],
  ["a function that inherits from Bun", "Object.setPrototypeOf(function () {}, Bun)"],
])("a lazy property builder that throws with a Proxy behind Bun, read through %s", async (_, receiver) => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `Object.setPrototypeOf(Bun, new Proxy(Object.prototype, {}));
       const receiver = ${receiver};
       const RealSymbol = Symbol;
       globalThis.Symbol = NaN;
       let thrown;
       try { receiver.sql; thrown = "no throw"; } catch (e) { thrown = e.constructor.name; }
       globalThis.Symbol = RealSymbol;
       console.log(JSON.stringify([thrown, typeof receiver.sql]));`,
    ],
    env: { ...bunEnv, BUN_JSC_validateExceptionChecks: "1" },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout: stdout.trim(), stderr, exitCode }).toEqual({
    stdout: JSON.stringify(["TypeError", "function"]),
    stderr: "",
    exitCode: 0,
  });
});
