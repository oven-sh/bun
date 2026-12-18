import { describe, expect, test } from "bun:test";
import { existsSync } from "fs";
import { bunEnv, bunExe, tempDir } from "harness";
import { join } from "path";

const ignoresCase = existsSync(join(import.meta.dir, "RESOLVE.TEST.TS"));

describe.concurrent.skipIf(ignoresCase)("names that differ only in case", () => {
  const value = (text: string) => `export default ${JSON.stringify(text)};\n`;
  const names = ["a.js", "A.js", "b/index.js", "B/index.js", "c.js", "C.js", "d.ts", "d.TS"];
  const imports = {
    "./a.js": "a.js",
    "./A.js": "A.js",
    "./b": "b/index.js",
    "./B": "B/index.js",
    "./c": "c.js",
    "./C": "C.js",
  };

  async function run(dir: string, ...args: string[]) {
    await using proc = Bun.spawn({
      cmd: [bunExe(), ...args],
      env: bunEnv,
      cwd: dir,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { stdout, stderr, exitCode };
  }

  describe.each(["first", "last"])("with the lowercase name made %s", order => {
    const files = {
      ...Object.fromEntries((order === "first" ? names : names.toReversed()).map(name => [name, value(name)])),
      "entry.js": `
        ${Object.keys(imports)
          .map((specifier, i) => `import v${i} from ${JSON.stringify(specifier)};`)
          .join("\n")}
        console.log([v0, v1, v2, v3, v4, v5].join(" "));
      `,
    };
    const result = { stdout: Object.values(imports).join(" ") + "\n", stderr: "", exitCode: 0 };

    test("bun run", async () => {
      using dir = tempDir("names-case-run", files);
      expect(await run(String(dir), "entry.js")).toEqual(result);
    });

    test("bun build", async () => {
      using dir = tempDir("names-case-build", files);
      expect(await run(String(dir), "build", "entry.js", "--outdir=out")).toMatchObject({ stderr: "", exitCode: 0 });
      expect(await run(String(dir), "out/entry.js")).toEqual(result);
    });

    test("Bun.resolveSync", () => {
      using dir = tempDir("names-case-resolve", files);
      expect(names.map(name => Bun.resolveSync("./" + name, String(dir)))).toEqual(
        names.map(name => join(String(dir), name)),
      );
    });
  });

  test("a file made after its folder was read", async () => {
    using dir = tempDir("names-case-later", {
      "a.js": value("a.js"),
      "B.js": value("B.js"),
      "entry.js": `
        import { writeFileSync } from "fs";
        const values = [(await import("./a.js")).default, (await import("./B.js")).default];
        for (const name of ["A.js", "b.js"]) {
          writeFileSync(import.meta.dir + "/" + name, "export default " + JSON.stringify(name));
          values.push((await import("./" + name)).default);
        }
        values.push(Bun.resolveSync("./a.js", import.meta.dir).slice(import.meta.dir.length + 1));
        console.log(values.join(" "));
      `,
    });
    expect(await run(String(dir), "entry.js")).toEqual({
      stdout: "a.js B.js A.js b.js a.js\n",
      stderr: "",
      exitCode: 0,
    });
  });

  test("a name that no file has finds the file with another spelling", () => {
    using dir = tempDir("names-case-other", { "other.js": value("other.js"), "entry.js": "" });
    expect(Bun.resolveSync("./Other.js", String(dir))).toBe(join(String(dir), "other.js"));
  });
});
