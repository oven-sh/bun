// Programs that are inferred as a whole, for src/ownership.ts and the destructors of src/emit.ts. The parts of a case are in unique.txt.

import { join } from "node:path";
import { families, Writer, type Below } from "./cases";

const DECLARATIONS = {
  _Item: "class _Item { _n = 0; constructor(v) { this._v = v; } }",
  _Box: "class _Box { constructor(x, other) { (other ?? this)._p = x; } get() { return this._p; } get it() { return this._p; } set it(x) { this._p = x; } swap(x) { const old = this._p; this._p = x; return old; } }",
  _Twice:
    "class _Twice extends _Box { constructor(x, f) { super(x); const old = this._p; this._p = f(); _see(old); } }",
  _Old: "function _Old(x) { this._p = x; }",
  _Other: "function _Other(other, x) { const old = other._p; _Old.call(other, x), _see(old); this._p = null; }",
  _key: "let _key = [0];",
};

export function uniqueCase(id: number, below: Below) {
  const writer = new Writer("", below);
  const [[item, look], [holder, read, write]] = ["item", "place"].map(name =>
    writer.pick(families.get(name)!).text.split(" >> "),
  );
  const bound = {
    "%new": `(${item})`,
    "%holder": `(${holder.replace(/\bV\b/g, "%fresher")})`,
    "%read": `(${read.replace(/\bV\b/g, "%fresher")})`,
    "%write": write.replace(/\bV\b/g, "%stored"),
  };
  const code = writer.expand(
    `let _top, _last;
function _make() { return %new; }
function _see(x) { if (x) mix(${look}); }
function _case() { let _h = %holder, _a = «null¦%fresher»; «%deed¦%deed¦%deed %deed¦%deed %deed %deed» «¦_see(%read);» «¦_see(_a);» _see(_top); «¦_top = null;» }`,
    bound,
  );
  if (code.length > 1200) return uniqueCase(id, below);
  const needed = Object.entries(DECLARATIONS).flatMap(([name, text]) => (code.includes(name) ? text : []));
  return [...needed, code].join("\n").replace(/\b_[a-zA-Z]\w*/g, name => name + id);
}

/** It prints a line for each case. */
export function uniqueProgram(cases: string[], isOpen = false) {
  const calls = cases.map(
    code =>
      `function run${/_case\d+/.exec(code)}() { for (start(); round < 12; round++) try { ${/_case\d+/.exec(code)}(); } catch { mix(1); } console.log(sum); }`,
  );
  return `import { region } from ${JSON.stringify(join(import.meta.dir, "../../../index.ts"))};
let tick = 0, sum = 0, seed = 0, zero = 0, round = 0, deep = 0;
function start() { tick = sum = round = zero, seed = 1; }
function mix(k) { sum = (Math.imul(sum, 31) + k) | 0; }
function below(limit) { return deep = round === 5 ? 300000 : 4, ((seed = (Math.imul(seed, 1103515245) + 12345) | 0) >>> 12) % limit; }
const same = text => "".padEnd(zero) + text;
${[...cases, ...calls].join("\n")}
zero = process.argv.length >> 9;
${isOpen ? "mix(new Proxy({ zero }, {}).zero);" : ""}
${calls.map(code => /run\w+/.exec(code) + "();").join(" ")}
`;
}
