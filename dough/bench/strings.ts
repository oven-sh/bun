import { measure } from "./harness.ts";

measure(8, () => {
  const ids = new Map<string, i32>(), names: string[] = [];
  let x: i32 = 1, sum: i32 = 0;
  for (let i = 0; i < 600000; i++) {
    x = (Math.imul(x, 1103515245) + 12345) | 0;
    const name = "node_modules/pkg" + String((x >>> 10) % 5000) + "/lib/file" + String((x >>> 4) % 20) + ".js";
    let id = ids.get(name);
    if (id === undefined) {
      id = names.length;
      ids.set(name, id);
      names.push(name);
    }
    sum = (Math.imul(sum, 31) + id) | 0;
  }
  let slashes = 0;
  for (const part of names.join("\n").split("/")) slashes += part.length;
  return sum + slashes;
});
