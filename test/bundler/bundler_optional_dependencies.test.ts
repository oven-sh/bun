import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "path";
import { unsupported } from "../aot/harness/commands";

// https://github.com/oven-sh/bun/issues/4803
const optionalPeer = (name: string) => ({
  peerDependencies: { [name]: "*" },
  peerDependenciesMeta: { [name]: { optional: true } },
});

/** The files of a program that loads `lib`, a package with `fields` in its package.json. */
const program = (fields: object, lib: string, main = `import "lib";`) => ({
  "package.json": JSON.stringify({ name: "app" }),
  "main.mjs": main,
  "node_modules/lib/package.json": JSON.stringify({ name: "lib", version: "1.0.0", main: "lib.js", ...fields }),
  "node_modules/lib/lib.js": lib,
});

const inCallback = (name: string) => `
  function optionalRequire(load) { try { return load(); } catch (e) { return e.code + " " + e.message.split("\\n")[0]; } }
  console.log(optionalRequire(() => require("${name}")));`;

const programs: Record<string, { files: Record<string, string>; stdout: string }> = {
  "an optional peer dependency": {
    files: program(optionalPeer("absent"), inCallback("absent")),
    stdout: "MODULE_NOT_FOUND Cannot find module 'absent'",
  },
  "a file of an optional peer dependency with a scope": {
    files: program(optionalPeer("@scope/absent"), inCallback("@scope/absent/some/file")),
    stdout: "MODULE_NOT_FOUND Cannot find module '@scope/absent/some/file'",
  },
  "a package in optionalDependencies": {
    files: program({ optionalDependencies: { absent: "1" } }, inCallback("absent")),
    stdout: "MODULE_NOT_FOUND Cannot find module 'absent'",
  },
  "import()": {
    files: program(
      optionalPeer("absent"),
      `const load = () => import("absent"); load().catch(e => console.log(e.code));`,
    ),
    stdout: "ERR_MODULE_NOT_FOUND",
  },
  "require.resolve()": {
    files: program(
      optionalPeer("absent"),
      `const find = () => require.resolve("absent"); try { find(); } catch (e) { console.log(e.code); }`,
    ),
    stdout: "MODULE_NOT_FOUND",
  },
  "an optional peer dependency that is installed": {
    files: {
      ...program(optionalPeer("present"), inCallback("present")),
      "node_modules/present/index.js": `module.exports = "present";`,
    },
    stdout: "present",
  },
  "a program that checks the code of the error": {
    files: {
      "main.mjs": `import "./main.cjs";`,
      "main.cjs": `
        try { require("absent"); } catch (e) { if (e.code !== "MODULE_NOT_FOUND") throw e; }
        console.log("goes on");`,
    },
    stdout: "goes on",
  },
};

async function run(cmd: string[], cwd: string) {
  await using proc = Bun.spawn({ cmd, cwd, env: bunEnv, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout: stdout.trim(), stderr, exitCode };
}

describe.concurrent("a package that isn't installed", () => {
  for (const [name, { files, stdout }] of Object.entries(programs)) {
    const expected = { stdout, stderr: "", exitCode: 0 };

    for (const flags of [["--target=bun"], ["--target=node"], ["--target=bun", "--minify"]]) {
      test([name, ...flags].join(", "), async () => {
        using dir = tempDir("optional-dependencies", files);
        const build = await run([bunExe(), "build", "./main.mjs", "--outdir=out", ...flags], String(dir));
        expect(build.exitCode, build.stderr).toBe(0);
        expect(await run([bunExe(), "out/main.js"], String(dir))).toEqual(expected);
      });
    }
  }

  // An executable is a copy of bun, so one has all of the programs and runs the one that its argument names.
  for (const flags of unsupported ? [[]] : [[], ["--aot"]]) {
    test(
      ["--compile", ...flags].join(" "),
      async () => {
        const all = Object.values(programs);
        const files: Record<string, string> = {
          "main.mjs": `switch (process.argv[2]) {${all.map((_, i) => `case "${i}": import("./${i}/main.mjs"); break;`).join(" ")}}`,
        };
        for (const [i, program] of all.entries()) {
          for (const [path, text] of Object.entries(program.files)) files[`${i}/${path}`] = text;
        }
        using dir = tempDir("optional-dependencies", files);
        const outfile = join(String(dir), isWindows ? "program.exe" : "program");
        const cmd = [bunExe(), "build", "--compile", ...flags, "./main.mjs", "--outfile", outfile];
        const build = await run(cmd, String(dir));
        expect(build.exitCode, build.stderr).toBe(0);
        const results = await Promise.all(all.map((_, i) => run([outfile, String(i)], String(dir))));
        const names = Object.keys(programs);
        expect(Object.fromEntries(results.map((result, i) => [names[i], result]))).toEqual(
          Object.fromEntries(all.map(({ stdout }, i) => [names[i], { stdout, stderr: "", exitCode: 0 }])),
        );
      },
      120_000,
    );
  }

  const errors: Record<string, Record<string, string>> = {
    "an import statement": program({ type: "module", ...optionalPeer("absent") }, `import "absent";`),
    "a package that lib doesn't list": program(optionalPeer("other"), inCallback("absent")),
    "a peer dependency that isn't optional": program(
      { peerDependencies: { absent: "*" }, peerDependenciesMeta: { absent: { optional: false } } },
      inCallback("absent"),
    ),
    "a file of the program itself": {
      "package.json": JSON.stringify({ name: "app", ...optionalPeer("absent") }),
      "main.mjs": `import "./main.cjs";`,
      "main.cjs": inCallback("absent"),
    },
  };
  for (const [name, files] of Object.entries(errors)) {
    test(`${name} is an error of the build`, async () => {
      using dir = tempDir("optional-dependencies", files);
      const { stderr, exitCode } = await run([bunExe(), "build", "./main.mjs", "--target=bun"], String(dir));
      expect(stderr).toContain(`Could not resolve: "absent". Maybe you need to "bun install"?`);
      expect(exitCode).toBe(1);
    });
  }
});
