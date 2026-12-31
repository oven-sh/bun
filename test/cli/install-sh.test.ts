import { describe, expect, test } from "bun:test";
import { bunEnv, isWindows, tempDir } from "harness";
import { chmodSync, existsSync } from "node:fs";
import { basename, join } from "node:path";

const script = join(import.meta.dir, "../../src/runtime/cli/install.sh");
const hasTools = ["bash", "curl", "unzip"].every(tool => Bun.which(tool));
const isAlpine = existsSync("/etc/alpine-release");

const muslLdd = `printf 'musl libc (x86_64)\\nVersion 1.2.5\\nDynamic Program Loader\\n' >&2; exit 1`;

/** Runs install.sh against a local release server. The options are the shell code of each command. */
async function install({ uname = "echo Linux aarch64", ldd = muslLdd, bun = "echo 1.0.0" }) {
  const assets: string[] = [];
  using server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(req) {
      const asset = basename(req.url, ".zip");
      assets.push(asset);
      const zip = new Bun.Archive({ [`${asset}/bun`]: `#!/bin/sh\n${bun}\n` }, { format: "zip" });
      return new Response(await zip.bytes());
    },
  });
  using dir = tempDir("install-sh", {
    "bin/uname": `#!/bin/sh\n${uname}\n`,
    "bin/ldd": `#!/bin/sh\n${ldd}\n`,
    "bin/cat": "#!/bin/sh\necho avx2\n",
  });
  for (const name of ["uname", "ldd", "cat"]) chmodSync(join(String(dir), "bin", name), 0o755);

  await using proc = Bun.spawn({
    cmd: ["bash", script],
    env: {
      ...bunEnv,
      PATH: `${dir}/bin:${bunEnv.PATH}`,
      HOME: String(dir),
      BUN_INSTALL: undefined,
      SHELL: "/bin/sh",
      GITHUB: server.url.origin,
      no_proxy: "127.0.0.1",
    },
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stdout, stderr).toContain("bun was installed successfully");
  return { assets, warnings: stderr.match(/^warn: .*/gm), exitCode };
}

describe.concurrent.skipIf(isWindows || !hasTools)("install.sh", () => {
  // https://github.com/oven-sh/bun/issues/40975
  test.each([
    ["Linux x86_64", "bun-linux-x64-musl"],
    ["Linux aarch64", "bun-linux-aarch64-musl"],
    ["Darwin arm64", "bun-darwin-aarch64"],
  ])("on %s with musl's ldd, downloads %s", async (platform, asset) => {
    expect(await install({ uname: `echo ${platform}` })).toEqual({ assets: [asset], warnings: null, exitCode: 0 });
  });

  // Alpine gets the musl build whatever ldd says.
  test.skipIf(isAlpine).each([
    ["is glibc's", "echo 'ldd (GNU libc) 2.39'"],
    ["is missing", "echo 'ldd: command not found' >&2; exit 127"],
  ])("downloads the glibc build if ldd %s", async (_, ldd) => {
    expect(await install({ ldd })).toEqual({ assets: ["bun-linux-aarch64"], warnings: null, exitCode: 0 });
  });

  test("warns if the musl build can't load libstdc++", async () => {
    const bun = "echo 'Error loading shared library libstdc++.so.6: No such file or directory' >&2; exit 127";
    expect(await install({ bun })).toEqual({
      assets: ["bun-linux-aarch64-musl"],
      warnings: ["warn: bun needs libstdc++ to run. Install it with your system's package manager."],
      exitCode: 0,
    });
  });
});
