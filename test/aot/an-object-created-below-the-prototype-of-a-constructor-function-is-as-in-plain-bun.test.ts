import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "path";
import { run } from "./harness/run";
import { test } from "./supported";

const program = `
function List(size) {
  log("List ran");
  this.size = size;
}
List.prototype.first = function () {
  return this.items === undefined ? "none" : this.items[0];
};
List.prototype.grow = function () {
  this.size += 0.5;
  return this;
};
const ListPrototype = List.prototype;

const lines = [];
function log(line) {
  lines.push(line);
}
function attempt(run) {
  try {
    return String(run());
  } catch (error) {
    return error instanceof TypeError ? "TypeError" : "another error";
  }
}

function makeThroughVariable(size, items) {
  const list = Object.create(ListPrototype);
  list.size = size;
  list.items = items;
  list.level = 5;
  return list;
}
function makeDirectly(items) {
  const list = Object.create(List.prototype);
  list.items = items;
  list.size = 0;
  return list;
}

const Stack = /*@__PURE__*/ (function (List) {
  function Stack(size) {
    log("Stack ran");
    return makeStack(size);
  }
  if (List) Stack.__proto__ = List;
  Stack.prototype = Object.create(List && List.prototype);
  Stack.prototype.constructor = Stack;
  Stack.prototype.top = function () {
    return this.first() + "!";
  };
  return Stack;
})(List);
const StackPrototype = Stack.prototype;
Stack.of = List.of = function () {
  return this.name;
};
List.kind = "list";
function makeStack(size) {
  const stack = Object.create(StackPrototype);
  stack.size = size;
  return stack;
}

function Early() {}
Early.prototype.name = "early";
function makeEarly() {
  return Object.create(EarlyPrototype);
}
log(attempt(makeEarly));
var EarlyPrototype = Early.prototype;
log(makeEarly().name);

function Replaced() {}
Replaced.prototype.name = "first";
const FirstPrototype = Replaced.prototype;
function makeReplaced() {
  return Object.create(Replaced.prototype);
}
function makeFirst() {
  return Object.create(FirstPrototype);
}

function Parent() {}
Parent.shared = () => "shared";
function Child() {}
Child.__proto__ = Parent;
function Orphan() {}
Orphan.__proto__ = undefined;
Orphan.__proto__ = 5;

class Schema {
  flags = { strict: true };
  constructor(type) {
    this.type = type;
    this.rules = [];
    this.count = 0.5;
  }
  clone() {
    const copy = Object.create(Object.getPrototypeOf(this));
    log([copy.type, copy.count, copy.flags, Object.keys(copy).length].join(" "));
    copy.rules = this.rules.slice();
    copy.type = this.type;
    copy.count = this.count + 1;
    return copy;
  }
  rule(name) {
    const copy = this.clone();
    copy.rules.push(name);
    return copy;
  }
  describe() {
    return [this.kind(), this.type, this.count, this.rules, Object.keys(this), this instanceof Schema].join(" ");
  }
  kind() {
    return "schema";
  }
}
class TextSchema extends Schema {
  #secret = 1;
  kind() {
    return "text";
  }
  secret() {
    return this.#secret;
  }
}
function Shape(sides) {
  this.sides = sides;
}
Shape.prototype.copy = function () {
  const copy = Object.create(Reflect.getPrototypeOf(this));
  const before = copy.sides + 1;
  copy.sides = this.sides + 1;
  return [before, copy.sides, copy instanceof Shape, copy.copy === Shape.prototype.copy].join(" ");
};

for (let turn = 0; turn < 4; turn++) {
  const unfilled = Object.create(ListPrototype);
  log([unfilled.size, unfilled.grow().size, unfilled.first()].join(" "));
  log(new Schema(turn).rule("a").rule("b").describe());
  const text = new TextSchema("t").rule("c");
  log(text.describe() + (text instanceof TextSchema) + attempt(() => text.secret()));
  log(new Shape(turn).copy());
  log(Shape.prototype.copy.call({ sides: 3 }));
  log(attempt(() => Shape.prototype.copy.call({ __proto__: null, sides: 3 })));
  log(attempt(() => Shape.prototype.copy.call("text")));
  log(Schema.prototype.describe.call(Object.assign(Object.create({ kind: () => "odd" }), { rules: [] })));
  const list = makeThroughVariable(turn, [turn, "x"]);
  const direct = makeDirectly([turn + 1]);
  log(
    [list.first(), list.grow().size, Object.keys(list), list instanceof List, list.constructor === List].join(" "),
  );
  log([direct.first(), direct.grow().size, Object.keys(direct), Object.getPrototypeOf(direct) === ListPrototype].join(" "));
  const stack = turn % 2 ? new Stack(turn) : makeStack(turn);
  log([stack.top(), stack.grow().size, stack instanceof Stack, stack instanceof List, Stack.kind, Stack.of()].join(" "));
  log([makeReplaced().name, makeFirst().name, attempt(() => makeReplaced() instanceof Replaced)].join(" "));
  if (turn === 0) Replaced.prototype = { name: "second" };
  if (turn === 1) Replaced.prototype = null;
  if (turn === 2) Replaced.prototype = { name: "third", __proto__: FirstPrototype };
  log(attempt(() => Object.getPrototypeOf(makeReplaced()) === Replaced.prototype));
  log([Child.shared(), Object.getPrototypeOf(Orphan) === Function.prototype].join(" "));
  if (turn === 2) Child.__proto__ = null;
  log(attempt(() => Child.shared()));
  if (turn === 2) Object.setPrototypeOf(Child, Parent);
}
Replaced.prototype = 7;
log(attempt(makeReplaced));
Replaced.prototype = undefined;
log(attempt(makeReplaced));
List.prototype.first = () => "replaced";
log(makeThroughVariable(1, [2]).first() + makeDirectly([3]).first() + makeStack(4).top());

console.log(lines.join("\\n"));
`;

test("an object created below the prototype of a constructor function is as in plain Bun", async () => {
  using folder = tempDir("objects-created-below-a-prototype-", { "app.mjs": program });
  const cwd = String(folder);
  const executable = join(cwd, isWindows ? "app.exe" : "app");
  const built = await run([bunExe(), "build", "--compile", "--aot", "app.mjs", "--outfile", executable], cwd, bunEnv);
  expect({ stderr: built.stderr, exitCode: built.exitCode }).toMatchObject({ exitCode: 0 });
  const [plain, compiled] = await Promise.all([run([bunExe(), "app.mjs"], cwd), run([executable], cwd)]);
  expect(plain.exitCode).toBe(0);
  expect({ stdout: compiled.stdout, exitCode: compiled.exitCode }).toEqual({ stdout: plain.stdout, exitCode: 0 });
});

test("a copy of the receiver below a built-in class is as in plain Bun", async () => {
  using folder = tempDir("copies-below-a-built-in-class-", {
    "base.mjs": `export class Base extends Error {}\nexport class Plain { x = 1; }\n`,
    "app.mjs": `import util from "node:util";
import { Base, Plain } from "./base.mjs";
class Problem extends Error {
  code = 1;
  copy() { return Object.create(Object.getPrototypeOf(this)); }
}
class Missing extends Problem {}
class Imported extends Base {
  copy() { return Object.create(Object.getPrototypeOf(this)); }
}
class OfPlain extends Plain {
  copy() { return Object.create(Object.getPrototypeOf(this)); }
}
class Rows extends Array {
  copy() { return Object.create(Reflect.getPrototypeOf(this)); }
}
class Table extends Map {}
Table.prototype.copy = function () { return Object.create(Object.getPrototypeOf(this)); };
class Hidden { #x = 1; static has(object) { return #x in object; } }
class Shown extends Hidden {
  copy() { return Object.create(Object.getPrototypeOf(this)); }
}
function Old(code) { this.code = code; }
Old.prototype = Object.create(Problem.prototype);
Old.prototype.constructor = Old;
Old.prototype.copy = function () { return Object.create(Object.getPrototypeOf(this)); };
function Older() {}
util.inherits(Older, Old);
Older.prototype.copy = function () { return Object.create(Older.prototype); };
function Made() { return Reflect.construct(Table, [], Made); }
Object.setPrototypeOf(Made.prototype, Table.prototype);
Made.prototype.copy = function () { return Object.create(Object.getPrototypeOf(this)); };
for (const object of [new Old(1), new Older(), new Made(), new Problem("a"), new Missing("b"), new Imported("c"), new OfPlain(), new Rows(), new Table(), new Shown()]) {
  const made = object.copy();
  console.log(made instanceof object.constructor, Object.keys(made).join(), made.code, made.x, Array.isArray(made), Hidden.has(made));
  made.code = 2;
  console.log(made.code, Object.keys(made).join(), Object.prototype.toString.call(made));
}
`,
  });
  const cwd = String(folder);
  const executable = join(cwd, isWindows ? "app.exe" : "app");
  const built = await run([bunExe(), "build", "--compile", "--aot", "app.mjs", "--outfile", executable], cwd, bunEnv);
  expect({ stderr: built.stderr, exitCode: built.exitCode }).toMatchObject({ exitCode: 0 });
  const [plain, compiled] = await Promise.all([run([bunExe(), "app.mjs"], cwd), run([executable], cwd)]);
  expect(plain.exitCode).toBe(0);
  expect({ stdout: compiled.stdout, exitCode: compiled.exitCode }).toEqual({ stdout: plain.stdout, exitCode: 0 });
});
