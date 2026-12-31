#!/usr/bin/env node

// Downloads the file that a step of this build uploaded, into the current directory.
//
//   download-artifact.ts <name> <key of the step>

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { join } from "node:path";
import { run } from "../../scripts/agent.ts";

export async function getDigest(file: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) {
    hash.update(chunk as Buffer);
  }
  return `sha256:${hash.digest("hex")}`;
}

export async function downloadArtifact(name: string, step: string, cwd = "."): Promise<void> {
  // `search` lists every match, where `download` picks one.
  const search = ["artifact", "search", name, "--step", step, "--format", "%j %T\\n"];
  const { error, status, stdout } = spawnSync("buildkite-agent", search, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
  });
  if (status !== 0) {
    throw new Error(`Cannot find the artifact ${name} of ${step}`, { cause: error });
  }
  const uploads = [...new Set(stdout.trim().split("\n"))];
  const [job, sha256] = uploads[0]!.split(" ");
  if (uploads.length !== 1 || !job || !sha256) {
    throw new Error(`Expected one upload of ${name} by ${step}, found: ${uploads.join(", ")}`);
  }

  await run(["buildkite-agent", "artifact", "download", name, ".", "--step", job], { cwd });
  const digest = await getDigest(join(cwd, name));
  if (digest !== `sha256:${sha256}`) {
    throw new Error(`Expected ${name} to be sha256:${sha256}, got: ${digest}`);
  }
  console.log(`${name} is ${digest}, from job ${job} of ${step}`);
}

if (import.meta.main) {
  const [name, step] = process.argv.slice(2);
  if (!name || !step) {
    throw new Error("Usage: download-artifact.ts <name> <key of the step>");
  }
  await downloadArtifact(name, step);
}
