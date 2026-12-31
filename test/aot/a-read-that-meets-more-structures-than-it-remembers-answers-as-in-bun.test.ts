import { expect } from "bun:test";
import { realpathSync } from "fs";
import { bunEnv, bunExe, tempDir } from "harness";
import { join } from "path";
import { built, spawned } from "./harness/commands";
import { test } from "./supported";

const program = `
function Leaf(kind, position) {
  this.kind = kind;
  this.position = position;
  this.parent = undefined;
}
function Branch(position, children, kind) {
  this.position = position;
  this.children = children;
  this.kind = kind;
}
class Token { constructor(kind, position) { this.kind = kind; this.position = position; } }
function Text(text, kind, position) { this.text = text; this.kind = kind; this.position = position; }
function Clause(kind, position) { this.kind = kind; this.position = position; this.clauses = []; }
function Signature(position, kind) { this.position = position; this.kind = kind; this.result = null; }
function Declaration(flags, kind, position) { this.flags = flags; this.kind = kind; this.position = position; this.name = ""; this.body = ""; }
const makers = JSON.parse("[0,1,2,3,4,5]").map(i => [(k, p) => new Leaf(k, p), (k, p) => new Branch(p, [], k), (k, p) => new Clause(k, p), (k, p) => new Signature(p, k), (k, p) => new Declaration(0, k, p), (k, p) => new Text("", k, p)][i]);
const names = ["symbol", "locals", "flow", "type", "original", "comments", "id", "emit"];
function makeBranch(i) {
  const branch = new Branch(i, [], i % 7);
  branch[names[i % names.length]] = i;
  if (i % 3 === 0) branch[names[(i + 1) % names.length]] = -i;
  return branch;
}
function readKind(node) { try { return node.kind; } catch (e) { return String(e); } }
function readPosition(node) { try { return node.position; } catch (e) { return String(e); } }
for (const odd of [null, undefined, 1, "text", true, Symbol.iterator, [], () => 1]) console.log(readKind(odd), readPosition(odd));
const readName = (node, name) => node[name];
let sum = 0;
for (let i = 0; i < 60000; i++) {
  const leaf = new Leaf(i % 5, i);
  sum += readKind(leaf) + readPosition(leaf);
}
const crowd = makers.flatMap((make, m) => names.concat("").map((name, i) => {
  const node = make(m, i);
  if (name && m >= 3) node[name] = m * 10 + i;
  return node;
}));
for (let round = 0; round < 6; round++) {
  let total = 0;
  for (let i = 0; i < 600000; i++) {
    const node = crowd[(i * 5 + (i >> 6) * round) % crowd.length];
    total = (total + readKind(node) * 7 + readPosition(node)) % 1000003;
  }
  console.log("crowd", round, total);
}
const nodes = JSON.parse("[]");
for (let i = 0; i < 64; i++) nodes.push(i % 4 === 0 ? new Leaf(i % 5, i) : i % 16 === 1 ? new Token(i, i) : i % 16 === 2 ? new Text("t", i, i) : makeBranch(i));
for (let turn = 0; turn < 6; turn++) {
  for (let i = 0; i < 400000; i++) {
    const node = nodes[(i * 7 + (i >> 5)) & 63];
    sum = (sum + readKind(node) * 3 + readPosition(node)) % 1000003;
  }
  console.log(turn, sum);
  if (turn === 1) for (let i = 1; i < 64; i += 9) delete nodes[i].kind;
  if (turn === 2) for (let i = 2; i < 64; i += 9) Object.defineProperty(nodes[i], "kind", { get() { return this.position % 11; }, configurable: true });
  if (turn === 3) Branch.prototype.kind = 5;
  if (turn === 4) for (let i = 0; i < 64; i++) nodes[i] = { __proto__: nodes[i], [names[i % 8]]: i };
  for (const node of nodes) if (node.kind === undefined) node.kind = 100 + turn;
}
for (const name of names) console.log(name, nodes.map(node => readName(node, name)).join());
console.log(nodes.map(node => [readKind(node), readPosition(node), Object.keys(node).join()].join(":")).join(" "));
`;

test.concurrent("a read that meets more structures than it remembers answers as in bun", async () => {
  using dir = tempDir("read-of-many-structures", { "main.js": program });
  const root = realpathSync(String(dir));
  const executable = join(root, "program");
  built(await spawned([bunExe(), "build", "--compile", "--aot", "main.js", "--outfile", executable], root, bunEnv));
  const plain = await spawned([bunExe(), "main.js"], root, bunEnv);
  const compiled = await spawned([executable], root, bunEnv);
  expect(plain.stdout).toContain("crowd 5");
  expect({ stdout: compiled.stdout, exitCode: compiled.exitCode }).toEqual({ stdout: plain.stdout, exitCode: 0 });
});
