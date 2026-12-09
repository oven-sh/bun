import { readdirSync, readFileSync } from "node:fs";

export const packages = process.cwd() + "/node_modules";
export const read = path => readFileSync(path, "utf8");

export function filesOf(folder, pattern) {
  return readdirSync(`${packages}/${folder}`, { recursive: true })
    .filter(name => pattern.test(name))
    .sort()
    .map(name => `${packages}/${folder}/${name}`);
}

let hash = 0;
export function digest(text) {
  hash = Bun.hash.crc32(text, hash);
}
export function printDigest() {
  console.log("digest", hash);
}
