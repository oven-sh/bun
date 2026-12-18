import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "path";

// The modules of a cycle fail together, and none is done before all are. The output is the one of Node.js, where a
// module gets `require` from `createRequire()`.
// `isBundleOnly`: without a bundle, and with chunks, it depends on which of two modules is loaded first, or the program
// waits for itself as in Node.js. A chunk also fails as a whole.
// `waitsForItself`: the program stops with exit code 13, as in Node.js. With chunks it goes on.
// `todo`: the output is not the one of Node.js yet.
type Case = {
  files: Record<string, string>;
  stdout: string[];
  isBundleOnly?: true;
  waitsForItself?: true;
  todo?: true;
};
const cases: Record<string, Case> = {
  "another module of the cycle throws": {
    files: {
      "main.mjs": `
        await import("./a.mjs").then(() => console.log("got a"), e => console.log("a failed", e.message));
        await import("./b.mjs").then(() => console.log("got b"), e => console.log("b failed", e.message));`,
      "a.mjs": `import "./b.mjs"; console.log("run a"); throw new Error("from a");`,
      "b.mjs": `import "./a.mjs"; console.log("run b");`,
    },
    stdout: ["run b", "run a", "a failed from a", "b failed from a"],
  },
  "a module of the cycle throws in front of an import": {
    files: {
      "main.mjs": `await import("./a.mjs").catch(e => console.log("a failed", e.message));`,
      "a.mjs": `import "./b.mjs"; import "./c.mjs"; await 0; console.log("not reached");`,
      "b.mjs": `import "./a.mjs"; console.log("run b"); throw new Error("from b");`,
      "c.mjs": `console.log("not reached"); await 0;`,
    },
    stdout: ["run b", "a failed from b"],
  },
  "another module of the cycle has a top-level await": {
    files: {
      "main.mjs": `
        globalThis.began = Promise.withResolvers();
        import("./a.mjs").then(m => console.log("got a", m.a));
        await began.promise;
        import("./b.mjs").then(m => console.log("got b", m.a));`,
      "a.mjs": `import "./b.mjs"; began.resolve(); await new Promise(resolve => setTimeout(resolve, 5)); export const a = "a"; console.log("run a");`,
      "b.mjs": `export { a } from "./a.mjs"; console.log("run b");`,
    },
    stdout: ["run b", "run a", "got a a", "got b a"],
  },
  // The files get their numbers in the order of these import()s. The first one made the second a function without "async".
  "another module of the cycle imports one with a top-level await": {
    files: {
      "main.mjs": `import("./a.mjs").then(m => console.log("got a", m.a)); import("./b.mjs");`,
      "a.mjs": `import "./b.mjs"; import { t } from "./t.mjs"; export const a = "a " + t; console.log("run a");`,
      "b.mjs": `import "./a.mjs"; console.log("run b");`,
      "t.mjs": `await 0; await 0; export const t = "t"; console.log("run t");`,
    },
    stdout: ["run b", "run t", "run a", "got a a t"],
    isBundleOnly: true,
  },
  "another module of the cycle throws after a top-level await": {
    files: {
      "main.mjs": `
        globalThis.began = Promise.withResolvers();
        import("./a.mjs").catch(e => console.log("a failed", e.message));
        await began.promise;
        import("./b.mjs").then(() => console.log("got b"), e => console.log("b failed", e.message));`,
      "a.mjs": `import "./b.mjs"; began.resolve(); await new Promise(resolve => setTimeout(resolve, 5)); console.log("run a"); throw new Error("from a");`,
      "b.mjs": `import "./a.mjs"; console.log("run b");`,
    },
    stdout: ["run b", "run a", "a failed from a", "b failed from a"],
  },
  // The module loader of Bun has the same fault.
  "a module that is still running throws later, and nothing else ends the wait": {
    files: {
      "main.mjs": `
        await import("./m1.mjs").catch(e => console.log("m1 failed", e.message));
        const results = await Promise.allSettled([import("./m3.mjs"), import("./m2.mjs")]);
        console.log(results.map(it => it.status).join());`,
      "m0.mjs": `await import("./m3.mjs").then(() => console.log("got m3"), e => console.log("m3 failed", e.message));`,
      "m1.mjs": `
        const p = import("./m2.mjs").catch(() => {});
        await Promise.race([p, new Promise(resolve => setTimeout(resolve, 3))]);
        throw new Error("from m1");`,
      "m2.mjs": `import "./m3.mjs";`,
      "m3.mjs": `export * from "./m1.mjs"; import * as m0 from "./m0.mjs";`,
    },
    stdout: ["m1 failed from m1", "m3 failed from m1", "rejected,rejected"],
    todo: true,
  },
  // Node.js stops there.
  "a module waits for an import() that leads back to it through a module with other imports": {
    files: {
      "main.mjs": `await import("./a.mjs"); console.log("end");`,
      "a.mjs": `const { b } = await import("./b.mjs"); console.log("run a", b); export const a = "a";`,
      "b.mjs": `import { a } from "./a.mjs"; import { t } from "./t.mjs"; export const b = "b " + t; export const read = () => a;`,
      "t.mjs": `await 0; await 0; export const t = "t";`,
    },
    stdout: ["run a b t", "end"],
    isBundleOnly: true,
  },
  "a module outside of the cycle imports one that did not throw": {
    files: {
      "main.mjs": `
        await import("./a.mjs").catch(e => console.log("a failed", e.message));
        await import("./c.mjs").catch(e => console.log("c failed", e.message));
        await import("./b.mjs").catch(e => console.log("b failed", e.message));`,
      "a.mjs": `import "./b.mjs"; console.log("run a"); throw new Error("from a");`,
      "b.mjs": `import "./a.mjs"; export const b = "b"; console.log("run b");`,
      "c.mjs": `import { b } from "./b.mjs"; console.log("run c", b);`,
    },
    stdout: ["run b", "run a", "a failed from a", "c failed from a", "b failed from a"],
  },
  "modules that load the cycle while it is evaluated": {
    files: {
      "main.mjs": `import "./a.mjs"; console.log("run main");`,
      "a.mjs": `import { c } from "./b.mjs"; export const a = "a"; console.log("run a", c);`,
      "b.mjs": `import "./r.mjs"; import "./a.mjs"; export { c } from "./c.mjs"; console.log("run b");`,
      "c.mjs": `import "./b.mjs"; export const c = "c"; console.log("run c");`,
      "r.mjs": `
        export {};
        console.log("run r", require("./c.mjs").c);
        import("./b.mjs").then(m => console.log("got b", m.c));`,
    },
    stdout: ["run c", "run r c", "run b", "run a c", "run main", "got b c"],
  },
  "two import()s meet a cycle that waits for a module that throws": {
    files: {
      "main.mjs": `
        const results = await Promise.allSettled([import("./b.mjs"), import("./c.mjs")]);
        console.log(results.map(it => it.status).join());`,
      "a.mjs": `import "./b.mjs"; import "./bad.mjs"; console.log("run a");`,
      "b.mjs": `import "./a.mjs"; console.log("run b");`,
      "c.mjs": `import "./a.mjs"; console.log("run c");`,
      "bad.mjs": `await 0; throw new Error("bad");`,
    },
    stdout: ["rejected,rejected"],
    isBundleOnly: true,
  },
  "a module imports a cycle that has failed, and another module that has": {
    files: {
      "main.mjs": `
        const say = name => e => console.log(name, e.message);
        await import("./a.mjs").catch(say("a"));
        await import("./b.mjs").catch(say("b"));
        await import("./bad.mjs").catch(say("bad"));
        await import("./c.mjs").catch(say("c"));
        await import("./d.mjs").catch(say("d"));`,
      "a.mjs": `import "./b.mjs"; await 0; throw new Error("from a");`,
      "b.mjs": `import "./a.mjs";`,
      "bad.mjs": `await 0; throw new Error("from bad");`,
      "c.mjs": `import "./b.mjs"; import "./bad.mjs";`,
      "d.mjs": `import "./bad.mjs"; import "./b.mjs";`,
    },
    stdout: ["a from a", "b from a", "bad from bad", "c from a", "d from bad"],
  },
  "a module of the cycle imports another one while it is evaluated": {
    files: {
      "main.mjs": `import("./a.mjs"); import("./b.mjs");`,
      "a.mjs": `import "./b.mjs"; import "./r.mjs"; await 0; export const a = "a"; console.log("run a");`,
      "b.mjs": `export { a } from "./a.mjs";`,
      "r.mjs": `import("./b.mjs").then(m => console.log("r got b", m.a)); console.log("run r");`,
    },
    stdout: ["run r", "run a", "r got b a"],
  },
  "the code behind an import() runs before the module does": {
    files: {
      "main.mjs": `
        const imports = [import("./app.mjs"), import("./a.mjs"), import("./c.mjs")];
        globalThis.port = 80;
        await Promise.all(imports);`,
      "app.mjs": `console.log("app", globalThis.port); await 0;`,
      "a.mjs": `import "./b.mjs"; await 0; console.log("a", globalThis.port);`,
      "b.mjs": `import "./a.mjs"; console.log("b", globalThis.port);`,
      "c.mjs": `import "./b.mjs"; console.log("c", globalThis.port);`,
    },
    stdout: ["app 80", "b 80", "a 80", "c 80"],
  },
  "a module of the cycle has an import() that is not called": {
    files: {
      "main.mjs": `import "./start.mjs"; console.log("END");`,
      "start.mjs": `import "./db.mjs"; import "./page.mjs"; console.log("run start");`,
      "db.mjs": `
        import { name } from "./conf.mjs";
        export const openPage = () => import("./page.mjs");
        export let ready = false;
        await new Promise(resolve => setTimeout(resolve, 2));
        ready = true;`,
      "conf.mjs": `import { ready } from "./db.mjs"; export const name = "conf"; export const isReady = () => ready;`,
      "page.mjs": `import { isReady } from "./conf.mjs"; console.log("run page", isReady());`,
    },
    stdout: ["run page true", "run start", "END"],
  },
  "a cycle that can load its importer fails": {
    files: {
      "main.mjs": `
        const results = await Promise.allSettled([import("./b.mjs"), import("./start.mjs")]);
        console.log(results.map(it => it.reason?.message).join());`,
      "a.mjs": `
        import "./c.mjs";
        export const later = () => import("./page.mjs");
        throw new Error("from a");`,
      "b.mjs": `import "./a.mjs"; await null; await null;`,
      "c.mjs": `export * from "./b.mjs";`,
      "page.mjs": `export const later = () => import("./user.mjs");`,
      "user.mjs": `import "./c.mjs"; console.log("run user");`,
      "start.mjs": `import "./user.mjs"; console.log("run start");`,
    },
    stdout: ["from a,from a"],
  },
  "a cycle awaits the import() of a module that waits for the cycle": {
    files: {
      "main.mjs": `import "./start.mjs"; console.log("END");`,
      "start.mjs": `import "./db.mjs"; import "./page.mjs"; console.log("run start");`,
      "db.mjs": `
        import { name } from "./conf.mjs";
        export let ready = false;
        await new Promise(resolve => setTimeout(resolve, 2));
        await import("./page.mjs");
        ready = true;
        console.log("run db");`,
      "conf.mjs": `import { ready } from "./db.mjs"; export const name = "conf"; export const isReady = () => ready;`,
      "page.mjs": `import { isReady } from "./conf.mjs"; console.log("run page", isReady());`,
    },
    stdout: [""],
    waitsForItself: true,
  },
  "a module awaits the import() of one that imports it back": {
    files: {
      "main.mjs": `export const value = "main"; const { b } = await import("./b.mjs"); console.log(b);`,
      "b.mjs": `import { value } from "./main.mjs"; export const b = "b of " + value;`,
    },
    stdout: ["b of main"],
    isBundleOnly: true,
  },
  "modules of a cycle await the import() of each other": {
    files: {
      "main.mjs": `
        await import("./a.mjs").then(m => console.log("got a", m.a));
        await import("./b.mjs").then(m => console.log("got b", m.b));`,
      "a.mjs": `import "./b.mjs"; console.log("run a"); await import("./b.mjs"); await import("./c.mjs"); export const a = "a";`,
      "b.mjs": `import "./a.mjs"; export const b = "b"; console.log("run b");`,
      "c.mjs": `import { b } from "./b.mjs"; console.log("run c", b);`,
    },
    stdout: ["run b", "run a"],
    waitsForItself: true,
  },
  "a CommonJS file catches the error of a cycle": {
    files: {
      "main.mjs": `
        import "./c.cjs";
        await import("./b.mjs").then(() => console.log("got b"), e => console.log("b failed", e.message));`,
      "c.cjs": `try { require("./a.mjs"); } catch (e) { console.log("run c", e.message); }`,
      "a.mjs": `import "./b.mjs"; console.log("run a"); throw new Error("from a");`,
      "b.mjs": `import "./a.mjs"; console.log("run b");`,
    },
    stdout: ["run b", "run a", "run c from a", "b failed from a"],
  },
  "a CommonJS file requires a module that imports it, and throws": {
    files: {
      "main.mjs": `import "./c.cjs"; import "./t.cjs"; console.log("run main");`,
      "c.cjs": `try { require("./t.cjs"); } catch (e) { console.log("run c", e.message); }`,
      "t.cjs": `console.log("run t"); require("./e.mjs"); throw new Error("from t");`,
      "e.mjs": `import "./t.cjs"; console.log("run e");`,
    },
    stdout: ["run t", "run e", "run c from t", "run main"],
  },
  // Node.js runs the file again too, but refuses the import in the cycle. Without a bundle, it doesn't run again yet.
  "a CommonJS file requires a module that imports it, throws, and is required again": {
    files: {
      "main.mjs": `import "./c.cjs"; import "./d.cjs"; console.log("run main");`,
      "c.cjs": `try { require("./t.cjs"); } catch (e) { console.log("run c", e.message); }`,
      "d.cjs": `try { require("./t.cjs"); } catch (e) { console.log("run d", e.message); }`,
      "t.cjs": `console.log("run t"); require("./e.mjs"); throw new Error("from t");`,
      "e.mjs": `import "./t.cjs"; console.log("run e");`,
    },
    stdout: ["run t", "run e", "run c from t", "run t", "run d from t", "run main"],
    isBundleOnly: true,
  },
  "a module that the failed cycle did not reach": {
    files: {
      "main.mjs": `
        await import("./a.mjs").catch(e => console.log("a failed", e.message));
        await import("./b.mjs").catch(e => console.log("b failed", e.message));`,
      "a.mjs": `import "./bad.mjs"; import "./b.mjs"; console.log("run a");`,
      "b.mjs": `import "./other.mjs"; import "./a.mjs"; console.log("run b");`,
      "bad.mjs": `throw new Error("bad");`,
      "other.mjs": `console.log("run other");`,
    },
    stdout: ["run other", "a failed bad", "b failed bad"],
    isBundleOnly: true,
  },
  "the entry point is in the cycle": {
    files: {
      "main.mjs": `
        import { b } from "./b.mjs";
        import("./b.mjs").then(m => console.log("got b", m.main));
        console.log("run main", b);
        await 0;
        export const main = "main";`,
      "b.mjs": `export { main } from "./main.mjs"; export const b = "b"; console.log("run b");`,
    },
    stdout: ["run b", "run main b", "got b main"],
  },
};

async function run(cmd: string[], cwd: string) {
  await using proc = Bun.spawn({ cmd, cwd, env: bunEnv, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout: inAnyOrder(stdout.trim().split("\n")), stderr, exitCode };
}

/** Which of several import()s settles first depends on how long their modules take to load. */
function inAnyOrder(lines: string[]) {
  const isRun = (line: string) => line.startsWith("run ");
  return [...lines.filter(isRun), ...lines.filter(line => !isRun(line)).sort()];
}

async function build(flags: string[], cwd: string) {
  const { stderr, exitCode } = await run([bunExe(), "build", "./main.mjs", ...flags], cwd);
  expect(exitCode, stderr).toBe(0);
}

describe.concurrent("import cycles", () => {
  for (const [name, { files, stdout, isBundleOnly, waitsForItself, todo }] of Object.entries(cases)) {
    const expected = {
      stdout: inAnyOrder(stdout),
      stderr: waitsForItself ? expect.stringContaining("Detected unsettled top-level await") : "",
      exitCode: waitsForItself ? 13 : 0,
    };
    const testCase = todo ? test.todo : test;

    (isBundleOnly ? test.skip : testCase)(name, async () => {
      using dir = tempDir("import-cycles", files);
      expect(await run([bunExe(), "main.mjs"], String(dir))).toEqual(expected);
    });

    for (const flags of [[], ["--minify"], ["--splitting"]]) {
      const isSkipped = flags.includes("--splitting") && (isBundleOnly || waitsForItself);
      (isSkipped ? test.skip : testCase)([name, ...flags, "bundled"].join(", "), async () => {
        using dir = tempDir("import-cycles", files);
        await build(["--target=bun", "--outdir=out", ...flags], String(dir));
        expect(await run([bunExe(), "out/main.js"], String(dir))).toEqual(expected);
      });
    }

    testCase(
      `${name}, --compile`,
      async () => {
        using dir = tempDir("import-cycles", files);
        const outfile = join(String(dir), isWindows ? "program.exe" : "program");
        await build(["--compile", "--outfile", outfile], String(dir));
        expect(await run([outfile], String(dir))).toEqual(expected);
      },
      60_000,
    );
  }

  test("an import() that nobody waits for reports the error of the cycle", async () => {
    using dir = tempDir("import-cycles", {
      "main.mjs": `import("./b.mjs"); import("./a.mjs").catch(() => {});`,
      "a.mjs": `import "./b.mjs"; await 0; throw new Error("from a");`,
      "b.mjs": `import "./a.mjs";`,
    });
    await build(["--target=bun", "--outdir=out"], String(dir));
    const { stderr, exitCode } = await run([bunExe(), "out/main.js"], String(dir));
    expect(stderr).toContain("from a");
    expect(exitCode).toBe(1);
  });

  test("an import statement of a module whose cycle has failed ends the program", async () => {
    using dir = tempDir("import-cycles", {
      "main.mjs": `import "./c.cjs"; import "./b.mjs"; console.log("not reached");`,
      "c.cjs": `try { require("./a.mjs"); } catch (e) { console.log("caught", e.message); }`,
      "a.mjs": `import "./b.mjs"; console.log("a"); throw new Error("from a");`,
      "b.mjs": `import "./a.mjs"; console.log("b");`,
    });
    await build(["--target=bun", "--outdir=out"], String(dir));
    for (const file of ["main.mjs", "out/main.js"]) {
      const { stdout, stderr, exitCode } = await run([bunExe(), file], String(dir));
      expect(stdout).toEqual(inAnyOrder(["b", "a", "caught from a"]));
      expect(stderr).toContain("from a");
      expect(exitCode).toBe(1);
    }
  });

  test("a cycle without a top-level await has no __esmAsync()", async () => {
    using dir = tempDir("import-cycles", {
      "main.mjs": `import("./a.mjs"); import("./c.mjs");`,
      "a.mjs": `import "./b.mjs"; console.log("run a");`,
      "b.mjs": `import "./a.mjs"; console.log("run b");`,
      "c.mjs": `import "./a.mjs"; console.log("run c");`,
    });
    await build(["--target=bun", "--outfile=out.js"], String(dir));
    const source = await Bun.file(join(String(dir), "out.js")).text();
    expect(source.match(/__esmInCycle\(.*/g)).toHaveLength(2);
    expect(source).toContain("__esm(");
    expect(source).not.toContain("__esmAsync");
  });
});
