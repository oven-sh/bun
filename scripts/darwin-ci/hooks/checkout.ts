// Fetches the commit and leaves checking it out to the guest (hooks/command.ts).
import { rmSync } from "node:fs";
import { join } from "node:path";
import { config } from "../lib/config";
import { fail, runInheritOrThrow, succeeds, withRetries } from "../lib/shell";

const checkout = process.env.BUILDKITE_BUILD_CHECKOUT_PATH ?? fail("no BUILDKITE_BUILD_CHECKOUT_PATH");
const commit = process.env.BUILDKITE_COMMIT ?? "";
if (!/^[0-9a-f]{40}$/.test(commit)) fail(`BUILDKITE_COMMIT is not a commit id: ${JSON.stringify(commit)}`);

const gitDir = join(checkout, ".git");
// not detached: rsync fails when a background gc removes a file it is copying
const git = (...args: string[]) => runInheritOrThrow(["git", "-c", "gc.autoDetach=false", ...args], { cwd: checkout });

// a cancelled job can leave git's lock files behind
await succeeds(["find", gitDir, "-name", "*.lock", "-type", "f", "-delete"]);

await withRetries(async () => {
  try {
    await git("init", "--quiet");
    await git("config", "remote.origin.url", config.bun.repo);
    await git("config", "remote.origin.fetch", "+refs/heads/*:refs/remotes/origin/*");
    // with main, so the next fetch has a ref to negotiate from
    await git("fetch", "origin", "main", commit);
    await git("update-ref", "--no-deref", "HEAD", commit);
  } catch (error) {
    const isIntact = await succeeds(["git", `--git-dir=${gitDir}`, "fsck", "--connectivity-only", "--no-dangling"]);
    if (!isIntact) rmSync(gitDir, { recursive: true, force: true });
    throw error;
  }
});
