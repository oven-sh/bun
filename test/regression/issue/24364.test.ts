import { expect, test } from "bun:test";
import { bunEnv, tempDirWithBunTypes } from "harness";
import { readFileSync, symlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import { tsc } from "../../cli/check/differential";

// Nothing comes from npm: an install fails while npm lists a new version and does not serve its tarball yet.
test("react-tailwind template passes tsc --noEmit", async () => {
  // `tsc` is the native TypeScript 7 of test/package.json. A skip without it would hide a broken install of test/.
  if (!tsc) throw new Error("test/node_modules has no TypeScript 7 executable for this platform");

  // Read template files from source
  // `src/cli` is a committed symlink → `runtime/cli`; Windows git agents
  // (no SeCreateSymbolicLinkPrivilege / core.symlinks=false) write a
  // 12-byte text file instead of a directory link, so go to the canonical
  // path directly.
  const templateDir = join(import.meta.dir, "../../../src/runtime/cli/init/react-tailwind");
  const buildTs = readFileSync(join(templateDir, "build.ts"), "utf8");
  const tsconfigJson = readFileSync(join(templateDir, "tsconfig.json"), "utf8");

  using dir = tempDirWithBunTypes("issue-24364", {
    "build.ts": buildTs,
    "tsconfig.json": tsconfigJson,
    // What bun-plugin-tailwind 0.1.2 publishes for TypeScript.
    "node_modules/bun-plugin-tailwind/package.json": JSON.stringify({
      name: "bun-plugin-tailwind",
      version: "0.1.2",
      type: "module",
      types: "./index.d.mts",
      exports: { ".": { types: "./index.d.mts" } },
    }),
    "node_modules/bun-plugin-tailwind/index.d.mts": `import { BunPlugin } from 'bun';

declare const isWindows: boolean;
declare const plugin: BunPlugin;

export { plugin as default, isWindows };
`,
  });
  // tsconfig.json lists "react" in `types`. build.ts uses no React type, so the @types/react of test/ serves.
  symlinkSync(
    dirname(require.resolve("@types/react/package.json")),
    join(String(dir), "node_modules", "@types", "react"),
    "junction",
  );

  await using proc = Bun.spawn({
    cmd: [tsc, "--noEmit"],
    cwd: String(dir),
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });

  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

  expect({ stdout, stderr, exitCode }).toEqual({ stdout: "", stderr: "", exitCode: 0 });
});
