import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./harness/run";
import { test } from "./supported";

const file = "program.mjs";
const text = `import { accessSync, lstatSync, openSync, readFileSync, readdirSync, realpathSync, statSync } from "node:fs";

const missing = "missing/file";
let log = [];
const seen = e =>
  e instanceof Error
    ? [e.name, e.code, e.errno, e.syscall, e.path, e.message, /\\n\\s+at /.test(e.stack)].join(" ")
    : \`\${typeof e} \${String(e)}\`;
const resource = name => ({ [Symbol.dispose]: () => void log.push(name) });
const refusing = { [Symbol.dispose]() { throw new Error("not disposed"); } };

const readers = { statSync, lstatSync, readdirSync, realpathSync, openSync, readFileSync, accessSync };
for (const [name, read] of Object.entries(readers)) {
  const inFinally = () => { try { return read(missing); } finally { log.push("finally"); } };
  const twice = () => { try { return inFinally(); } finally { log.push("outer"); } };
  const using = () => { using _ = resource("disposed"); return read(missing); };
  const usingRefused = () => { using _ = refusing; return read(missing); };
  const ignored = f => { try { return f(), "done"; } catch { return "ignored"; } };
  const caught = f => { try { return f(), "done"; } catch (e) { return seen(e); } };
  const codeOf = f => { try { return f(), "done"; } catch (e) { return e.code; } };
  const suppressed = f => { try { f(); } catch (e) { return [seen(e.error), seen(e.suppressed)].join(" / "); } };
  const ignoredInside = () => { try { try { return read(missing); } finally { log.push("inside"); } } catch { return "ignored"; } };
  const caughtInside = () => { try { try { return read(missing); } finally { log.push("inside"); } } catch (e) { return seen(e); } };
  const thrownAgain = () => { try { try { return read(missing); } catch (e) { throw e; } } catch { return "dropped"; } };
  const seenBetween = () => { try { try { return read(missing); } catch (e) { log.push(seen(e)); throw e; } } catch { return "dropped"; } };
  const usingInside = () => { try { using _ = resource("inner"); return read(missing); } catch { return "dropped"; } };
  const usingSeen = () => { try { using _ = refusing; return read(missing); } catch (e) { return seen(e.suppressed); } };
  const again = () => { try { return inFinally(); } catch (e) { if (e.code !== "EACCES") throw e; return "refused"; } };
  const wrapped = () => { try { return using(); } catch (cause) { throw new Error("wrapped", { cause }); } };
  const returning = () => { try { return read(missing); } finally { return "from finally"; } };
  const each = () => [1, 2].map(() => inFinally());
  const overEntries = () => { for (const _ of new Map([[1, 2]])) inFinally(); };
  for (const f of [inFinally, twice, using, again, each, overEntries]) console.log(name, f.name, ignored(f), codeOf(f), caught(f));
  console.log(name, ignored(usingRefused), suppressed(usingRefused));
  console.log(name, ignoredInside(), caughtInside(), returning(), thrownAgain(), seenBetween(), usingInside(), usingSeen());
  try { wrapped(); } catch (e) { console.log(name, e.message, seen(e.cause)); }

  function* generator() { try { yield read(missing); } finally { yield "in between"; } }
  const steps = generator();
  console.log(name, ignored(() => log.push(steps.next().value)), caught(() => steps.next()));

  const rejects = async () => read(missing);
  const rejectsBehindFinally = async () => { try { return read(missing); } finally { log.push("async"); } };
  const rejectsBehindAwait = async () => { try { return read(missing); } finally { await 0; } };
  const started = [];
  for (const f of [rejects, rejectsBehindFinally, rejectsBehindAwait]) {
    console.log(name, ignored(() => started.push(f())));
    console.log(name, await started.at(-1).catch(seen));
    try { await f(); } catch { log.push("awaited"); }
    try { await f(); } catch (e) { console.log(name, seen(e)); }
  }
  for await (const result of [rejectsBehindFinally().then(null, seen)]) console.log(name, result);
}
console.log(log.length, log.join());
`;

// A failed call of node:fs makes no error where no code could look at it.
test("the error of a failed call of node:fs is as in plain Bun wherever it can be seen", async () => {
  using dir = tempDir("aot-errors-of-node-fs-that-can-be-seen", { [file]: text });
  const directory = String(dir);
  const env = { ...bunEnv, NO_COLOR: "1" };
  for (const testing of [[], ["--aot-testing=CheckProofsAtRunTime"], ["--aot-testing=CheckEffectsAtRunTime"]]) {
    const built = await run(
      [bunExe(), "build", "--compile", "--aot", ...testing, "--format=esm", file, "--outfile", "program"],
      directory,
      env,
    );
    expect(built).toMatchObject({ exitCode: 0 });
    const [plain, compiled] = await Promise.all([
      run([bunExe(), file], directory, env),
      run([join(directory, isWindows ? "program.exe" : "program")], directory, env),
    ]);
    expect(plain).toMatchObject({ exitCode: 0 });
    expect(compiled).toEqual({ stdout: plain.stdout, stderr: plain.stderr, exitCode: 0 });
  }
});
