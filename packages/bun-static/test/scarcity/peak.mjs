import { readFileSync } from "node:fs";

/** In megabytes, without the pages of the executable. */
export function peak() {
  const status = readFileSync("/proc/self/status", "utf8");
  const size = name => parseInt(status.slice(status.indexOf(name) + name.length));
  return (size("VmHWM:") - size("RssFile:") - size("RssShmem:")) >> 10;
}
