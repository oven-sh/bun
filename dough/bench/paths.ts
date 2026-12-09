import { measure } from "./harness.ts";

function normalize(path: string): string {
  const parts: string[] = [];
  for (const part of path.split("/")) {
    if (part === "..") parts.pop();
    else if (part !== "." && part !== "") parts.push(part);
  }
  return "/" + parts.join("/");
}

const NAMES = "src node_modules lib .. . dist index.js package.json @scope/name utils .. test".split(" ");
measure(8, () => {
  let x: i32 = 1, sum = 0;
  for (let i = 0; i < 200000; i++) {
    let path = "/home/user/project";
    for (let k = 0; k < 6; k++) {
      x = (Math.imul(x, 1103515245) + 12345) | 0;
      path += "/" + NAMES[(x >>> 16) % NAMES.length];
    }
    const full = normalize(path), slash = full.lastIndexOf("/"), base = full.slice(slash + 1);
    sum += full.length + slash + (base.endsWith(".js") ? 1 : 0) + (full.startsWith("/home/user/project/src") ? 2 : 0) + (full.includes("node_modules") ? 4 : 0);
  }
  return sum;
});
