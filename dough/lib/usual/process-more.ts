// What few programs ask of `process`
import { sys } from "dough";
import { freemem } from "./node-os.ts";

const USAGE = "userCPUTime systemCPUTime maxRSS sharedMemorySize unsharedDataSize unsharedStackSize minorPageFault majorPageFault swappedOut fsRead fsWrite ipcSent ipcReceived signalsCount voluntaryContextSwitches involuntaryContextSwitches";

type Features = $Shared<{
  inspector: boolean; debug: boolean; uv: boolean; ipv6: boolean; tls_alpn: boolean; tls_sni: boolean; tls_ocsp: boolean;
  tls: boolean; cached_builtins: boolean; openssl_is_boringssl: boolean; quic: boolean; require_module: boolean; typescript: string;
}>;
let features: Features | null = null;

export abstract class process$rare {
  static readonly isBun = true;
  static readonly browser = false;
  static readonly connected = false;
  static readonly debugPort = 9229;

  static readonly revision = "32beb98cedf74774cb6a9770768ca2eb5656937e";

  static get channel(): undefined {
    return undefined;
  }

  static get send(): undefined {
    return undefined;
  }

  static get disconnect(): undefined {
    return undefined;
  }

  static getActiveResourcesInfo(): string[] {
    return [];
  }

  static setSourceMapsEnabled(isOn: boolean): void {}

  static get features(): Features {
    return (features ??= { inspector: true, debug: false, uv: true, ipv6: true, tls_alpn: true, tls_sni: true, tls_ocsp: true, tls: true, cached_builtins: true, openssl_is_boringssl: true, quic: true, require_module: true, typescript: "transform" });
  }

  static umask(mask?: number | string): number {
    const old = sys.setMask(mask === undefined ? 0 : (typeof mask === "string" ? parseInt(mask, 8) : mask) & 0o777);
    if (mask === undefined) sys.setMask(old & 0o777);
    return old;
  }

  static resourceUsage(): $Shared<$Record<number>> {
    const used = new BigInt64Array(18), all: $Shared<$Record<number>> = new $Record<number>();
    sys.usage(0, used);
    for (const [i, name] of USAGE.split(" ").entries()) all.$set(name, i < 2 ? Number(used[i * 2]) * 1e6 + Number(used[i * 2 + 1]) : Number(used[i + 2]));
    return all;
  }

  static availableMemory(): number {
    return freemem();
  }

  static getgroups(): number[] {
    const all = new Uint32Array(65536), found = [...all.subarray(0, Math.max(sys.groups(65536, all), 0))];
    return found.includes(process.getegid()) ? found : [...found, process.getegid()];
  }

  static abort(): never {
    sys.kill(process.pid | 0, 6);
    process.exit(134);
  }
}
