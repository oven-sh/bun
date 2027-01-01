// The initializer of a field counts as covered, also where the constructor stores over its value.
import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "./harness/run";
import { test } from "./supported";

const classes = `export class Base {
  number = 3;
  text = "x";
  list = [];
  record = {
    a: 1,
  };
  method = () => {
    return 1;
  };
  #hidden = 4;
  untouched = 5;
  constructor(value) {
    this.number = value;
    this.text = value;
    this.list = value;
    this.record = value;
    this.method = value;
    this.#hidden = value;
  }
  get hidden() {
    return this.#hidden;
  }
}
export class Derived extends Base {
  first = 6;
  second = "y";
  third = null;
  constructor(value) {
    super(value);
    this.first = value;
    this.second = value;
  }
}
export class Throws {
  first = 7;
  second = 8;
  constructor(value) {
    if (value === 1) throw new Error("one");
    this.first = value;
  }
}
`;
// The value of each of these fields is an arrow function that names the object, in a class whose constructor begins with stores to fields.
const arrows = `export class Kept {
  count = 0;
  constructor(value) {
    this.count = value;
  }
  add = () => ++this.count;
  self = () => this;
}
export class Hidden {
  count = 0;
  #read = () => this.count;
  constructor(value) {
    this.count = value;
  }
  get read() {
    return this.#read();
  }
}
export class Later {
  count = 0;
  read = async () => this.count;
  constructor(value) {
    this.count = value;
  }
}
export class Nested {
  count = 0;
  read = () => () => this.count;
  constructor(value) {
    this.count = value;
  }
}
export class StoredOver {
  count = 0;
  read = () => this.count;
  constructor(value) {
    this.count = value;
    this.read = value;
  }
}
export class CalledInside {
  count = 0;
  seen;
  read = () => this.count;
  constructor(value) {
    this.count = value;
    this.seen = this.read();
  }
}
export class Above {
  count = 0;
  read = () => super.valueOf();
  constructor(value) {
    this.count = value;
  }
}
export class ThrowsBeforeStores {
  count = 9;
  read = () => this.count;
  constructor(value) {
    if (value === 1) throw new Error("one");
    this.count = value;
  }
}
`;
const parameterProperties = `export class Kept {
  read = () => this.id;
  constructor(readonly id: number) {}
}
`;
const files = {
  "classes.js": classes,
  "classes.test.js": `import { expect, test } from "bun:test";
import { Base, Derived, Throws } from "./classes.js";
test("classes", () => {
  for (let i = 0; i < 3; i++) {
    expect([new Base(i).hidden, new Derived(i).first]).toEqual([i, i]);
    try {
      new Throws(i);
    } catch {}
  }
});
`,
  "bunfig.toml": `[test]\ncoverageSkipTestFiles = true\n`,
};
const filesOfArrows = {
  "arrows.js": arrows,
  "parameter-properties.ts": parameterProperties,
  "arrows.test.js": `import { expect, test } from "bun:test";
import * as arrows from "./arrows.js";
import { Kept } from "./parameter-properties.ts";
test("arrows", async () => {
  for (let i = 0; i < 3; i++) {
    const kept = new arrows.Kept(i);
    const { add, self } = kept;
    expect([add(), self() === kept]).toEqual([i + 1, true]);
    expect(new arrows.Hidden(i).read).toBe(i);
    expect(await new arrows.Later(i).read()).toBe(i);
    expect(new arrows.Nested(i).read()()).toBe(i);
    expect(new arrows.StoredOver(i).read).toBe(i);
    expect(new arrows.CalledInside(i).seen).toBe(i);
    const above = new arrows.Above(i);
    expect(above.read()).toBe(above);
    const throwsBeforeStores = () => new arrows.ThrowsBeforeStores(i);
    if (i === 1) expect(throwsBeforeStores).toThrow("one");
    else expect(throwsBeforeStores().read()).toBe(i);
    const { read } = new Kept(i);
    expect(read()).toBe(i);
  }
});
`,
  "bunfig.toml": files["bunfig.toml"],
};

async function report(flags: string[], files: Record<string, string>) {
  using directory = tempDir("aot-coverage-stored-fields", files);
  const { stderr, exitCode } = await run(
    [bunExe(), "test", ...flags, "--coverage", "--coverage-reporter=lcov"],
    String(directory),
    bunEnv,
  );
  expect(stderr).toContain("1 pass");
  expect(exitCode).toBe(0);
  return readFileSync(join(String(directory), "coverage", "lcov.info"), "utf8");
}

test("a compiled run counts initializers that the constructor stores over", async () => {
  const [plain, compiled] = await Promise.all([report([], files), report(["--aot"], files)]);
  expect(plain).toContain("DA:2,");
  expect(compiled).toBe(plain);
});

test("a compiled run that counts gives an arrow function of a field the object that it names", async () => {
  const [plain, compiled] = await Promise.all([report([], filesOfArrows), report(["--aot"], filesOfArrows)]);
  expect(plain).toContain("DA:6,");
  expect(compiled).toBe(plain);
});
