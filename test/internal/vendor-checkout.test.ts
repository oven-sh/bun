/** How scripts/runner.node.ts checks out the suites of test/vendor.json, and links to their files. */
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { checkoutVendor } from "../../scripts/vendor-checkout.ts";

async function run(cmd: string[], cwd?: string) {
  await using proc = Bun.spawn({ cmd, cwd, env: bunEnv, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  if (exitCode !== 0) throw new Error(`${cmd.join(" ")}: ${stderr}`);
  return stdout.trim();
}

async function upstream(dir: string) {
  const repository = join(dir, "upstream");
  await run(["git", "init", "--quiet"], repository);
  await run(["git", "add", "."], repository);
  const identity = ["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false"];
  await run(["git", ...identity, "commit", "--quiet", "-m", "one"], repository);
  return { repository, commit: await run(["git", "rev-parse", "HEAD"], repository), vendorPath: join(dir, "vendor/a") };
}

function fileUrl(cwd: string) {
  const script = join(import.meta.dir, "../../scripts/buildkite.ts");
  return run([bunExe(), "-p", `require(${JSON.stringify(script)}).getFileUrl("vendor/a/a.test.ts", 3)`], cwd);
}

test.concurrent("a file of a vendor links to the repository of the vendor", async () => {
  using dir = tempDir("vendor-checkout", { "upstream/a.test.ts": "" });
  const vendor = await upstream(String(dir));
  const repository = "https://github.com/example/a";
  const local = `url.${vendor.repository}.insteadOf=${repository}`;
  await checkoutVendor({ ...vendor, repository }, async (...args) => {
    await run(["git", ...(args.includes("fetch") ? ["-c", local] : []), ...args]);
  });
  expect(await fileUrl(String(dir))).toBe(`${repository}/blob/${vendor.commit}/a.test.ts#L3`);

  await run(["git", "remote", "remove", "origin"], vendor.vendorPath);
  expect(await fileUrl(String(dir))).toBe("undefined");
});

test.concurrent("a fetch that was killed is made again", async () => {
  using dir = tempDir("vendor-checkout", { "upstream/a.test.ts": "one" });
  const vendor = await upstream(String(dir));
  let fetches = 0;
  await checkoutVendor(
    vendor,
    async (...args) => {
      if (args.includes("fetch") && ++fetches < 3) {
        await Bun.write(join(vendor.vendorPath, ".git/shallow.lock"), "");
        throw new Error("timeout");
      }
      await run(["git", ...args]);
    },
    0,
  );
  expect(fetches).toBe(3);
  expect(readFileSync(join(vendor.vendorPath, "a.test.ts"), "utf8")).toBe("one");
});

test.concurrent("a fetch that keeps failing fails the checkout", async () => {
  using dir = tempDir("vendor-checkout", {});
  const vendor = { repository: join(String(dir), "none"), commit: Buffer.alloc(40, "a").toString() };
  const checkout = checkoutVendor(
    { ...vendor, vendorPath: join(String(dir), "vendor/a") },
    async (...args) => {
      await run(["git", ...args]);
    },
    0,
  );
  await expect(checkout).rejects.toThrow("does not appear to be a git repository");
});
