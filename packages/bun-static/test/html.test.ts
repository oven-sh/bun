import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";
import { hasTier } from "./tier";

async function run(cwd: string, ...cmd: string[]) {
  await using proc = Bun.spawn({ cmd: isASAN ? ["setarch", "-R", ...cmd] : cmd, cwd, stderr: "pipe", env: bunEnv });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}
const CLI = join(import.meta.dir, "../cli.ts");

const FILES = {
  "index.html": `<link rel="stylesheet" href="./style.css"><script type="module" src="./client.js"></script>`,
  "style.css": `p { margin: 0 }`,
  "client.js": `
    import { shared } from "./shared.js";
    import notes from "./notes.txt" with { type: "file" };
    new Worker(new URL("./shared.js", import.meta.url));
    console.log(shared, notes, process.env.NODE_ENV, process.env.BUN_ENV, import.meta.env);`,
  "shared.js": `export const shared = typeof window;`,
  "notes.txt": `Notes`,
  "other/index.html": `<p>Of the same name</p>`,
  "other/é.html": `<p>é</p>`,
  "typed.page": `<p>Typed</p>`,
  "visit.js": `
    export async function visit(page) {
      using server = Bun.serve({ port: 0, routes: { "/a/*": page }, fetch: () => new Response("no route") });
      // In a worker, that is relative to a directory of the build.
      console.log(JSON.stringify(page, (key, value) => (key !== "input" || Bun.isMainThread) && value));
      for (const path of ["a/b/c", ...page.files.map(({ path }) => path.split("/").pop())]) {
        const response = await fetch(server.url + path, { proxy: false });
        console.log(path, ["content-type", "etag"].map(name => response.headers.get(name)), await response.text());
      }
    }`,
  "server.js": `import page from "./index.html"; import { visit } from "./visit.js"; await visit(page);`,
};
const SEVERAL = `
  import page from "./index.html";
  import other from "./other/index.html";
  import typed from "./typed.page" with { type: "html" };
  import text from "./index.html" with { type: "text" };
  import file from "./other/index.html" with { type: "file" };
  import { shared } from "./shared.js";
  import { visit } from "./visit.js";
  console.log(shared, text, await Bun.file(file).text());
  for (const it of [page, other, typed, (await import("./other/é.html")).default]) await visit(it);`;
const COMPUTED = `
  import { visit } from "./visit.js";
  await visit((await import("./" + (process.argv[2] ?? "index") + ".html")).default);
  if (process.argv[3]) await import(process.argv[3]);`;
const SHARED = `import "./server.js"; if (Bun.isMainThread) new Worker(import.meta.url);`;

describe.concurrent.skipIf(!hasTier)("imported HTML files", () => {
  test.each([
    ["one", `import "./server.js";`, []],
    ["one, in an open program", `import "./server.js";`, ["--without=parts"]],
    ["several, with the bundler", SEVERAL, ["--without=inference,linker"]],
    ["several, with the linker", SEVERAL, ["--without=inference,bundler"]],
    ["one of a computed name", COMPUTED, ["--without=inference"]],
    ["one of a worker", `new Worker(new URL("./server.js", import.meta.url));`, ["--without=inference"]],
    ["one that a worker has too", SHARED, ["--without=inference"]],
  ])("%s: routes as in AOT", async (name, main, flags) => {
    using directory = tempDir("bun-static-html", { ...FILES, "main.js": main });
    const cwd = `${directory}`;
    const built = await run(cwd, bunExe(), CLI, "main.js", "-o", "static", ...flags);
    expect(built).toMatchObject({ stderr: "", exitCode: 0 });
    // That of the browser is not the program's.
    expect(built.stdout.includes("worker")).toBe(name.includes("worker"));
    expect(await run(cwd, bunExe(), "compile", "main.js", "--outfile", "aot")).toMatchObject({ exitCode: 0 });
    const expected = await run("/", `${cwd}/aot`);
    expect(expected).toMatchObject({ stdout: expect.stringContaining('"production"'), exitCode: 0 });
    expect(await run("/", `${cwd}/static`)).toEqual(expected);
  });

  test("a script for the browser is not compiled", async () => {
    using directory = tempDir("bun-static-html", FILES);
    const large = Array.from({ length: 5000 }, (_, n) => `globalThis.f${n} = (a) => a.x${n} + "${n}";\n`).join("");
    const sizes = [];
    for (const script of ["", large]) {
      await Bun.write(`${directory}/client.js`, script);
      const built = await run(`${directory}`, bunExe(), CLI, "server.js", "-o", "static", "--without=inference");
      expect(built).toMatchObject({ stderr: "", exitCode: 0 });
      sizes.push(Bun.file(`${directory}/static`).size);
    }
    expect(sizes[1] - sizes[0]).toBeLessThan(2 * large.length);
  });

  test("a script that is missing fails the build", async () => {
    using directory = tempDir("bun-static-html", { ...FILES, "client.js": `import "./missing.js";` });
    const built = await run(`${directory}`, bunExe(), CLI, "server.js", "-o", "static");
    expect(built).toMatchObject({ stderr: expect.stringContaining("./missing.js"), exitCode: 1 });
  });
});
