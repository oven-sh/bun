// Refuses the open fleet's jobs on a protected host. The agent runs this first, with its own environment and not the job's.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { config } from "../lib/config";
import { fail, output, run, runInheritOrThrow, withRetries } from "../lib/shell";

// https://buildkite.com/docs/agent/cli/reference/oidc#claims
type Build = Record<"organization_slug" | "pipeline_slug" | "build_source" | "build_branch" | "build_commit", string>;
type Job = Record<string, string | undefined>;

// Buildkite's own record of the build. The token comes straight from Buildkite, so its signature needs no check.
async function getBuild(): Promise<Build> {
  // --skip-redaction: redacting needs the Job API, which is not up yet
  const token = await output(["buildkite-agent", "oidc", "request-token", "--audience=darwin-ci", "--skip-redaction"]);
  return JSON.parse(Buffer.from(token.split(".")[1]!, "base64url").toString());
}

/** Whether `commit` is on `branch` and its pipeline uses the protected queue. */
async function usesProtectedQueue(branch: string, commit: string): Promise<boolean> {
  const cwd = mkdtempSync(join(tmpdir(), "pre-bootstrap-"));
  const git = (...args: string[]) => run(["git", ...args], { cwd, timeout: 60_000 });
  try {
    await git("init", "--bare");
    await git("remote", "add", "origin", config.bun.repo);
    const fetchBranch = [
      "git",
      "fetch",
      "--no-tags",
      "--filter=tree:0",
      "--depth=2000",
      "origin",
      `refs/heads/${branch}`,
    ];
    // the job's timeout does not cover this hook
    await withRetries(() => runInheritOrThrow(fetchBranch, { cwd, timeout: 60_000 }));
    if (!(await git("rev-list", "--first-parent", "FETCH_HEAD")).trim().split("\n").includes(commit)) return false;
    const pipeline = await withRetries(() => git("cat-file", "blob", `${commit}:.buildkite/ci.ts`));
    return pipeline.includes("\nconst hasProtectedDarwinFleet: boolean = true;");
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

async function isProtected(build: Build, job: Job): Promise<boolean> {
  const isRelease = config.releaseBranch.test(build.build_branch) && job.BUILDKITE_PULL_REQUEST === "false";
  return (
    `${build.organization_slug}/${build.pipeline_slug}` === config.pipeline &&
    config.protectedSources.test(build.build_source) &&
    (build.build_branch === "main" || isRelease) &&
    (await usesProtectedQueue(build.build_branch, build.build_commit))
  );
}

function checksOut(job: Job, commit: string): boolean {
  const repo = job.BUILDKITE_REPO?.replace(/^git@github\.com:/, "https://github.com/").replace(/(\.git)?$/, ".git");
  return (
    repo === config.bun.repo &&
    job.BUILDKITE_COMMIT === commit &&
    !job.BUILDKITE_REFSPEC &&
    (job.BUILDKITE_PULL_REQUEST_USING_MERGE_REFSPEC || "false") === "false"
  );
}

if (process.env.DARWIN_CI_FLEET !== "open") {
  const build = await getBuild();
  const file = process.env.BUILDKITE_ENV_JSON_FILE ?? fail("no BUILDKITE_ENV_JSON_FILE");
  const job: Job = JSON.parse(readFileSync(file, "utf8"));
  const name = `the ${build.build_source} build of ${build.build_branch} at ${build.build_commit}`;
  if (!(await isProtected(build, job))) fail(`${name} belongs on the open fleet`);
  if (!checksOut(job, build.build_commit)) fail(`the job's repository, commit or refspec is not that of ${name}`);
}
