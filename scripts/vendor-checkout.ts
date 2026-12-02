import { rmSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const fetchAttempts = 4;

/** Where an entry of test/vendor.json is checked out from, and to. */
interface VendorCheckout {
  repository: string;
  /** The full hash of a commit. */
  commit: string;
  vendorPath: string;
}

/**
 * Checks `commit` out at `vendorPath`, which may hold an earlier checkout.
 * @param git runs a git command, and throws when it fails
 */
export async function checkoutVendor(
  { repository, commit, vendorPath }: VendorCheckout,
  git: (...args: string[]) => Promise<void>,
  backoffMs = 5_000,
): Promise<void> {
  if (!/^[0-9a-f]{40}$/.test(commit)) {
    throw new Error(`expected the full hash of a commit of ${repository}, got ${JSON.stringify(commit)}`);
  }
  await git("init", "--quiet", vendorPath);
  // getFileUrl() links to the files of a vendor through its origin.
  await git("-C", vendorPath, "config", "remote.origin.url", repository);
  for (let attempt = 1; ; attempt++) {
    try {
      // A transfer that stalls fails after 30 seconds, not at the time limit of the command.
      const stalled = ["-c", "http.lowSpeedLimit=1000", "-c", "http.lowSpeedTime=30"];
      await git("-C", vendorPath, ...stalled, "fetch", "--depth", "1", "origin", commit);
      break;
    } catch (error) {
      if (attempt === fetchAttempts) throw error;
      // A fetch that was killed leaves it behind.
      rmSync(join(vendorPath, ".git", "shallow.lock"), { force: true });
      await sleep(attempt * backoffMs);
    }
  }
  await git("-C", vendorPath, "checkout", "--force", "--detach", commit);
}
