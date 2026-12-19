/**
 * The steps that publish and check engine archives (scripts/build/ENGINE.md). Run with bun.
 *
 *   plan                     add a step for each of $ENGINE_STEPS whose archive the store lacks
 *   publish <name> <args…>   compile, sign and upload one
 *
 * `[engine check]` does the same with a store and a signing key that last for one build:
 *
 *   check <build args…>      publish, then time a build of Bun from the archive
 *   report <targets…>        compare what `check` compiled with what build-bun did
 *   offer <build args…>      publish, as artifacts of this step
 *   take <step> <profile>    on another kind of machine: build Bun from what that step offers, and run it
 */

import { generateKeyPairSync } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { sha256OfFile } from "../../scripts/build/download.ts";
import type { EngineManifest } from "../../scripts/build/engine-cli.ts";
import {
  defaultStoreFile,
  fetchRecord,
  readStore,
  releaseTag,
  signRecord,
  unusableKey,
  verifiedRecord,
  type EngineStore,
} from "../../scripts/build/engine-store.ts";
import {
  getEnv,
  isMainBranch,
  isPullRequest,
  markBuildkiteStepReported,
  readSecret,
  reportAnnotationToBuildkite,
} from "../../scripts/buildkite.ts";
import { repository as bunRepository } from "../../scripts/check-release.ts";
import { uploadRelease, type EngineRelease } from "./engine-release.ts";

async function run(...cmd: string[]): Promise<void> {
  const exitCode = await Bun.spawn(cmd, { env: process.env, stdio: ["ignore", "inherit", "inherit"] }).exited;
  if (exitCode !== 0) throw new Error(`${cmd.join(" ")} exited with ${exitCode}`);
}
const read = <T>(path: string) => JSON.parse(readFileSync(path, "utf8")) as T;

// With node, as build-bun: the runtime is in the commands that make the key.
const build = (...args: string[]) => ["node", "scripts/build.ts", "--buildkite=off", ...args];

function archiveOf(args: string[]): { key: string; path: string } {
  const { stdout, success } = Bun.spawnSync(build(...args, "--engine-store=off", "-t", "commands", "engine-archive"), {
    stderr: "inherit",
  });
  const found = /\S+engine-([0-9a-f]{40})\.tar\.gz/.exec(stdout.toString());
  if (!success || found === null) throw new Error(`No engine archive for ${args.join(" ")}`);
  return { key: found[1]!, path: found[0] };
}

async function compile(args: string[]): Promise<{ key: string; path: string }> {
  await run(...build(...args, "--engine-store=off", "--target=engine-archive"));
  return archiveOf(args);
}

export function signedFiles(
  { key, path }: { key: string; path: string },
  store: EngineStore,
  privateKey: string,
): EngineRelease["files"] {
  const sha256 = sha256OfFile(path);
  const record = JSON.stringify(signRecord(key, sha256, privateKey));
  if (!verifiedRecord(store, key, record)) throw new Error("engine-store.json does not list the signing key");
  return [
    [`${sha256}.tar.gz`, Bun.file(path)],
    // Last: a build that finds the record counts on the archive.
    [`${key}.json`, new Blob([record])],
  ];
}

function realStore(): EngineStore & { repository: string } {
  if (!isMainBranch() || isPullRequest()) throw new Error("Only main publishes engines");
  const store = readStore(defaultStoreFile);
  if (store === undefined) throw new Error(`${defaultStoreFile} has no public key`);
  const repository = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/releases\/download$/.exec(store.url)?.[1];
  if (repository === undefined) throw new Error(`${store.url} is not where a GitHub repository has its releases`);
  return { ...store, repository };
}
const has = async (store: EngineStore, key: string) =>
  verifiedRecord(store, key, (await fetchRecord(store, key)) ?? "") !== undefined;

/** GitHub asks for at least a minute after a secondary rate limit. */
async function retrying<T>(attempt: () => Promise<T>): Promise<T> {
  for (const seconds of [60, 120, 240]) {
    try {
      return await attempt();
    } catch (error) {
      console.warn(`${(error as Error).message}\nTrying again in ${seconds}s`);
      await Bun.sleep(seconds * 1000);
    }
  }
  return attempt();
}

async function plan(): Promise<void> {
  const store = realStore();
  const steps = [];
  for (const { args, step } of JSON.parse(getEnv("ENGINE_STEPS")) as { args: string; step: object }[]) {
    const { key } = archiveOf(args.split(" "));
    if (await retrying(() => has(store, key))) continue;
    // The build of the next push asks before this one has uploaded.
    steps.push({ ...step, concurrency: 1, concurrency_group: `engine/${key}` });
  }
  console.log(`${steps.length} engines to publish`);
  if (steps.length === 0) return;
  await Bun.write("build/engine-steps.json", JSON.stringify({ steps }));
  await run("buildkite-agent", "pipeline", "upload", "build/engine-steps.json");
}

async function publish(name: string, args: string[]): Promise<void> {
  const store = realStore();
  const { key } = archiveOf(args);
  if (await retrying(() => has(store, key))) return;
  const archive = await compile(args);
  const commit = getEnv("BUILDKITE_COMMIT");
  const release: EngineRelease = {
    repository: store.repository,
    tag: releaseTag(archive.key),
    name: `${name} at ${commit.slice(0, 10)}`,
    body: [
      `- Source and licenses: https://github.com/${bunRepository}/tree/${commit}`,
      `- Options: \`${args.join(" ")}\``,
      `- Build: ${getEnv("BUILDKITE_BUILD_URL")}`,
    ].join("\n"),
    files: signedFiles(archive, store, readSecret("ENGINE_STORE_SIGNING_KEY")),
  };
  const app = {
    api: "https://api.github.com",
    clientId: readSecret("ENGINE_STORE_APP_CLIENT_ID"),
    privateKey: Buffer.from(readSecret("ENGINE_STORE_APP_PRIVATE_KEY_BASE64"), "base64"),
  };
  await retrying(async () => {
    await uploadRelease(app, release);
    if (!(await has(store, archive.key))) throw new Error(`${store.url} does not serve what was uploaded`);
  });
}

// Not under build/: the checkout has that name, and `artifact download` takes the two for one directory.
const trialStore = "tmp/trial-store";

async function publishForTrial(args: string[]): Promise<string> {
  const pair = generateKeyPairSync("ed25519");
  const store = { url: "", publicKeys: [pair.publicKey.export({ format: "der", type: "spki" }).toString("base64")] };
  const privateKey = pair.privateKey.export({ format: "der", type: "pkcs8" }).toString("base64");
  const archive = await compile(args);
  await Bun.write(join(trialStore, "store.json"), JSON.stringify(store));
  await Bun.write(join(trialStore, "engine-key.txt"), Bun.file(join(dirname(archive.path), "engine-key.txt")));
  for (const [name, content] of signedFiles(archive, store, privateKey)) {
    await Bun.write(join(trialStore, name), content);
  }
  return archive.path;
}

async function buildFromTrial(cmd: string[], buildDir: string): Promise<void> {
  let missed: string | undefined;
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      const file = join(trialStore, basename(new URL(request.url).pathname));
      if (existsSync(file)) return new Response(Bun.file(file));
      missed = file;
      return new Response(null, { status: 404 });
    },
  });
  try {
    const file = join(trialStore, "store.json");
    writeFileSync(file, JSON.stringify({ ...read<EngineStore>(file), url: server.url.href }));
    await run(...cmd, `--engine-store=${file}`, "--configure-only");
    await run(
      "git",
      "--no-pager",
      "diff",
      "--no-index",
      ...[trialStore, buildDir].map(dir => join(dir, "engine-key.txt")),
    );
    if (missed !== undefined) throw new Error(`The build asked for ${missed}`);
    await run(...cmd, `--engine-store=${file}`);
    if (unusableKey(buildDir) !== undefined)
      throw new Error("The build gave up on the archive and compiled the engine");
  } finally {
    await server.stop(true);
  }
}

interface Measured extends EngineManifest {
  pack: number;
  fromArchive: number;
  bytes: number;
}

async function check(args: string[]): Promise<void> {
  const seconds = () => Math.round(performance.now() / 1000);
  const archive = await publishForTrial(args);
  const first = {
    ...read<EngineManifest>(join(dirname(archive), "engine-manifest.json")),
    pack: seconds(),
    bytes: statSync(archive).size,
  };
  rmSync(dirname(archive), { recursive: true });
  const start = seconds();
  await buildFromTrial(build(...args), dirname(archive));
  writeFileSync("engine-check.json", JSON.stringify({ ...first, fromArchive: seconds() - start } satisfies Measured));
  await run("buildkite-agent", "artifact", "upload", "engine-check.json");
}

async function take(step: string, profile: string): Promise<void> {
  await run("buildkite-agent", "artifact", "download", `${trialStore}/*`, ".", "--step", step);
  for (const name of ["CI", "BUILDKITE"]) delete process.env[name];
  // With bun, as a developer does. The cache is in the checkout because a Mac outlives its job.
  await buildFromTrial(
    [process.execPath, "scripts/build.ts", `--profile=${profile}`, "--cache-dir=build/cache"],
    join("build", profile),
  );
  const exe = join(process.cwd(), "build", profile, profile === "debug" ? "bun-debug" : "bun");
  await run(exe, "-e", "assert.equal((1234.5).toLocaleString('de'), '1.234,5'); console.log(process.versions.webkit)");
}

async function report(targets: string[]): Promise<void> {
  const rows = ["| target | key | same files | compile and pack | Bun from the archive | archive |", "|-|-|-|-|-|-|"];
  const notes: string[] = [];
  for (const target of targets) {
    const download = async <T>(name: string, step: string) => {
      const dir = `build/engine-check/${target}`;
      mkdirSync(dir, { recursive: true });
      await run("buildkite-agent", "artifact", "download", name, dir, "--step", `${target}-${step}`);
      return read<T>(`${dir}/${name}`);
    };
    try {
      const first = await download<EngineManifest>("engine-manifest.json", "build-bun");
      const second = await download<Measured>("engine-check.json", "engine-check");
      const paths = Object.keys({ ...first.files, ...second.files });
      const differing = paths.filter(path => first.files[path] !== second.files[path]);
      const key = first.key === second.key ? first.key.slice(0, 10) : "differs";
      rows.push(
        `| ${target} | ${key} | ${paths.length - differing.length}/${paths.length} | ${second.pack}s | ${second.fromArchive}s | ${Math.round(second.bytes / 1e6)} MB |`,
      );
      if (key === "differs") notes.push(`- ${target}: ${first.key} and ${second.key}`);
      if (differing.length > 0) notes.push(`- ${target}: ${differing.slice(0, 8).join(", ")}`);
    } catch (error) {
      notes.push(`- ${target}: ${(error as Error).message}`);
    }
  }
  const content = [...rows, "", ...notes].join("\n");
  console.log(content);
  reportAnnotationToBuildkite({
    context: "engine-check",
    label: "engine check",
    content,
    style: notes.length > 0 ? "error" : "info",
  });
  markBuildkiteStepReported();
  process.exitCode = notes.length > 0 ? 1 : 0;
}

if (import.meta.main) {
  const [command, ...args] = process.argv.slice(2);
  if (command === "plan") await plan();
  else if (command === "publish") await publish(args[0]!, args.slice(1));
  else if (command === "check") await check(args);
  else if (command === "report") await report(args);
  else if (command === "take") await take(args[0]!, args[1]!);
  else if (command === "offer") {
    console.log(`archive: ${Math.round(statSync(await publishForTrial(args)).size / 1e6)} MB`);
    await run("buildkite-agent", "artifact", "upload", `${trialStore}/*`);
  } else throw new Error(`Unknown command: ${command}`);
}
