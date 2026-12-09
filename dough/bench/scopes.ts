import { measure } from "./harness.ts";

class Symbol_ {
  uses = 0;
  constructor(readonly name: string) {}
}

class Scope {
  readonly members = new Map<string, Symbol_>();
  constructor(readonly parent: Scope | null) {}

  find(name: string): Symbol_ | null {
    for (let s: Scope | null = this; s !== null; s = s.parent) {
      const found = s.members.get(name);
      if (found !== undefined) return found;
    }
    return null;
  }
}

const names: string[] = [];
for (let i = 0; i < 64; i++) names.push("name" + i);

measure(8, () => {
  let x: i32 = 1, sum = 0;
  for (let file = 0; file < 300; file++) {
    let scope = new Scope(null), depth = 0;
    for (let i = 0; i < 3000; i++) {
      x = (Math.imul(x, 1103515245) + 12345) | 0;
      const what = (x >>> 10) & 15, name = names[(x >>> 20) & 63];
      if (what === 0 && depth < 12) {
        scope = new Scope(scope);
        depth++;
      } else if (what === 1 && scope.parent !== null) {
        scope = scope.parent;
        depth--;
      } else if (what < 5) {
        scope.members.set(name, new Symbol_(name));
      } else {
        const found = scope.find(name);
        if (found !== null) sum += ++found.uses;
      }
    }
  }
  return sum;
});
