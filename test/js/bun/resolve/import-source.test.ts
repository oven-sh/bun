// https://tc39.es/proposal-source-phase-imports/
import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";

// (func (export "add") (param i32 i32) (result i32) local.get 0 local.get 1 i32.add)
const wasm = Buffer.from("AGFzbQEAAAABBwFgAn9/AX8DAgEABwcBA2FkZAAACgkBBwAgACABags=", "base64");

const run = (main: string, ...args: string[]) => runAs(bunExe(), main, [...args, "./main.js"]);

async function runAs(argv0: string, main: string, args: string[]) {
  using dir = tempDir("import-source", {
    "main.js": main,
    "add.wasm": wasm,
    "dep.js": `export default "dep";`,
    "list.json": "[1]",
    "runs.mjs": `console.log("evaluated");`,
    "wrapper.js": `import source mod from "./add.wasm"; export { mod };`,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), ...args],
    argv0,
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

describe.concurrent("import source", () => {
  test("binds one WebAssembly.Module per file", async () => {
    const { stdout, exitCode } = await run(`
      import source mod from "./add.wasm";
      console.log(new WebAssembly.Instance(mod).exports.add(1, 2), mod === (await import.source("./add.wasm")));
      console.log(Object.getPrototypeOf(WebAssembly.Module).name);
    `);
    expect(stdout).toBe("3 true\nAbstractModuleSource\n");
    expect(exitCode).toBe(0);
  });

  test("an import of the same file is still its path", async () => {
    const { stdout, exitCode } = await run(`
      import source mod from "./add.wasm";
      import path from "./add.wasm";
      console.log(typeof mod, typeof path);
    `);
    expect(stdout).toBe("object string\n");
    expect(exitCode).toBe(0);
  });

  test("require() of a file that has no source gives what it gives without it", async () => {
    const { stdout, exitCode } = await run(`
      await import.source("./list.json").catch(() => {});
      console.log(Array.isArray(require("./list.json")));
    `);
    expect(stdout).toBe("true\n");
    expect(exitCode).toBe(0);
  });

  const phased = `import.defer("./runs.mjs").then(() => import.source("./runs.mjs")).catch(error => console.log(error.code))`;
  test.each([
    ["-e", phased, "ERR_SOURCE_PHASE_NOT_DEFINED"],
    [
      "-e, with WebAssembly",
      `import.source("./add.wasm").catch(error => console.log(error.code))`,
      "ERR_VM_MODULE_NOT_MODULE",
    ],
    ["the text of a Worker", `new worker_threads.Worker('${phased}', { eval: true })`, "ERR_SOURCE_PHASE_NOT_DEFINED"],
    [
      "a resolve hook that changes the type",
      `import { registerHooks } from "node:module";
       registerHooks({ resolve: (id, context, next) => ({ ...next(id, context), importAttributes: { type: "json" } }) });
       await import.source("./list.json").catch(error => console.log(error.code));`,
      "ERR_SOURCE_PHASE_NOT_DEFINED",
    ],
    [
      "a load hook whose module has run",
      `import { registerHooks } from "node:module";
       registerHooks({ load: () => ({ format: "wasm", source: Buffer.from("${wasm.toString("base64")}", "base64"), shortCircuit: true }) });
       await import("./dep.js");
       console.log(WebAssembly.Module.exports(await import.source("./dep.js"))[0].name);`,
      "add",
    ],
  ])("as node, the phase goes through %s", async (_, code, expected) => {
    const { stdout, exitCode } = await runAs("node", "", ["-e", code]);
    expect(stdout).toBe(expected + "\n");
    expect(exitCode).toBe(0);
  });

  test.each(["test", "test --isolate"])("a re-exported binding can be spied on and mocked in bun %s", async command => {
    const { stderr, exitCode } = await run(
      `
      import { expect, mock, spyOn, test } from "bun:test";
      import * as wrapper from "./wrapper.js";
      test("binding", async () => {
        const mod = await import.source("./add.wasm");
        expect(wrapper.mod).toBe(mod);
        const spy = spyOn(wrapper, "mod");
        expect(wrapper.mod).not.toBe(mod);
        spy.mockRestore();
        expect(wrapper.mod).toBe(mod);
        mock.module("./wrapper.js", () => ({ mod: Math }));
        expect(wrapper.mod).toBe(Math);
      });
    `,
      ...command.split(" "),
    );
    expect(stderr).toContain(" 1 pass");
    expect(exitCode).toBe(0);
  });

  test.each(["Error", "TypeError"])("the %s of a failed load has its code in either phase", async type => {
    const { stdout, exitCode } = await run(`
      Bun.plugin({ setup: build => build.onLoad({ filter: /add\\.wasm$/ }, () => { throw Object.assign(new ${type}("no"), { code: "MINE" }); }) });
      await Bun.write("first.js", 'import "./add.wasm";');
      for (const importer of ["./first.js", "./wrapper.js"]) await import(importer).catch(error => console.log(error.code));
    `);
    expect(stdout).toBe("MINE\nMINE\n");
    expect(exitCode).toBe(0);
  });

  test("a JavaScript module has no source object", async () => {
    const { stdout, exitCode } = await run(`
      await import.source("./dep.js").catch(error => console.log(error.name, error.code));
    `);
    expect(stdout).toBe("SyntaxError ERR_SOURCE_PHASE_NOT_DEFINED\n");
    expect(exitCode).toBe(0);
  });

  test("a bundle binds a WebAssembly.Module too", async () => {
    const result = await run(`
      await Bun.build({ entrypoints: ["./wrapper.js"], outdir: "out", target: "bun" });
      const { mod } = await import("./out/wrapper.js");
      console.log(new WebAssembly.Instance(mod).exports.add(1, 2));
    `);
    expect(result).toEqual({ stdout: "3\n", stderr: "", exitCode: 0 });
  });

  test("TypeScript keeps a binding that only dead code uses", () => {
    const transpiler = new Bun.Transpiler({ loader: "ts", trimUnusedImports: true });
    expect(transpiler.transformSync(`import source x from "a"; if (false) console.log(x);`)).toBe(
      `import source x from "a";\nif (false)\n  ;\n`,
    );
  });

  test.each([
    [{ loader: "js", trimUnusedImports: true }, "", `import source x from "a";\n`],
    [
      { loader: "js", trimUnusedImports: false, exports: { eliminate: ["f"] } },
      "export function f() { return x; }",
      "",
    ],
    [{ loader: "ts", exports: { eliminate: ["f"] } }, "export function f() { return x; }", ""],
  ] satisfies [Bun.TranspilerOptions, string, string][])(
    "an unused one stays or goes whole with %j",
    (options, rest, kept) => {
      const code = `import source x from "a"; import source y from "b"; y(); ${rest}`;
      expect(new Bun.Transpiler(options).transformSync(code)).toBe(`${kept}import source y from "b";\ny();\n`);
    },
  );

  test.each([
    `import source x from "a";`,
    `import source from "a";`,
    `import source from from "a";`,
    `import source source from "a";`,
    `import source, { y } from "a";`,
    `import.source("a");`,
  ])("prints %s", code => {
    expect(new Bun.Transpiler({ trimUnusedImports: false }).transformSync(code).trim()).toBe(code);
  });

  test.each([`import source * as x from "a";`, `import source { x } from "a";`, `import.source;`])(
    "rejects %s",
    code => {
      expect(() => new Bun.Transpiler().transformSync(code)).toThrow();
    },
  );
});
