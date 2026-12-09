"use on demand";
import type { LinkJob } from "../../install/package-install.ts";
import type { PackageInstaller } from "../../install/package-installer.ts";
import { LinkBatchBegin, makeRoom } from "./package-install.ts";

/** The job begins while this thread looks for more. */
export function deferLink(it: Pinned<PackageInstaller>, job: Pinned<LinkJob>): void {
  const most = it.lockfile!.buffers.hoistedDependencies.length;
  const jobs = it.deferred!.jobs;
  if (jobs.length === jobs.capacity()) makeRoom(jobs, most);
  it.deferLink(job);
  LinkBatchBegin(it.deferred!.jobs.all(), it.stagingLock!.mode);
}
