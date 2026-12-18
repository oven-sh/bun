import { describe, expect, test } from "bun:test";
import { realpathSync } from "fs";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "path";
import { pathToFileURL } from "url";

const files = {
  "module.mjs": `
    let count = 0;
    export const increment = () => ++count;
    export const url = import.meta.url;
  `,
  "a b/ä日.mjs": `export const { url, dirname } = import.meta;`,
  "data.json": `{ "name": "data" }`,
};

async function run(main: string, { compile = false, ...more }: { compile?: boolean; [path: string]: unknown } = {}) {
  using dir = tempDir("file-url-with-a-query", { ...files, ...(more as Record<string, string>), "main.mjs": main });
  const cwd = realpathSync(String(dir));
  let cmd = [bunExe(), "main.mjs"];
  if (compile) {
    const outfile = join(cwd, isWindows ? "main.exe" : "main");
    const build = [bunExe(), "build", "--compile", "main.mjs", "--outfile", outfile];
    await using proc = Bun.spawn({ cmd: build, cwd, env: bunEnv, stdout: "ignore", stderr: "pipe" });
    const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
    expect({ stderr, exitCode }).toEqual({ stderr: expect.any(String), exitCode: 0 });
    cmd = [outfile];
  }
  const env = { ...bunEnv, ROOT: pathToFileURL(cwd).href, FOLDER: cwd };
  await using proc = Bun.spawn({ cmd, cwd, env, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");
  expect(exitCode).toBe(0);
  const root = pathToFileURL(cwd).href;
  return JSON.parse(stdout.replaceAll(root, "<root>"));
}

describe.concurrent("import of a file URL with a query", () => {
  test.each([false, true])("each query makes a module of its own (executable: %p)", async compile => {
    const main = `
      const { ROOT } = process.env;
      const [first, second, again] = await Promise.all(
        ["?1", "?2", "?1"].map(query => import(ROOT + "/module.mjs" + query)),
      );
      first.increment();
      console.log(JSON.stringify([first === again, first === second, again.increment(), second.increment(), first.url, second.url]));
    `;
    const expected = [true, false, 2, 1, "<root>/module.mjs?1", "<root>/module.mjs?2"];
    expect(await run(main, { compile })).toEqual(expected);
  });

  test("a file that has changed is loaded again", async () => {
    const main = `
      import { writeFileSync } from "fs";
      const values = [];
      for (const [time, text] of ["one", "two, and longer"].entries()) {
        writeFileSync(process.env.FOLDER + "/config.mjs", "export default " + JSON.stringify(text));
        values.push((await import(process.env.ROOT + "/config.mjs?t=" + time)).default);
      }
      console.log(JSON.stringify(values));
    `;
    expect(await run(main)).toEqual(["one", "two, and longer"]);
  });

  test("the URL and the path of a file name the same module", async () => {
    const main = `
      const { ROOT, FOLDER } = process.env;
      const load = query => Promise.all([import(ROOT + "/module.mjs" + query), import(FOLDER + "/module.mjs" + query)]);
      const same = (await Promise.all(["", "?1"].map(load))).map(([byURL, byPath]) => byURL === byPath);
      console.log(JSON.stringify(same));
    `;
    expect(await run(main)).toEqual([true, true]);
  });

  test("a URL object, escapes in the path and in the query, and a fragment", async () => {
    const main = `
      import { pathToFileURL } from "url";
      const { ROOT, FOLDER } = process.env;
      const url = pathToFileURL(FOLDER + "/a b/ä日.mjs");
      url.searchParams.set("name", "x y&z");
      const module = await import(url);
      const inFragment = await import(ROOT + "/module.mjs#a?b");
      const emptyQuery = await import(ROOT + "/module.mjs?");
      console.log(JSON.stringify([
        module.url, module.dirname === FOLDER + (process.platform === "win32" ? "\\\\" : "/") + "a b",
        inFragment.url, emptyQuery === (await import("./module.mjs")),
      ]));
    `;
    expect(await run(main)).toEqual([
      "<root>/a%20b/%C3%A4%E6%97%A5.mjs?name=x+y%26z",
      true,
      "<root>/module.mjs#a?b",
      true,
    ]);
  });

  test("JSON", async () => {
    const main = `
      const load = query => import(process.env.ROOT + "/data.json" + query, { with: { type: "json" } });
      const [first, second, again] = [await load("?1"), await load("?2"), await load("?1")];
      console.log(JSON.stringify([first === second, first === again, first.default]));
    `;
    expect(await run(main)).toEqual([false, true, { name: "data" }]);
  });

  test("an import statement, and the file that it loads", async () => {
    using dir = tempDir("file-url-with-a-query-static", {
      ...files,
      "imports.mjs": `import { url } from "./module.mjs"; export { url }; export const own = import.meta.url;`,
    });
    const root = pathToFileURL(realpathSync(String(dir))).href;
    const main = `
      import * as first from "${root}/imports.mjs?1";
      import * as second from "${root}/imports.mjs?2";
      console.log(JSON.stringify([first.own, second.own, first.url === second.url]));
    `;
    const found = await run(main);
    expect(found).toEqual([`${root}/imports.mjs?1`, `${root}/imports.mjs?2`, true]);
  });

  test("an onLoad plugin gets the same path as for the path with the query", async () => {
    const main = `
      const { ROOT, FOLDER } = process.env;
      const paths = [];
      Bun.plugin({
        setup(build) {
          build.onLoad({ filter: /plugged/ }, ({ path }) => {
            paths.push(path.slice(FOLDER.length + 1));
            return { contents: "export default " + paths.length, loader: "js" };
          });
        },
      });
      const values = [(await import(FOLDER + "/plugged.mjs?1")).default, (await import(ROOT + "/plugged.mjs?2")).default];
      console.log(JSON.stringify([values, paths]));
    `;
    const [values, paths] = await run(main, { "plugged.mjs": "" });
    expect(values).toEqual([1, 2]);
    expect(paths[1]).toBe(paths[0].replace("1", "2"));
  });

  test("mock.module() with the same URL", async () => {
    using dir = tempDir("file-url-with-a-query-mock", {
      ...files,
      "mock.test.mjs": `
        import { expect, mock, test } from "bun:test";
        import { pathToFileURL } from "url";
        const url = pathToFileURL(import.meta.dirname + "/module.mjs").href;
        test.each(["", "?1", "?2#x"])("mocks %j", async query => {
          mock.module(url + query, () => ({ url: "mock" + query }));
          expect((await import(url + query)).url).toBe("mock" + query);
          expect((await import("./module.mjs" + query)).url).toBe("mock" + query);
        });
      `,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "test", "mock.test.mjs"],
      cwd: String(dir),
      env: bunEnv,
      stdout: "ignore",
      stderr: "pipe",
    });
    const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
    expect(stderr).toContain(" 3 pass");
    expect(exitCode).toBe(0);
  });
});
