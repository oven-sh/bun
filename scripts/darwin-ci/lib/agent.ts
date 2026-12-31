import { homedir } from "node:os";
import { join } from "node:path";
import { ciUserExists, ciUserHome, ciUserId } from "./ci-user";
import { config, releaseTier, type Fleet } from "./config";
import { brewPrefix, installSelf } from "./host";
import { plist } from "./launchd";
import { consoleUser, fail, output, poll, probe, run, sleep, spawn, succeeds, sudoRead, sudoWrite } from "./shell";

const systemPath = "/usr/bin:/bin:/usr/sbin:/sbin";
const path = `/usr/local/bin:/opt/homebrew/bin:${systemPath}`;
const agentLabel = "com.buildkite.buildkite-agent";
const cleanupLabel = "com.buildkite.cleanup";
const bareLabel = "buildkite-agent";
const configPath = "/etc/buildkite-agent.cfg";
const fleetFile = "/var/root/darwin-ci-fleet";
const asCiUser = ["sudo", "-u", config.ciUser, "-H"];
const launchdJobs = [
  `/Library/LaunchDaemons/${bareLabel}.plist`,
  `/Library/LaunchDaemons/${cleanupLabel}.plist`,
  `/Library/LaunchAgents/${agentLabel}.plist`,
];

const environmentAllowlist = [
  "enable-environment-variable-allowlist=true",
  `allowed-environment-variables="${config.jobVariables.source}"`,
];

export async function agentToken(): Promise<string> {
  return (
    process.env.BUILDKITE_AGENT_TOKEN ||
    (await sudoRead(config.tokenFile)) ||
    fail(`no agent token: put it in ${config.tokenFile}`)
  );
}

export async function joinFleet(fleet: Fleet): Promise<void> {
  const current = await sudoRead(fleetFile);
  if (fleet === "protected" && current !== fleet) {
    const found = await Promise.all(
      [...launchdJobs, config.installDir].map(file => succeeds(["sudo", "test", "-e", file])),
    );
    if (current || found.includes(true)) fail("only a freshly imaged host can join the protected fleet");
  }
  await sudoWrite(fleetFile, fleet, "600");
}

/** Of either mode. The host takes no job, also after a reboot, until an agent is installed again. */
export async function removeAgent(): Promise<void> {
  await unload(`system/${cleanupLabel}`);
  await unload(`system/${bareLabel}`);
  if (await ciUserExists()) {
    await unload(`gui/${await ciUserId()}/${agentLabel}`);
    await run([...asCiUser, "rm", "-rf", join(await ciUserHome(), ".buildkite-agent")], { cwd: "/" });
  }
  // of an agent that scripts/agent.ts installed
  const library = ["Preferences/buildkite-agent.cfg", "Services/buildkite-agent", "Caches/buildkite-agent"];
  await run([
    "sudo",
    "rm",
    "-rf",
    ...launchdJobs,
    configPath,
    ...library.map(name => join(homedir(), "Library", name)),
  ]);
}

export type TartAgentOptions = { fleet: Fleet; release: number; spawn: number };

export async function installTartAgent({ fleet, release, spawn: workers }: TartAgentOptions): Promise<void> {
  const user = config.ciUser;
  if ((await consoleUser()) !== user)
    fail(`${user} is not logged in at the console; run setup-user, reboot, then retry`);
  const baked = await succeeds([...asCiUser, config.tart.bin, "get", config.tart.image]);
  if (!baked) fail(`no ${config.tart.image} image for ${user}; run bake as ${user} first`);

  const home = await ciUserHome();
  const uid = await ciUserId();
  const builds = join(home, "tart-builds");
  const logs = join(home, "Library", "Logs", "buildkite-agent");
  const hooks = join(config.installDir, "hooks");
  const token = await agentToken();

  await joinFleet(fleet);
  await removeAgent();
  await installSelf();
  await run([...asCiUser, "mkdir", "-p", builds, logs], { cwd: "/" });

  await sudoWrite(
    configPath,
    [
      `token="${token}"`,
      `name="%hostname-tart-${release}-%spawn"`,
      `tags="queue=${config.queues[fleet]},os=darwin,arch=aarch64,distro=macOS,release=${release},release-tier=${releaseTier(release)},tart=true"`,
      `hooks-path="${hooks}"`,
      `build-path="${builds}"`,
      `spawn=${workers}`,
      "no-local-hooks=true",
      "no-plugins=true",
      ...environmentAllowlist,
      // the unit is required: the agent reads a bare number as 0 and kills a cancelled job at once
      `cancel-signal-timeout=30s`,
      "",
    ].join("\n"),
    "640",
    "root:staff",
  );

  // a LaunchAgent in the auto-login user's GUI session, because Virtualization.framework will not start guests outside one
  await sudoWrite(
    `/Library/LaunchAgents/${agentLabel}.plist`,
    plist({
      Label: agentLabel,
      UserName: user,
      LimitLoadToSessionType: "Aqua",
      ProcessType: "Interactive",
      EnvironmentVariables: { PATH: path, DARWIN_CI_FLEET: fleet },
      ProgramArguments: [config.buildkiteAgent.bin, "start", "--config", configPath],
      WorkingDirectory: home,
      RunAtLoad: true,
      KeepAlive: true,
      ThrottleInterval: 10,
      StandardOutPath: join(logs, "buildkite-agent.log"),
      StandardErrorPath: join(logs, "buildkite-agent.log"),
    }),
  );

  const tartAsCiUser = `${asCiUser.join(" ")} ${config.tart.bin}`;
  const nightly = [
    `PATH=${path}`,
    `launchctl bootout gui/${uid}/${agentLabel}`,
    "sleep 40",
    `for vm in $(${tartAsCiUser} list --source local --quiet | grep '^bk-'); do ${tartAsCiUser} delete $vm; done`,
    `${asCiUser.join(" ")} rm -rf ${builds}/* /tmp/bk-*.log`,
    "shutdown -r now",
  ].join("; ");

  await sudoWrite(
    `/Library/LaunchDaemons/${cleanupLabel}.plist`,
    plist({
      Label: cleanupLabel,
      ProgramArguments: ["/bin/sh", "-c", nightly],
      StartCalendarInterval: { Hour: 5, Minute: 0 },
    }),
  );

  await run(["sudo", "launchctl", "bootstrap", `gui/${uid}`, `/Library/LaunchAgents/${agentLabel}.plist`]);
  await run(["sudo", "launchctl", "bootstrap", "system", `/Library/LaunchDaemons/${cleanupLabel}.plist`]);

  await sleep(4000);
  console.log(
    (await probe([...asCiUser, "tail", "-4", join(logs, "buildkite-agent.log")])) ?? "(agent log not written yet)",
  );
}

/** Read on every start of the service, so that they follow a macOS upgrade. */
export async function bareAgentFlags(fleet: Fleet): Promise<string> {
  const version = await output(["sw_vers", "-productVersion"]);
  const release = parseInt(version);
  const tier = releaseTier(release);
  const arch = process.arch === "arm64" ? "aarch64" : "x64";
  const queue = fleet === "open" && tier === "beta" ? config.betaQueue : config.queues[fleet];
  return `--name=darwin-${arch}-${version}-%spawn --tags=queue=${queue},os=darwin,arch=${arch},distro=macOS,release=${release},release-tier=${tier}`;
}

export async function installBareAgent(fleet: Fleet): Promise<void> {
  const user = config.ciUser;
  const token = await agentToken();
  const home = await ciUserHome();
  const log = "/var/log/buildkite-agent.log";
  const builds = join(home, "builds");
  const rust = "/opt/rust";

  await run(["sudo", "chmod", "-R", "go-w", rust]);
  await assertUnprivileged(user, [...new Set(["/usr/local", brewPrefix, rust, "/Library/LaunchDaemons"])]);
  const rustup = [...asCiUser, "env", `RUSTUP_HOME=${rust}`, `${rust}/bin/rustup`];
  const rustToolchain = (await run([...rustup, "default"], { cwd: "/" })).split(/\s/)[0]!;
  // the toolchain script puts Node's headers in the admin's home
  await run(
    [
      "bash",
      "-c",
      'set -o pipefail; tar -cf - -C "$HOME" Library/Caches/node-gyp | "$@"',
      "sh",
      ...asCiUser,
      "tar",
      "-xf",
      "-",
      "-C",
      home,
    ],
    { cwd: "/" },
  );

  // one worker: the test suite assumes it has the machine to itself
  await sudoWrite(
    configPath,
    [
      `token="${token}"`,
      ...environmentAllowlist,
      `hooks-path="${join(config.installDir, "hooks-bare")}"`,
      `build-path="${builds}"`,
      `git-mirrors-path="${join(home, "git-mirrors")}"`,
      `shell="/bin/sh -ec"`,
      "no-plugins=true",
      "",
    ].join("\n"),
    "640",
    "root:staff",
  );
  await sudoWrite(log, "", "644", `${user}:staff`);

  await sudoWrite(
    `/Library/LaunchDaemons/${bareLabel}.plist`,
    plist({
      Label: bareLabel,
      UserName: user,
      ProcessType: "Interactive",
      EnvironmentVariables: {
        PATH: `${rust}/bin:${path}`,
        DARWIN_CI_FLEET: fleet,
        CURL_HTTP3: "/usr/local/bin/curl-h3",
        RUSTUP_HOME: rust,
        // or rustup would try to install the channel of a newer rust-toolchain.toml
        RUSTUP_TOOLCHAIN: rustToolchain,
      },
      ProgramArguments: [
        "/bin/sh",
        "-c",
        `flags=$(cd ${config.installDir} && /usr/local/bin/bun ./main.ts agent-flags --fleet ${fleet}) && exec ${config.buildkiteAgent.bin} start --config ${configPath} $flags`,
      ],
      WorkingDirectory: home,
      RunAtLoad: true,
      KeepAlive: { SuccessfulExit: false },
      StandardOutPath: log,
      StandardErrorPath: log,
    }),
  );

  const nightly = [
    `PATH=${systemPath}`,
    `launchctl bootout system/${bareLabel}`,
    "sleep 40",
    // grows with every executable that crashes, and only root can reach it
    "rm -rf /System/Volumes/Data/System/Library/Caches/com.apple.coresymbolicationd/*",
    `${asCiUser.join(" ")} sh -c 'set -- ${builds} /tmp/* /var/tmp/*; chmod -R u+rwX "$@"; rm -rf "$@"'`,
    "shutdown -r now",
  ].join("; ");

  await sudoWrite(
    `/Library/LaunchDaemons/${cleanupLabel}.plist`,
    plist({
      Label: cleanupLabel,
      ProgramArguments: ["/bin/sh", "-c", nightly],
      StartCalendarInterval: { Hour: 6, Minute: 27 },
    }),
  );

  for (const job of [bareLabel, cleanupLabel]) {
    await run(["sudo", "launchctl", "bootstrap", "system", `/Library/LaunchDaemons/${job}.plist`]);
  }

  await sleep(4000);
  console.log((await probe(["tail", "-4", log])) ?? "(agent log not written yet)");
}

async function assertUnprivileged(user: string, directories: string[]): Promise<void> {
  const { stdout, stderr } = await spawn(["sudo", "-l", "-U", user]);
  if (!stdout.includes("is not allowed to run sudo")) fail(`${user} must not have sudo:\n${stdout}${stderr}`);

  const groups = (await output(["id", "-G", user])).split(" ");
  const canWrite = [
    "-user",
    user,
    "-o",
    "-perm",
    "-002",
    ...groups.flatMap(id => ["-o", "-group", id, "-perm", "-020"]),
  ];
  const writable = await output(["sudo", "find", ...directories, "!", "-type", "l", "(", ...canWrite, ")", "-prune"]);
  if (writable) fail(`${user} must not be able to write to:\n${writable}`);
}

// bootout returns before a busy agent has finished its cancel grace period, and bootstrap fails with EIO until it has
async function unload(target: string): Promise<void> {
  await spawn(["sudo", "launchctl", "bootout", target]);
  const unloaded = await poll(30, 2000, async () =>
    (await succeeds(["sudo", "launchctl", "print", target])) ? undefined : true,
  );
  if (!unloaded) fail(`${target} is still loaded after 60s; launchctl bootstrap would fail with EIO`);
}
