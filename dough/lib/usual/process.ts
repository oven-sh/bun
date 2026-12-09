import { describeKernel, effectiveGroup, effectiveUser, group, parentNumber, processNumber, usage, user } from "../calls.ts";
import { readFileSync, readlinkSync } from "../node-fs.ts";

function machine(): string {
  const all = new Uint8Array(390);
  describeKernel(all);
  const field = all.subarray(260, 325);
  return $decodeUtf8(field.subarray(0, field.indexOf(0)));
}

export abstract class navigator {
  static readonly userAgent = "Bun/1.4.6";

  static get platform(): string {
    return "Linux " + machine();
  }

  static get hardwareConcurrency(): int {
    return processorsAtHand();
  }
}

export function $variables(): $Record<string | undefined> {
  const all = new $Record<string | undefined>();
  for (const line of environment()) all.$set(line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1));
  return all;
}

let known: $Shared<$Record<string | undefined>> | null = null;
type Versions = $Shared<Record<"node" | "bun" | "boringssl" | "openssl" | "llhttp" | "mimalloc" | "uwebsockets" | "webkit" | "zig" | "zlib" | "lolhtml" | "ares" | "usockets" | "zstd" | "v8" | "uv" | "napi" | "icu" | "unicode" | "sqlite" | "typescript" | "modules", string>>;
type Release = $Shared<{ name: string; sourceUrl: string; headersUrl: string }>;
let versions: Versions | null = null, release: Release | null = null;

export function $$nanoseconds(): number {
  return Math.trunc(performance.now() * 1e6);
}

export abstract class process$more {
  static readonly platform = "linux";
  static readonly version = "v26.12.1";
  static readonly execArgv: string[] = [];
  static exitCode: int | undefined = undefined;

  static get versions(): Versions {
    return (versions ??= {
      node: "26.12.1", bun: "1.4.6", boringssl: "0", openssl: "1.1.0", llhttp: "9.4.2", mimalloc: "0", uwebsockets: "0", webkit: "0", zig: "0", zlib: "1.3.2.1-motley", lolhtml: "0", ares: "1.34.9",
      usockets: "0", zstd: "1.5.7", v8: "14.6.202.34-node.40", uv: "1.48.0", napi: "10", icu: "78.3", unicode: "17.0", sqlite: "3.54.1", typescript: "7.0.2", modules: "147",
    });
  }

  static get release(): Release {
    const sourceUrl = "https://github.com/oven-sh/bun/releases/download/bun-v1.4.6/bun-linux-" + (process.arch === "x64" ? "x64" : "aarch64") + ".zip";
    return (release ??= { name: "node", sourceUrl, headersUrl: "https://nodejs.org/download/release/v26.12.1/node-v26.12.1-headers.tar.gz" });
  }

  static get arch(): string {
    return machine() === "x86_64" ? "x64" : "arm64";
  }

  static get title(): string {
    return process.argv0;
  }

  static get argv0(): string {
    check($pathOfHost() === undefined);
    return process.execPath;
  }

  static get env(): $Shared<$Record<string | undefined>> {
    if (known === null) (known = $variables()).$holdTexts();
    return known;
  }

  static get pid(): int {
    return processNumber();
  }

  static exit$0(): never {
    process.exit(process.exitCode ?? 0);
  }

  static get ppid(): int {
    return parentNumber();
  }

  static get execPath(): string {
    return $pathOfHost() ?? readlinkSync("/proc/self/exe");
  }

  static getuid(): int {
    return int(user());
  }

  static geteuid(): int {
    return int(effectiveUser());
  }

  static getgid(): int {
    return int(group());
  }

  static getegid(): int {
    return int(effectiveGroup());
  }

  static cpuUsage(since?): $Placed<{ user: number; system: number }> {
    const used = new BigInt64Array(18);
    usage(0, used);
    return { user: int(used[0]) * 1e6 + int(used[1]) - (since === undefined ? 0 : since.user), system: int(used[2]) * 1e6 + int(used[3]) - (since === undefined ? 0 : since.system) };
  }

  /** All there is counts as heap. */
  static memoryUsage(): $Placed<{ rss: number; heapTotal: number; heapUsed: number; external: number; arrayBuffers: number }> {
    const all = $toNumber($decodeUtf8(readFileSync("/proc/self/statm")).split(" ")[1]) * 4096;
    return { rss: all, heapTotal: all, heapUsed: all, external: 0, arrayBuffers: 0 };
  }

  static hrtime(since?): $Placed<[number, number]> {
    const now = $$nanoseconds(), seconds = Math.trunc(now / 1e9) - (since === undefined ? 0 : since[0]), rest = (now % 1e9) - (since === undefined ? 0 : since[1]);
    return rest < 0 ? [seconds - 1, rest + 1e9] : [seconds, rest];
  }

  static uptime(): number {
    return performance.now() / 1000;
  }
}
