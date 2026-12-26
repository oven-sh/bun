import type { Area } from "../../src/system";

type Patches = NonNullable<Area["patches"]>[string];
const PUT: Patches[number] = [/\$putByValDirect\((\w+), ([\w"]+), /g, "($1[$2] = "];
const PROMISES: Patches = [
  [/\$newPromise\(/g, "$$sys.pendingPromise("],
  [/\$(?=(resolve|reject)Promise\()/g, "$$prelude."],
];

export const patches: Area["patches"] = {
  // Unlike a built-in function, this one has a prototype already.
  "bun/sql": [["{ value: SQLPrototype }", "{ value: SQLPrototype, writable: false }"]],
  "internal/sql/errors": [["delete this.line", "$$prelude.dropPlace(this), $&"]],
  "internal/sql/query": [
    ...PROMISES,
    [/\$isPromisePending\((\w+)\)/g, "(!$$prelude.stateOfPromise($1)[0])"],
    // The two functions would take more memory than the rest of a query.
    ["this[_resolve] = resolve_", "this[_resolve] = resolveOnce"],
    ["this[_reject] = reject_", "this[_reject] = rejectOnce"],
    [
      "class Query ",
      `function ignore() {}
function resolveOnce(x) { this[_resolve] = this[_reject] = ignore, $$prelude.resolvePromise(this, x); }
function rejectOnce(x) { this[_resolve] = this[_reject] = ignore, $$prelude.rejectPromise(this, x); }
$&`,
    ],
  ],
  "internal/sql/pool": [
    ['$bindgen("Timer.bind.ts", "monotonicNowMs")', "() => $$prelude.clock(1)"],
    ['$bindgen("jsc_hooks.bind.ts", "hotReloadGeneration")', "() => -1"],
  ],
  "internal/sql/postgres": [...PROMISES, [/\$bindgen\("postgres.bind.ts", "binding"\)/, 'require("./sql-postgres")']],
  "internal/sql/mysql": [[/\$bindgen\("mysql.bind.ts", "binding"\)/, 'require("./sql-mysql")']],
  "internal/sql/options": [PUT],
  "internal/sql/shared": [PUT, [/\$newArrayWithSize\(/g, "new Array("]],
  "internal/sql/sqlite": [
    ['"../../bun/sqlite.ts"', '"bun:sqlite"'],
    // It only runs once, and the program may keep the query for long.
    ["result.command = command;", "$& this.sql = this.values = undefined;"],
    [/stmt\.native\.\$(runTail|setColumnNameTransform)\(/g, 'require("./sqlite").$1(stmt.native, '],
  ],
};
