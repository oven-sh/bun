import { sys } from "dough";
import { $isOutOfRange } from "./coded.ts";
import { readFileSync } from "./node-fs.ts";
import { homedir } from "./node-os.ts";

type Times = $Shared<{ user: number; nice: number; sys: number; idle: number; irq: number }>;
type Summary = $Shared<{ times: Times; model: string; speed: number }>;
export type CpuInfo = $Shared<{ model: string; speed: number; times: Times; toJSON: () => Summary }>;
export type UserInfo = $Shared<{ homedir: string; username: string; shell: string; uid: number; gid: number }>;

function fieldIn(text: string | undefined, name: string): string | undefined {
  return text?.split("\n").find(line => line.startsWith(name))?.split(": ").at(1);
}

function cpuFrom(line: string, about: string | undefined): CpuInfo {
  const ticks = line.split(" ").slice(1).map(it => Number(it) * 10), model = fieldIn(about, "model name") ?? "unknown", speed = Math.floor(Number(fieldIn(about, "cpu MHz") ?? "0"));
  const times: Times = { user: ticks[0], nice: ticks[1], sys: ticks[2], idle: ticks[3], irq: ticks[5] }, toJSON = (): Summary => ({ times, model, speed });
  return { model, speed, times, toJSON };
}

export function cpus(): $Shared<CpuInfo[]> {
  const about = readFileSync("/proc/cpuinfo", "utf8").split("\n\n");
  return readFileSync("/proc/stat", "utf8").split("\n").filter(line => line.startsWith("cpu") && line[3] !== " ").map((line, i) => cpuFrom(line, about.at(i)));
}

export function userInfo(options?): UserInfo {
  const uid = process.getuid(), fields = (readFileSync("/etc/passwd", "utf8").split("\n").find(line => line.split(":").at(2) === String(uid)) ?? "").split(":");
  return { homedir: homedir(), username: process.env.USER ?? (fields[0] || "unknown"), shell: process.env.SHELL ?? fields.at(6) ?? "unknown", uid, gid: process.getgid() };
}

export function getPriority(pid: number = 0): number {
  const result = sys.getPriority(0, pid | 0);
  check(result >= 0);
  return 20 - result;
}

export function setPriority(pid: number, priority?: number): void {
  const wanted = priority ?? pid;
  if (!(wanted >= -20 && wanted <= 19)) $isOutOfRange("priority", ">= -20 && <= 19", wanted);
  check(sys.setPriority(0, priority === undefined ? 0 : pid | 0, wanted | 0) === 0);
}
