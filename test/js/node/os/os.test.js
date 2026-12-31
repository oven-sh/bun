import { describe, expect, it } from "bun:test";
import { readFileSync, realpathSync } from "fs";
import { bunEnv, bunExe, bunRun, compileFixture, isGlibc, isLinux, isWindows, tempDir } from "harness";
import { isIPv4, isIPv6 } from "node:net";
import * as os from "node:os";
import { join } from "node:path";

it("arch", () => {
  expect(["x64", "x86", "arm64"].some(arch => os.arch() === arch)).toBe(true);
});

it("endianness", () => {
  expect(/[BL]E/.test(os.endianness())).toBe(true);
});

it("freemem", () => {
  expect(os.freemem()).toBeGreaterThan(1024 * 1024);
});

it("totalmem", () => {
  expect(os.totalmem()).toBeGreaterThan(1024 * 1024);
});

it("getPriority", () => {
  var prio = os.getPriority();
  expect(-20 <= prio && prio <= 20).toBe(true);
  prio = os.getPriority(0);
  expect(-20 <= prio && prio <= 20).toBe(true);
});

it("setPriority", () => {
  if (isWindows) {
    expect(os.setPriority(0, 10)).toBe(undefined);
    expect(os.getPriority()).toBe(10);
    expect(os.setPriority(0)).toBe(undefined);
    expect(os.getPriority()).toBe(0);
  } else {
    expect(os.setPriority(0, 2)).toBe(undefined);
    expect(os.getPriority()).toBe(2);
    expect(os.setPriority(5)).toBe(undefined);
    expect(os.getPriority()).toBe(5);
  }
});

it("loadavg", () => {
  if (isWindows) {
    expect(os.loadavg()).toEqual([0, 0, 0]);
  } else {
    const out = Bun.spawnSync(["uptime"]).stdout.toString();
    const regex = /load averages?: ([\d\.]+),? ([\d\.]+),? ([\d\.]+)/;
    const result = regex.exec(out);
    const expected = [parseFloat(result[1]), parseFloat(result[2]), parseFloat(result[3])];
    const actual = os.loadavg();
    expect(actual).toBeArrayOfSize(3);
    for (let i = 0; i < 3; i++) {
      // This is quite a lenient range, just in case the load average is changing rapidly
      expect(actual[i]).toBeWithin(expected[i] / 2 - 0.5, expected[i] * 2 + 0.5);
    }
  }
});

it("homedir", () => {
  expect(os.homedir() !== "unknown").toBe(true);
});

it.skipIf(!isWindows)("homedir follows process.env.USERPROFILE", async () => {
  const result = await bunRun([
    "-e",
    `
      const getHomedir = () => {
        try {
          return require("os").homedir();
        } catch ({ code, errno, syscall }) {
          return { code, errno, syscall };
        }
      };
      const longPath = "C:\\\\" + Buffer.alloc(1000, "x");
      const results = ["C:\\\\\\u4e16\\u{1f30d}\\\\", longPath, "abc", "\\u4e16", "ab", ""].map(value => {
        process.env.USERPROFILE = value;
        return getHomedir() === value ? "same" : getHomedir();
      });
      process.env.HOME = "C:\\\\not-used";
      delete process.env.USERPROFILE;
      results.push(getHomedir() !== process.env.HOME && require("fs").statSync(getHomedir()).isDirectory());
      console.log(JSON.stringify(results));
    `,
  ]);
  expect(result).toSpawn();
  const ENOENT = { code: "ENOENT", errno: -4058, syscall: "uv_os_homedir" };
  expect(JSON.parse(result.stdout)).toEqual(["same", "same", "same", "same", ENOENT, ENOENT, true]);
});

it("tmpdir", () => {
  if (isWindows) {
    expect(
      [
        process.env.TEMP,
        `${process.env.SystemRoot || process.env.windir}\\Temp`,
        `${process.env.LOCALAPPDATA}\\Temp`,
      ].includes(os.tmpdir()),
    ).toBeTrue();
  } else {
    const originalEnv = process.env.TMPDIR;
    let dir = process.env.TMPDIR || process.env.TMP || process.env.TEMP || "/tmp";
    if (dir.length > 1 && dir.endsWith("/")) {
      dir = dir.substring(0, dir.length - 1);
    }
    expect(realpathSync(os.tmpdir())).toBe(realpathSync(dir));

    process.env.TMPDIR = "/boop";
    expect(os.tmpdir()).toBe("/boop");
    process.env.TMPDIR = originalEnv;
  }
});

it("hostname", () => {
  expect(os.hostname() !== "unknown").toBe(true);
});

it("platform", () => {
  expect(["win32", "darwin", "linux", "wasm"].some(platform => os.platform() === platform)).toBe(true);
});

it("release", () => {
  expect(os.release().length > 1).toBe(true);
});

it("type", () => {
  expect(["Windows_NT", "Darwin", "Linux"].some(type => os.type() === type)).toBe(true);
});

it("uptime", () => {
  expect(os.uptime() > 0).toBe(true);
});

it("version", () => {
  expect(typeof os.version() === "string").toBe(true);
  if (isWindows) {
    expect(os.version()).toInclude("Win");
    console.log(os.version());
  }
});

it("userInfo", async () => {
  const info = os.userInfo();

  if (process.platform === "win32") {
    expect(info.username).toBe(process.env.USERNAME);
    expect(info.shell).toBe(null);
    expect(info.uid).toBe(-1);
    expect(info.gid).toBe(-1);
    return;
  }
  const entries = readFileSync("/etc/passwd", "utf8")
    .split("\n")
    .map(line => line.split(":"));
  const entry = entries.find(([, , uid]) => uid === String(process.geteuid()));
  if (entry) {
    const [username, , uid, gid, , homedir, shell] = entry;
    expect(info).toEqual({ username, uid: Number(uid), gid: Number(gid), homedir, shell });
  }
  expect(info.username).toBeString();
  expect(info.uid).toBe(process.geteuid());

  // The environment can't change what the passwd file says.
  const env = { ...bunEnv, HOME: "/elsewhere", USER: "somebody", SHELL: "/bin/other" };
  const script = "const os = require('os'); console.log(JSON.stringify([os.homedir(), os.userInfo()]))";
  await using proc = Bun.spawn({ cmd: [bunExe(), "-e", script], env, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stderr, exitCode }).toEqual({ stderr: "", exitCode: 0 });
  const [homedir, seen] = JSON.parse(stdout);
  expect(homedir).toBe("/elsewhere");
  if (entry) expect(seen).toEqual(info);
});

it("cpus", () => {
  const cpus = os.cpus();

  for (const cpu of cpus) {
    expect(typeof cpu.model === "string").toBe(true);
    expect(typeof cpu.speed === "number").toBe(true);
    expect(typeof cpu.times.idle === "number").toBe(true);
    expect(typeof cpu.times.irq === "number").toBe(true);
    expect(typeof cpu.times.nice === "number").toBe(true);
    expect(typeof cpu.times.sys === "number").toBe(true);
    expect(typeof cpu.times.user === "number").toBe(true);
  }
});

it("networkInterfaces", () => {
  const networkInterfaces = os.networkInterfaces();

  for (const networkInterface of Object.values(networkInterfaces)) {
    for (const nI of networkInterface) {
      expect(typeof nI.address === "string").toBe(true);
      expect(typeof nI.netmask === "string").toBe(true);
      expect(typeof nI.family === "string").toBe(true);
      expect(typeof nI.mac === "string").toBe(true);
      expect(typeof nI.internal === "boolean").toBe(true);
      if (nI.cidr)
        // may be null
        expect(typeof nI.cidr).toBe("string");

      if (nI.family === "IPv4") {
        expect(isIPv4(nI.address)).toBeTrue();
        expect(isIPv4(nI.netmask)).toBeTrue();
      }
      if (nI.family === "IPv6") {
        expect(nI.scopeid).toBeNumber();
        expect(nI.scope_id).toBeUndefined();
        expect(isIPv6(nI.address)).toBeTrue();
        // Node exposes the zone only via the numeric `scopeid` field, never
        // inline in `address`/`cidr`.
        expect(nI.address).not.toContain("%");
        expect(isIPv6(nI.netmask)).toBeTrue();
        if (nI.cidr) {
          const [addr, suffix] = nI.cidr.split("/");
          expect(isIPv6(addr)).toBeTrue();
          expect(addr).not.toContain("%");
          expect(Number(suffix)).toBeWithin(0, 129);
        }
      }
    }
  }
});

it("networkInterfaces IPv6 loopback", () => {
  // The loopback interface's IPv6 address/netmask/cidr must be the actual
  // address, not a placeholder like "<addr family=...>".
  const entries = Object.values(os.networkInterfaces())
    .flat()
    .filter(i => i.internal && i.family === "IPv6" && i.scopeid === 0);
  // Skip on hosts where IPv6 is disabled entirely (no ::1 on lo). The preceding
  // test still catches the regression for any IPv6 entries that do exist.
  if (entries.length === 0) return;
  const lo = entries.find(e => e.address === "::1") ?? entries[0];
  expect(lo).toEqual({
    address: "::1",
    cidr: "::1/128",
    netmask: "ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff",
    family: "IPv6",
    mac: expect.stringMatching(/^([0-9a-f]{2}:){5}[0-9a-f]{2}$/),
    internal: true,
    scopeid: 0,
  });
});

// Only Linux needs a file descriptor to list the interfaces.
it.concurrent.skipIf(!isLinux)("networkInterfaces throws a SystemError when it fails", async () => {
  const script = `
    const fs = require("node:fs"), os = require("node:os");
    const fds = [];
    let error;
    try { for (;;) fds.push(fs.openSync("/dev/null")); } catch {}
    try { os.networkInterfaces(); } catch (e) { error = e; }
    for (const fd of fds) fs.closeSync(fd);
    console.log(JSON.stringify({ name: error.name, message: error.message, ...error }));
  `;
  await using proc = Bun.spawn({
    cmd: ["sh", "-c", 'ulimit -n 256 && exec "$@"', "sh", bunExe(), "-e", script],
    env: bunEnv,
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");
  const errno = os.constants.errno.EMFILE;
  const label = `Unknown system error ${errno}`;
  const syscall = "uv_interface_addresses";
  expect(JSON.parse(stdout)).toEqual({
    name: "SystemError",
    code: "ERR_SYSTEM_ERROR",
    message: `A system error occurred: ${syscall} returned ${label} (${label})`,
    errno,
    syscall,
    info: { errno, syscall, code: label, message: label },
  });
  expect(exitCode).toBe(0);
});

// getifaddrs(3): `ifa_addr` and `ifa_netmask` "may contain a null pointer".
// bun-musl is statically linked: LD_PRELOAD cannot load the shim.
const cc = Bun.which("cc") || Bun.which("clang") || Bun.which("gcc");
it.concurrent.skipIf(!isGlibc || !cc)("networkInterfaces with an address that has no netmask", async () => {
  using dir = tempDir("getifaddrs-no-netmask", {
    "shim.c": `
#include <ifaddrs.h>
#include <net/if.h>
#include <netinet/in.h>
#include <netpacket/packet.h>

static struct sockaddr_ll link = {.sll_family = AF_PACKET, .sll_halen = 6, .sll_addr = {1, 2, 3, 4, 5, 0xff}};
static struct sockaddr_in v4 = {.sin_family = AF_INET};
static struct sockaddr_in6 v6 = {.sin6_family = AF_INET6, .sin6_addr = {{{0xfe, 0x80, [15] = 1}}}, .sin6_scope_id = 7};

#define ENTRY(next, addr) {.ifa_next = next, .ifa_name = "ppp0", .ifa_flags = IFF_UP | IFF_RUNNING, .ifa_addr = (void *)addr}
static struct ifaddrs list[] = {ENTRY(&list[1], 0), ENTRY(&list[2], &link), ENTRY(&list[3], &v4), ENTRY(0, &v6)};

int getifaddrs(struct ifaddrs **out) {
  v4.sin_addr.s_addr = htonl(0x0a010203);
  *out = list;
  return 0;
}

void freeifaddrs(struct ifaddrs *list) {}
`,
  });
  const shim = compileFixture(join(String(dir), "shim.c"));

  const result = await bunRun(["-p", `JSON.stringify(require("os").networkInterfaces())`], {
    LD_PRELOAD: bunEnv.LD_PRELOAD ? `${shim}:${bunEnv.LD_PRELOAD}` : shim,
  });
  expect(result).toSpawn();

  const shared = { mac: "01:02:03:04:05:ff", internal: false };
  expect(JSON.parse(result.stdout)).toEqual({
    ppp0: [
      { address: "10.1.2.3", cidr: "10.1.2.3/0", netmask: "0.0.0.0", family: "IPv4", ...shared },
      { address: "fe80::1", cidr: "fe80::1/0", netmask: "::", family: "IPv6", scopeid: 7, ...shared },
    ],
  });
});

it.concurrent.skipIf(!isGlibc || !cc)("networkInterfaces gives an alias the MAC address of its device", async () => {
  using dir = tempDir("getifaddrs-alias", {
    "alias.c": `
#include <ifaddrs.h>
#include <net/if.h>
#include <netinet/in.h>
#include <netpacket/packet.h>

static struct sockaddr_ll one = {.sll_family = AF_PACKET, .sll_halen = 6, .sll_addr = {2, 0, 0, 0, 0, 0x01}};
static struct sockaddr_ll ten = {.sll_family = AF_PACKET, .sll_halen = 6, .sll_addr = {2, 0, 0, 0, 0, 0x10}};
static struct sockaddr_in v4 = {.sin_family = AF_INET};

#define ENTRY(next, name, addr) {.ifa_next = next, .ifa_name = name, .ifa_flags = IFF_UP | IFF_RUNNING, .ifa_addr = (void *)addr, .ifa_netmask = (void *)&v4}
static struct ifaddrs list[] = {
  ENTRY(&list[1], "eth1", &one), ENTRY(&list[2], "eth10", &ten),
  ENTRY(&list[3], "eth1", &v4), ENTRY(&list[4], "eth1:0", &v4), ENTRY(&list[5], "eth10:a", &v4), ENTRY(0, "eth11", &v4),
};

int getifaddrs(struct ifaddrs **out) {
  *out = list;
  return 0;
}

void freeifaddrs(struct ifaddrs *list) {}
`,
  });
  const shim = compileFixture(join(String(dir), "alias.c"));

  const result = await bunRun(["-p", `JSON.stringify(require("os").networkInterfaces())`], {
    LD_PRELOAD: bunEnv.LD_PRELOAD ? `${shim}:${bunEnv.LD_PRELOAD}` : shim,
  });
  expect(result).toSpawn();

  expect(Object.entries(JSON.parse(result.stdout)).map(([name, [{ mac }]]) => [name, mac])).toEqual([
    ["eth1", "02:00:00:00:00:01"],
    ["eth1:0", "02:00:00:00:00:01"],
    ["eth10:a", "02:00:00:00:00:10"],
    ["eth11", "00:00:00:00:00:00"],
  ]);
});

it.concurrent.skipIf(!isGlibc || !cc)("loadavg rounds like /proc/loadavg", async () => {
  using dir = tempDir("sysinfo-loads", {
    "loads.c": `
#include <sys/syscall.h>
#include <sys/sysinfo.h>
#include <unistd.h>

int sysinfo(struct sysinfo *info) {
  int result = syscall(SYS_sysinfo, info);
  info->loads[0] = 1034 << 5; // 0.5049
  info->loads[1] = 1035 << 5; // 0.5054
  info->loads[2] = 256 << 5; // 0.125
  return result;
}
`,
  });
  const shim = compileFixture(join(String(dir), "loads.c"));

  const result = await bunRun(["-p", `JSON.stringify(require("os").loadavg())`], {
    LD_PRELOAD: bunEnv.LD_PRELOAD ? `${shim}:${bunEnv.LD_PRELOAD}` : shim,
  });
  expect(result).toSpawn();
  expect(JSON.parse(result.stdout)).toEqual([0.5, 0.51, 0.12]);
});

it("machine", () => {
  const possibleValues = [
    "arm",
    "arm64",
    "aarch64",
    "mips",
    "mips64",
    "ppc64",
    "ppc64le",
    "s390",
    "s390x",
    "i386",
    "i686",
    "x86_64",
  ];
  expect(possibleValues.includes(os.machine())).toBe(true);
});

it("EOL", () => {
  if (isWindows) expect(os.EOL).toBe("\r\n");
  else expect(os.EOL).toBe("\n");
});

it("devNull", () => {
  if (isWindows) expect(os.devNull).toBe("\\\\.\\nul");
  else expect(os.devNull).toBe("/dev/null");
});

it("availableParallelism", () => {
  expect(os.availableParallelism()).toBeGreaterThan(0);
});

it("availableParallelism does not read navigator from globalThis", () => {
  const { navigator } = globalThis;
  globalThis.navigator = { hardwareConcurrency: navigator.hardwareConcurrency + 1 };
  try {
    expect(os.availableParallelism()).toBe(navigator.hardwareConcurrency);
  } finally {
    globalThis.navigator = navigator;
  }
});

it("loadavg", () => {
  const loadavg = os.loadavg();
  expect(loadavg.length).toBe(3);
  expect(loadavg.every(avg => typeof avg === "number")).toBeTrue();
});

// https://github.com/oven-sh/bun/issues/10259
describe("toString works like node", () => {
  const exportsWithStrings = [
    "arch",
    "availableParallelism",
    "endianness",
    "freemem",
    "homedir",
    "hostname",
    "platform",
    "release",
    "tmpdir",
    "totalmem",
    "type",
    "uptime",
    "version",
    "machine",
  ];
  for (const key of exportsWithStrings) {
    // node implements Symbol.toPrimitive, not toString!
    it(`${key}.toString()`, () => {
      expect(os[key].toString()).toStartWith("function");
    });

    it(`${key} + ''`, () => {
      const left = os[key] + "";
      const right = os[key]() + "";
      if (left !== right) {
        // uptime, totalmem, and a few others might differ slightly on each call
        // we just want to check we're not getting NaN, Infinity, or -Infinity
        expect(Number.isFinite(Math.trunc(parseFloat(left)))).toBeTrue();
        expect(Number.isFinite(Math.trunc(parseFloat(right)))).toBeTrue();
      } else {
        expect(left).toBe(right);
      }
    });
  }
});

it("getPriority system error object", () => {
  try {
    os.getPriority(-1);
    expect.unreachable();
  } catch (err) {
    expect(err.name).toBe("SystemError");
    expect(err.message).toBe("A system error occurred: uv_os_getpriority returned ESRCH (no such process)");
    expect(err.code).toBe("ERR_SYSTEM_ERROR");
    expect(err.info).toEqual({
      errno: isWindows ? -4040 : -3,
      code: "ESRCH",
      message: "no such process",
      syscall: "uv_os_getpriority",
    });
    expect(err.errno).toBe(isWindows ? -4040 : -3);
    expect(err.syscall).toBe("uv_os_getpriority");
    expect(Object.keys(err).sort()).toEqual(["code", "errno", "info", "syscall"]);
  }
});

it("setPriority throws ESRCH for a nonexistent pid", () => {
  // 0x7ffffffe is above any pid the OS hands out.
  expect(() => os.setPriority(0x7ffffffe, 0)).toThrow(
    expect.objectContaining({
      name: "SystemError",
      message: "A system error occurred: uv_os_setpriority returned ESRCH (no such process)",
      code: "ERR_SYSTEM_ERROR",
      syscall: "uv_os_setpriority",
      info: { errno: isWindows ? -4040 : -3, code: "ESRCH", message: "no such process", syscall: "uv_os_setpriority" },
    }),
  );
});

it("functions have Node's length", () => {
  const lengths = Object.fromEntries(
    [
      "cpus",
      "freemem",
      "getPriority",
      "homedir",
      "hostname",
      "loadavg",
      "networkInterfaces",
      "release",
      "setPriority",
      "totalmem",
      "uptime",
      "userInfo",
      "version",
    ].map(name => [name, os[name].length]),
  );
  // node -p 'os.<name>.length', v26.7.0
  expect(lengths).toEqual({
    cpus: 0,
    freemem: 0,
    getPriority: 1,
    homedir: 0,
    hostname: 0,
    loadavg: 0,
    networkInterfaces: 0,
    release: 0,
    setPriority: 2,
    totalmem: 0,
    uptime: 0,
    userInfo: 1,
    version: 0,
  });
});

it("userInfo ignores options that are not an object, like Node", () => {
  const info = os.userInfo();
  const encoding = {
    get() {
      throw new Error("encoding was read");
    },
  };
  const callable = Object.defineProperty(() => {}, "encoding", encoding);
  for (const options of [undefined, null, 5, "utf8", true, Symbol("s"), [], ["utf8"], callable]) {
    expect(os.userInfo(options)).toEqual(info);
  }
  expect(() => os.userInfo(Object.defineProperty({}, "encoding", encoding))).toThrow("encoding was read");
});

it("setPriority with an undefined priority takes the first argument as the priority", () => {
  expect(() => os.setPriority()).toThrow(
    expect.objectContaining({
      name: "TypeError",
      code: "ERR_INVALID_ARG_TYPE",
      message: 'The "priority" argument must be of type number. Received undefined',
    }),
  );
  expect(() => os.setPriority(20, undefined)).toThrow(
    expect.objectContaining({
      name: "RangeError",
      code: "ERR_OUT_OF_RANGE",
      message: 'The value of "priority" is out of range. It must be >= -20 && <= 19. Received 20',
    }),
  );
  const priority = os.getPriority();
  os.setPriority(priority, undefined);
  expect(os.getPriority()).toBe(priority);
});

it("an infinite pid or priority is not an integer", () => {
  for (const value of [Infinity, -Infinity, NaN, 1.5]) {
    expect(() => os.getPriority(value)).toThrow(
      expect.objectContaining({
        name: "RangeError",
        code: "ERR_OUT_OF_RANGE",
        message: `The value of "pid" is out of range. It must be an integer. Received ${value}`,
      }),
    );
    expect(() => os.setPriority(value)).toThrow(
      expect.objectContaining({
        name: "RangeError",
        code: "ERR_OUT_OF_RANGE",
        message: `The value of "priority" is out of range. It must be an integer. Received ${value}`,
      }),
    );
  }
});

it("with new, each function does what it does in Node", () => {
  expect(new os.loadavg()).toBeArrayOfSize(3);
  expect(new os.networkInterfaces()).toEqual(os.networkInterfaces());
  expect(new os.userInfo()).toEqual(os.userInfo());
  for (const name of ["getPriority", "homedir", "hostname", "uptime"]) {
    expect(new os[name]()).toBeObject();
  }
  expect(() => new os.setPriority()).toThrow(expect.objectContaining({ code: "ERR_INVALID_ARG_TYPE" }));
  for (const name of ["freemem", "totalmem", "release", "version"]) {
    expect(() => new os[name]()).toThrow("is not a constructor");
  }
});

describe.concurrent.skipIf(!isWindows)("on Windows", () => {
  it.each([
    ["C:\\", "C:\\"],
    ["C:\\Users\\\u00e9\u{1F600}", "C:\\Users\\\u00e9\u{1F600}"],
    ["C:\\" + Buffer.alloc(600, "a"), "C:\\" + Buffer.alloc(600, "a")],
    ["", "ENOENT"],
    ["C:", "ENOENT"],
  ])("homedir() with USERPROFILE=%j", async (USERPROFILE, expected) => {
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-p", "try { os.homedir() } catch (error) { error.info?.code ?? error.code }"],
      env: { ...bunEnv, USERPROFILE },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: expected + "\n", stderr: "", exitCode: 0 });
  });

  it("version() matches the build in release() and machine() matches process.arch", () => {
    expect(os.release()).toMatch(/^10\.0\.\d+$/);
    const build = Number(os.release().split(".")[2]);
    expect(os.version()).toMatch(build >= 22000 ? /^Windows (11|Server) / : /^Windows (10|Server) /);
    expect(os.machine()).toBe(process.arch === "x64" ? "x86_64" : "arm64");
  });

  it("networkInterfaces() cidr prefix length matches the netmask", () => {
    const addresses = Object.values(os.networkInterfaces()).flat();
    expect(addresses.map(({ address, internal }) => internal && address)).toContain("127.0.0.1");
    for (const { family, netmask, cidr, address } of addresses) {
      const groups =
        family === "IPv4"
          ? netmask.split(".").map(Number)
          : netmask.split(":").map(group => parseInt(group || "0", 16));
      const prefixLength = groups.reduce((sum, group) => sum + group.toString(2).replaceAll("0", "").length, 0);
      expect(cidr).toBe(`${address}/${prefixLength}`);
    }
  });

  it("setPriority() maps values to Windows priority classes", async () => {
    await using proc = Bun.spawn({ cmd: [bunExe(), "-e", "setInterval(() => {}, 1e6)"], env: bunEnv });
    const setAndGetPriority = priority => {
      os.setPriority(proc.pid, priority);
      return os.getPriority(proc.pid);
    };
    expect([-14, -8, -7, -1, 0, 9, 10, 18, 19].map(setAndGetPriority)).toEqual([-14, -14, -7, -7, 0, 0, 10, 10, 19]);
  });
});
