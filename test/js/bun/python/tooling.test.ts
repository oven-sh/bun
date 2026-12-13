import { describe, expect, test } from "bun:test";
import { bunExe, isLinux, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./helpers";

describe.skipIf(!isLinux)("bun test and Python", () => {
  const isolated = ["./first.fixture.js", "./second.fixture.js", "./third.fixture.js"];
  test.concurrent.each([
    ["./state.fixture.js", "--env-file=variables.txt"],
    ["./automock.fixture.js"],
    ["--isolate", ...isolated],
    ["--isolate=modules", ...isolated],
    ["--parallel=2", ...isolated],
  ])("%s", async (...flags) => {
    const more = { PYTHONDONTWRITEBYTECODE: "1" };
    const { stderr, exitCode } = await run([bunExe(), "test", ...flags], join(import.meta.dir, "tooling"), more);
    expect(stderr).toContain(" 0 fail\n");
    expect(exitCode).toBe(0);
  });

  // `user` imports `dep`, directly and through `mid`.
  const sources = {
    py: (dep: string) => ({
      dep: `def f(): return "real"`,
      mid: `import ${dep} as dep\ndef f(): return dep.f()`,
      user: `import ${dep} as dep, mid\nearly = dep.f()\nasync def all():\n    from ${dep} import f\n    return early, dep.f(), mid.f(), f()`,
    }),
    mjs: (dep: string, mid: string) => ({
      dep: `export const f = () => "real"`,
      mid: `import * as dep from "${dep}"; export const f = () => dep.f()`,
      user: `import * as dep from "${dep}"; import * as mid from "${mid}"; const early = dep.f();
        export const all = async () => [early, dep.f(), mid.f(), (await import("${dep}")).f()]`,
    }),
  };
  const factory = `() => ({ f: () => "mock" })`;
  const stories = [
    ["", `mock.module(DEP, ${factory}); await show()`],
    ["", `const u = await show(); mock.module(DEP, ${factory}); await show(u); mock.restore(); await show(u)`],
    ["", `mock.module(DEP, async () => (await Bun.sleep(1), { f: () => "mock" })); await show()`],
    ["", `const u = await show(); mock.module(MID, ${factory}); await show(u)`],
    ["", `const u = await show(), s = vi.spyOn(await import(DEP), "f").mockReturnValue("spy"); await show(u)`],
    [
      "",
      `const u = await show(); vi.doMock(DEP, ${factory}); await show(); vi.resetModules(); await show(u); await show()`,
    ],
    ["", `vi.doMock(DEP, ${factory}); await show(); vi.doUnmock(DEP); await show(); vi.resetModules(); await show()`],
    ["", `await show(); delete require.cache[require.resolve(USER)]; await show()`],
    [`vi.mock(DEP, ${factory})`, `await show(); await show(await vi.importActual(USER))`],
    [`vi.mock(DEP)`, `await show(); (await import(DEP)).f.mockReturnValue("set"); await show()`],
    [`vi.mock(DEP, { spy: true })`, `await show(); console.log((await import(DEP)).f.mock.calls.length)`],
    [`vi.mock(DEP, async o => { const { f } = await o(); return { f: () => "o" + f() } })`, `await show()`],
    [`vi.mock(DEP, async () => { const { f } = await import(MID); return { f: () => "m" + f() } })`, `await show()`],
    [`jest.mock(DEP, () => ({ f: () => "j" + jest.requireActual(DEP).f() }))`, `await show()`],
  ];
  async function tell(place: string, ...[dep, mid, user]: (keyof typeof sources)[]) {
    const isInstalled = place === "installed";
    const paths = {
      dep: !isInstalled ? `${place}dep.${dep}` : dep === "py" ? "site-packages/dep.py" : "node_modules/dep/index.js",
      mid: `mid.${mid}`,
      user: `user.${user}`,
    };
    const DEP = !isInstalled ? `./${paths.dep}` : dep === "py" ? "python:dep" : "dep";
    const texts = { py: sources.py(place === "pkg/" ? "pkg.dep" : "dep"), mjs: sources.mjs(DEP, `./${paths.mid}`) };
    const files = { "pkg/__init__.py": "" };
    for (const [name, language] of Object.entries({ dep, mid, user })) {
      const log = `\n${language === "py" ? "import js; js." : ""}console.log("${name}")`;
      files[paths[name]] = texts[language][name] + (isInstalled ? "" : log);
    }
    stories.forEach(([top, body], i) => {
      files[`${i + 10}.test.js`] = `import { jest, mock, test, vi } from "bun:test"; ${top};
        const show = async u => (console.log(${i}, ...(await (u ??= await import(USER)).all()), (await import(DEP)).f()), u);
        test("t", async () => { ${body} });`.replace(/DEP|MID|USER/g, name =>
        JSON.stringify(name === "DEP" ? DEP : `./${paths[name.toLowerCase()]}`),
      );
    });
    using dir = tempDir("python", files);
    const more = { PYTHONPATH: join(String(dir), "site-packages") };
    const { stdout, exitCode } = await run([bunExe(), "test", "--isolate", "--timeout=0"], String(dir), more);
    return { stdout, exitCode };
  }
  describe.each(["", "pkg/", "installed"])("mocks of a module %p", place => {
    let reference: ReturnType<typeof tell>;
    test.concurrent.each([1, 2, 3, 4, 5, 6, 7].map(n => [4, 2, 1].map(bit => (n & bit ? "py" : "mjs") as "py")))(
      "%s, %s and %s behave like JavaScript",
      async (...languages) => {
        expect(await tell(place, ...languages)).toEqual(await (reference ??= tell(place, "mjs", "mjs", "mjs")));
        expect((await reference).exitCode).toBe(0);
      },
    );
  });
});
