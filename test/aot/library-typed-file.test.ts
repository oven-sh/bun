import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { appendFileSync, cpSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "./with-compiler";

const tsconfig = JSON.stringify({
  compilerOptions: {
    strict: true,
    module: "esnext",
    moduleResolution: "bundler",
    target: "esnext",
    types: [],
    lib: ["esnext", "dom"],
    skipLibCheck: true,
  },
});

const library = {
  "library/tsconfig.json": tsconfig,
  "library/package.json": JSON.stringify({ name: "shapes", version: "1.2.3" }),
  "library/src/index.ts": `import { area } from "./area";
export interface Shape {
  kind: "circle" | "square";
  size: number;
}
export function total(shapes: Shape[]): number {
  let sum = 0;
  for (const shape of shapes) sum += area(shape);
  return sum;
}
`,
  "library/src/area.ts": `import type { Shape } from "./index";
export function area(shape: Shape): number {
  return shape.kind === "circle" ? 3 * shape.size ** 2 : shape.size ** 2;
}
`,
  "library/src/version.ts": `export const version: string = "1.2.3";\n`,
  "app/tsconfig.json": tsconfig,
  "app/package.json": JSON.stringify({ name: "app", dependencies: { shapes: "1.2.3" } }),
  "app/app.ts": `import { total } from "shapes";
import { version } from "shapes/version";
console.log(total([{ kind: "square", size: 2 }, { kind: "circle", size: 1 }]), version);
`,
};

const env = { ...bunEnv, NO_COLOR: "1" };

async function spawned(cmd: string[], cwd: string, env: Record<string, string | undefined>) {
  await using proc = Bun.spawn({ cmd, cwd, env, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode, signal: proc.signalCode };
}
// app.ts, index.aot.ts and version.aot.ts are compiled with their types, and the build has nothing to say about them.
const USED = { said: [], typedFiles: 3, exitCode: 0, signal: null, stdout: "7 1.2.3\n" };

async function install(root: string, ...flags: string[]) {
  const built = await spawned(
    [bunExe(), "build", "--library", "src/index.ts", "src/version.ts", ...flags],
    join(root, "library"),
    env,
  );
  expect({ stderr: built.stderr, exitCode: built.exitCode }).toEqual({ stderr: "", exitCode: 0 });
  cpSync(join(root, "library/dist"), join(root, "app/node_modules/shapes"), { recursive: true });
}

async function compile(root: string) {
  const app = join(root, "app");
  const build = await spawned([bunExe(), "compile", "./app.ts", "--explain=statistics"], app, env);
  const said = (build.stdout + build.stderr).split(/\r?\n/).filter(line => /^(note|warn|error): /.test(line));
  const ran = build.exitCode === 0 ? await spawned([join(app, isWindows ? "app.exe" : "app")], app, env) : undefined;
  const typedFiles = Number(/^SourceFilesChecked (\d+)$/m.exec(build.stderr)?.[1]);
  return { said, typedFiles, exitCode: build.exitCode, signal: build.signal, stdout: ran?.stdout };
}

describe.concurrent("a program compiled against a package that bun build --library wrote", () => {
  test("compiles the .aot.ts file of every entry point, without any setup", async () => {
    using dir = tempDir("aot-library-typed-file", library);
    await install(String(dir));
    expect(await compile(String(dir))).toEqual(USED);
    expect(await spawned([bunExe(), "app.ts"], join(String(dir), "app"), env)).toMatchObject({
      stdout: "7 1.2.3\n",
      exitCode: 0,
    });
  });

  test.each([
    [
      "a member that is named like the variable it is cast from",
      "const size: unknown = shape.size;\n  shape = { kind: shape.kind, size: size as number };\n  return shape",
    ],
    [
      "a cast of an optional chain in parentheses",
      "const other: { shape?: { size: unknown } } = { shape };\n  shape = { kind: shape.kind, size: (other.shape?.size as number) ?? 1 };\n  return shape",
    ],
    [
      "a cast of an optional chain that another chain starts from",
      'const other: { shape?: { size: unknown } } = { shape };\n  if ((other.shape?.size as number | undefined)?.toFixed() === "") return 0;\n  return shape',
    ],
  ])("%s is written into an .aot.ts file that compiles", async (_, replacement) => {
    using dir = tempDir("aot-library-typed-file-printed-otherwise", {
      ...library,
      "library/src/area.ts": library["library/src/area.ts"].replace("return shape", replacement),
    });
    await install(String(dir));
    expect(await compile(String(dir))).toEqual(USED);
  });

  test.each([
    ["an", []],
    ["a minified", ["--minify-whitespace", "--emit-dce-annotations"]],
  ])("a cast of a pure call is written into %s .aot.ts file that compiles", async (_, flags) => {
    using dir = tempDir("aot-library-typed-file-pure-call", {
      ...library,
      "library/src/version.ts": `/* @__NO_SIDE_EFFECTS__ */
function find(text: string): string | undefined {
  return text;
}
export const version: string = find("1.2")!.trim() + (find(".3") as string).trim();
`,
    });
    await install(String(dir), ...flags);
    expect(await compile(String(dir))).toEqual(USED);
  });

  test("a namespace that holds nothing but types is written into an .aot.ts file that compiles", async () => {
    using dir = tempDir("aot-library-typed-file-namespace-of-types", {
      ...library,
      "library/src/area.ts": `import type { Shape } from "./index";
export namespace Sizes {
  export type Size = number;
  export namespace Named {
    export interface Pair {
      name: string;
      size: Size;
    }
  }
}
export function area(shape: Shape): Sizes.Size {
  const pair: Sizes.Named.Pair = { name: shape.kind, size: shape.size };
  return pair.name === "circle" ? 3 * pair.size ** 2 : pair.size ** 2;
}
`,
    });
    await install(String(dir));
    expect(await compile(String(dir))).toEqual(USED);
  });

  test("does not read index.js, so a change to it reaches plain Bun alone", async () => {
    using dir = tempDir("aot-library-typed-file-patched", library);
    await install(String(dir));
    const path = join(String(dir), "app/node_modules/shapes/index.js");
    writeFileSync(path, readFileSync(path, "utf8").replace("3 * shape.size", "4 * shape.size"));
    expect(await compile(String(dir))).toEqual(USED);
    expect(await spawned([bunExe(), "app.ts"], join(String(dir), "app"), env)).toMatchObject({
      stdout: "8 1.2.3\n",
      exitCode: 0,
    });
  });
});

// What `bun build --library` says of a package's .aot.ts file, and what `bun check --aot --all` says of it in a program that
// installs the package. That check says nothing of a package whose `lib` is not the program's, so a package that states one
// is compared with a program that states the same.
describe.concurrent("the build of a package and a program that installs it judge the .aot.ts file alike", () => {
  const readUser = `export const user: { id: number } = await new Response('{ "id": 1 }').json();\n`;
  // What `bun init` writes, without the types that it installs.
  const ofBunInit = {
    lib: ["ESNext"],
    target: "ESNext",
    module: "Preserve",
    moduleDetection: "force",
    moduleResolution: "bundler",
    strict: true,
    skipLibCheck: true,
  };
  // A folder without a tsconfig.json, and one after `bun init`.
  const withoutLib = { app: undefined, configured: ofBunInit };
  const withDom = { configured: { ...ofBunInit, lib: ["ESNext", "DOM"] } };
  type Row = {
    types: string[];
    lib?: string[];
    source: string;
    verdict: "kept" | `TS${number}`;
    apps: Record<string, object | undefined>;
  };

  test.each<[string, Row]>([
    [
      "a timer of Node.js",
      {
        types: ["node"],
        source: `const timer = setTimeout(() => {}, 1000);\ntimer.unref();\nexport const started: boolean = true;\n`,
        verdict: "kept",
        apps: withoutLib,
      },
    ],
    [
      "a timer that is a number, as in the DOM",
      {
        types: [],
        source: `export const id: number = setTimeout(() => {}, 1000);\n`,
        verdict: "TS2322",
        apps: withoutLib,
      },
    ],
    ["what the DOM types as any, without a lib", { types: [], source: readUser, verdict: "TS2322", apps: withoutLib }],
    [
      "what the DOM types as any, under a lib with the DOM",
      { types: [], lib: ["esnext", "dom"], source: readUser, verdict: "kept", apps: withDom },
    ],
  ])("%s", async (_, { types, lib, source, verdict, apps }) => {
    const program = `import * as judged from "judged";\nconsole.log(judged);\n`;
    using dir = tempDir("aot-library-typed-file-alike", {
      "library/tsconfig.json": JSON.stringify({
        compilerOptions: { strict: true, module: "esnext", moduleResolution: "bundler", target: "esnext", types, lib },
      }),
      "library/package.json": JSON.stringify({ name: "judged", version: "1.0.0" }),
      "library/node_modules/@types/node/package.json": JSON.stringify({ name: "@types/node", version: "1.0.0" }),
      "library/node_modules/@types/node/index.d.ts": `declare namespace NodeJS {
  interface Timeout {
    unref(): this;
  }
}
declare function setTimeout(callback: () => void, delay?: number): NodeJS.Timeout;
`,
      "library/src/index.ts": source,
      ...Object.fromEntries(Object.keys(apps).map(app => [`${app}/app.ts`, program])),
      ...Object.fromEntries(
        Object.entries(apps)
          .filter(([, compilerOptions]) => compilerOptions !== undefined)
          .map(([app, compilerOptions]) => [`${app}/tsconfig.json`, JSON.stringify({ compilerOptions })]),
      ),
    });
    const root = String(dir);
    const dist = join(root, "library/dist");
    const built = await spawned([bunExe(), "build", "--library", "src/index.ts"], join(root, "library"), env);
    const leftOut = /: they have type errors.*?: (TS\d+): /.exec(built.stderr);
    expect({
      verdict: leftOut?.[1] ?? built.stderr,
      written: existsSync(join(dist, "index.aot.ts")),
      exitCode: built.exitCode,
    }).toEqual({ verdict: verdict === "kept" ? "" : verdict, written: verdict === "kept", exitCode: 0 });
    if (verdict !== "kept") {
      // The file that the build leaves out, as it writes one of a module that imports nothing.
      const manifest = JSON.parse(readFileSync(join(dist, "package.json"), "utf8"));
      manifest.exports["."] = { aot: "./index.aot.ts", ...manifest.exports["."] };
      manifest.compilerOptions = { strict: true, lib };
      writeFileSync(join(dist, "package.json"), JSON.stringify(manifest));
      writeFileSync(join(dist, "index.aot.ts"), source);
    }
    for (const app of Object.keys(apps)) {
      cpSync(dist, join(root, app, "node_modules/judged"), { recursive: true });
      const check = async () => {
        const checked = await spawned([bunExe(), "check", "--aot", "--all", "./app.ts"], join(root, app), env);
        const reported = /\bindex\.aot\.ts\(\d+,\d+\): error (TS\d+)/.exec(checked.stdout);
        return { app, verdict: reported?.[1] ?? "kept", exitCode: checked.exitCode };
      };
      expect(await check()).toEqual({ app, verdict, exitCode: verdict === "kept" ? 0 : 1 });
      if (verdict !== "kept") continue;
      // The check has read the file: it reports an error that is added to it.
      appendFileSync(join(root, app, "node_modules/judged/index.aot.ts"), `const added: string = 1;\n`);
      expect(await check()).toEqual({ app, verdict: "TS2322", exitCode: 1 });
    }
  });
});
