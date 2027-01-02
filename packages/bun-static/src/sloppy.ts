// A CommonJS file without "use strict". The bundler drops that directive, so such a file gets one that says the opposite.

import { Checked, parse } from "./parse";
import {
  boundNames,
  children,
  contains,
  functions,
  isClass,
  isFunction,
  resolve,
  says,
  UNDECLARED,
  type Node,
  type Scope,
} from "./scope";

export type Edit = [from: number, to: number, text: string];
export function applyEdits(source: string, edits: Edit[]) {
  let [out, at] = ["", 0];
  for (const [from, to, text] of edits.sort((a, b) => a[0] - b[0] || a[1] - b[1]))
    if (from >= at) [out, at] = [out + source.slice(at, from) + text, to];
  return out + source.slice(at);
}

export function saysUseStrict(source: string) {
  const piece =
    /\s+|(?<=["']\s*);|(?:#!|\/\/).*|\/\*[^]*?\*\/|(?:"([^"\n]*)"|'([^'\n]*)')(?![ \t]*[`([.,?*+<=>%&|^-])/y;
  for (let found; (found = piece.exec(source));) if ((found[1] ?? found[2]) === "use strict") return true;
  return false;
}

export const WITH = /\bwith \((?<=^ *with \()/gm;
/** Whether `respell` may have something to do. */
export const ODD_NAMES =
  /\b(await|yield|arguments|eval) ?[=,)]|\b(var|let|function\*?|class) (await|yield|arguments|eval)\b|\bawait ?[;\]}]/;

/** Turns each `with` into a block, in which a name is looked for in a constant first. */
function withoutWith(id: Node, around: Node[]): Edit[] {
  const { name, parent: p, v } = id;
  const isInside = ({ node }: Scope, { body }: Node) => node.start >= body.start && node.end <= body.end;
  const objects = around.filter(s => !v || !isInside(v.scope, s)).map(s => `__with${s.start}`);
  if (!objects.length || (/^(eval$|require_|__(?!esm\d)[a-z]\w{3})/.test(name) && p.callee === id)) return [];
  return lookFirstIn(objects, id);
}
export const accessorsAs = (key: string, name: string) =>
  `get ${key}() { return ${name}; }, set ${key}(__build_value) { ${name} = __build_value; }`;
export const accessorsOf = (name: string) => accessorsAs(name, name);

const NAMES = /(?<![\w$]|[^.]\.)[A-Za-z_$\xaa-\uffff][\w$\xaa-\uffff]*/g;
/** Without its keys and the words of its strings, if it can tell. */
function variablesIn(text: string) {
  const within = (n: Node): string[] =>
    n.type === "Identifier"
      ? [n.name]
      : children(n).flatMap(c => (n.computed || n.shorthand || (c !== n.key && c !== n.property) ? within(c) : []));
  try {
    if (!/\beval\b/.test(text)) return within(Checked.parse(text, { ecmaVersion: "latest" }));
  } catch {}
  return text.match(NAMES);
}
/** The runtime has a faster way. */
export const NAMES_IN_TEXT = `__text.match(${NAMES})`;
/** Text that spells `constructor` or `toString` hardly means those that any object has. */
const hasMember = (name: string, { start }: Node) =>
  `${name} in __with${start} && (!(${name} in {}) || {}.hasOwnProperty.call(__with${start}, ${name}))`;
/** A block has no directives, and keeps these functions to itself. Such a text gets an `eval` of its own in there. */
const STRICT_TEXT = /^(?:\s|\/\/.*\n|\/\*(?:[^*]|\*(?!\/))*\*\/)*["']use strict["']/;
const UNHOISTED = /async\s+function\s+[^\s(]|function\s*\*\s*[^\s(]/;
const NESTED = `"eval(\`" + __text.replace(${/[\\`$]/g}, "\\\\$&") + "\`)"`;
/** The engine looks for declarations in the outer text. */
const IN_BLOCK = `(${STRICT_TEXT}.test(__text) ? ${NESTED} : ${UNHOISTED}.test(__text) ? "if (0) {" + __text + "\\n}" + ${NESTED} : __text)`;
/** A text that names a member of their objects gets the `with` statements, and behind them the variables that are declared inside of the last. */
function evalInWith(call: Node, around: Node[]): Edit[] {
  const inner: string[] = [];
  for (let scope = scopeOf(call); scope.node.start > around.at(-1).start; scope = scope.parent!)
    for (const [name, { kind }] of scope.vars)
      if (kind !== "this" && kind !== "arguments" && name[0] !== "%") inner.push(name);
  const objects = around.map(w => `with (__with${w.start}) `).join("");
  const head = inner.length
    ? `const __inner = { __proto__: null, ${inner.map(accessorsOf)} }; ${objects}with (__inner) {`
    : objects + "{";
  if (isStrict(call)) return strictEvalInWith(call, around, objects, inner);
  const isInner = scopeOf(call).fn !== scopeOf(around.at(-1)).fn;
  const { value } = call.arguments[0];
  // A constant only gets the variables that it names.
  if (typeof value === "string" && call.arguments.length === 1) {
    const own = new Set(isInner ? value.match(/(?<=\bvar\s+)[\w$]+/g) : []);
    const tests = [...new Set(variablesIn(value)).difference(own)].flatMap(name =>
      around.map(w => hasMember(`"${name}"`, w)),
    );
    const [whole, plain] = [`${head}${value}\n}`, value].map(text => `eval(${JSON.stringify(text)})`);
    return tests.length ? [[call.start, call.end, `(${tests.join(" || ")} ? ${whole} : ${plain})`]] : [];
  }
  const unlessOwn = !isInner ? "" : ` && !__text.match(/(?<=\\bvar\\s+)[\\w$]+/g)?.includes(__name)`;
  const isMember = `__name => (${around.map(w => hasMember("__name", w)).join(" || ")})${unlessOwn}`;
  const needsThem = `typeof __text === "string" && ${NAMES_IN_TEXT}?.some(${isMember})`;
  return [
    [
      call.callee.start,
      call.callee.end,
      `eval((__text => ${needsThem} ? ${JSON.stringify(head)} + ${IN_BLOCK} + "\\n}" : __text)`,
    ],
    [call.end - 1, call.end, "))"],
  ];
}
const OF_FUNCTION = /\b(arguments|super|new\.target)\b|\.#/;
/** Strict text cannot have those statements. A function at the start of the last one makes them. */
function strictEvalInWith(call: Node, around: Node[], objects: string, inner: string[]): Edit[] {
  const name = `__strict${around.at(-1).start}`;
  const head = JSON.stringify(`${objects}with (__inner) (function () { "use strict"; return `);
  around.at(-1).helper = `const ${name} = function (__inner, __text) { return eval(${head} + ${NESTED} + "; })"); };`;
  const isMember = `__name => ${around.map(w => hasMember("__name", w)).join(" || ")}`;
  const needsThem = `typeof __text === "string" && ${NAMES_IN_TEXT}?.some(${isMember}) && !${OF_FUNCTION}.test(__text)`;
  const variables = JSON.stringify(`({ __proto__: null, ${inner.map(accessorsOf)} })`);
  // There may be no `this` yet.
  const whole = `${name}(eval(${variables}), __text).call(/\\b(this|eval)\\b/.test(__text) ? this : void 0)`;
  const callee = around.reduce((rest, { start }) => {
    const o = `__with${start}`;
    return `"eval" in ${o} && ${o}.eval !== eval ? (...args) => ${o}.eval(...args) : ${rest}`;
  }, `__text => ${needsThem} ? ${whole} : eval(__text)`);
  return [[call.callee.start, call.callee.end, `(${callee})`]];
}
const isHiddenAt = (n: Node, name: string): boolean =>
  !!n && ((n.scope ?? n.fn?.scope)?.vars.has(name) || isHiddenAt(n.parent, name));
export function lookFirstIn(objects: string[], id: Node): Edit[] {
  const { name, parent: p } = id;
  const key = JSON.stringify(name);
  const symbols = isHiddenAt(id, "Symbol") ? "globalThis.Symbol" : "Symbol";
  const choose = (use: (object: string) => string, otherwise: string) =>
    `(${objects.reduce((rest, o) => `${key} in ${o} && !${o}[${symbols}.unscopables]?.[${key}] ? ${use(o)} : ${rest}`, otherwise)})`;
  const accessors = `{ ${accessorsOf(name)} }`;
  const target = `${choose(o => o, accessors)}[${key}]`;
  if (p.operator === "typeof" || p.operator === "delete")
    return [[p.start, p.end, choose(o => `${p.operator} ${o}[${key}]`, `${p.operator} ${name}`)]];
  const isCalled = (p.type === "CallExpression" && p.callee === id) || p.tag === id;
  const text = id.written
    ? target
    : choose(
        o =>
          isCalled
            ? `${p.optional ? `${o}[${key}] == null ? null : ` : ""}(...args) => ${o}[${key}](...args)`
            : `${o}[${key}]`,
        name,
      );
  const isShorthand = p.shorthand || (p.left === id && p.parent.shorthand);
  const edits: Edit[] = [[id.start, id.end, (isShorthand ? `${name}: ` : "") + text]];
  // A function gets its name from a key as it would from the variable.
  const value =
    p.id === id
      ? p.init
      : p.left === id && /^(AssignmentPattern|(&&|\|\||\?\?)?=)$/.test(p.operator ?? p.type) && p.right;
  if (value && (isFunction(value) || isClass(value)) && !value.id)
    edits.push([value.start, value.start, `{ ${key}: `], [value.end, value.end, ` }[${key}]`]);
  return edits;
}

/** Empties the functions that do not matter, since resolving takes longer than parsing. */
export function prune(n: Node, matters: (n: Node) => boolean) {
  if (isFunction(n) && !n.expression && !matters(n)) n.body.body = [];
  else if (n.type !== "WithStatement") for (const child of children(n)) prune(child, matters);
  return n;
}
/** For a file or its function, which is parsed again before it is compiled. */
export function resolveAlone(n: Node) {
  const count = functions.length;
  resolve(n.type === "Program" ? n : { type: "Program", start: n.start, end: n.end, body: [n] }, false);
  functions.length = count;
  return n;
}
function parsesAsModule(source: string) {
  try {
    return !!Checked.parse(source, { ecmaVersion: "latest", sourceType: "module" });
  } catch {
    return false;
  }
}
const bodiesOfWith = (n: Node): Node[] => (n.type === "WithStatement" ? [n.body] : children(n).flatMap(bodiesOfWith));
/** Renames the variables that only a script can have, and that the bundler refuses. Also those that are `taken`, unless an `eval` or a `with` spells them. */
export function respell(source: string, taken?: Set<string>) {
  const edits: Edit[] = [];
  /** To a script, `await (x)` is a call. */
  let isModule: boolean | undefined;
  let texts = `${taken?.size && source.match(/\beval\s*\(\s*(["'`]).*?\1/g)}`;
  const isOdd = (name: string) =>
    /^(arguments|eval|await|yield)$/.test(name) || (taken?.has(name) && !texts.includes(name));
  function visit(n: Node) {
    const { name, v, parent: p } = n;
    const body = n.type === "Program" ? { start: n.body[0].start - 1 } : /^Function/.test(n.type) && n.body;
    if (body && (n.fn?.scope ?? n.scope)?.vars.get("arguments")?.kind === "var")
      edits.push([body.start + 1, body.start + 1, "var arguments_ = arguments;"]);
    if (name && p.params?.includes(n) && p.params.findLast((other: Node) => other.name === name) !== n)
      edits.push([n.end, n.end, `_${n.start}`]);
    else if (
      v
        ? v.kind !== "arguments" && isOdd(name)
        : (n.isUse && name === "await" && !(isModule ??= parsesAsModule(source))) || (p?.id === n && isOdd(name))
    )
      edits.push([n.end, n.end, p.shorthand || (p.left === n && p.parent.shorthand) ? `: ${name}_` : "_"]);
    for (const child of n.shorthand ? [n.value] : children(n)) visit(child);
  }
  try {
    const program = resolveAlone(parse(source, { sourceType: "script", allowReturnOutsideFunction: true }));
    if (taken?.size) texts += bodiesOfWith(program).map(({ start, end }) => source.slice(start, end));
    visit(program);
  } catch {}
  return applyEdits(source, edits);
}

const scopeOf = (n: Node): Scope => n.scope ?? scopeOf(n.parent);
const functionAround = (n?: Node): Node => (!n || /^Function/.test(n.type) ? n : functionAround(n.parent));
const isStrict = (n?: Node): boolean => !!n && (isClass(n) || says(n, "use strict") || isStrict(n.parent));
/** A function in a block is also a variable of the function around that. The bundler sees to this, except near an `eval`. */
function hoistFromBlock({ id: { name, v }, end }: Node): Edit[] {
  const { node, scope } = v.fn;
  if (v.scope === scope || !node.body) return [];
  for (let s: Scope = v.scope; s !== scope;)
    if (/let|const|param/.test((s = s.parent!).vars.get(name)?.kind!)) return [];
  const at = (node.body.body ?? node.body).find((s: Node) => !s.directive).start;
  return [
    [at, at, `var ${name}, __hoist${end} = __value => ${name} = __value;`],
    [end, end, `__hoist${end}(${name});`],
  ];
}
/** Whether the assignment makes up for a read that has thrown. */
const isFallback = (name: string, n?: Node): boolean =>
  !!n &&
  ((n.parent?.handler === n && contains(n.parent.block, id => id.name === name && id.isUse && !id.written)) ||
    isFallback(name, n.parent));
/** False if `makeSloppy` would surely find nothing in that function. This takes a fraction of the time of resolving it. */
export function mayNeedSloppy(file: Node) {
  /** Those that no scope has been seen to declare yet. */
  const assigned: string[] = [];
  const functionNames = new Set<string>();
  let isOdd = false;
  function declare(names: Set<string>, from: number) {
    for (const name of assigned.splice(from)) if (!names.has(name)) assigned.push(name);
  }
  function visit(n: Node, variables: Set<string>, isBody = false, isInBody = false) {
    const { type } = n;
    if (type === "Identifier" || type === "Literal") return;
    const before = assigned.length;
    const hasBody = isFunction(n);
    if (hasBody || type === "StaticBlock") variables = new Set();
    if (hasBody && n.id) functionNames.add(n.id.name);
    switch (type) {
      case "AssignmentExpression":
      case "UpdateExpression":
      case "ForInStatement":
      case "ForOfStatement":
        for (const { name } of boundNames(n.left ?? n.argument)) assigned.push(name);
        break;
      case "VariableDeclaration":
        if (n.kind === "var") for (const name of declaredBy(n)) variables.add(name);
        break;
      case "FunctionDeclaration":
        isOdd ||= !isInBody;
        break;
      case "MemberExpression":
        isOdd ||= n.property.name === "arguments" && functionNames.has(n.object.name);
        break;
      case "WithStatement":
        isOdd = true;
    }
    const all = children(n);
    for (const child of all) {
      const from = assigned.length;
      visit(child, variables, hasBody && child === n.body, isBody);
      if (hasBody && child === n.body) declare(variables, from);
    }
    if (assigned.length === before) return;
    if (hasBody) declare(new Set(n.params.flatMap(boundNames).map((id: Node) => id.name)), before);
    else if (/^(Block|For\w*)Statement$/.test(type)) declare(new Set(all.flatMap(declaredBy)), before);
  }
  visit(file, new Set());
  return isOdd || assigned.length > 0;
}
const declaredBy = (s: Node): string[] =>
  s.type.endsWith("Declaration")
    ? (s.declarations ?? [s]).flatMap((d: Node) => boundNames(d.id).map(id => id.name))
    : [];
/** The names that sloppy code assigns without declaring them, and whether each may exist from the start. */
export type Undeclared = Map<string, boolean>;
export function makeSloppy(file: Node, undeclared: Undeclared = new Map()): Edit[] {
  const edits: Edit[] = [];
  function visit(n: Node, around: Node[]) {
    if (n.type === "FunctionDeclaration" && !n.async && !n.generator && !isStrict(n.parent))
      edits.push(...hoistFromBlock(n));
    if (
      n.property?.name === "arguments" &&
      !n.computed &&
      n.object.v &&
      /^(function|self)$/.test(n.object.v.kind) &&
      n.object.name === functionAround(n)?.id?.name &&
      n.parent.left !== n &&
      !isStrict(n)
    )
      edits.push([n.start, n.end, "arguments"]);
    if (n.written && !n.v && !isStrict(n))
      undeclared.set(n.name, undeclared.get(n.name) !== false && !isFallback(n.name, n));
    // Its names are declared in front of the `with`, and what is left assigns them.
    if (n.kind === "var" && around.at(-1) && scopeOf(n).fn === scopeOf(around.at(-1)).fn) {
      const names: Node[] = n.declarations.flatMap((d: Node) => boundNames(d.id));
      (around.at(-1).declared ??= []).push(...names.map(id => id.name));
      edits.push([n.start, n.declarations[0].start, n.parent.left === n ? "" : "0, "]);
      for (const id of names)
        if (id.parent.id === id && !id.parent.init && n.parent.left !== n) edits.push([id.start, id.end, "0"]);
        else id.isUse = id.written = true;
    }
    const text = around.length && n.name === "eval" && !n.v && n.parent.callee === n && n.parent.arguments[0];
    if (text && text.type !== "SpreadElement") edits.push(...evalInWith(n.parent, around));
    else if (around.length && n.isUse && n.type === "Identifier") edits.push(...withoutWith(n, around));
    for (const c of n.shorthand ? [n.value] : children(n))
      visit(c, n.type === "WithStatement" && c === n.body ? [...around, n] : around);
    if (n.type !== "WithStatement") return;
    edits.push(
      [
        n.start,
        n.start + "with".length,
        `{ ${n.declared?.length ? `var ${n.declared}; ` : ""}const __with${n.start} = {}.valueOf.call(`,
      ],
      [n.body.start - 1, n.body.start, ");" + (n.helper ?? "")],
      [n.end, n.end, "}"],
    );
  }
  visit(file, []);
  return edits;
}

export const seesGlobals = (source: string) =>
  /\beval\b|\bFunction\((?!"return this")|\bReferenceError\b|"(node:)?vm"/.test(source);
/** Unless something may look for it in the global object, a name that sloppy code has not declared is a variable that exists from its first assignment. */
export function declarationsOf(undeclared: Undeclared, source: string) {
  if (!undeclared.size || seesGlobals(source)) return "";
  const members = new Set(source.match(/(?<=\b(?:globalThis|global|window|self|root|this)\d*\.|\bdelete )[\w$]+/g));
  // Once the global object goes by other names, any key may be one of its own.
  const isHandedOn =
    /(?<![\w$.]|typeof )global(This)?([[,);]| [:|?&])|\btypeof self\b|"return this"|return this;\s*\}\)?\(/.test(
      source,
    );
  const keys = new Set(
    isHandedOn ? source.match(/(?<=[."])[\w$]+|(?<=[{,]\s+)[\w$]+(?=:|\(.*\) \{|,\n|(, [\w$:, ]*)?\s+\})/g) : [],
  );
  const names = [...undeclared.keys()].filter(
    name => undeclared.get(name) && !(name in globalThis) && !members.has(name) && !keys.has(name),
  );
  return names.length ? `var ${UNDECLARED},${names};` : "";
}
