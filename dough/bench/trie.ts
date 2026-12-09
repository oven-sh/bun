import { measure } from "./harness.ts";

class Route {
  readonly children = new Map<string, Route>();
  parameter: Route | null = null;
  id = 0;
}

function add(root: Route, path: string, id: int): void {
  let at = root;
  for (const part of path.split("/")) {
    let next = part.startsWith(":") ? at.parameter : (at.children.get(part) ?? null);
    if (next === null) {
      next = new Route();
      if (part.startsWith(":")) at.parameter = next;
      else at.children.set(part, next);
    }
    at = next;
  }
  at.id = id;
}

function find(root: Route, path: string): int {
  let at: Route | null = root;
  for (let from = 0; at !== null && from <= path.length; ) {
    const slash = path.indexOf("/", from), end = slash < 0 ? path.length : slash;
    at = at.children.get(path.slice(from, end)) ?? at.parameter;
    from = end + 1;
  }
  return at?.id ?? -1;
}

const WORDS = "users posts comments teams files search settings admin".split(" "), root = new Route(), wanted: string[] = [];
let id = 0, x: i32 = 1;
for (const a of WORDS) for (const b of WORDS) for (const path of [`api/${a}/${b}`, `api/${a}/:id/${b}`, `api/${a}/:id/${b}/:other`]) add(root, path, ++id);
for (let i = 0; i < 5000; i++) {
  x = (Math.imul(x, 1103515245) + 12345) | 0;
  wanted.push(`api/${WORDS[(x >>> 10) & 7]}/${x >>> 16}/${WORDS[(x >>> 13) & 7]}${(x & 512) === 0 ? "" : "/" + i}`);
}

measure(8, () => {
  let sum = 0;
  for (let round = 0; round < 100; round++) for (const path of wanted) sum += find(root, path);
  return sum;
});
