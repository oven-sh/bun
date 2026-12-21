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

// getifaddrs(3): `ifa_addr` and `ifa_netmask` "may contain a null pointer".
// bun-musl is statically linked: LD_PRELOAD cannot load the shim.
const cc = Bun.which("cc") || Bun.which("clang") || Bun.which("gcc");
it.skipIf(!isGlibc || !cc)("networkInterfaces with an address that has no netmask", async () => {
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

describe("userInfo with an encoding", () => {
  const texts = isWindows ? ["homedir", "username"] : ["homedir", "username", "shell"];
  // As Node answers: for "buffer" a text is a Buffer of its bytes, and for another encoding it is what that Buffer prints as.
  const inEncoding = (info, encoding) => {
    const encode = text => (encoding === "buffer" ? Buffer.from(text) : Buffer.from(text).toString(encoding));
    return { ...info, ...Object.fromEntries(texts.map(name => [name, encode(info[name])])) };
  };

  it.each([
    ["buffer", "buffer"],
    ["BUFFER", "buffer"],
    ["Buffer", "buffer"],
    ["utf8", "utf8"],
    ["utf-8", "utf8"],
    ["UTF-8", "utf8"],
    ["latin1", "latin1"],
    ["binary", "latin1"],
    ["ascii", "ascii"],
    ["hex", "hex"],
    ["HEX", "hex"],
    ["base64", "base64"],
    ["base64url", "base64url"],
    ["utf16le", "utf16le"],
    ["utf-16le", "utf16le"],
    ["ucs2", "utf16le"],
    ["ucs-2", "utf16le"],
    // Node's ParseEncoding knows none of these, and a name that it does not know is utf8.
    ["nope", "utf8"],
    ["", "utf8"],
    [" buffer", "utf8"],
    ["buffer ", "utf8"],
    ["utf16-le", "utf8"],
    ["b", "utf8"],
    // It reads a name up to the first NUL.
    ["buffer\0junk", "buffer"],
  ])("the encoding %j is %s", (name, encoding) => {
    expect(os.userInfo({ encoding: name })).toEqual(inEncoding(os.userInfo(), encoding));
  });

  it("for buffer, each text is in a Buffer of its own", () => {
    const buffers = [1, 2].flatMap(() => {
      const info = os.userInfo({ encoding: "buffer" });
      return texts.map(name => info[name]);
    });
    for (const buffer of buffers) {
      expect(buffer).toBeInstanceOf(Buffer);
      expect({ byteOffset: buffer.byteOffset, backing: buffer.buffer.byteLength }).toEqual({
        byteOffset: 0,
        backing: buffer.length,
      });
    }
    expect(new Set(buffers.map(buffer => buffer.buffer)).size).toBe(buffers.length);
  });

  it.each([
    ["a number", 5],
    ["a boolean", true],
    ["null", null],
    ["undefined", undefined],
    ["a symbol", Symbol("buffer")],
    ["a bigint", 1n],
    ["an array", ["buffer"]],
    ["a String object", new String("buffer")],
    ["an object without a prototype", Object.create(null)],
  ])("an encoding that is %s is utf8", (_, encoding) => {
    expect(os.userInfo({ encoding })).toEqual(os.userInfo());
  });

  it("an encoding that is an object is utf8, and nothing converts it", () => {
    let conversions = 0;
    const convert = () => (conversions++, "buffer");
    const encoding = { toString: convert, valueOf: convert, [Symbol.toPrimitive]: convert };
    expect(os.userInfo({ encoding })).toEqual(os.userInfo());
    expect(conversions).toBe(0);
  });

  class OptionsWithGetter {
    get encoding() {
      return "buffer";
    }
  }
  it.each([
    ["inherited from a prototype object", Object.create({ encoding: "buffer" })],
    ["answered by a getter of a class", new OptionsWithGetter()],
    ["of an object without a prototype", Object.assign(Object.create(null), { encoding: "buffer" })],
    ["of an array", Object.assign([], { encoding: "buffer" })],
  ])("an encoding %s counts", (_, options) => {
    expect(os.userInfo(options)).toEqual(inEncoding(os.userInfo(), "buffer"));
  });

  it("a Proxy is asked for the encoding once", () => {
    const asked = [];
    const options = new Proxy({}, { get: (_, name) => (asked.push(name), "hex") });
    expect(os.userInfo(options)).toEqual(inEncoding(os.userInfo(), "hex"));
    expect(asked).toEqual(["encoding"]);
  });

  it("with new, and without a receiver", () => {
    const { userInfo } = os;
    const expected = inEncoding(os.userInfo(), "base64");
    expect(new os.userInfo({ encoding: "base64" })).toEqual(expected);
    expect(userInfo({ encoding: "base64" })).toEqual(expected);
  });

  it.skipIf(!isWindows)("on Windows the shell is null and the ids are -1, whatever the encoding", () => {
    for (const encoding of ["buffer", "hex", "utf16le", "nope"]) {
      expect(os.userInfo({ encoding })).toMatchObject({ shell: null, uid: -1, gid: -1 });
    }
  });
});

// In a user namespace and a mount namespace of its own, `passwd` is /etc/passwd, and only that file says who a user is.
const unshare = ["unshare", "--user", "--map-root-user", "--mount", "--propagation", "private"];
const withPasswd = command => `
  mount --bind "$1/passwd" /etc/passwd &&
  { [ ! -e /etc/nsswitch.conf ] || mount --bind "$1/nsswitch.conf" /etc/nsswitch.conf; } &&
  ${command}
`;
const nsswitch = "passwd: files\n";
// Not in every container. `id` prints the number of a user whom the file does not list.
const canReplacePasswd = () => {
  if (!isLinux || !Bun.which("unshare")) return false;
  using dir = tempDir("os-passwd", { passwd: "", "nsswitch.conf": nsswitch });
  const cmd = [...unshare, "sh", "-c", withPasswd('[ "$(id -un 2>/dev/null)" = 0 ]'), "sh", String(dir)];
  return Bun.spawnSync({ cmd, stdout: "ignore", stderr: "ignore" }).exitCode === 0;
};

describe.concurrent.skipIf(!canReplacePasswd())("userInfo and homedir in a user namespace", () => {
  // Prints what homedir() answers, what userInfo() answers, and what it answers with each of `encodings`. In JSON a Buffer is { type: "Buffer", data }.
  const program = encodings => `
    const os = require("os");
    const answer = ask => {
      try {
        return ask();
      } catch ({ code, syscall }) {
        return { code, syscall };
      }
    };
    const answers = { homedir: answer(() => os.homedir()), plain: answer(() => os.userInfo()) };
    for (const encoding of ${JSON.stringify(encodings)}) answers[encoding] = answer(() => os.userInfo({ encoding }));
    console.log(JSON.stringify(answers));
  `;
  // Text that is no JSON stays as it is, for the message of the test.
  const parse = stdout => {
    try {
      return JSON.parse(stdout, (_, value) => (value?.type === "Buffer" ? Buffer.from(value.data) : value));
    } catch {
      return stdout;
    }
  };
  const latin1 = text => Buffer.from(text, "latin1");
  const user = (homedir, username, shell) => ({ homedir, username, shell, uid: 0, gid: 0 });
  const nobodyElse = "daemon:x:1:1::/:/sbin/nologin\n";
  const noHome = { code: "ENOENT", syscall: "uv_os_homedir" };

  it.each([
    [
      "an entry that is not UTF-8",
      latin1("jos\xe9:x:0:0::/home/jos\xe9:/bin/\xe9sh\n"),
      { HOME: "/elsewhere", USER: "other", SHELL: "/bin/other" },
      {
        homedir: "/elsewhere",
        plain: user("/home/jos\ufffd", "jos\ufffd", "/bin/\ufffdsh"),
        buffer: user(latin1("/home/jos\xe9"), latin1("jos\xe9"), latin1("/bin/\xe9sh")),
        latin1: user("/home/jos\xe9", "jos\xe9", "/bin/\xe9sh"),
        ascii: user("/home/josi", "josi", "/bin/ish"),
        hex: user("2f686f6d652f6a6f73e9", "6a6f73e9", "2f62696e2fe97368"),
        base64: user("L2hvbWUvam9z6Q==", "am9z6Q==", "L2Jpbi/pc2g="),
      },
    ],
    [
      "an entry with an empty shell, and no HOME",
      "somebody:x:0:0::/home/somebody:\n",
      { HOME: undefined, USER: "other", SHELL: "/bin/other" },
      {
        homedir: "/home/somebody",
        plain: user("/home/somebody", "somebody", ""),
        buffer: user(Buffer.from("/home/somebody"), Buffer.from("somebody"), Buffer.alloc(0)),
        hex: user("2f686f6d652f736f6d65626f6479", "736f6d65626f6479", ""),
      },
    ],
    [
      "no entry: HOME, USER and SHELL",
      nobodyElse,
      { HOME: "/home/of/jos\xe9", USER: "jos\xe9", SHELL: "/bin/sh" },
      {
        homedir: "/home/of/jos\xe9",
        plain: user("/home/of/jos\xe9", "jos\xe9", "/bin/sh"),
        buffer: user(Buffer.from("/home/of/jos\xe9"), Buffer.from("jos\xe9"), Buffer.from("/bin/sh")),
        latin1: user("/home/of/jos\xc3\xa9", "jos\xc3\xa9", "/bin/sh"),
        hex: user("2f686f6d652f6f662f6a6f73c3a9", "6a6f73c3a9", "2f62696e2f7368"),
      },
    ],
    [
      "neither an entry nor HOME",
      nobodyElse,
      { HOME: undefined, USER: "somebody", SHELL: "/bin/sh" },
      { homedir: noHome, plain: noHome, buffer: noHome },
    ],
  ])("%s", async (_, passwd, env, expected) => {
    using dir = tempDir("os-passwd", { passwd, "nsswitch.conf": nsswitch });
    const encodings = Object.keys(expected).filter(name => name !== "homedir" && name !== "plain");
    await using proc = Bun.spawn({
      cmd: [...unshare, "sh", "-c", withPasswd('exec "$2" -e "$3"'), "sh", String(dir), bunExe(), program(encodings)],
      env: { ...bunEnv, ...env },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout: parse(stdout), stderr, exitCode }).toEqual({ stdout: expected, stderr: "", exitCode: 0 });
  });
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
