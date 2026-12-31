#!/usr/bin/env node

/**
 * Build and test Bun on macOS, Linux, and Windows.
 * @link https://buildkite.com/docs/pipelines/defining-steps
 */

import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Arch, Abi as HostAbi, Os } from "../scripts/agent.ts";
import { output, run } from "../scripts/agent.ts";
import {
  type BakedImage,
  type GeneratedImage,
  bakeDirectory,
  bakeInputs,
  generateImage,
  imageKey,
  imageRecordName,
  images,
  locations,
} from "../scripts/build/ci-images/spec.ts";
import { affectsJscTests, jscTestsPath } from "../scripts/build/jsc-tree.ts";
import {
  getBuildMetadata,
  getCommitMessage,
  getEnv,
  getLastSuccessfulBuild,
  getPullRequestFiles,
  getReleaseVersion,
  getSecret,
  isBuildkite,
  isFork,
  isMainBranch,
  isMergeQueue,
  isPullRequest,
  maxPullRequestFiles,
  startGroup,
  uploadArtifact,
} from "../scripts/buildkite.ts";
import { checkRelease } from "../scripts/check-release.ts";
import { type ImageState, getImageState } from "../scripts/ci-image.ts";

function isBuildManual(): boolean | undefined {
  if (isBuildkite) {
    const buildSource = process.env.BUILDKITE_SOURCE;
    if (buildSource) {
      const buildId = process.env.BUILDKITE_REBUILT_FROM_BUILD_ID;
      return buildSource === "ui" && !buildId;
    }
  }

  return undefined;
}

function isReleaseBranch(): boolean {
  return getReleaseVersion() !== undefined;
}

/** "New Build" on a release branch: signs what it builds and uploads it to draft releases. */
function isReleaseBuild(): boolean {
  return isReleaseBranch() && !!isBuildManual();
}

function parseBoolean(value = ""): boolean | undefined {
  if (/^(true|yes|1|on)$/i.test(value)) {
    return true;
  }
  if (/^(false|no|0|off)$/i.test(value)) {
    return false;
  }

  return undefined;
}

function setBuildMetadata(name: string, value: string): void {
  if (isBuildkite && output(["buildkite-agent", "meta-data", "set", name, value]) === undefined) {
    console.error(`Failed to set build meta-data '${name}'`);
  }
}

type Emoji = keyof typeof emojiMap;

const emojiMap = {
  darwin: ["🍎", "darwin"],
  linux: ["🐧", "linux"],
  debian: ["🐧", "debian"],
  ubuntu: ["🐧", "ubuntu"],
  alpine: ["🐧", "alpine"],
  aws: ["☁️", "aws"],
  windows: ["🪟", "windows"],
  true: ["✅", "white_check_mark"],
  false: ["❌", "x"],
  debug: ["🐞", "bug"],
  asan: ["🐛", "bug"],
  assert: ["🔍", "mag"],
  release: ["🏆", "trophy"],
  gear: ["⚙️", "gear"],
  clipboard: ["📋", "clipboard"],
  package: ["📦", "package"],
  rocket: ["🚀", "rocket"],
  freebsd: ["😈", "freebsd"],
};

function getEmoji(emoji: Emoji): string {
  const [unicode] = emojiMap[emoji] || [];
  return unicode || "";
}

/**
 * @link https://github.com/buildkite/emojis#emoji-reference
 */
function getBuildkiteEmoji(emoji: Emoji): string {
  const [, name] = emojiMap[emoji] || [];
  return name ? `:${name}:` : "";
}

/** A target's abi. glibc is the absence of one, so "gnu" is never spelled here. */
type Abi = Exclude<HostAbi, "gnu">;
type Distro = "debian" | "ubuntu" | "alpine";
type Tier = "latest" | "previous" | "oldest" | "beta";
type Profile = "release" | "assert" | "debug" | "asan" | "hardened" | "hardened-malloc";

interface Target {
  os: Os;
  arch: Arch;
  abi?: Abi | undefined;
  baseline?: boolean | undefined;
  profile?: Profile | undefined;
  /**
   * Build on a Linux host for a foreign target OS (currently: darwin and
   * windows). Agents/images resolve to the Linux build fleet; keys/labels/
   * artifacts are unaffected — these ARE the darwin/windows build lanes,
   * there is no native macOS or Windows build. FreeBSD/Android don't set
   * this — they already imply a Linux host.
   */
  crossCompile?: boolean;
}

function getTargetKey(target: Target): string {
  const { os, arch, abi, baseline, profile } = target;
  let key = `${os}-${arch}`;
  if (abi) {
    key += `-${abi}`;
  }
  if (baseline) {
    key += "-baseline";
  }
  if (profile && profile !== "release") {
    key += `-${profile}`;
  }
  return key;
}

function getTargetLabel(target: Target): string {
  const { os, arch, abi, baseline, profile } = target;
  let label = `${getBuildkiteEmoji(os)} ${arch}`;
  if (abi) {
    label += `-${abi}`;
  }
  if (baseline) {
    label += "-baseline";
  }
  if (profile && profile !== "release") {
    label += `-${profile}`;
  }
  return label;
}

type Platform = Target & {
  distro?: Distro;
  release: string;
  tier?: Tier;
  /** What a test platform runs in place of every test, in one shard. */
  tests?: string[];
  /** What a test platform leaves out of every test. The rest fits in half the shards. */
  excludeTests?: string[];
  /** Debian and Ubuntu each run a part of test/aot (distroOfAotTest() in scripts/runner.node.ts), in as many shards as evens the two. */
  shardsForPartOfAot?: number;
};

type AzureVmTier = "build" | "test";

// Azure VM sizes for Windows CI runners.
// DDSv6 = x64, DPSv6 = ARM64 (Cobalt 100). Quota: 100 cores per family in eastus2.
const azureVmSizes: Partial<Record<`${Os}-${Arch}`, Partial<Record<AzureVmTier, string>>>> = {
  // Windows builds are cross-compiled on the Linux fleet; these sizes are for
  // the steps that still need a real Windows machine (test shards, signing,
  // and the baseline-verification emulator phase).
  "windows-x64": {
    build: "Standard_D16ds_v6", // 16 vCPU, 64 GiB — verify-baseline under Intel SDE
    test: "Standard_D4ds_v6", // 4 vCPU, 16 GiB — test shards, signing
  },
  "windows-aarch64": {
    test: "Standard_D4pds_v6", // 4 vCPU, 16 GiB, local NVMe — test shards
  },
};

function getAzureVmSize(os: Os, arch: Arch, tier: AzureVmTier = "build"): string | undefined {
  return azureVmSizes[`${os}-${arch}`]?.[tier];
}

/**
 * The single host image every build lane runs on. All targets below —
 * linux x64/aarch64 × gnu/musl, darwin, windows, freebsd, android — are
 * cross-compiled from this debian-13 aarch64 box via --target/--sysroot
 * (scripts/build/config.ts + flags.ts) so one AMI serves every build.
 */
const buildHostPlatform: Platform = { os: "linux", arch: "aarch64", distro: "debian", release: "13" };

const buildPlatforms: Platform[] = [
  // macOS is cross-compiled from the debian-13 aarch64 host (clang --target +
  // the Apple SDK fetched by xmac + ld64.lld — see scripts/build/macos-sdk.ts
  // and scripts/build/flags.ts). There is no native macOS build lane: the mac
  // fleet only runs tests, against these artifacts (see testPlatforms), and
  // these are the darwin artifacts the release ships.
  { os: "darwin", arch: "aarch64", crossCompile: true, distro: "debian", release: "13" },
  { os: "darwin", arch: "x64", crossCompile: true, distro: "debian", release: "13" },
  { os: "linux", arch: "aarch64", distro: "debian", release: "13" },
  { os: "linux", arch: "x64", distro: "debian", release: "13" },
  // asan x64 cross-builds from the arm64 host too, with the amd64 compiler-rt
  // that the `crossCompilerRt` tool of scripts/build/ci-images/spec.ts installs there.
  { os: "linux", arch: "x64", profile: "asan", distro: "debian", release: "13" },
  // In no release either. The build checks the layout of the file that it links and of the one that it strips
  // (scripts/build/verify-binary.ts).
  { os: "linux", arch: "x64", profile: "hardened", distro: "debian", release: "13" },
  { os: "linux", arch: "x64", profile: "hardened-malloc", distro: "debian", release: "13" },
  { os: "linux", arch: "aarch64", abi: "musl", distro: "debian", release: "13" },
  { os: "linux", arch: "x64", abi: "musl", distro: "debian", release: "13" },
  // Android: cross-compiled from the debian-13 aarch64 host via NDK sysroot.
  { os: "linux", arch: "aarch64", abi: "android", distro: "debian", release: "13" },
  { os: "linux", arch: "x64", abi: "android", distro: "debian", release: "13" },
  // FreeBSD: cross-compiled from the debian-13 aarch64 host via base.txz
  // sysroot, same model as Android. Target os/arch are explicit.
  { os: "freebsd", arch: "x64", distro: "debian", release: "13" },
  { os: "freebsd", arch: "aarch64", distro: "debian", release: "13" },
  // Windows is cross-compiled from the debian-13 aarch64 host (clang-cl
  // --target + the xwin MSVC/SDK sysroot + lld-link — see
  // scripts/build/winsysroot.ts and scripts/build/flags.ts), the same model
  // as macOS above. There is no native Windows build lane: the Windows fleet
  // only runs tests, signing, and baseline verification, against these
  // artifacts (see testPlatforms), and these are the Windows artifacts the
  // release ships.
  { os: "windows", arch: "x64", crossCompile: true, distro: "debian", release: "13" },
  { os: "windows", arch: "aarch64", crossCompile: true, distro: "debian", release: "13" },
];

const testPlatforms: Platform[] = [
  // Darwin arm64 is targeted by `release-tier` (see getTestAgent): one job on
  // `latest` (current macOS, 26 today) and one on `previous` (anything older
  // — currently 13/14/15). x64 is NOT tier-targeted: a single entry runs on
  // whichever Intel box is free. Intel Macs can't run latest macOS and the
  // tier split bottlenecked the smaller pool, so x64 trades guaranteed
  // version coverage for throughput. The `release` field only labels the step.
  // The darwin test suite runs on real macOS agents against the Linux-built
  // artifacts from the `darwin-<arch>-build-bun` steps (the only darwin build
  // lanes — see buildPlatforms).
  // These three version-specific lanes run on main, release branches and opt-in (see
  // darwinTestsEnabled). PR builds instead get one aarch64 lane that any mac
  // agent of that arch can take (prDarwinTestPlatforms), so the whole arm64
  // pool serves one PR lane and the whole x64 pool the other.
  { os: "darwin", arch: "aarch64", release: "26", tier: "latest" },
  { os: "darwin", arch: "aarch64", release: "14", tier: "previous" },
  { os: "darwin", arch: "x64", release: "14", tier: "latest" },
  { os: "linux", arch: "aarch64", distro: "debian", release: "13", tier: "latest", shardsForPartOfAot: 14 },
  { os: "linux", arch: "x64", distro: "debian", release: "13", tier: "latest", shardsForPartOfAot: 14 },
  { os: "linux", arch: "x64", profile: "asan", distro: "debian", release: "13", tier: "latest" },
  // A Bun built with --hardened=on never reads the environment variables that tests steer Bun with, so it runs the tests
  // that are written for it. On any other build they skip themselves. The last two never do.
  ...(["hardened", "hardened-malloc"] as const).map((profile): Platform => ({
    os: "linux",
    arch: "x64",
    profile,
    distro: "debian",
    release: "13",
    tier: "latest",
    tests: [
      "aot/hardened",
      "aot/a-hardened-build",
      "aot/an-executable-that-cannot-read-its-own-file",
      "aot/compiled-code-mapping",
      "aot/executable-memory-filter",
      "aot/texts-that-tell-builds-apart",
      "js/bun/jsc/array-buffer-heap",
      ...(profile === "hardened-malloc"
        ? [
            "aot/cells-lie-apart-by-kind",
            "aot/workers-within-address-space-limit",
            "aot/decoded-strings-without-memory",
            "aot/heap-limit",
            "aot/loops-inside-a-try-that-fill-the-memory",
            "cli/check/errors-in-a-file-that-runs-out-of-stack",
          ]
        : []),
      "aot/the-build-under-test",
    ],
  })),
  { os: "linux", arch: "aarch64", distro: "ubuntu", release: "25.04", tier: "latest", shardsForPartOfAot: 26 },
  { os: "linux", arch: "x64", distro: "ubuntu", release: "25.04", tier: "latest", shardsForPartOfAot: 26 },
  { os: "linux", arch: "aarch64", abi: "musl", distro: "alpine", release: "3.23", tier: "latest" },
  { os: "linux", arch: "x64", abi: "musl", distro: "alpine", release: "3.23", tier: "latest" },
  { os: "windows", arch: "x64", release: "2019", tier: "oldest" },
  { os: "windows", arch: "aarch64", release: "11", tier: "latest" },
];

/** Pull requests build and test the other profiles. main and release branches do not: nothing ships them. */
const isInRelease = ({ profile }: Target) =>
  profile !== "asan" && profile !== "hardened" && profile !== "hardened-malloc";

function getPlatformKey(platform: Platform): string {
  const { distro, release } = platform;
  const target = getTargetKey(platform);
  const version = release.replace(/\./g, "");
  if (distro) {
    return `${target}-${distro}-${version}`;
  }
  return `${target}-${version}`;
}

/** `arch` is only printed here, and placeBinaryCheck() passes `<arch>-<abi>` as one. */
function getPlatformLabel(platform: Omit<Platform, "arch"> & { arch: string }): string {
  const { os, arch, baseline, profile, distro, release } = platform;
  let label = `${getBuildkiteEmoji(distro || os)} ${release} ${arch}`;
  if (baseline) {
    label += "-baseline";
  }
  if (profile && profile !== "release") {
    label += `-${profile}`;
  }
  return label;
}

/**
 * The image of scripts/build/ci-images/spec.ts that a platform's jobs run on.
 * Cross-compiled targets (Android, FreeBSD, macOS-cross) build on a Linux
 * image, whose bake installs their sysroots: no separate image is baked.
 */
function getImage(platform: Platform): BakedImage {
  const { os, arch, distro, release, abi, crossCompile } = platform;
  const hostOs = os === "freebsd" || crossCompile ? "linux" : os;
  const image = images.find(
    image =>
      image.os === hostOs &&
      image.arch === arch &&
      image.release === release &&
      (image.os === "windows" || (image.distro === distro && image.abi === (abi === "musl" ? "musl" : "gnu"))),
  );
  if (!image) {
    throw new Error(
      `No image for ${hostOs} ${arch} ${distro ?? ""} ${release} in scripts/build/ci-images/spec.ts (images: ${images.map(imageKey).join(", ")})`,
    );
  }
  return image;
}

function getImageKey(platform: Platform): string {
  return imageKey(getImage(platform));
}

/** The platform whose jobs run on `image`: what a machine started from it is asked for with. */
function getImagePlatform(image: BakedImage): Platform {
  return image.os === "windows"
    ? { os: "windows", arch: image.arch, release: image.release }
    : {
        os: "linux",
        arch: image.arch,
        distro: image.distro,
        release: image.release,
        ...(image.abi === "musl" ? { abi: "musl" as const } : {}),
      };
}

/**
 * The step a platform's jobs wait for when this build bakes their image
 * (`baking` is the keys of the images it bakes). darwin machines are not
 * started from an image.
 */
function getImageDependsOn(platform: Platform, baking: ReadonlySet<string>): string[] {
  if (platform.os === "darwin") {
    return [];
  }
  const key = getImageKey(platform);
  return baking.has(key) ? [`${key}-image`] : [];
}

/** Tells kinds of machine apart: the baseline and profile variants of a platform run on the same one. */
function getMachineKey({ os, arch, distro, release, abi }: Platform): string {
  return [os, arch, distro, release, abi].join("-");
}

function getImageLabel(platform: Platform): string {
  const { os, arch, distro, release } = platform;
  return `${getBuildkiteEmoji(distro || os)} ${release} ${arch}`;
}

/**
 * The images of scripts/build/ci-images/spec.ts, generated: each one's bake
 * directory is written under build/ci-images/, and its name is the hash of
 * that directory.
 */
const generatedImages = new Map<BakedImage, GeneratedImage>();
function getGeneratedImage(platform: Platform): { image: BakedImage; generated: GeneratedImage } {
  const image = getImage(platform);
  let generated = generatedImages.get(image);
  if (!generated) {
    generated = generateImage(image, process.cwd());
    generatedImages.set(image, generated);
  }
  return { image, generated };
}

function getImageName(platform: Platform): string {
  return getGeneratedImage(platform).generated.name;
}

/**
 * @link https://buildkite.com/docs/pipelines/configure/retry#retry-attributes-automatic-retry-attributes
 */
function getRetry(): Retry {
  return {
    manual: {
      permit_on_passed: true,
    },
    // Self-heal agent/infra loss, and only that. Conditions within one rule
    // are ANDed, so `signal_reason` scopes each rule to the failure mode it
    // names: `none` is an agent that dropped its connection mid-job,
    // `agent_stop` is a graceful agent restart mid-job, `process_run_error`
    // is the bootstrap failing before the command ever ran. A blanket
    // `exit_status: -1` / `255` also matches `cancel`, which is what a
    // `timeout_in_minutes` kill records, so a timed-out shard would be
    // re-queued just to time out again on the next agent. User-canceled
    // builds are state=canceled and never auto-retry regardless of these
    // rules.
    automatic: [
      { exit_status: -1, signal_reason: "none", limit: 1 },
      { signal_reason: "agent_stop", limit: 2 },
      { signal_reason: "process_run_error", limit: 1 },
    ],
  };
}

/**
 * @link https://buildkite.com/docs/pipelines/managing-priorities
 */
function getPriority(): number {
  if (isFork()) {
    return -1;
  }
  if (isReleaseBranch()) {
    return 3;
  }
  if (isMainBranch()) {
    return 2;
  }
  if (isMergeQueue()) {
    return 1;
  }
  return 0;
}

/**
 * Agents
 */

interface Ec2Options {
  /** `undefined` when getAzureVmSize() has no size for the machine asked for. */
  instanceType: string | undefined;
}

function getEc2Agent(platform: Platform, ec2Options: Ec2Options): Ec2Agent {
  const { os, arch, abi, distro, release, crossCompile } = platform;
  const { instanceType } = ec2Options;
  // Cross-compiled targets run on a Linux EC2 box; the agent tag must match
  // the host (`linux`), not the target.
  const hostOs = os === "freebsd" || crossCompile ? "linux" : os;
  return {
    os: hostOs,
    arch,
    abi,
    distro,
    release,
    robobun: true,
    robobun2: true,
    "image-name": getImageName(platform),
    "instance-type": instanceType,
    "preemptible": false,
  };
}

function getBuildAgent(platform: Platform): Ec2Agent {
  // Every build lane runs on the single debian-13 aarch64 host image
  // (buildHostPlatform) and cross-compiles to its target; the target's
  // os/arch only affect build args, not agent tags or image-name.
  // Lanes without LTO (see ltoDefault in scripts/build/config.ts) get 32 vCPUs.
  const nonLto = platform.profile === "asan";
  return getEc2Agent(buildHostPlatform, {
    // Replaces the c8g.4xlarge (C++) + r8g.2xlarge (cargo + ThinLTO link; r8g.4xlarge for asan) pair.
    instanceType: nonLto ? "r8g.8xlarge" : "r8g.4xlarge",
  });
}

function getTestAgent(platform: Platform): Agent {
  const { os, arch, profile, tier } = platform;

  if (os === "darwin") {
    // `release-tier` is emitted by scripts/agent.ts based on the box's macOS
    // major version. arm64 splits into `latest` (current macOS) + `previous`
    // (anything older). x64 is NOT tier-targeted — single entry, any Intel
    // box — because the tier split bottlenecked the smaller pool and Intel
    // can't run latest anyway.
    return {
      queue: tier === "beta" ? darwinBetaQueue : `test-${os}`,
      os,
      arch,
      ...(arch === "aarch64" && tier ? { "release-tier": tier } : {}),
    };
  }

  // TODO: delete this block when we upgrade to mimalloc v3
  if (os === "windows") {
    return getEc2Agent(platform, {
      instanceType: getAzureVmSize(os, arch, "test"),
    });
  }

  // musl: same vCPU as glibc but 2× RAM (m-family). The alpine images now bake
  // ~14 GB of build prefetch + ~6 GB of pre-pulled docker test images, and
  // the docker test containers (mysql/postgres on tmpfs) run alongside the
  // tests — c-family's 8 GB was the wrong side of tight.
  const musl = platform.abi === "musl";

  if (arch === "aarch64") {
    if (profile === "asan") {
      // ASAN needs ~1:8 shadow memory plus a 256 MB quarantine per process
      // plus LSan loading the binary's DWARF; the c-family's 16 GB OOMs the
      // agent. r-family has 4× the RAM at the same vCPU.
      return getEc2Agent(platform, {
        instanceType: "r8g.2xlarge",
      });
    }
    return getEc2Agent(platform, {
      instanceType: musl ? "m8g.xlarge" : "c8g.xlarge",
    });
  }

  if (profile === "asan") {
    // Same rationale as the aarch64 asan branch above. test/aot keeps every vCPU
    // busy: one of r8a is a core, one of r7i half a core.
    return getEc2Agent(platform, {
      instanceType: "r8a.2xlarge",
    });
  }
  // c8a is to c7i what r8a is to r7i. Alpine counts instructions, and trace-order orders the SIMD code that its processor picks.
  return getEc2Agent(platform, {
    instanceType: musl ? "m7i.xlarge" : platform.shardsForPartOfAot ? "c8a.xlarge" : "c7i.xlarge",
  });
}

/**
 * Steps
 */

/**
 * Build the scripts/build.ts argument list from a target's properties.
 * Replaces the old getBuildEnv (cmake -D env vars) + getBuildCommand
 * (--target passthrough) with direct build.ts flags.
 */
function getBuildArgs(target: Target, options: PipelineOptions): string {
  const { os, arch, abi, baseline, profile } = target;
  const { canary } = options;

  const args = ["--profile=ci-build"];

  // All build lanes share a debian-13 arm64 host, so host detection cannot
  // infer the target triple — always pass os/arch (and abi on linux).
  args.push(`--os=${os}`, `--arch=${arch}`);
  if (os === "linux") args.push(`--abi=${abi ?? "gnu"}`);

  if (baseline) args.push("--baseline=on");
  if (profile === "asan") args.push("--asan=on");
  if (profile === "hardened") args.push("--hardened=on");
  // The tests that are not written for a hardened build steer Bun with its environment.
  if (profile === "hardened-malloc") args.push("--hardened=on", "--hardened-malloc=on", "--lock-environment=off");

  if (canary === false) args.push("--canary=off");
  // What main builds is published as the canary (scripts/build/ENGINE.md, "Trust").
  if (isMainBranch()) args.push("--engine-store=off");

  return args.join(" ");
}

function getBuildCommand(target: Target, options: PipelineOptions): string {
  // Windows code signing is handled by a dedicated 'windows-sign' step after
  // all Windows builds complete — see getWindowsSignStep(). smctl is x64-only,
  // so signing on the build agent wouldn't work for ARM64 anyway.
  //
  // Literal `node` — ci.ts generates a pipeline that runs on a
  // different agent later, so process.execPath (the generator's path)
  // is wrong. PATH on the agent has node: the image's bake installs it.
  return `node scripts/build.ts ${getBuildArgs(target, options)}`;
}

/**
 * deps + C++ + Rust + link on one agent.
 */
function getBuildBunStep(platform: Platform, options: PipelineOptions): CommandStep {
  const { os, arch } = platform;
  // Best-effort nasm for BoringSSL's win-x64 assembly; images bake it, and the build's own error is clearer.
  const nasmSetup =
    os === "windows" && arch === "x64"
      ? [
          "which nasm || (apt-get update -qq && apt-get install -y -qq nasm) || dnf install -y -q nasm || yum install -y -q nasm || brew install nasm || true",
        ]
      : [];
  return {
    key: `${getTargetKey(platform)}-build-bun`,
    label: `${getTargetLabel(platform)} - build-bun`,
    agents: getBuildAgent(platform),
    retry: getRetry(),
    cancel_on_build_failing: isMergeQueue(),
    timeout_in_minutes: 60,
    env: {
      // Part of the key of the engine (scripts/build/engine-cache.ts).
      BUN_CI_IMAGE: getImageName(buildHostPlatform),
      // ASAN runtime settings — unrelated to build config, affects the
      // linked binary's startup during the smoke test.
      ASAN_OPTIONS: "allow_user_segv_handler=1:disable_coredump=0:detect_leaks=0",
    },
    command: [...nasmSetup, getBuildCommand(platform, options)],
  };
}

/**
 * Returns the artifact triplet for a platform, e.g. "bun-linux-aarch64" or "bun-linux-x64-musl-baseline".
 * Matches the naming convention in cmake/targets/BuildBun.cmake.
 */
function getTargetTriplet(platform: Target): string {
  const { os, arch, abi, baseline, profile } = platform;
  let triplet = `bun-${os}-${arch}`;
  if (abi === "musl") {
    triplet += "-musl";
  }
  if (abi === "android") {
    triplet += "-android";
  }
  if (baseline) {
    triplet += "-baseline";
  }
  if (profile === "hardened" || profile === "hardened-malloc") {
    triplet += `-${profile}`;
  }
  return triplet;
}

/**
 * Returns true if a platform needs QEMU-based baseline CPU verification.
 * x64 baseline builds verify no AVX/AVX2 instructions snuck in.
 * aarch64 builds verify no LSE/SVE instructions snuck in.
 */
function needsBaselineVerification(platform: Platform): boolean {
  const { os, arch, abi } = platform;
  // asan never ships. x64-android is emulator-only; aarch64-android keeps its
  // static LSE/SVE scan via --skip-emulation in getVerifyBaselineStep().
  if (!isInRelease(platform)) return false;
  if (os === "linux") return (arch === "x64" && abi !== "android") || arch === "aarch64";
  if (os === "windows") return arch === "x64";
  return false;
}

/**
 * Returns the emulator binary name for the given platform.
 * Linux uses QEMU user-mode; Windows uses Intel SDE.
 */
function getEmulatorBinary(platform: Platform): string {
  const { os, arch } = platform;
  // Intel SDE is baked into the Windows image (the `intelSde` tool of scripts/build/ci-images/spec.ts):
  // downloadmirror.intel.com sits behind a bot challenge
  // that blocks non-browser clients, so it cannot be downloaded at job time.
  if (os === "windows") return `${locations.intelSde}\\sde.exe`;
  // Baked into every Linux image (the `qemuUser` tool): a download in the step failed whenever github.com did.
  return locations.qemuUser[arch];
}

function hasWebKitChanges(options: PipelineOptions): boolean {
  const { changedFiles = [] } = options;
  // Kept pointing at the removed SetupWebKit.cmake (always false) until
  // verify-baseline.ts's --jit-stress path is fixed: it runs wasm fixtures
  // without BUN_FEATURE_FLAG_INTERNAL_FOR_TESTING / parsed //@ flags, so
  // fixtures using wasm-GC types (bbq-osr-with-exceptions,
  // omg-tail-call-clobber-scratch-register) fail to parse under it.
  return changedFiles.some(file => file.includes("SetupWebKit.cmake"));
}

/**
 * Host platform the verify-baseline step runs on — per-TARGET-arch, not the
 * shared arm64 build host. Reuses test-fleet images (debian-13 / win-2019) so
 * no extra bake is needed; getPipeline() keys its image depends_on on this.
 */
function getVerifyBaselineHost(platform: Platform): Platform {
  const { os, arch, abi } = platform;
  if (os === "windows") return { os: "windows", arch, release: "2019" };
  if (abi === "musl") return { os: "linux", arch, abi: "musl", distro: "alpine", release: "3.23" };
  return { os: "linux", arch, distro: "debian", release: "13" };
}

function getVerifyBaselineStep(platform: Platform, options: PipelineOptions): CommandStep {
  const { os, abi } = platform;
  const targetKey = getTargetKey(platform);
  const triplet = getTargetTriplet(platform);
  const emulator = getEmulatorBinary(platform);
  const jitStressFlag = hasWebKitChanges(options) ? " --jit-stress" : "";
  // Android binaries need /system/bin/linker64 + a bionic sysroot, neither of which exist on the
  // build host, so qemu-user cannot load them; only the static instruction scan is meaningful.
  const skipEmulationFlag = abi === "android" ? " --skip-emulation" : "";

  // Scan bun-profile, not bun. The stripped binary has no .symtab (ELF) and
  // no companion .pdb (PE) — the static scanner would emit <no-symbol@addr>
  // for everything and none of the allowlist entries would match. bun-profile
  // has identical .text so violation results are the same, just attributable.
  const profileDir = `${triplet}-profile`;
  const profileExe = os === "windows" ? "bun-profile.exe" : "bun-profile";

  const setupCommands =
    os === "windows"
      ? [
          // cmd.exe batch does not stop on error: without `|| exit /b 1` a
          // failed line is ignored and only the last command's exit code
          // becomes the step result.
          `echo Downloading build artifacts...`,
          `buildkite-agent artifact download ${profileDir}.zip . --step ${targetKey}-build-bun || exit /b 1`,
          `echo Extracting ${profileDir}.zip...`,
          `tar -xf ${profileDir}.zip || exit /b 1`,
        ]
      : [
          `buildkite-agent artifact download '${profileDir}.zip' . --step ${targetKey}-build-bun`,
          `unzip -o '${profileDir}.zip'`,
          `chmod +x ${profileDir}/${profileExe}`,
        ];

  // verify-baseline is not a build lane: it stays on a host whose arch matches
  // the TARGET, because an image has the qemu-user of its own arch only
  // (the link agent is now always arm64 and has no qemu-x86_64).
  const host = getVerifyBaselineHost(platform);
  const agents =
    os === "windows"
      ? getEc2Agent(host, { instanceType: getAzureVmSize("windows", platform.arch) })
      : getEc2Agent(host, {
          instanceType: platform.arch === "aarch64" ? "r8g.2xlarge" : "r7i.2xlarge",
        });

  return {
    key: `${targetKey}-verify-baseline`,
    label: `${getTargetLabel(platform)} - verify-baseline`,
    depends_on: [`${targetKey}-build-bun`],
    agents,
    retry: getRetry(),
    cancel_on_build_failing: isMergeQueue(),
    timeout_in_minutes: hasWebKitChanges(options) ? 30 : 10,
    command: [
      ...setupCommands,
      `cargo build --release --manifest-path scripts/verify-baseline-static/Cargo.toml${os === "windows" ? " || exit /b 1" : ""}`,
      `bun scripts/verify-baseline.ts --binary ${profileDir}/${profileExe} --arch ${platform.arch} --emulator ${emulator}${skipEmulationFlag}${jitStressFlag}`,
    ],
  };
}

/**
 * The targets that link with a symbol ordering file (flags.ts `usesOrderFile`),
 * and the test machine each is traced on. No build traces its own binary: a
 * `-trace-order` step runs after the build on a machine of the target's own
 * architecture, downloads the build's `bun-profile`, traces it, and uploads the
 * `.order` artifact that later builds' `inheritOrderFile()` picks up: every
 * build, of main or of a pull request, links against the most recent one.
 *
 * The `on` platforms are entries of `testPlatforms`, so the step runs on an
 * image that exists. The windows tracer is built on the test VM for whichever
 * architecture it is running on (scripts/orderfile/functrace-windows.c), so each
 * windows target traces on its own arch's fleet.
 */
const traceOrderTargets: { os: Os; arch: Arch; on: Platform }[] = [
  { os: "darwin", arch: "aarch64", on: { os: "darwin", arch: "aarch64", release: "26", tier: "latest" } },
  { os: "linux", arch: "x64", on: { os: "linux", arch: "x64", distro: "debian", release: "13" } },
  { os: "linux", arch: "aarch64", on: { os: "linux", arch: "aarch64", distro: "debian", release: "13" } },
  { os: "windows", arch: "x64", on: { os: "windows", arch: "x64", release: "2019", tier: "oldest" } },
  { os: "windows", arch: "aarch64", on: { os: "windows", arch: "aarch64", release: "11", tier: "latest" } },
];

/**
 * Trace the symbol order file for a target on a machine of its own
 * architecture, so the next build's `inheritOrderFile()` has something to download.
 *
 * Every target is linked on the aarch64 `buildHostPlatform`, which cannot run
 * most of them. This step runs on the target-arch test fleet,
 * downloads that lane's unstripped `bun-profile`, runs it under `scripts/
 * orderfile/generate.ts` (the traced binary doubles as the interpreter), and
 * uploads the result.
 *
 * Main only: every build, of any branch or pull request, inherits from main's
 * builds, so a trace anywhere else has no consumer. Soft-fail: the order file
 * is an optimization, and a broken tracer must not fail a build.
 *
 * Windows agents run commands under cmd.exe (see getVerifyBaselineStep for the
 * `|| exit /b 1` convention). The generator compiles the tracer there, which
 * takes clang-cl or a Visual Studio environment; the image has both, and
 * vs-shell.ps1 provides the latter the same way it does for the test runner.
 * The profile zip carries the two maps the generator resolves addresses with
 * (packageAndUpload in scripts/build/ci.ts; scripts/orderfile/windows-symbols.ts).
 */
function getTraceOrderStep(target: Target, tracePlatform: Platform, options: PipelineOptions): CommandStep {
  const { os } = target;
  const targetKey = getTargetKey(target);
  const triplet = getTargetTriplet(target);
  const profileDir = `${triplet}-profile`;
  const generate = `scripts/orderfile/generate.ts --build-dir=${profileDir} --out=${triplet}.order`;
  return {
    key: `${targetKey}-trace-order`,
    label: `${getTargetLabel(target)} - trace-order`,
    depends_on: [`${targetKey}-build-bun`],
    agents: getTestAgent(tracePlatform),
    retry: getRetry(),
    cancel_on_build_failing: isMergeQueue(),
    soft_fail: true,
    timeout_in_minutes: 15,
    command:
      os === "windows"
        ? [
            `buildkite-agent artifact download ${profileDir}.zip . --step ${targetKey}-build-bun || exit /b 1`,
            `tar -xf ${profileDir}.zip || exit /b 1`,
            `pwsh -NoProfile -File .\\scripts\\vs-shell.ps1 .\\${profileDir}\\bun-profile.exe ${generate} || exit /b 1`,
            `buildkite-agent artifact upload ${triplet}.order`,
          ]
        : [
            `buildkite-agent artifact download '${profileDir}.zip' . --step ${targetKey}-build-bun`,
            `unzip -o '${profileDir}.zip'`,
            `chmod +x ${profileDir}/bun-profile`,
            `./${profileDir}/bun-profile ${generate}`,
            `buildkite-agent artifact upload '${triplet}.order'`,
          ],
  };
}

/** Where `cargo test` runs. An entry of `testPlatforms`, so the step runs on an image that exists. */
const cargoTestPlatform: Platform = { os: "linux", arch: "x64", distro: "debian", release: "13" };

/**
 * The unit tests of the Rust crates that link without JavaScriptCore and Bun's C++ (scripts/rust-test.ts). Some hand what the
 * front end writes to the engine, which is `testaot` of the build.
 */
function getCargoTestStep(buildId: string | undefined): CommandStep {
  const buildStep = `${getTargetKey(cargoTestPlatform)}-build-bun`;
  const triplet = getTargetTriplet(cargoTestPlatform);
  const profileDir = `${triplet}-profile`;
  const from = `--step ${buildStep}${buildId ? ` --build ${buildId}` : ""}`;
  return {
    key: `${getPlatformKey(cargoTestPlatform)}-cargo-test`,
    label: `${getPlatformLabel(cargoTestPlatform)} - cargo-test`,
    depends_on: buildId ? [] : [buildStep],
    agents: getEc2Agent(cargoTestPlatform, { instanceType: "c7i.4xlarge" }),
    retry: getRetry(),
    cancel_on_build_failing: isMergeQueue(),
    timeout_in_minutes: 30,
    command: [
      `buildkite-agent artifact download '${profileDir}.zip' . ${from}`,
      `buildkite-agent artifact download 'test-tools-${triplet}.zip' . ${from}`,
      `unzip -o '${profileDir}.zip' '${profileDir}/bun-profile'`,
      `unzip -o 'test-tools-${triplet}.zip' '${profileDir}/testaot'`,
      `chmod +x ${profileDir}/testaot ${profileDir}/bun-profile`,
      // ($$ is a literal $ after pipeline-upload interpolation.)
      `TESTAOT="$$PWD/${profileDir}/testaot" BUN_UNDER_TEST="$$PWD/${profileDir}/bun-profile" bun run rust:test`,
    ],
  };
}

/** The unit tests of the Rust crates that only run on Windows (scripts/rust-test.ts). They need nothing of the build. */
function getWindowsCargoTestStep(platform: Platform): CommandStep {
  return {
    key: `${getPlatformKey(platform)}-cargo-test`,
    label: `${getPlatformLabel(platform)} - cargo-test`,
    agents: getTestAgent(platform),
    retry: getRetry(),
    cancel_on_build_failing: isMergeQueue(),
    timeout_in_minutes: 15,
    command: "pwsh -NoProfile -File .\\scripts\\vs-shell.ps1 bun run rust:test",
  };
}

function runsJscTests({ changedFiles = [], skipTests, testFiles }: PipelineOptions): boolean {
  if (/\[jsc tests?\]/i.test(getCommitMessage() ?? "")) return true;
  if (!isPullRequest() || skipTests || testFiles?.length) return false;
  // The list is empty when GitHub did not answer.
  const isComplete = changedFiles.length > 0 && changedFiles.length < maxPullRequestFiles;
  return !isComplete || changedFiles.some(affectsJscTests);
}

/** JavaScriptCore's own tests (vendor/jsc/README.md). They link their programs themselves, so build-bun takes no longer. */
function getJscTestSteps(built: Platform[], options: PipelineOptions, baking: ReadonlySet<string>): CommandStep[] {
  const script = "node scripts/jsc-test.ts";
  const programs = ["jsc", "testaot", "testFFI", "testb3", "testair", "testmasm", "TestWTF"];
  const files = [`${jscTestsPath}/build.json`, ...programs.map(name => `build/release/${name}`)];
  const on = (host: Platform, instanceType: string, ...dependsOn: string[]) => ({
    agents: getEc2Agent(host, { instanceType }),
    depends_on: [...dependsOn, ...getImageDependsOn(host, baking)],
    env: { ...getBuildBunStep(host, options).env, BUN_BUILD_CACHE_DIR: "build/release/cache" },
    retry: getRetry(),
    timeout_in_minutes: 60,
    artifact_paths: [`${jscTestsPath}/logs/*`],
  });
  const lanes: Platform[] = [
    cargoTestPlatform,
    { ...cargoTestPlatform, profile: "hardened" },
    buildHostPlatform,
    // The one that signs return addresses.
    { ...buildHostPlatform, profile: "hardened-malloc" },
  ];
  const steps = lanes.flatMap((lane): CommandStep[] => {
    const build = `${getTargetKey(lane)}-jsc-build`;
    return [
      {
        ...on(buildHostPlatform, "r8g.4xlarge"),
        key: build,
        label: `${getTargetLabel(lane)} - jsc-build`,
        command: [
          `${script} --build-only ${getBuildArgs(lane, options)}`,
          `buildkite-agent artifact upload '${files.join(";")}'`,
          `${script} --no-build --suite=checks`,
        ],
      },
      {
        // JSTests take up to 2 GB a core.
        ...on(lane, lane.arch === "x64" ? "r8a.2xlarge" : "r8g.4xlarge", build),
        key: `${getTargetKey(lane)}-jsc-test`,
        label: `${getTargetLabel(lane)} - jsc-test`,
        // Also when one of the checks failed, but not when the bake of its image did.
        allow_dependency_failure: getImageDependsOn(lane, baking).length === 0,
        command: [
          // Not into the checkout: it is named build too, and the agent takes the two for one directory.
          "mkdir -p tmp/jsc",
          ...files.map(file => `buildkite-agent artifact download ${file} tmp/jsc --step ${build}`),
          "cp -rlf tmp/jsc/build .",
          "chmod +x build/release/*",
          `${script} --no-build --skip=checks`,
        ],
      },
    ];
  });

  const shipped = built
    .filter(({ os, profile = "release" }) => os !== "windows" && profile === "release")
    .map(platform => ({ step: `${getTargetKey(platform)}-build-bun`, name: `${getTargetTriplet(platform)}-profile` }));
  if (shipped.length === 0) return steps;
  return steps.concat({
    ...on(buildHostPlatform, "c8g.xlarge", ...shipped.map(({ step }) => step)),
    key: "jsc-symbols",
    label: "jsc-symbols",
    command: [
      ...shipped.flatMap(({ step, name }) => [
        `buildkite-agent artifact download ${name}.zip . --step ${step}`,
        `unzip -oq ${name}.zip ${name}/bun-profile`,
        `rm ${name}.zip`,
      ]),
      `${script} ${shipped.map(({ name }) => `--symbols=${name}/bun-profile`).join(" ")}`,
    ],
  });
}

interface TestOptions {
  buildId?: string | undefined;
  testFiles?: string[] | undefined;
}

function getTestBunStep(platform: Platform, options: PipelineOptions, testOptions: TestOptions = {}): CommandStep {
  const { os, profile } = platform;
  const { buildId, testFiles } = testOptions;

  const args = [`--step=${getTargetKey(platform)}-build-bun`];
  if (buildId) {
    args.push(`--build-id=${buildId}`);
  }

  if (testFiles?.length) {
    args.push(...testFiles.map(testFile => `--include=${testFile}`));
  } else if (platform.tests) {
    args.push(...platform.tests.map(test => `--include=${test}`), "--vendor=false");
  } else {
    // platform-independent tsc check; runs in .github/workflows/bun-types.yml instead
    args.push("--exclude=integration/bun-types");
    // source-tree lints and build-script unit tests that never touch the built
    // binary; run in .github/workflows/source-lints.yml instead
    args.push("--exclude=internal/source-lints");
    args.push(...(platform.excludeTests ?? []).map(test => `--exclude=${test}`));
  }

  const depends: string[] = [];
  if (!buildId) {
    depends.push(`${getTargetKey(platform)}-build-bun`);
  }

  return {
    key: `${getPlatformKey(platform)}-test-bun`,
    label: `${getPlatformLabel(platform)} - test-bun`,
    depends_on: depends,
    agents: getTestAgent(platform),

    // No automatic retry on the beta tier: agent loss would re-queue the
    // job onto a single-box queue with nobody to take it, and a job that
    // never starts is not something soft_fail can convert.
    retry: platform.tier === "beta" ? { manual: { permit_on_passed: true }, automatic: false } : getRetry(),
    cancel_on_build_failing: isMergeQueue(),
    // One beta box: one shard. soft_fail keeps a failing run from
    // failing the build, and the lane is never added on the merge queue
    // (see betaDarwinTestPlatforms). One window stays open: the box was
    // connected at upload but drops off during the build wait, so the
    // step sits `scheduled` with nobody to take it. That holds only this
    // PR's own build, and a cancel clears it.
    parallelism:
      platform.tier === "beta" || platform.tests
        ? 1
        : os === "darwin"
          ? platform.excludeTests
            ? 2
            : 4
          : os === "windows"
            ? 8
            : (profile !== "asan" && platform.shardsForPartOfAot) || 20,
    ...(platform.tier === "beta" ? { soft_fail: true } : {}),
    // The beta lane runs the whole suite as one shard on one box (~35 min).
    // The runner ends a batch 5 minutes before the limit.
    timeout_in_minutes: platform.tier === "beta" ? 60 : 45,
    env: {
      ASAN_OPTIONS: "allow_user_segv_handler=1:disable_coredump=0:detect_leaks=0",
      // Platform smoke check: runner.node.ts asserts the agent matches what
      // this step targets before running any test (see assertExpectedPlatform).
      // `release` is only asserted where the lane pins an exact version:
      // darwin aarch64 "previous" and darwin x64 intentionally float across
      // macOS versions, and the windows "2019" label doesn't match the
      // kernel-style version the agent reports.
      EXPECTED_PLATFORM_OS: platform.os,
      EXPECTED_PLATFORM_ARCH: platform.arch,
      ...(platform.abi ? { EXPECTED_PLATFORM_ABI: platform.abi } : {}),
      ...(platform.os === "linux" && platform.distro ? { EXPECTED_PLATFORM_DISTRO: platform.distro } : {}),
      ...(platform.os === "linux" ||
      (platform.os === "darwin" && platform.arch === "aarch64" && platform.tier === "latest")
        ? { EXPECTED_PLATFORM_RELEASE: platform.release }
        : {}),
      // The build, which test/aot/the-build-under-test-is-the-one-its-step-names.test.ts asks the Bun about. Whether the
      // build behind `buildId` is a canary is not known here.
      ...(profile ? { EXPECTED_PLATFORM_PROFILE: profile } : {}),
      ...(options.canary && !buildId ? { EXPECTED_PLATFORM_CANARY: "1" } : {}),
    },
    command:
      os === "windows"
        ? `pwsh -NoProfile -File .\\scripts\\vs-shell.ps1 node .\\scripts\\runner.node.ts ${args.join(" ")}`
        : os === "darwin"
          ? // The command hook installed on the tart hosts (scripts/darwin-ci/hooks/command.ts)
            // recognises a test step by this file name. runner.node.mjs only
            // imports runner.node.ts; call that directly once the hosts have a
            // hook that knows the new name.
            `./scripts/runner.node.mjs ${args.join(" ")}`
          : `./scripts/runner.node.ts ${args.join(" ")}`,
  };
}

/**
 * CI machine images
 * -----------------
 * Build and test machines boot from images baked ahead of time (AWS AMIs for
 * Linux, Azure Compute Gallery images for Windows). What is on an image is
 * described in scripts/build/ci-images/spec.ts, and an image's name is
 * `<key>-<hash>`, where the hash covers everything its bake runs.
 *
 * To change what is installed on a CI machine, edit that file. The names of
 * the images it affects change with it; a build that
 * needs a name that does not exist yet bakes it first, and every later build
 * (the PR's next push, `main` after the merge) finds it by name.
 *
 * Only builds of this repository's own branches can bake: a bake runs the
 * branch's code on a machine that becomes everyone's image.
 *
 * @returns steps for the `images` group; the last one's key is
 *   `${getImageKey(platform)}-image`, which is what dependents wait on: it has passed once the image exists.
 */
function getImageSteps(
  platform: Platform,
  image: BakedImage,
  { key, name }: GeneratedImage,
  state: ImageState,
): CommandStep[] {
  const downloadBakeDirectory = `buildkite-agent artifact download "${bakeDirectory(key)}/*" .`;
  // What the bake installed, to read from the build's page without starting a machine from the image.
  const record = `${bakeDirectory(key)}/${imageRecordName}`;
  const uploadRecord = `buildkite-agent artifact upload ${record}`;
  const bakeTimeout = 3 * 60;

  // Another build found the name missing a moment ago and is baking it.
  const waitStep: CommandStep = {
    key: `${key}-image`,
    label: `${getImageLabel(platform)} - wait-for-image`,
    agents: { queue: "build-image" },
    retry: getRetry(),
    cancel_on_build_failing: isMergeQueue(),
    command: `node ./scripts/ci-image.ts wait-image --os=${image.os} --name=${name} --timeout-minutes=${bakeTimeout - 10}`,
    timeout_in_minutes: bakeTimeout,
  };
  if (state === "pending") {
    return [waitStep];
  }

  if (image.os === "windows") {
    // Packer drives the bake on Azure from the hosted queue.
    return [
      {
        ...waitStep,
        label: `${getImageLabel(platform)} - bake-image`,
        // One command, so that a cancel reaches Packer (see bakeWindowsImage).
        command: `node ./scripts/ci-image.ts bake-image --key=${key} --name=${name} --timeout-minutes=${bakeTimeout - 10}`,
      },
    ];
  }

  // A Linux image bakes ON a fresh machine of its base image, requested with
  // the `bake` agent tag: bootstrap.sh provisions it, so this step's log is
  // the bake's log, and the machine is imaged as `image-name` once the step
  // passes. The wait step after it keeps the key dependents wait on.
  const bakeStep: CommandStep = {
    key: `${key}-bake-image`,
    label: `${getImageLabel(platform)} - bake-image`,
    agents: {
      ...getEc2Agent(platform, { instanceType: image.arch === "aarch64" ? "t4g.large" : "t3.large" }),
      "bake": true,
      "base-image": image.base.name,
      "base-image-owner": image.base.owner,
    },
    retry: getRetry(),
    cancel_on_build_failing: isMergeQueue(),
    // ($$ is a literal $ after pipeline-upload interpolation.)
    command: [
      downloadBakeDirectory,
      `$$([ "$$(id -u)" = 0 ] || echo sudo -n) sh ${bakeDirectory(key)}/bootstrap.sh "$$BUILDKITE_COMMIT" ${name}`,
      `cp ${locations.imageRecord.linux} ${record}`,
      uploadRecord,
    ],
    timeout_in_minutes: bakeTimeout,
  };
  return [bakeStep, { ...waitStep, depends_on: [bakeStep.key] }];
}

const windowsSignPlatform: Platform = { os: "windows", arch: "x64", release: "2019" };

/** The zips of a build-bun step that are released: <triplet>-profile.zip and <triplet>.zip */
function getBuildArtifacts(platforms: Platform[]): { artifact: string; step: string }[] {
  return platforms.flatMap(platform =>
    ["-profile.zip", ".zip"].map(suffix => ({
      artifact: `${getTargetTriplet(platform)}${suffix}`,
      step: `${getTargetKey(platform)}-build-bun`,
    })),
  );
}

/**
 * Batch-signs all Windows artifacts on an x64 agent (`windowsSignPlatform`).
 * DigiCert smctl is x64-only and silently fails under ARM64 emulation, so
 * signing must happen here instead of inline during each build. Re-uploads
 * signed zips with the same names so the release step picks them up
 * transparently.
 */
function getWindowsSignStep(windowsPlatforms: Platform[]): CommandStep {
  const artifacts = getBuildArtifacts(windowsPlatforms);

  // The build platforms themselves are cross-compiled on Linux, so the agent
  // here is explicitly a native Windows box.
  return {
    key: "windows-sign",
    label: `${getBuildkiteEmoji("windows")} sign`,
    depends_on: windowsPlatforms.map(p => `${getTargetKey(p)}-build-bun`),
    agents: getEc2Agent(windowsSignPlatform, {
      instanceType: getAzureVmSize("windows", "x64", "test"),
    }),
    retry: getRetry(),
    cancel_on_build_failing: isMergeQueue(),
    // smctl runs signtool.exe, which is only in PATH in a Visual Studio environment.
    command: [
      `pwsh -NoProfile -File .\\scripts\\vs-shell.ps1 pwsh -NoProfile -File .\\.buildkite\\scripts\\sign-windows-artifacts.ps1 ` +
        `-Artifacts ${artifacts.map(({ artifact }) => artifact).join(",")} ` +
        `-BuildSteps ${artifacts.map(({ step }) => step).join(",")}`,
    ],
  };
}

/** Signs the macOS artifacts on a Buildkite-hosted Mac, and re-uploads the zips with the same names. */
function getDarwinSignStep(darwinPlatforms: Platform[]): CommandStep {
  const artifacts = getBuildArtifacts(darwinPlatforms).map(({ artifact, step }) => `${artifact}=${step}`);
  return {
    key: "darwin-sign",
    label: `${getBuildkiteEmoji("darwin")} sign`,
    depends_on: darwinPlatforms.map(p => `${getTargetKey(p)}-build-bun`),
    agents: { queue: "release-darwin" },
    retry: getRetry(),
    timeout_in_minutes: 30,
    command: `node .buildkite/scripts/sign-darwin-artifacts.ts ${artifacts.join(" ")}`,
  };
}

/**
 * Aggregates stripped-binary sizes from every release build, compares them
 * against the latest main build's binary-sizes.json, and fails if any grew
 * past the threshold. Runs on PR builds (comparison) and main (record-only,
 * to produce the baseline artifact).
 */
function getBinarySizeStep(
  releasePlatforms: Platform[],
  options: PipelineOptions,
  { recordOnly = false, imageDependsOn }: { recordOnly?: boolean; imageDependsOn: string[] },
): CommandStep {
  const targets = releasePlatforms.map(p => ({ triplet: getTargetTriplet(p) }));
  const args = [`--targets '${JSON.stringify(targets)}'`, `--threshold-mb ${BINARY_SIZE_THRESHOLD_MB}`];
  if (recordOnly) args.push("--no-fail");
  if (!options.canary) args.push("--release");

  return {
    key: "binary-size",
    label: `${getBuildkiteEmoji("package")} binary-size`,
    agents: getEc2Agent(buildHostPlatform, { instanceType: "c8g.large" }),
    depends_on: [...imageDependsOn, ...releasePlatforms.map(p => `${getTargetKey(p)}-build-bun`)],
    // Sizes are still reported for the targets that built when one did not.
    // Not when this build bakes the image this step's machine starts from: a
    // failed bake would leave it waiting for a machine that cannot start.
    allow_dependency_failure: imageDependsOn.length === 0,
    soft_fail: !!options.skipSizeCheck,
    retry: {
      manual: { permit_on_passed: true },
      automatic: [{ exit_status: "*", limit: 2 }],
    },
    cancel_on_build_failing: isMergeQueue(),
    command: `bun scripts/binary-size.ts ${args.join(" ")}`,
  };
}

const BINARY_SIZE_THRESHOLD_MB = 0.5;

function getReleaseStep(releasePlatforms: Platform[], kind: "canary" | "draft"): CommandStep {
  return {
    key: "release",
    label: getBuildkiteEmoji("rocket"),
    agents: getEc2Agent(buildHostPlatform, { instanceType: "c8g.large" }),
    depends_on: releasePlatforms.map(platform => `${getTargetKey(platform)}-build-bun`),
    timeout_in_minutes: 30,
    command: `node .buildkite/scripts/upload-release.ts ${kind}`,
  };
}

interface Pipeline {
  steps?: Step[];
  priority?: number;
}

/**
 * The agent tags a step targets. JSON.stringify() drops the `undefined` ones.
 */
type Agent = Ec2Agent | QueueAgent;

/** A machine created for the job from `image-name` and `instance-type`. */
interface Ec2Agent {
  os: Os;
  arch: Arch;
  abi: Abi | undefined;
  distro: Distro | undefined;
  release: string;
  robobun: boolean;
  robobun2: boolean;
  "image-name": string;
  "instance-type": string | undefined;
  preemptible: boolean;
  /**
   * Image the machine as `image-name` once the step passes (see
   * getImageSteps), starting it from `base-image`, an exact image name of the
   * account `base-image-owner`.
   */
  bake?: boolean;
  "base-image"?: string;
  "base-image-owner"?: string;
}

/** A standing agent: the hosted queues, and the bare-metal darwin test fleet. */
interface QueueAgent {
  queue: string | undefined;
  os?: Os;
  arch?: Arch;
  "release-tier"?: Tier;
}

/**
 * @link https://buildkite.com/docs/pipelines/configure/retry
 */
interface Retry {
  manual: { permit_on_passed: boolean };
  automatic: AutomaticRetry[] | false;
}

interface AutomaticRetry {
  exit_status?: number | "*";
  signal_reason?: "none" | "agent_stop" | "process_run_error";
  limit: number;
}

type Step = GroupStep | CommandStep | BlockStep;

interface GroupStep {
  key: string;
  group: string;
  steps: CommandStep[];
  depends_on?: string[];
}

/**
 * @link https://buildkite.com/docs/pipelines/command-step
 */
interface CommandStep {
  key: string;
  label?: string;
  agents?: Agent;
  env?: Record<string, string | number>;
  command: string | string[];
  depends_on?: string[];
  allow_dependency_failure?: boolean;
  retry?: Retry;
  cancel_on_build_failing?: boolean;
  soft_fail?: boolean;
  parallelism?: number;
  artifact_paths?: string[];
  timeout_in_minutes?: number;
}

interface BlockStep {
  key: string;
  block: string;
  blocked_state?: "passed" | "failed" | "running";
  fields?: (SelectInput | TextInput)[];
}

interface TextInput {
  key: string;
  text: string;
  required?: boolean;
  hint?: string;
}

interface SelectInput {
  key: string;
  select: string;
  default?: string | string[];
  required?: boolean;
  multiple?: boolean;
  hint?: string;
  options?: SelectOption[];
}

interface SelectOption {
  label: string;
  value: string;
}

/**
 * An on/off option. From a commit subject it is the text of the `[tag]` that
 * turned it on, or `false`; from the options step of a manual build it is what
 * parseBoolean() made of the answer.
 */
type OptionFlag = string | boolean | undefined;

interface PipelineOptions {
  skipEverything?: OptionFlag;
  skipBuilds?: OptionFlag;
  skipTests?: OptionFlag;
  skipSizeCheck?: OptionFlag;
  forceBuilds?: OptionFlag;
  canary?: boolean;
  buildPlatforms?: Platform[];
  testPlatforms?: Platform[];
  testFiles?: string[] | undefined;
  changedFiles?: string[];
}

function getStepWithDependsOn<T extends GroupStep | CommandStep>(step: T, ...dependsOn: (string | undefined)[]): T {
  const { depends_on: existingDependsOn = [] } = step;
  return {
    ...step,
    depends_on: [...existingDependsOn, ...dependsOn.filter((key): key is string => Boolean(key))],
  };
}

function getOptionsStep(): BlockStep {
  const booleanOptions: SelectOption[] = [
    {
      label: `${getEmoji("true")} Yes`,
      value: "true",
    },
    {
      label: `${getEmoji("false")} No`,
      value: "false",
    },
  ];

  return {
    key: "options",
    block: getBuildkiteEmoji("clipboard"),
    blocked_state: "running",
    fields: [
      {
        key: "canary",
        select: "If building, is this a canary build?",
        hint: "Releases are built from release/bun-vX.Y.Z branches, which do not ask",
        required: false,
        default: "true",
        options: booleanOptions,
      },
      {
        key: "skip-builds",
        select: "Do you want to skip the build?",
        hint: "If true, artifacts will be downloaded from the last successful build",
        required: false,
        default: "false",
        options: booleanOptions,
      },
      {
        key: "skip-tests",
        select: "Do you want to skip the tests?",
        required: false,
        default: "false",
        options: booleanOptions,
      },
      {
        key: "force-builds",
        select: "Do you want to force run the build?",
        hint: "If true, the build will run even if no source files have changed",
        required: false,
        default: "false",
        options: booleanOptions,
      },
      {
        key: "build-profiles",
        select: "If building, which profiles do you want to build?",
        required: false,
        multiple: true,
        default: ["release"],
        options: [
          {
            label: `${getEmoji("release")} Release`,
            value: "release",
          },
          {
            label: `${getEmoji("assert")} Release with Assertions`,
            value: "assert",
          },
          {
            label: `${getEmoji("asan")} Release with ASAN`,
            value: "asan",
          },
          {
            label: `${getEmoji("debug")} Debug`,
            value: "debug",
          },
        ],
      },
      {
        key: "build-platforms",
        select: "If building, which platforms do you want to build?",
        hint: "If this is left blank, all platforms are built",
        required: false,
        multiple: true,
        default: [],
        options: buildPlatforms.map(platform => {
          const { os, arch, abi, baseline } = platform;
          let label = `${getEmoji(os)} ${arch}`;
          if (abi) {
            label += `-${abi}`;
          }
          if (baseline) {
            label += `-baseline`;
          }
          return {
            label,
            value: getTargetKey(platform),
          };
        }),
      },
      {
        key: "test-platforms",
        select: "If testing, which platforms do you want to test?",
        hint: "If this is left blank, all platforms are tested",
        required: false,
        multiple: true,
        default: [],
        // One option per distinct image — the baseline/profile variants collapse
        // into the first (plain) entry since profiles come from `build-profiles`.
        // The option value must be that entry's *platform* key: it's what
        // getPipelineOptions() resolves through testPlatformsMap, and the image
        // key isn't a platform key.
        options: testPlatforms
          .filter(
            (platform, index, array) => index === array.findIndex(p => getMachineKey(p) === getMachineKey(platform)),
          )
          .map(platform => {
            const { os, arch, abi, distro, release } = platform;
            let label = `${getEmoji(os)} ${arch}`;
            if (abi) {
              label += `-${abi}`;
            }
            if (distro) {
              label += ` ${distro}`;
            }
            if (release) {
              label += ` ${release}`;
            }
            return {
              label,
              value: getPlatformKey(platform),
            };
          }),
      },
      {
        key: "test-files",
        text: "If testing, which files do you want to test?",
        hint: "If specified, only run test paths that include the list of strings (e.g. 'test/js', 'test/cli/hot/watch.ts')",
        required: false,
      },
    ],
  };
}

function getOptionsApplyStep(): CommandStep {
  const command = getEnv("BUILDKITE_COMMAND");
  return {
    key: "options-apply",
    label: getBuildkiteEmoji("gear"),
    command: `${command} --apply`,
    depends_on: ["options"],
    agents: {
      queue: process.env.BUILDKITE_AGENT_META_DATA_QUEUE,
    },
  };
}

/**
 * The platform behind a key picked in a manual build's options step. The step
 * offers every build platform, but main does not build asan, so a picked key
 * can be one this build does not have.
 */
function getSelectedPlatform(platforms: Map<string, Platform>, key: string): Platform {
  const platform = platforms.get(key);
  if (!platform) {
    throw new Error(
      `Platform "${key}" is not available in this build (available: ${[...platforms.keys()].join(", ")})`,
    );
  }
  return platform;
}

function getPipelineOptions(): PipelineOptions | undefined {
  if (isReleaseBuild()) {
    checkRelease();
    return { canary: false, buildPlatforms: buildPlatforms.filter(isInRelease), testPlatforms };
  }

  const isManual = isBuildManual();
  if (isManual && !process.argv.includes("--apply")) {
    return;
  }

  let filteredBuildPlatforms = buildPlatforms;
  if (isMainBranch()) {
    filteredBuildPlatforms = buildPlatforms.filter(isInRelease);
  }

  const buildPlatformsMap = new Map(filteredBuildPlatforms.map(platform => [getTargetKey(platform), platform]));
  const testPlatformsMap = new Map(testPlatforms.map(platform => [getPlatformKey(platform), platform]));

  if (isManual) {
    const { fields } = getOptionsStep();
    const keys = fields?.map(({ key }) => key) ?? [];
    const values = keys.map(getBuildMetadata);
    const options = Object.fromEntries(keys.map((key, index) => [key, values[index]]));

    const parseArray = (value: string | undefined): string[] | undefined =>
      value
        ?.split("\n")
        ?.map(item => item.trim())
        ?.filter(Boolean);

    // The answers to the options step, as Buildkite stored them. The values of
    // "build-profiles" are that field's options. They are only needed for the
    // platforms that were picked.
    const getBuildProfiles = (): Profile[] => {
      const buildProfiles = parseArray(options["build-profiles"]) as Profile[] | undefined;
      if (buildProfiles === undefined) {
        throw new Error("Platforms were picked in the options step, but it has no build-profiles");
      }
      return buildProfiles;
    };
    const buildPlatformKeys = parseArray(options["build-platforms"]);
    const testPlatformKeys = parseArray(options["test-platforms"]);
    return {
      canary: !!parseBoolean(options.canary),
      skipBuilds: parseBoolean(options["skip-builds"]),
      forceBuilds: parseBoolean(options["force-builds"]),
      skipTests: parseBoolean(options["skip-tests"]),
      testFiles: parseArray(options["test-files"]),
      buildPlatforms: buildPlatformKeys?.length
        ? buildPlatformKeys.flatMap(key =>
            getBuildProfiles().map(profile => ({ ...getSelectedPlatform(buildPlatformsMap, key), profile })),
          )
        : Array.from(buildPlatformsMap.values()),
      testPlatforms: testPlatformKeys?.length
        ? testPlatformKeys.flatMap(key =>
            getBuildProfiles().map(profile => ({ ...getSelectedPlatform(testPlatformsMap, key), profile })),
          )
        : Array.from(testPlatformsMap.values()),
    };
  }

  // BUILDKITE_MESSAGE is the commit subject line only — option tags like
  // [skip tests] must appear in the subject, not the commit body.
  const commitMessage = getCommitMessage();
  if (commitMessage === undefined) {
    throw new Error("Failed to read the commit message");
  }

  const parseOption = (pattern: RegExp): OptionFlag => {
    const match = pattern.exec(commitMessage);
    if (match) {
      const [, value] = match;
      return value;
    }
    return false;
  };

  return {
    canary: true,
    skipEverything: parseOption(/\[(skip ci|no ci)\]/i),
    skipBuilds: parseOption(/\[(skip builds?|no builds?|only tests?)\]/i),
    forceBuilds: parseOption(/\[(force builds?)\]/i),
    skipTests: parseOption(/\[(skip tests?|no tests?|only builds?)\]/i),
    skipSizeCheck: parseOption(/\[(skip size( check)?|allow size)\]/i),
    buildPlatforms: Array.from(buildPlatformsMap.values()),
    testPlatforms: Array.from(testPlatformsMap.values()),
  };
}

/** The fields of Buildkite's "list agents" response that are read here. */
interface BuildkiteAgent {
  connection_state: string;
  meta_data?: string[];
}

/** The fields of Buildkite's "list builds" response that are read here. */
interface BuildkiteBuildJobs {
  jobs?: { state: string; agent_query_rules?: string[] }[];
}

/**
 * True when the darwin beta queue can take one more job right now: an
 * agent is connected to it, and no live build has a job targeting it in
 * any non-terminal state (`waiting` counts: the beta test step waits on
 * the darwin build for tens of minutes before it is ever `scheduled`).
 * Reads the cluster secret `CI_QUEUE_PROBE_TOKEN` (a REST token with
 * read_builds and read_agents only); without it, or on any error, the
 * answer is false and the lane is simply not added. Two uploads a few
 * seconds apart can both see "idle"; a queue of two is the worst case.
 */
async function darwinBetaQueueIdle(): Promise<boolean> {
  if (!isBuildkite) {
    return false;
  }
  try {
    // getSecret throws on Buildkite when the secret is absent; the probe
    // must never take the pipeline down with it.
    const token = getSecret("CI_QUEUE_PROBE_TOKEN", { required: false });
    if (!token) {
      return false;
    }
    const api = async (path: string): Promise<Response | undefined> => {
      const res = await fetch(`https://api.buildkite.com/v2/organizations/bun/${path}`, {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(10_000),
      });
      return res.ok ? res : undefined;
    };

    // No connected agent: a step added now would sit `scheduled` until
    // the box comes back, and soft_fail does nothing for a job that
    // never starts. The org has a few hundred agents and the list pages
    // at 100, so follow `Link: rel="next"`; `stopping` does not count.
    let connected = false;
    let next: string | undefined = "agents?per_page=100";
    for (let page = 0; next && page < 10 && !connected; page++) {
      const res = await api(next);
      if (!res) {
        return false;
      }
      const agents = (await res.json()) as BuildkiteAgent[];
      connected = agents.some(
        ({ connection_state, meta_data = [] }) =>
          connection_state === "connected" && meta_data.includes(`queue=${darwinBetaQueue}`),
      );
      const link = res.headers.get("link") ?? "";
      const match = link.match(/<https:\/\/api\.buildkite\.com\/v2\/organizations\/bun\/([^>]+)>;\s*rel="next"/);
      next = match?.[1];
    }
    if (!connected) {
      return false;
    }

    // Builds in `failing` and `canceling` still carry live jobs.
    const res = await api(
      "pipelines/bun/builds?state%5B%5D=running&state%5B%5D=scheduled&state%5B%5D=failing&state%5B%5D=canceling&per_page=100",
    );
    if (!res) {
      return false;
    }
    const builds = (await res.json()) as BuildkiteBuildJobs[];
    const terminal = new Set([
      "passed",
      "failed",
      "canceled",
      "skipped",
      "timed_out",
      "expired",
      "broken",
      "finished",
      "waiting_failed",
      "blocked_failed",
      "unblocked_failed",
    ]);
    const busy = builds.some(({ jobs = [] }) =>
      jobs.some(
        ({ state, agent_query_rules = [] }) =>
          !terminal.has(state) && agent_query_rules.includes(`queue=${darwinBetaQueue}`),
      ),
    );
    return !busy;
  } catch {
    return false;
  }
}

const engineScript = "bun .buildkite/scripts/engine.ts";

/** What developers build, each cross-compiled with the options it has on their machines. */
function getDeveloperEngines(): { name: string; os: Os; arch: Arch; profile: string; args: string }[] {
  return (["linux", "darwin", "windows"] as const).flatMap(os =>
    (["x64", "aarch64"] as const).flatMap(arch => {
      const hasAsan = os === "linux" || (os === "darwin" && arch === "aarch64");
      return ["debug", "release", ...(hasAsan ? ["debug-no-asan", "release-asan"] : [])].map(profile => ({
        name: `${os}-${arch}-developer-${profile}`,
        os,
        arch,
        profile,
        args: `--profile=${profile} --os=${os} --arch=${arch} --engine-only=on`,
      }));
    }),
  );
}

function getEngineStep(name: string, command: string, args: string, platform = buildHostPlatform): CommandStep {
  return {
    ...getBuildBunStep(platform, {}),
    key: `${name}-engine-${command}`,
    label: `${name} - engine-${command}`,
    command: `${engineScript} ${command} ${args}`,
  };
}

/** The pipeline that publishes engine archives (scripts/build/ENGINE.md). */
function getEngineStorePipeline(): Pipeline {
  // A change to the allocator builds the most platforms.
  const platforms = getPlatformsOfBuild({ buildPlatforms, changedFiles: ["src/malloc/"] }).buildPlatforms;
  const engines = [
    ...platforms.map(platform => ({ name: getTargetKey(platform), args: getBuildArgs(platform, {}) })),
    ...getDeveloperEngines(),
  ];
  const steps = engines.map(({ name, args }) => ({ args, step: getEngineStep(name, "publish", `${name} ${args}`) }));
  const plan = getEngineStep("all", "plan", "");
  const agents = getEc2Agent(buildHostPlatform, { instanceType: "c8g.large" });
  return {
    priority: getPriority(),
    steps: [{ ...plan, agents, env: { ...plan.env, ENGINE_STEPS: JSON.stringify(steps) } }],
  };
}

function getEngineCheckSteps(
  platforms: Platform[],
  options: PipelineOptions,
  baking: ReadonlySet<string>,
): CommandStep[] {
  const targets = platforms.map(getTargetKey);
  const developerMachines: Platform[] = [
    cargoTestPlatform,
    { os: "windows", arch: "x64", release: "2019" },
    { os: "darwin", arch: "aarch64", release: "26", tier: "latest" },
  ];
  return [
    ...platforms.map(platform =>
      getEngineStep(getTargetKey(platform), "check", getBuildArgs(platform, options), platform),
    ),
    ...getDeveloperEngines().flatMap(({ name, os, arch, profile, args }) => {
      const offer = getEngineStep(name, "offer", args);
      const machine = developerMachines.find(machine => machine.os === os && machine.arch === arch);
      if (machine === undefined || profile !== "debug") return [offer];
      const instanceType = os === "windows" ? getAzureVmSize(os, arch) : "c7i.4xlarge";
      // A Mac without guests may have an older LLVM.
      const agents =
        os === "darwin" ? { ...getTestAgent(machine), tart: "true" } : getEc2Agent(machine, { instanceType });
      // A Mac's toolchain is in its guest, where scripts/darwin-ci/hooks/command.ts runs what names the test runner.
      const inGuest = os === "darwin" ? " # in the guest, like runner.node.ts" : "";
      const take = getEngineStep(name, "take", `${offer.key} ${profile}${inGuest}`);
      return [offer, { ...take, agents, depends_on: [offer.key, ...getImageDependsOn(machine, baking)] }];
    }),
    {
      key: "engine-check-report",
      label: "engine-check report",
      agents: getEc2Agent(buildHostPlatform, { instanceType: "c8g.large" }),
      depends_on: targets.flatMap(target => [`${target}-build-bun`, `${target}-engine-check`]),
      allow_dependency_failure: true,
      timeout_in_minutes: 10,
      command: `${engineScript} report ${targets.join(" ")}`,
    },
  ];
}

const darwinBetaQueue = "test-darwin-beta";

/**
 * Every pull request runs a few test files with --hardened-malloc=on, on x64. One that changes the allocator or the
 * version of WebKit, or has [hardened-malloc tests] in its commit's subject, also runs the ordinary tests, and both on arm64 too.
 */
function getPlatformsOfBuild({ buildPlatforms = [], testPlatforms = [], changedFiles = [] }: PipelineOptions) {
  const paths = ["src/malloc/", "src/bun_alloc/", "src/global_allocator/", "vendor/jsc/"];
  const runsEverything =
    !isBuildManual() &&
    (changedFiles.some(file => paths.some(path => file.startsWith(path))) ||
      /\[hardened-malloc tests?\]/i.test(getCommitMessage() ?? ""));
  if (!runsEverything) return { buildPlatforms, testPlatforms };

  const onBoth = (platform: Platform): Platform[] =>
    platform.profile === "hardened-malloc" ? [platform, { ...platform, arch: "aarch64" }] : [platform];
  const everythingElse: Platform = {
    os: "linux",
    arch: "x64",
    profile: "hardened-malloc",
    distro: "ubuntu",
    release: "25.04",
    tier: "latest",
    // None of test/aot runs here: this only picks the number of shards and the kind of machine.
    shardsForPartOfAot: 12,
    excludeTests: [
      // Most of these run compiled code out of a file of its own, which a hardened Bun refuses.
      "aot/",
      "bundler/compile-aot-perf-map.test.ts",
      "bundler/compile-aot-sourcemap.test.ts",
      "cli/aot-builtin-modules-of-a-small-program.test.ts",
      "cli/aot-docs.test.ts",
      "cli/aot-huge-heap.test.ts",
      "cli/aot-refused-changes-in-the-test-summary.test.ts",
      "cli/compile/compile-library-aot-condition.test.ts",
      "cli/crash-if-interpreter-is-used.test.ts",
      "cli/run/run-aot.test.ts",
      "cli/test/bun-jest-takes-its-path-alone.test.ts",
      "cli/test/test-aot-coverage.test.ts",
      "cli/test/test-aot-deep-equality.test.ts",
      "cli/test/test-aot.test.ts",
      // --trim leaves more of this build in an executable than these allow.
      "bundler/compile-aot-size.test.ts",
      "bundler/compile-trim-by-use.test.ts",
      "bundler/compile-trim-capabilities.test.ts",
      "bundler/compile-trim-runtime-texts.test.ts",
    ],
  };
  return {
    buildPlatforms: buildPlatforms.flatMap(onBoth),
    testPlatforms: [...testPlatforms, everythingElse].flatMap(onBoth),
  };
}

async function getPipeline(options: PipelineOptions = {}): Promise<Pipeline | undefined> {
  const priority = getPriority();

  if (isBuildManual() && !Object.keys(options).length) {
    return {
      priority,
      steps: [getOptionsStep(), getOptionsApplyStep()],
    };
  }

  const { skipEverything } = options;
  if (skipEverything) {
    return;
  }

  const { buildPlatforms, testPlatforms } = getPlatformsOfBuild(options);

  // A build makes sure every image of the spec exists, not only the ones its
  // own steps start from: which steps a build has depends on its options (a
  // manual build can pick platforms; verify-baseline, signing and symbol-order
  // steps each choose their own machine), and an image only exists once some
  // build has baked it. Whether one exists can only be asked in CI, where the
  // cloud credentials are.
  //
  // A fork's build does not ask: it cannot bake, so it would learn nothing it
  // can act on, and asking takes the cloud's credentials, which a job that
  // runs a fork's code has no reason to read. Unless the fork changes what a
  // bake runs, its images are ones this repository's builds already baked.
  const changedBakeInputs = options.changedFiles?.filter(file => bakeInputs.includes(file)) ?? [];
  if (isFork() && changedBakeInputs.length) {
    throw new Error(
      `This pull request changes what CI's images are baked from (${changedBakeInputs.join(", ")}), and a fork's build cannot bake: a bake runs the branch's code on a machine that becomes everyone's image. Push the branch to oven-sh/bun to bake them.`,
    );
  }
  const baking = new Set<string>();
  const imageSteps: CommandStep[] = [];
  for (const platform of isBuildkite && !isFork() ? images.map(getImagePlatform) : []) {
    const key = getImageKey(platform);
    const { image, generated } = getGeneratedImage(platform);
    const state = await getImageState(image.os, generated.name);
    console.log(` - ${generated.name}: ${state}`);
    if (state === "available") {
      continue;
    }
    if (state !== "pending") {
      await run(["buildkite-agent", "artifact", "upload", `${bakeDirectory(key)}/*`]);
    }
    baking.add(key);
    imageSteps.push(...getImageSteps(platform, image, generated, state));
  }

  const steps: Step[] = [];

  if (imageSteps.length) {
    steps.push({ key: "images", group: getBuildkiteEmoji("aws"), steps: imageSteps });
  }

  const { skipBuilds, forceBuilds } = options;

  let buildId: string | undefined;
  if (skipBuilds && !forceBuilds) {
    const lastBuild = await getLastSuccessfulBuild();
    if (lastBuild) {
      const { id } = lastBuild;
      buildId = id;
    } else {
      console.warn("No last successful build found, must force builds...");
    }
  }

  const includeEveryProfile = !isMainBranch() && !isReleaseBranch();

  // verify-baseline / trace-order: checks that run on a built binary on a
  // test-fleet host. They are drawn in that host's test group (or a
  // lane-style group of their own when the target has no test lane, e.g.
  // android) rather than in
  // the build group — Buildkite's canvas draws every edge into a group as
  // leaving after the whole group, so nesting them with build-bun made
  // test-bun look like it waited on them — and rather than top-level, where
  // a step still waiting on its depends_on renders greyed out like a skipped
  // one. Emitted after the test groups so the same-label merge below folds
  // them into the test group and that group keeps its own depends_on.
  // Scheduling is by step key either way: each depends on <target>-build-bun.
  const binaryCheckSteps: Step[] = [];
  /**
   * The group a binary check is drawn in: the host's test group when the
   * target has a test lane there (returned via binaryCheckSteps, emitted after
   * the test groups), else a lane-style group of its own for that target on
   * that host — `<host distro> <release> <arch>-<abi>` — returned for the
   * caller to emit next to the build group.
   */
  const placeBinaryCheck = (target: Target, host: Platform, step: CommandStep): Step[] => {
    const inTestLane = testPlatforms.some(
      p => getPlatformKey(p) === getPlatformKey(host) && (p.abi ?? null) === (target.abi ?? null),
    );
    if (inTestLane) {
      binaryCheckSteps.push({ key: getPlatformKey(host), group: getPlatformLabel(host), steps: [step] });
      return [];
    }
    const lane = { ...host, abi: target.abi, baseline: target.baseline, profile: target.profile };
    return [
      {
        key: getPlatformKey(lane),
        group: getPlatformLabel({ ...lane, arch: target.abi ? `${lane.arch}-${target.abi}` : lane.arch }),
        steps: [step],
      },
    ];
  };

  if (!buildId) {
    const relevantBuildPlatforms = includeEveryProfile ? buildPlatforms : buildPlatforms.filter(isInRelease);

    steps.push(
      ...relevantBuildPlatforms.flatMap(target => {
        // build-bun always runs on buildHostPlatform regardless of
        // target, so the only image dependency is the host's.
        const dependsOn = getImageDependsOn(buildHostPlatform, baking);

        const steps: Step[] = [
          getStepWithDependsOn(
            {
              key: getTargetKey(target),
              group: getTargetLabel(target),
              steps: [getBuildBunStep(target, options)],
            },
            ...dependsOn,
          ),
        ];

        if (needsBaselineVerification(target)) {
          // verify-baseline runs on a per-target-arch native host (see
          // getVerifyBaselineHost), not buildHostPlatform.
          const verifyHost = getVerifyBaselineHost(target);
          const verifyDeps = getImageDependsOn(verifyHost, baking);
          steps.push(
            ...placeBinaryCheck(
              target,
              verifyHost,
              getStepWithDependsOn(getVerifyBaselineStep(target, options), ...verifyDeps),
            ),
          );
        }

        // Trace the symbol order file later builds inherit, on the target's own
        // test fleet (see getTraceOrderStep). On main: that is where every
        // build, of a pull request too, inherits from. Release profile only —
        // usesOrderFile() is false under a sanitizer anyway.
        const traceOn = traceOrderTargets.find(
          t =>
            t.os === target.os && t.arch === target.arch && !target.abi && (target.profile ?? "release") === "release",
        );
        if (traceOn && isMainBranch()) {
          const traceDeps = getImageDependsOn(traceOn.on, baking);
          steps.push(
            ...placeBinaryCheck(
              target,
              traceOn.on,
              getStepWithDependsOn(getTraceOrderStep(target, traceOn.on, options), ...traceDeps),
            ),
          );
        }

        return steps;
      }),
    );

    if (/\[engine check\]/i.test(getCommitMessage() ?? "")) {
      const group = {
        key: "engine-check",
        group: "engine check",
        steps: getEngineCheckSteps(relevantBuildPlatforms, options, baking),
      };
      steps.push(getStepWithDependsOn(group, ...getImageDependsOn(buildHostPlatform, baking)));
    }
  }

  // Tests run on main too so the canary release step below can gate on them.
  // The asan and hardened profiles are PR-only (see includeEveryProfile above),
  // so their test lanes are dropped on main along with their builds.
  // Untiered: any arm64 mac agent, whatever macOS it runs, can take it.
  const prDarwinTestPlatforms: Platform[] = [
    { os: "darwin", arch: "aarch64", release: "any" },
    // There are 9 Intel machines for every PR, and a job that waits an hour for one expires and turns the build red.
    // Linux x64 and macOS arm64 run what is left out here, and main runs all of it on Intel.
    {
      os: "darwin",
      arch: "x64",
      release: "any",
      excludeTests: ["aot/", "cli/check/", "cli/lint/", "cli/format/"],
    },
  ];
  const darwinTestsEnabled =
    isMainBranch() ||
    isReleaseBranch() ||
    isBuildManual() ||
    /\[(macos|darwin) tests?\]/i.test(getCommitMessage() ?? "");
  // The macOS beta lane: a single home-hosted mini on the next macOS,
  // its own queue, soft-fail. PR builds get it only when that queue is
  // idle at upload time, so it is always busy while PRs flow and never
  // has a backlog: a PR that misses it loses nothing.
  // Never on the merge queue: a step that cannot start (box offline) would
  // hold the required check open and stall the queue.
  const betaDarwinTestPlatforms: Platform[] =
    !darwinTestsEnabled && !isMergeQueue() && (await darwinBetaQueueIdle())
      ? [{ os: "darwin", arch: "aarch64", release: "27", tier: "beta" }]
      : [];
  const relevantTestPlatforms = (includeEveryProfile ? testPlatforms : testPlatforms.filter(isInRelease))
    .filter(({ os }) => os !== "darwin" || darwinTestsEnabled)
    // The files that a manual build asks for are not written for a platform that names its own.
    .filter(({ tests }) => !tests || !options.testFiles?.length)
    .concat(darwinTestsEnabled ? [] : prDarwinTestPlatforms)
    .concat(darwinTestsEnabled ? [] : betaDarwinTestPlatforms);
  {
    const { skipTests, testFiles } = options;
    if (!skipTests) {
      steps.push(
        ...relevantTestPlatforms.map(target => {
          const step = getTestBunStep(target, options, { testFiles, buildId });
          // Test shards run on their native platform image; when this build
          // bakes it, they wait for it.
          const dependsOn = getImageDependsOn(target, baking);
          return getStepWithDependsOn(
            {
              key: getPlatformKey(target),
              group: getPlatformLabel(target),
              steps: [step],
            },
            ...dependsOn,
          );
        }),
      );
      if (!testFiles?.length) {
        const step = getCargoTestStep(buildId);
        steps.push(
          getStepWithDependsOn(
            { key: getPlatformKey(cargoTestPlatform), group: getPlatformLabel(cargoTestPlatform), steps: [step] },
            ...getImageDependsOn(cargoTestPlatform, baking),
          ),
          ...relevantTestPlatforms
            .filter(({ os, profile = "release" }) => os === "windows" && profile === "release")
            .map(platform =>
              getStepWithDependsOn(
                {
                  key: getPlatformKey(platform),
                  group: getPlatformLabel(platform),
                  steps: [getWindowsCargoTestStep(platform)],
                },
                ...getImageDependsOn(platform, baking),
              ),
            ),
        );
      }
    }
  }

  steps.push(...binaryCheckSteps);

  if (!buildId && runsJscTests(options)) {
    steps.push({ key: "jsc", group: "JavaScriptCore", steps: getJscTestSteps(buildPlatforms, options, baking) });
  }

  // Binary-size tracking: main records the baseline, PRs enforce the threshold.
  const strippedPlatforms = buildPlatforms.filter(p => (p.profile ?? "release") === "release");
  if (!buildId && strippedPlatforms.length) {
    steps.push(
      getBinarySizeStep(strippedPlatforms, options, {
        recordOnly: isMainBranch() || isReleaseBranch(),
        imageDependsOn: getImageDependsOn(buildHostPlatform, baking),
      }),
    );
  }

  // DigiCert charges per signature, so canary builds are never signed.
  if (isReleaseBuild()) {
    const windowsSign = getStepWithDependsOn(
      getWindowsSignStep(buildPlatforms.filter(({ os }) => os === "windows")),
      ...getImageDependsOn(windowsSignPlatform, baking),
    );
    const darwinSign = getDarwinSignStep(buildPlatforms.filter(({ os }) => os === "darwin"));
    steps.push(
      windowsSign,
      darwinSign,
      getStepWithDependsOn(getReleaseStep(buildPlatforms, "draft"), windowsSign.key, darwinSign.key),
    );
  } else if (isMainBranch() && options.canary) {
    steps.push(getReleaseStep(buildPlatforms, "canary"));
  }

  // Merge same-label groups into their first occurrence, keeping every
  // step's position so the sidebar reads in pipeline order.
  const stepsByGroup = new Map<string, GroupStep>();
  const mergedSteps: Step[] = [];
  for (const step of steps) {
    if (!("group" in step)) {
      mergedSteps.push(step);
      continue;
    }
    const existing = stepsByGroup.get(step.group);
    if (existing) {
      existing.steps.push(...step.steps);
    } else {
      stepsByGroup.set(step.group, step);
      mergedSteps.push(step);
    }
  }

  return { priority, steps: mergedSteps };
}

function isMordantFile(filename: string) {
  return (
    filename.startsWith("tools/mordant/") ||
    filename.startsWith("mordant-baseline/") ||
    ["mordant.toml", "scripts/rust-mordant.ts"].includes(filename)
  );
}

async function main() {
  startGroup("Generating options...");
  const options = getPipelineOptions();
  if (options) {
    console.log("Generated options:", options);
  }

  startGroup("Querying GitHub for files...");
  if (options && isBuildkite && !isMainBranch()) {
    let allFiles: string[] = [];
    let newFiles: string[] = [];
    try {
      ({ allFiles, newFiles } = await getPullRequestFiles());
    } catch (e) {
      console.error(e);
    }
    if (allFiles.length > 0 && allFiles.every(filename => filename.startsWith("docs/"))) {
      console.log(`- PR is only docs, skipping tests!`);
      return;
    }
    if (allFiles.length > 0 && allFiles.every(isMordantFile)) {
      console.log(`- PR only changes mordant, which GitHub Actions tests, skipping tests!`);
      return;
    }
    options.changedFiles = allFiles;
    // Publish the file lists as build meta-data so each test shard can read
    // them instead of re-querying GitHub. With ~150 shards per build, this
    // is the difference between 1 API call and 150, and the per-shard calls
    // were exhausting the token's hourly rate limit under load.
    if (allFiles.length > 0) {
      setBuildMetadata("pr-all-files", JSON.stringify(allFiles));
      setBuildMetadata("pr-new-files", JSON.stringify(newFiles));
    }
  }

  startGroup("Generating pipeline...");
  const pipeline = process.argv.includes("--engine-store") ? getEngineStorePipeline() : await getPipeline(options);
  if (!pipeline) {
    console.log("Generated pipeline is empty, skipping...");
    return;
  }

  // JSON is YAML, which is what `buildkite-agent pipeline upload` parses every file as.
  const content = JSON.stringify(pipeline, null, 2);
  const contentPath = join(process.cwd(), ".buildkite", "ci.json");
  writeFileSync(contentPath, content);

  console.log("Generated pipeline:");
  console.log(" - Path:", contentPath);
  console.log(" - Size:", (content.length / 1024).toFixed(), "KB");

  if (isBuildkite) {
    startGroup("Uploading pipeline...");
    try {
      await run(["buildkite-agent", "pipeline", "upload", contentPath]);
    } finally {
      await uploadArtifact(contentPath);
    }
  }
}

await main();
