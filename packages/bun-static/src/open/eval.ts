// Code from a string runs in runtime/evaluator, or in the engine's interpreter. A direct `eval` gets at the variables around it through accessors.

import vm from "node:vm";
import { RESERVED } from "../modules/bindings";
import { loaderDeclarations } from "../modules/output";
import type { Origins } from "../origins";
import { parse, statementsOf } from "../parse";
import {
  awaits,
  boundNames,
  children,
  contains,
  isClass,
  originalNames,
  privateMembers,
  resolve,
  type Node,
  type Scope,
  type Var,
} from "../scope";
import { findInCode } from "../skim";
import { accessorsAs, applyEdits, lookFirstIn, NAMES_IN_TEXT, type Edit } from "../sloppy";

/** The function or the member of a class that `this` belongs to. */
function ownerOf(n: Node): Node {
  const p = n.parent;
  return !p || /^(Function|StaticBlock)/.test(p.type) || (p.type === "PropertyDefinition" && p.value === n)
    ? p
    : ownerOf(p);
}
const mentions = (n: Node, test: (n: Node) => boolean): boolean =>
  test(n) || (!/^Function/.test(n.type) && children(n).some(c => mentions(c, test)));

/** No accessor can stand for a private name, `super` or `new.target`. So a constant text with one takes the place of its call. */
function inlined(call: Node, code: string) {
  const owner = ownerOf(call);
  const isMember = !!owner && !/^Function/.test(owner.type);
  if (!/#|\bsuper\b|\bnew\.target\b/.test(code) && !(isMember && /\barguments\b/.test(code))) return;
  const names = new Set<string>();
  for (let p = call; p; p = p.parent)
    if (p.type === "ClassBody") for (const m of privateMembers(p.parent)) names.add(`#${m.key.name};`);
  const isDerived = !!owner?.fn?.classNode?.superClass;
  const isMethod = isMember || owner?.parent.method || /^(method|[gs]et|constructor)$/.test(owner?.parent.kind);
  const head = `(class extends null { ${[...names].join("")} ${isDerived ? "constructor" : "m"}() {`;
  let body: Node;
  try {
    ({ body } = parse(`${head}${code}\n}})`).body[0].expression.body.body.at(-1).value);
  } catch {
    return;
  }
  if (isMember && mentions(body, n => n.name === "arguments"))
    return `(() => { throw new SyntaxError("Unexpected identifier 'arguments'. Cannot reference 'arguments' in class field initializer."); })()`;
  const isNeeded = (n: Node) => n.type === "PrivateIdentifier" || n.type === "Super" || n.meta?.name === "new";
  const isRefused = (n: Node) => n.meta?.name === "import" || (n.meta && !owner) || (n.type === "Super" && !isMethod);
  const last: Node = body.body.at(-1);
  if (body.start !== head.length - 1 || body.end !== head.length + code.length + 2 || awaits(body)) return;
  if (!contains(body, isNeeded) || mentions(body, isRefused) || !/^Expression|Declaration$/.test(last.type)) return;
  const at = last.start - head.length;
  return `(() => { ${code.slice(0, at)}${last.type === "ExpressionStatement" ? ";return " : ""}${code.slice(at)}\n})()`;
}

/** The variables that sloppy text declares are in an object, in which its function looks for the names that it does not have itself. */
const declaredIn = (body: Node) => `__declared${body.start}`;
function isAround(scope: Scope, body: Node) {
  for (let fn = body.parent?.fn.parent; fn; fn = fn.parent) if (fn === scope.fn) return true;
  return false;
}
/** Text rarely hides a variable, so the usual ways to use one only test a flag. */
function lookIfHidden(object: string, id: Node): Edit[] {
  const { name, parent: p } = id;
  const isHidden = `${object}.__hides && "${name}" in ${object}`;
  const choose = (use = (place: string) => place) => `(${isHidden} ? ${use(`${object}.${name}`)} : ${use(name)})`;
  if (p.type === "UpdateExpression")
    return [[p.start, p.end, choose(x => (p.prefix ? p.operator + x : x + p.operator))]];
  if (!id.written && p.operator !== "delete" && !id.v?.isUndeclared)
    return [[id.start, id.end, (p.shorthand ? `${name}: ` : "") + choose()]];
  if (
    p.type !== "AssignmentExpression" ||
    p.left !== id ||
    /&&|\|\||\?/.test(p.operator) ||
    contains(p.right, n => n.name === "eval")
  )
    return lookFirstIn([object], id);
  const edits: Edit[] = [
    [id.start, id.end, p.operator === "=" ? "(__stored" : `(__stored = ${choose()}, __stored`],
    [p.end, p.end, `, ${choose(place => `${place} = __stored`)})`],
  ];
  const { right } = p;
  if (right.fn || isClass(right))
    edits.push([right.start, right.start, `{ ${name}: `], [right.end, right.end, ` }.${name}`]);
  return edits;
}
/** The uses of names that the function or program `around` does not declare. */
function freeNames(around: Node, n = around, found: Node[] = []) {
  const home = n.v?.scope.node;
  if (n.isUse && n.name && (!home || home.start < around.start || home.end > around.end)) found.push(n);
  for (const child of children(n)) freeNames(around, child, found);
  return found;
}
/** Parameters with defaults are in a scope of their own, so a `var` in the body is another variable. */
function isApartFrom(body: Node, v: Var): boolean {
  const params: Node[] = v.scope.node === body.parent ? (body.parent.params ?? []) : [];
  const binds = (pattern: Node) => boundNames(pattern).some(id => id.v === v);
  return (
    params.some(binds) &&
    params.some(p => contains(p, n => n.type === "AssignmentPattern" || n.computed)) &&
    !contains(body, n => !!n.id && binds(n.id))
  );
}
const listOf = (ids: Node[]) => `",${[...new Set(ids.map(id => id.name))]},"`;
const declaredByTexts = (source: string) =>
  new Set(source.matchAll(/\b(?:var|function) (\w+)(?<=["'`].{0,200})/g).map(([, name]) => name));
/** Code would be slow if it had to look for these, so it only does if the source has a declaration. Otherwise one is warned of. */
function fixedBuiltins(declared: Set<string>) {
  const fixed = new Set<string>(vm.runInNewContext("Object.getOwnPropertyNames(this)"));
  for (const name of "Bun Buffer URL Worker console global performance process".split(" ")) fixed.add(name);
  for (const name of ["escape", "unescape"]) fixed.delete(name);
  for (const name of declared) fixed.delete(name);
  return fixed.add("eval").add("globalThis");
}
function shareDeclared(bodies: Set<Node>, program: Node, source: string) {
  if (!bodies.size) return [];
  const edits: Edit[] = [];
  const declared = declaredByTexts(source);
  const fixed = fixedBuiltins(declared);
  const mayBeMadeUp = ({ name, v }: Node) =>
    /^(__|require_|init_)/.test(name) && (v || !declared.has(name) || RESERVED.test(name));
  function visit(n: Node, objects: string[], body?: Node) {
    if (bodies.has(n)) {
      const { start } = n.body.find((s: Node) => !s.directive);
      const free = freeNames(n.parent ?? n);
      const isNested = (p: Node): boolean => !!p && p !== n && (!!p.fn || isNested(p.parent));
      const lists = `__fixed: ${listOf(free.filter(id => !id.v && fixed.has(id.name)))}, __nested: ${listOf(free.filter(isNested))}`;
      edits.push([
        start,
        start,
        `var __stored, ${declaredIn(n)} = { __proto__: ${objects[0] ?? "null, __hides: false"}, ${lists} };`,
      ]);
      [objects, body] = [[declaredIn(n)], n];
    }
    if (
      objects.length &&
      n.isUse &&
      n.name &&
      (n.v ? isAround(n.v.scope, body!) || isApartFrom(body!, n.v) : !fixed.has(n.name)) &&
      !/^(require|arguments)$/.test(n.name) &&
      !mayBeMadeUp(n)
    )
      edits.push(
        ...(n.v || (n.name in globalThis && n.parent.operator !== "typeof")
          ? lookIfHidden(objects[0], n)
          : lookFirstIn(objects, n)),
      );
    for (const child of n.shorthand ? [n.value] : children(n)) visit(child, objects, body);
  }
  visit(program, []);
  // Of those that end at the same place, the inner one closes first.
  return edits.reverse();
}

/** Text cannot declare a `var` under the name of such a variable. */
const isLexical = (kind: string, { node, fn }: Scope) =>
  node === fn.node ? /^(let|const)$|using/.test(kind) : node.param?.type !== "Identifier";

/** The linker gives a call this last argument, with accessors for the variables and imports that have other names now. */
export const RENAMED = "__renamed";
export const renamedFor = (call: Node): Node[] | undefined =>
  call.arguments.at(-1).properties?.[0]?.key?.name === RENAMED ? call.arguments.at(-1).properties.slice(1) : undefined;

export function mayName(text: string) {
  const words = new Set(text.match(/(?<![\w$#]|[^.]\.)[\p{ID_Continue}$]+/gu));
  return (name: string) => words.has(name) || words.has("eval");
}

/** A constant, which needs no accessors. */
const WITH_OBJECT = /^__with\d+$/;

const CALL = /(?<![\w$]|[^.]\.)eval\(/;
type Sight = (name: string) => boolean | "reads";

const WORD = /[\p{ID_Continue}$]+/gu;
const NO_MEMBER = /(?<![\p{ID_Continue}$]|[^.]\.)[\p{ID_Continue}$]+/gu;
const wordsIn = (text: string, pattern: RegExp) =>
  new Set(
    text
      .replace(/\\u(?:([\da-f]{4})|\{0*([\da-f]{1,5})\})/gi, (_, a, b) => String.fromCodePoint(parseInt(a ?? b, 16)))
      .match(pattern),
  );

/**
 * All files share one top level, but a text only sees what its own file declares or imports, and so spells.
 * That matters, since a variable with a setter is no constant, known function or lazy module anywhere in the program.
 * The text may also be that of a function from another file, which reads the bundler's names for helpers and imports.
 */
function sightOf(origins: Origins, calls: number): Sight {
  const { text, map } = origins;
  if (map.sources.length < 2) return () => true;
  const found = Array.from(findInCode(text, RegExp(CALL, "g")), ({ index }) => origins.fileAt(index));
  const callers = new Set(found);
  if (found.length < calls || callers.values().some(file => !map.sourcesContent?.[file]?.includes("eval")))
    return () => true;
  const [words, given] = [new Set(["exports", "module", "__dirname", "__filename"]), new Set<string>()];
  for (const [file, lines] of origins.linesByFile().entries()) {
    const [written, bundled] = [map.sourcesContent?.[file] ?? "", lines.join("\n")];
    if (callers.has(file)) for (const word of wordsIn(written + "\n" + bundled, WORD)) words.add(word);
    else for (const word of wordsIn(bundled, NO_MEMBER).difference(wordsIn(written, NO_MEMBER))) given.add(word);
  }
  const isOfLaterStage = (name: string) => name.startsWith("__") && !text.includes(name);
  const known = new Map<string, ReturnType<Sight>>();
  const sees: Sight = name => words.has(name) || isOfLaterStage(name) || (given.has(name) && "reads");
  return name => known.getOrInsertComputed(name, sees);
}

function editFor(call: Node, bodies: Set<Node>, caches: string[], source: string, sees: Sight): Edit {
  const { callee, arguments: args } = call;
  const known = args[0].expressions?.length === 0 ? args[0].quasis[0].value.cooked : args[0].value;
  const whole = typeof known === "string" && args.length === (renamedFor(call) ? 2 : 1) && inlined(call, known);
  if (whole) return [call.start, call.end, whole];
  const mayUse = (name: string) => typeof known !== "string" || known.includes(name) || /\beval\b|\\u/.test(known);

  const names = new Set(["require"]);
  const [outer, lexical, local]: string[][] = [[], [], []];
  const ofProgram = new Set<string>();
  /** What `respell` has made of the variables that were named like a helper of the bundler. */
  const respelled = new Map<string, string>();
  let [around, isInClass] = [call.parent, false];
  for (; !(around.scope ?? around.fn); around = around.parent)
    if (isClass(around) && (isInClass = true) && around.id) names.add(around.id.name);
  const first: Scope = around.scope ?? around.fn.scope;
  const body = first.fn.parent ? first.fn.node.body : first.fn.node;
  for (let scope: Scope | null = first; scope; scope = scope.parent)
    for (const { name, kind, ready } of scope.vars.values())
      if (kind !== "this" && !/^(%.*|arguments|eval|__(stored|topScope\w+))$/.test(name)) {
        if (scope.node.type === "Program" && /^__(aboveExports|commonJS|esm|require)$/.test(name)) continue;
        if (WITH_OBJECT.test(name) && call.start < ready) continue;
        if (call.end <= scope.node.discriminant?.end) continue;
        // A default value does not see the variables of the body.
        if (
          scope.node.params &&
          call.end <= scope.node.body.start &&
          /^(var|let|const|function)$/.test(kind) &&
          !scope.node.params.flatMap(boundNames).some((id: Node) => id.name === name) &&
          !name.startsWith("__")
        )
          continue;
        if (scope.node.type === "Program" && scope.vars.has("__addModule") && loaderDeclarations().has(name)) continue;
        if (scope.node.type === "Program" && mayUse(name) && !sees(name)) continue;
        const isOuter = scope.fn !== first.fn || (body?.start < call.start && isApartFrom(body, scope.vars.get(name)!));
        if (isOuter && !names.has(name) && mayUse(name)) outer.push(name);
        if (scope.fn === first.fn && mayUse(name) && isLexical(kind, scope)) lexical.push(name);
        if (scope.node.type !== "Program") local.push(name);
        else if (!names.has(name)) ofProgram.add(name);
        names.add(name);
        const written = originalNames.get(name)!;
        if (name === written?.concat("_") && !names.has(written)) (names.add(written), respelled.set(written, name));
      }
  const isSloppy = first.fn.isSloppy && !isInClass;
  const isReserved = (name: string) =>
    !isSloppy && /^(implements|interface|let|package|private|protected|public|static)$/.test(name);
  const renamed = renamedFor(call)?.filter(({ key }) => !local.includes(key.name)) ?? [];
  for (const { key } of renamed) names.delete(key.name);
  const visible = [...names].filter(name => mayUse(name) && !isReserved(name));
  // Those of the top level are the same for each call.
  const isInBody = [...bodies].some(({ start, end }) => start < call.start && call.end < end);
  const mayKeep = !isSloppy && !isInBody && known === undefined && !visible.some(name => WITH_OBJECT.test(name));
  const lasting = visible.filter(name => mayKeep && ofProgram.has(name));
  const accessors = (name: string) =>
    ofProgram.has(name) && sees(name) === "reads"
      ? `get ${name}() { return ${name}; }`
      : accessorsAs(name, respelled.get(name) ?? name);
  const members = visible
    .filter(name => !mayKeep || !ofProgram.has(name))
    .map(name => (WITH_OBJECT.test(name) ? name : accessors(name)));
  for (const { start, end } of renamed) members.push(source.slice(start, end));
  const owner = ownerOf(call);
  if (/^Function/.test(owner?.type) && mayUse("arguments")) members.push("arguments");
  const self = !mayUse("this")
    ? "undefined"
    : owner?.fn?.classNode?.superClass
      ? "(() => { try { return this; } catch {} })()"
      : "this";
  const declares = isSloppy && (mayUse("var") || mayUse("function"));
  const hasBody = declares && /^(BlockStatement|Program)$/.test(body.type) && body.start < call.start;
  if (hasBody) bodies.add(body);
  const shared = [...bodies].findLast(({ start, end }) => start < call.start && call.end < end);
  const context = isSloppy
    ? `, { isSloppy: true, declares: ${declares}, outer: "${declares || shared ? outer : ""}", lexical: "${declares ? [...new Set(lexical)] : ""}" }`
    : "";
  const cache = `__topScope${source.length}_${call.start}`;
  if (lasting.length) caches.push(cache);
  const above = lasting.length ? `(${cache} ??= { __proto__: null, ${lasting.map(accessors)} })` : null;
  let declared = hasBody ? declaredIn(body) : shared ? declaredIn(shared) : above;
  // In a default value or an arrow function without a block, only the text itself sees what it declares.
  if (declares && !hasBody) {
    const later = freeNames(first.fn.node).filter(id => id.start < call.start || id.start >= call.end);
    declared = `{ __proto__: ${declared}, __fixed: ${listOf(later)}, __nested: "" }`;
  }
  return [callee.start, callee.end, `__evalIn({ __proto__: ${declared}, ${members} }, ${self}${context})`];
}

/** Only a block has a place for what the text declares, which the rest of the function may use. */
function arrowThatNeedsBlock(call: Node) {
  let n = call;
  while (n && !n.fn) n = n.parent;
  if (call.callee.v || !n?.expression || !n.fn.isSloppy || call.start < n.body.start) return;
  if (freeNames(n).some(id => id.start < call.start || id.start >= call.end)) return n;
}

export function captureScopesForEval(source: string, origins: Origins): string {
  if (!CALL.test(source)) return source;
  const calls: Node[] = [];
  const find = (n: Node) => {
    if (n.type === "CallExpression" && n.callee.name === "eval" && !n.optional && n.arguments.length) calls.push(n);
    children(n).forEach(find);
  };
  for (const s of statementsOf(source)) if (CALL.test(source.slice(s.start, s.end))) find(s);
  if (!calls.splice(0).length) return source;
  const program: Node = parse(source);
  find(program);
  resolve(program, false);
  const arrow = calls.map(arrowThatNeedsBlock).find(Boolean);
  if (arrow) {
    const start = source.lastIndexOf("=>", arrow.body.start) + 2;
    const block: Edit[] = [
      [start, start, " { return ("],
      [arrow.end, arrow.end, "); }"],
    ];
    return captureScopesForEval(applyEdits(source, block), origins);
  }
  const [bodies, caches] = [new Set<Node>(), [] as string[]];
  let sight: Sight | undefined;
  const sees: Sight = name => (sight ??= sightOf(origins, calls.length))(name);
  const edits = calls.filter(call => !call.callee.v).map(call => editFor(call, bodies, caches, source, sees));
  for (const { arguments: args } of calls.filter(renamedFor)) edits.push([args.at(-1).start, args.at(-1).end, ""]);
  edits.push(...shareDeclared(bodies, program, source));
  const edited = applyEdits(source, edits) + (caches.length ? `\nvar ${caches};\n` : "");
  if (edits.some(edit => CALL.test(edit[2]))) return captureScopesForEval(edited, origins);
  return edited.replaceAll(NAMES_IN_TEXT, scan => `__evalIn.namesIn(__text, __text => ${scan})`);
}
