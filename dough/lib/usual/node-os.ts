import { describeKernel, describeMachine } from "../calls.ts";
import { readFileSync } from "../node-fs.ts";

export const EOL = "\n";
export const devNull = "/dev/null";

export function tmpdir(): string {
  const path = $variable("TMPDIR") || $variable("TMP") || $variable("TEMP") || "/tmp";
  return path.length > 1 && path.endsWith("/") ? path.slice(0, -1) : path;
}

export function homedir(): string {
  check(getenv("HOME") !== "");
  return getenv("HOME")!;
}

export function platform(): string {
  return "linux";
}

export function type(): string {
  return "Linux";
}

function ofKernel(nth: int): string {
  const all = new Uint8Array(390);
  describeKernel(all);
  const field = all.subarray(nth * 65, nth * 65 + 65);
  return $decodeUtf8(field.subarray(0, field.indexOf(0)));
}

export function hostname(): string {
  return ofKernel(1);
}

export function release(): string {
  return ofKernel(2);
}

export function version(): string {
  return ofKernel(3);
}

export function machine(): string {
  return ofKernel(4);
}

export function arch(): string {
  return machine() === "x86_64" ? "x64" : "arm64";
}

export function endianness(): string {
  return "LE";
}

function ofMachine(nth: int): number {
  const all = new BigInt64Array(14);
  describeMachine(all);
  return Number(all[nth]);
}

export function totalmem(): number {
  return ofMachine(4);
}

export function freemem(): number {
  const all = $decodeUtf8(readFileSync("/proc/meminfo"));
  return parseInt(all.slice(all.indexOf("MemAvailable:") + 13)) * 1024;
}

export function uptime(): number {
  return parseFloat($decodeUtf8(readFileSync("/proc/uptime")));
}

export function loadavg(): number[] {
  return [1, 2, 3].map(nth => ofMachine(nth) / 65536);
}

export function availableParallelism(): int {
  return processorsAtHand();
}
