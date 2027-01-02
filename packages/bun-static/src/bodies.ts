// What the engine returns may be any value, and a function that is given to it may be called with any. Those types spread through a closed program.
// But a request that only Bun.serve and the reads below have had is as Bun has made it, so its `json()` gives what JSON.parse does.
// This finds those calls by their syntax. That is no proof, since a key may be built at run time, so `readBody` in host.js checks each request.

import { contains, isFunction, type Node, type Var } from "./scope";

const READERS = new Map([
  ["json", "jsonOfRequest"],
  ["bytes", "bytesOfRequest"],
  ["arrayBuffer", "bufferOfRequest"],
]);
/** None of these leads back to the request. */
const MEMBERS = /^(url|method|headers|params|cookies|signal|body|bodyUsed|text|json|bytes|arrayBuffer|blob|formData)$/;
/** The methods of a server that only look at a request. */
const TAKERS = /^(upgrade|requestIP|timeout)$/;
/** The ways to the prototype of requests, and to a handler. */
const INTERFERENCES = [
  /(?<!\bnew |\binstanceof |Bad )\bRequest\b(?! [a-zA-Z])/,
  /etPrototypeOf|__proto__|\.constructor\b(?!\.name)/,
  /\.(json|bytes|arrayBuffer) = (async |function|\(|[\w$]+ =>)/,
  /\.serve\b(?!\()|"serve"/,
];
/** Bun's default. A larger body may be too much for the program's heap. */
const MAX_BODY = 128 << 20;

const keyOf = (n: Node) => (n.computed ? undefined : (n.property?.name ?? n.key?.name ?? n.key?.value));
const isGlobal = (n: Node, name: string) => n.type === "Identifier" && n.name === name && !n.v;
const isMember = (n: Node, name: string) => n.type === "MemberExpression" && keyOf(n) === name;
const isCallee = (n: Node) => n.parent.type === "CallExpression" && n.parent.callee === n;
const spreads = (call: Node) => call.arguments.some((n: Node) => n.type === "SpreadElement");
const isFixed = (v?: Var): v is Var => !!v && !v.reassigned;
const mentionsOf = (v?: Var) => v?.refs.map(ref => ref.node) ?? [];

/** All the expressions that have its value, past the variables that only stand for it. */
function usesOf(n: Node, depth = 0): Node[] {
  const { parent } = n;
  const name = n.type === "FunctionDeclaration" ? n.id : parent.type === "VariableDeclarator" && parent.id;
  const isNamed = name && isFixed(name.v) && depth < 4;
  const others = [...(isNamed ? mentionsOf(name.v) : []), ...mentionsOf(n.fn?.self)];
  return [...(isNamed ? [] : [n]), ...others.flatMap(other => usesOf(other, depth + 1))];
}

const isBun = (n: Node) => isGlobal(n, "Bun") || (isMember(n, "Bun") && isGlobal(n.object, "globalThis"));
function isServe(n: Node) {
  if (!isFixed(n.v)) return isMember(n, "serve") && isBun(n.object);
  // That is what an import becomes.
  return contains(
    n.v.scope.node,
    ({ type, id, init }) =>
      type === "VariableDeclarator" &&
      !!init &&
      isBun(init) &&
      !!id.properties?.some((p: Node) => keyOf(p) === "serve" && p.value.v === n.v),
  );
}
const isPlainLiteral = (n: Node) => n.type === "ObjectExpression" && n.properties.every((p: Node) => p.kind === "init");
/** Whether it is the value of such a key in a literal that passes the test. */
const isIn = (n: Node, key: RegExp, test: (literal: Node) => boolean) =>
  n.parent.value === n && key.test(keyOf(n.parent)) && isPlainLiteral(n.parent.parent) && test(n.parent.parent);
function isOptions(literal: Node) {
  const allowsMore = (p: Node) => p.computed || (keyOf(p) === "maxRequestBodySize" && !(p.value.value <= MAX_BODY));
  // See SERVE in loader.ts.
  const isTested = ({ parent }: Node) => parent.parent.operator === "typeof" && /^(fetch|stop)$/.test(keyOf(parent));
  const isServed = (n: Node) => n.parent.arguments?.[0] === n && isServe(n.parent.callee);
  const isCondition = (n: Node) => n.parent.operator === "&&" && n.parent.left === n;
  return (
    !literal.properties.some(allowsMore) && usesOf(literal).every(n => isServed(n) || isCondition(n) || isTested(n))
  );
}
const areRoutes = (literal: Node) => usesOf(literal).every(n => isIn(n, /^routes$/, isOptions));
const isRoute = (n: Node) => isIn(n, /^/, areRoutes);
/** Whether only a server calls the function that is here. */
const isHandler = (n: Node) =>
  isIn(n, /^fetch$/, isOptions) || isRoute(n) || isIn(n, /^[A-Z]+$/, methods => usesOf(methods).every(isRoute));

/** The variable that has this argument, unless the function has another way to it. */
function parameterOf(f: Node, position: number): Var | undefined {
  const { v } = (isFunction(f) && f.params[position]) || {};
  if (isFixed(v) && !contains(f, n => n.name === "arguments")) return v;
}
const isServer = ({ v }: Node) =>
  isFixed(v) &&
  (v.initializer?.type === "CallExpression"
    ? isServe(v.initializer.callee) && v.initializer.parent.id?.v === v
    : parameterOf(v.fn.node, 1) === v && usesOf(v.fn.node).every(isHandler));

/** Whether it is only read, as opposed to set or deleted. */
const isRead = (n: Node, { parent: p } = n) =>
  !/^(Update|Rest|ArrayPattern)/.test(p.type) &&
  !(/^(Assignment|For)/.test(p.type) && p.left === n) &&
  !(p.parent.type === "ObjectPattern" && p.value === n) &&
  p.operator !== "delete";
/** Whether it is a text that may end up as this key. */
const spells = (n: Node, name: string, { parent: p } = n) =>
  (n.value?.cooked ?? n.value) === name &&
  (p.key !== n || p.computed) &&
  !/^[=!]==?$/.test(p.operator) &&
  p.test !== n &&
  !(p.arguments?.length === 1 && /^(get|has|includes)$/.test(keyOf(p.callee)));
/** The `fetch` of a server calls its handler with any request, whose body need not come from a socket. `readBody` is slow for those. */
const mayGetFetch = (n: Node) =>
  spells(n, "fetch") ||
  (n.type === "MemberExpression" && n.computed && isServer(n.object)) ||
  (keyOf(n) === "fetch" && (n.key ? n.parent.type === "ObjectPattern" : n.parent.operator !== "typeof"));
/** A server can be given a method of its own, like any object. */
const mayReplace = (n: Node, name: string) =>
  spells(n, name) || (keyOf(n) === name && (n.key ? n.value?.type !== "Literal" : !isRead(n)));
const findings = new WeakMap<Node, Record<string, boolean>>();
/** One of those two, for a method of a server and the whole program around the node. */
function mayInterfere(n: Node, name: string): boolean {
  while (n.parent) n = n.parent;
  if (!findings.has(n)) findings.set(n, {});
  return (findings.get(n)![name] ??= contains(n, name === "fetch" ? mayGetFetch : n => mayReplace(n, name)));
}
const isTaker = (callee: Node) =>
  TAKERS.test(keyOf(callee)) && isServer(callee.object) && !mayInterfere(callee, keyOf(callee));
/** The variable that gets this argument. */
function receiverOf(n: Node) {
  const { callee, arguments: args } = n.parent;
  if (!args) return;
  const f = callee.v?.kind === "self" ? callee.v.fn.node : isFixed(callee.v) && callee.v.value;
  return parameterOf(f, args.indexOf(n));
}
/** Whether the object in a variable stays as it is, and gets nowhere else. */
function isLeftAlone(v: Var | undefined, seen = new Set<Var>()): boolean {
  if (!v || seen.has(v)) return !!v;
  seen.add(v);
  return mentionsOf(v).every(n => {
    const { parent: p } = n;
    if (p.type === "MemberExpression") return p.object === n && MEMBERS.test(keyOf(p)) && isRead(p);
    if (p.type === "VariableDeclarator") return p.id.properties?.every((p: Node) => MEMBERS.test(keyOf(p)));
    if (p.type !== "CallExpression" || p.callee === n || spreads(p)) return false;
    return p.callee.type === "MemberExpression" ? isTaker(p.callee) : isLeftAlone(receiverOf(n), seen);
  });
}

/** Whether this mention of a request asks for its `body`. After that, each reader takes its own number of jobs. */
function takesStream(n: Node, seen = new Set<Var>()): boolean {
  const [{ parent: p }, v] = [n, receiverOf(n)];
  if (!v) return isMember(p, "body") || !!p.id?.properties?.some((p: Node) => keyOf(p) === "body");
  return !seen.has(v) && mentionsOf(v).some(other => takesStream(other, seen.add(v)));
}
const streams = new WeakMap<Var, Node[]>();
/** All such mentions. Each read of a router asks for the same. */
function streamsOf(v: Var) {
  const found = streams.get(v) ?? mentionsOf(v).filter(n => takesStream(n));
  streams.set(v, found);
  return found;
}
/** It and the nodes around it, up to that one. */
function pathOf(n: Node, end: Node) {
  const path: Node[] = [];
  for (; n !== end; n = n.parent) path.push(n);
  return path;
}
const mayRepeat = (n: Node) => isFunction(n) || /^(For|While|DoWhile|Class)/.test(n.type);
const mayRunEarly = (n: Node) =>
  n.type === "FunctionDeclaration" || (n.parent.type === "SwitchCase" && n.parent.test === n);
const returns = (n?: Node): boolean =>
  n?.type === "ReturnStatement" ||
  (/^(BlockStatement|SwitchCase)$/.test(n?.type) && returns((n.body ?? n.consequent).at(-1)));
/** Whether no call of the function gets to both mentions, as with two routes. If they are the same, whether none gets to it twice. */
function areApart(f: Node, ...mentions: Node[]) {
  const [first, second] = mentions.sort((a, b) => a.start - b.start).map(n => pathOf(n, f));
  const around = first.filter((n, at) => n === second.at(at - first.length));
  if (around.some(mayRepeat) || [...first, ...second].some(mayRunEarly)) return false;
  if (first[0] === second[0]) return true;
  if (first.includes(around[0]?.consequent) && second.includes(around[0].alternate)) return true;
  const own = first.slice(0, first.length - around.length);
  const branch = own.findLast(n => returns(n) || mayRepeat(n) || n.parent.type === "TryStatement");
  return (
    returns(branch) && branch.parent.type !== "TryStatement" && !contains(branch, n => n.type === "BreakStatement")
  );
}
/** Whether it can only be a request that is as a server has made it. */
function isRequest(mention?: Node, seen = new Set<Var>()): boolean {
  const v: Var | undefined = mention?.v;
  if (v?.kind !== "param" || streamsOf(v).some(n => !areApart(v.fn.node, n, mention))) return false;
  if (seen.has(v)) return true;
  seen.add(v);
  const position = v.fn.node.params.findIndex((p: Node) => p.v === v);
  const getsRequest = (n: Node) =>
    isCallee(n)
      ? !spreads(n.parent) && isRequest(n.parent.arguments[position], seen)
      : !position && isHandler(n) && isLeftAlone(v);
  return parameterOf(v.fn.node, position) === v && usesOf(v.fn.node).every(getsRequest);
}

/** The function of the prelude that does the same as this call, given its receiver. */
export function readerOfBody({ callee, arguments: args, optional }: Node, source: string) {
  const reader = callee.type === "MemberExpression" && READERS.get(keyOf(callee));
  if (!reader || args.length || optional || callee.optional || callee.object.type !== "Identifier") return;
  if (!isRequest(callee.object) || INTERFERENCES.some(pattern => pattern.test(source))) return;
  if (!mayInterfere(callee, "fetch")) return reader;
}
