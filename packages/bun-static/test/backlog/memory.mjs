import { readFileSync } from "node:fs";

export const numberIn = (path, name) => parseInt(readFileSync(path, "latin1").split(name + ":")[1]);
/** In kilobytes. */
export const status = name => numberIn("/proc/self/status", name);
