import { expect, test } from "bun:test";
import { tempDir } from "harness";
import { readdirSync } from "node:fs";
import { join } from "node:path";

import { makeZip } from "../../scripts/build/ci.ts";
import type { Config } from "../../scripts/build/config.ts";

const cmake = Bun.which("cmake");

test.skipIf(!cmake)("zips of the same folder name, made at the same time, each hold their own files", async () => {
  using dir = tempDir("build-ci-zips", { "bun-profile": "bun", "jsc": "shell" });
  const cfg = { buildDir: String(dir), cmake } as Config;

  const zips = await Promise.all([
    makeZip(cfg, "bun-x64", ["bun-profile"]),
    makeZip(cfg, "bun-x64", ["jsc"], "test-tools.zip"),
  ]);

  const filesOf = async (zip: string) => {
    const files = await new Bun.Archive(await Bun.file(join(cfg.buildDir, zip)).bytes()).files();
    return Promise.all([...files].map(async ([name, file]) => [name, await file.text()]));
  };
  expect(await Promise.all(zips.map(filesOf))).toEqual([[["bun-x64/bun-profile", "bun"]], [["bun-x64/jsc", "shell"]]]);
  expect(readdirSync(cfg.buildDir).sort()).toEqual(["bun-profile", "bun-x64.zip", "jsc", "test-tools.zip"]);
});

test("a zip that cannot be made is an error that names it", async () => {
  using dir = tempDir("build-ci-zips", { bun: "bun" });
  const cfg = { buildDir: String(dir), cmake: join(String(dir), "no-cmake") } as Config;
  await expect(makeZip(cfg, "bun-x64", ["bun"])).rejects.toThrow("Failed to create bun-x64.zip");
});
