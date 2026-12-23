// The crate bun-native-plugin (packages/bun-native-plugin-rs), built as `cargo build` builds it by default: with
// debug assertions, which end the process when code makes a value that its type does not have. rustc alone builds
// it, so that nothing comes from crates.io: ./native-plugin-rs/anyhow.rs and bun_macro.rs stand in for the two
// dependencies of the crate.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { rmSync } from "fs";
import { bunEnv, bunExe, isMusl, isWindows, tempDir } from "harness";
import path from "path";

const rustc = Bun.which("rustc");
const crate = path.join(import.meta.dir, "../../packages/bun-native-plugin-rs");
const fixtures = path.join(import.meta.dir, "native-plugin-rs");

async function run(cmd: string[], cwd: string) {
  await using proc = Bun.spawn({ cmd, cwd, env: bunEnv, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr: exitCode === 0 ? "" : stderr, exitCode, signalCode: proc.signalCode };
}
const printed = (stdout: string) => ({ stdout, stderr: "", exitCode: 0, signalCode: null });

describe.skipIf(!rustc)("bun-native-plugin", () => {
  const out = String(tempDir("native-plugin-rs", {}));
  afterAll(() => rmSync(out, { recursive: true, force: true }));
  const addon = path.join(out, "plugin.node");
  // Each test waits for the program that it runs, so a fixture that does not build fails its own tests.
  let roundtripBuilt: Promise<void>;
  let pluginBuilt: Promise<void>;

  beforeAll(async () => {
    const compile = async (kind: string, source: string, ...more: string[]) => {
      const flags = ["--edition", "2021", "-C", "debug-assertions=on", "-L", out, "--crate-type", kind];
      // For musl rustc links statically by default, and then it makes no dynamic library, which a NAPI module is.
      if (isMusl) flags.push("-C", "target-feature=-crt-static");
      expect(await run([rustc!, ...flags, ...more, source], out)).toEqual(printed(""));
    };
    await Promise.all([
      compile("rlib", path.join(fixtures, "anyhow.rs")),
      compile("rlib", path.join(fixtures, "bun_macro.rs")),
    ]);
    const lib = path.join(crate, "src", "lib.rs");
    await compile("rlib", lib, "--crate-name", "bun_native_plugin", "--extern", "anyhow", "--extern", "bun_macro");
    roundtripBuilt = compile("bin", path.join(fixtures, "roundtrip.rs"), "--extern", "bun_native_plugin");
    pluginBuilt = compile("cdylib", path.join(fixtures, "plugin.rs"), "--extern", "bun_native_plugin", "-o", addon);
    await Promise.allSettled([roundtripBuilt, pluginBuilt]);
    // Five runs of rustc, and two of them link. A hook has 5 seconds by default, and a CI machine that starts
    // rustc for the first time needs up to 40.
  }, 120_000);

  test.concurrent("the accessors of the loader keep every value of the byte", async () => {
    await roundtripBuilt;
    const roundtrip = path.join(out, isWindows ? "roundtrip.exe" : "roundtrip");
    expect(await run([roundtrip], out)).toEqual(printed("changed: []\n"));
  });

  // Builds main.ts, which imports `files`, with the hook `symbol` of the plugin for every one of them. It gives the
  // messages of the build, how often "foo" and "bar" are in what the build makes, and the loaders that a hook named
  // there.
  const build = async (symbol: string, files: Record<string, string>) => {
    await pluginBuilt;
    using dir = tempDir("native-plugin-rs", {
      ...files,
      "main.ts": Object.keys(files)
        .map((name, index) => `import import${index} from "./${name}";\nconsole.log(import${index});\n`)
        .join(""),
      "build.ts": `const napiModule = require(${JSON.stringify(addon)});
const result = await Bun.build({
  entrypoints: ["./main.ts"],
  // An import of a .html file has a default export for this target.
  target: "bun",
  throw: false,
  plugins: [
    {
      name: "native-plugin-rs",
      setup(build) {
        build.onBeforeParse({ filter: /\\.(?!ts$)[a-z0-9]+$/ }, { napiModule, symbol: ${JSON.stringify(symbol)} });
      },
    },
  ],
});
const made = (await Promise.all(result.outputs.map(output => output.text()))).join("\\n");
console.log(
  JSON.stringify({
    success: result.success,
    logs: result.logs.map(log => log.level + " " + log.message).sort(),
    foo: made.split("foo").length - 1,
    bar: made.split("bar").length - 1,
    named: (made.match(/[a-z0-9.]+ is (BUN_LOADER_[A-Z0-9_]+|another loader)/g) ?? []).sort(),
  }),
);
`,
    });
    const built = await run([bunExe(), "build.ts"], String(dir));
    return built.exitCode === 0 ? JSON.parse(built.stdout) : built;
  };

  // Each file has the loader of its extension. Before `jsonc` was a loader, `toml` had the number 7 and `text` had 12.
  const files = {
    "data.json": `{ "a": "foo" }`,
    "data.jsonc": `{ "a": "foo" } // one`,
    "data.toml": `a = "foo"`,
    "note.txt": `foo`,
    "page.html": `<p>foo</p>`,
    "data.yaml": `a: foo`,
    "data.json5": `{ a: "foo" }`,
    "note.md": `# foo`,
    "data.xml": `<a>foo</a>`,
  };

  test.concurrent("the example of the documentation changes every file and keeps its loader", async () => {
    expect(await build("keep_loader", files)).toEqual({ success: true, logs: [], foo: 0, bar: 9, named: [] });
  });

  test.concurrent("a match on the loader leaves the files that Bun copies alone", async () => {
    const built = await build("skip_assets", { "note.txt": `foo`, "blob.bin": `foo` });
    expect(built).toEqual({ success: true, logs: [], foo: 1, bar: 1, named: [] });
  });

  test.concurrent("the constants name the loaders that Bun gives", async () => {
    expect(await build("name_loader", files)).toEqual({
      success: true,
      logs: [],
      foo: 0,
      bar: 0,
      named: [
        "data.json is BUN_LOADER_JSON",
        "data.json5 is BUN_LOADER_JSON5",
        "data.jsonc is BUN_LOADER_JSONC",
        "data.toml is BUN_LOADER_TOML",
        "data.xml is BUN_LOADER_XML",
        "data.yaml is BUN_LOADER_YAML",
        "note.md is BUN_LOADER_MD",
        "note.txt is BUN_LOADER_TEXT",
        "page.html is BUN_LOADER_HTML",
      ],
    });
  });
});
