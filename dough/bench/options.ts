import { measure } from "./harness.ts";

type Options = { readonly width?: i32; readonly indent?: i32; readonly name?: string; readonly strict?: boolean };

class Settings {
  static made = 0;
  private limit: i32 = 80;
  get width(): i32 {
    return this.limit;
  }
  set width(w: i32) {
    this.limit = Math.min(Math.max(w, 10), 200);
    Settings.made++;
  }
}

function cost({ width = 80, indent = 2, name = "none", strict = false }: Options, into: Settings): int {
  into.width = width;
  return into.width - indent + name.length + (strict ? 1 : 0);
}

const all: Options[] = [];
let x: i32 = 1;
for (let i = 0; i < 4096; i++) {
  x = (Math.imul(x, 1103515245) + 12345) | 0;
  const kind = (x >>> 20) & 3;
  all.push(kind === 0 ? {} : kind === 1 ? { width: (x >>> 8) & 255 } : kind === 2 ? { indent: 4, name: "n" + (x >>> 24) } : { width: 100, strict: true });
}

measure(8, () => {
  const settings = new Settings();
  let sum = 0;
  Settings.made = 0;
  for (let round = 0; round < 3000; round++) for (const o of all) sum += cost(o, settings);
  return sum + Settings.made;
});
