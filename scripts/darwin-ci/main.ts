#!/usr/bin/env bun
import { parseArgs } from "node:util";
import {
  agentToken,
  bareAgentFlags,
  installBareAgent,
  installTartAgent,
  joinFleet,
  removeAgent,
  type TartAgentOptions,
} from "./lib/agent";
import { bake } from "./lib/bake";
import { ciUserExists, enableAutoLogin, ensureCiUser } from "./lib/ci-user";
import { config, type Fleet } from "./lib/config";
import {
  bootstrapToolchain,
  brewInstall,
  disableRemoteManagement,
  hardenSshd,
  installBuildkiteAgent,
  installSelf,
  joinTailnet,
  setHostname,
  tailnetSummary,
} from "./lib/host";
import { consoleUser, fail, runInheritOrThrow, step, succeeds } from "./lib/shell";

const usage = `usage:
  main.ts provision <hostname> <tart|bare> [--tags <tailscale tags>]   converge a freshly imaged host
  main.ts setup-user                                                    create the auto-login ${config.ciUser} user
  main.ts bake [--base <image>] [--ref <bun ref>]                       build ${config.tart.image} (run as ${config.ciUser})
  main.ts install-agent [--release N] [--spawn N]                       write agent config and launchd jobs
  main.ts agent-flags                                                   print a bare agent's name and tags (run by its service)

provision, install-agent and agent-flags need --fleet <open|protected> (see README.md).
provision, setup-user and install-agent need passwordless sudo.`;

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    base: { type: "string", default: config.tart.baseRemote },
    fleet: { type: "string" },
    ref: { type: "string", default: config.bun.ref },
    release: { type: "string", default: String(config.tart.guestRelease) },
    spawn: { type: "string", default: String(config.tart.spawn) },
    tags: { type: "string" },
  },
});

const [subcommand, ...args] = positionals;

switch (subcommand) {
  case "provision":
    await provision(args[0] ?? fail(usage), parseMode(args[1]));
    break;
  case "setup-user":
    await setupUser();
    break;
  case "bake":
    await bake({ base: values.base!, ref: values.ref! });
    break;
  case "install-agent":
    await installTartAgent(agentOptions());
    break;
  case "agent-flags":
    console.log(await bareAgentFlags(parseFleet()));
    break;
  default:
    fail(usage);
}

function parseMode(mode: string | undefined): "tart" | "bare" {
  if (mode === "tart" || mode === "bare") return mode;
  return fail(usage);
}

function parseFleet(): Fleet {
  if (values.fleet === "open" || values.fleet === "protected") return values.fleet;
  return fail(usage);
}

function positiveInteger(name: "release" | "spawn"): number {
  const value = values[name]!;
  if (!/^[1-9]\d*$/.test(value)) fail(`--${name} must be a positive integer, got ${JSON.stringify(value)}`);
  return Number(value);
}

function agentOptions(): TartAgentOptions {
  return { fleet: parseFleet(), release: positiveInteger("release"), spawn: positiveInteger("spawn") };
}

async function setupUser(): Promise<void> {
  await ensureCiUser();
  await enableAutoLogin();
}

async function provision(name: string, mode: "tart" | "bare"): Promise<void> {
  const fleet = parseFleet();
  const agent = mode === "tart" ? agentOptions() : undefined;
  if (agent && process.arch !== "arm64") fail("tart mode needs Apple Silicon; use bare on Intel");
  const refs = ["heads", "tags"].map(kind => `refs/${kind}/${values.ref}`);
  if (!(await succeeds(["git", "ls-remote", "--exit-code", config.bun.repo, ...refs])))
    fail(`cannot find --ref ${JSON.stringify(values.ref)} in ${config.bun.repo}`);
  // without a token, no agent could replace the current one
  await agentToken();
  await joinFleet(fleet);

  step("remote management off, sshd key-only");
  await disableRemoteManagement();
  await hardenSshd();

  step(`hostname ${name}`);
  await setHostname(name);

  step("tailscale");
  await joinTailnet(name, values.tags);

  step("stop the current agent");
  await removeAgent();

  step(`buildkite-agent ${config.buildkiteAgent.version}`);
  await installBuildkiteAgent();

  step(`install scripts to ${config.installDir}`);
  await installSelf();

  if (agent) await provisionTart(agent);
  else await provisionBare(fleet);

  step("done");
  console.log(`tailscale: ${await tailnetSummary()}`);
}

/** False when the host has to reboot first. */
async function logInCiUser(): Promise<boolean> {
  const user = config.ciUser;
  step(`${user} user with auto-login`);
  const existed = await ciUserExists();
  await setupUser();
  if ((await consoleUser()) === user) return true;
  console.log(
    `${existed ? "" : `created ${user}; `}reboot so ${user} owns the console session, then re-run this command:`,
  );
  console.log("  sudo shutdown -r now");
  return false;
}

async function provisionTart(agent: TartAgentOptions): Promise<void> {
  const user = config.ciUser;
  const main = `${config.installDir}/main.ts`;

  step("tart");
  await brewInstall("cirruslabs/cli/tart");

  if (!(await logInCiUser())) return;

  step(`bake ${config.tart.image} as ${user}`);
  await runInheritOrThrow([
    "sudo",
    "-u",
    user,
    "-H",
    "/usr/local/bin/bun",
    main,
    "bake",
    "--base",
    values.base!,
    "--ref",
    values.ref!,
  ]);

  step("agent");
  await installTartAgent(agent);
}

async function provisionBare(fleet: Fleet): Promise<void> {
  if (!(await logInCiUser())) return;

  step("toolchain (scripts/build/ci-images)");
  await bootstrapToolchain(values.ref!);

  step("agent");
  await installBareAgent(fleet);
}
