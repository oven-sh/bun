// What the code that the build does not run may store to. prebuilt.h finds those objects, and the declarations that have used them.
//
// A path is a root and some keys, as in "cfg.db". "*" is any key, ")" is the result of a call, and a number is an offset. A root is a top-level
// variable, the literal that ends at a position ("{12"), the result of any method of a name (":f"), or a link behind "@": that of another variable, or that of all closures of a function.
//
// An effect is a path and what happens to the object there. It is stored to (nothing follows), becomes a parameter of any function or method of
// a name (">f(0", ">f(this"), becomes the value of a root ("=g"), is called ("("), or is given to a call that is a statement ("?").

import { implicitVar } from "../lower";
import { isFunction, needsCell, type Fn, type Node, type Var } from "../scope";
import { CAPTURES, idOf, VARIABLES, type Part } from "./lower";
import { WALKS } from "./sealed";

/** The link of the variable that says whether the build has run it, and its module. */
export type Statement = [link: string, module: number];
/**
 * The effects of a statement, of a function ("f("), of ANYONE, and on a parameter (">f(0", without a root), and the paths that a root may have the value of ("=g").
 * It has to survive JSON. They are joined by spaces.
 */
export type Stores = [Statement | string, effects: string][];
/** All functions that may be called other than by their names. */
const ANYONE = "(";
/** Those that a method or a closure hands its objects to. What they may change is only a precaution. */
const CALLBACKS = "%(";
/** In place of effects, it has the variables whose data a built-in method may hand out. */
const UNFOLLOWED = "!";
/** Keys, as in prebuilt.h. The second leads from a method to the objects that have it, and the third ends the path unless it is at a record. */
const [ANY_KEY, RECEIVERS, IF_RECORD] = [1, 2, 3];
/** Any key, where the elements of an array may be the fields of embedded records. */
const ANY_ROW = 4;
/** Ends a path that is cut short, and leads to all data below. */
const BELOW = ".5";
/** Ends the path of a value that code has let go of. It leads to the data there and below, if there is any. */
const LOOSE = ".6";
/** A key like "^3" stands for each of many paths, so that those are not repeated for each call. These are the low bits of its word. */
const CHOICE = 7;
const NOWHERE = 2;
/** Ends a path that may be that of another function of the same name. Like one from a closure, it only counts if the object has those keys. */
const DOUBTFUL = "~";
/** These keep the work linear. */
const [MAX_KEYS, MAX_EFFECTS, MAX_PATHS, MAX_NESTING, MAX_DERIVED] = [5, 64, 16, 100, 1024];

const CHANGES_RECEIVER =
  /^(push|pop|shift|unshift|splice|sort|reverse|fill|copyWithin|set|add|delete|clear|getOrInsert(Computed)?)$/;
const CHANGES_ARGUMENT = /^(assign|(define|delete)Property|defineProperties|set|setPrototypeOf)$/;
/** Of dates, views, buffers, emitters and lists of parameters. */
const MAY_CHANGE_RECEIVER =
  /^(set(UTC)?(Time|FullYear|Month|Date|Hours|Minutes|Seconds|Milliseconds)|(set|write)(Big)?(U?[Ii]nt|Float|Double)\w*|write|subarray|append|on|once|off|(add|prepend|remove)\w*Listeners?)$/;
const GIVES_ELEMENTS =
  /^(get|at|values|keys|entries|slice|concat|flat|with|reduce(Right)?|to(Sorted|Reversed|Spliced))$/;
/** These give their receiver or what is in it, and no path goes on from there. */
const GIVES_AWAY = /^(\*|valueOf|sort|reverse|fill|copyWithin|pop|shift|splice|getOrInsert(Computed)?|next|deref)$/;
const READS_ARGUMENT =
  /^(console\.\w+|Math\.\w+|JSON\.stringify|Array\.isArray|Object\.(keys|is\w*|hasOwn|getOwnPropertyNames)|String|Number|Boolean|structuredClone)$/;
const COPIES_ARGUMENT = /^(Object\.(values|entries|assign)|Array\.from|Set|Map)$/;
/** A method of one of these names is taken for the built-in one. */
const BUILT_IN = new Set(
  [Array, Function, Map, Object, Promise, RegExp, Set, String].flatMap(c => Object.getOwnPropertyNames(c.prototype)),
);
const isTopLevel = (v?: Var) => !!v && !v.fn.parent && v.scope === v.fn.scope;
const isStore = (effect: string) => !/[>=?(]/.test(effect);
/** For a parameter or a captured variable. */
const isFarFetched = (effect: string) => /[=)]/.test(effect);
const isReturned = (effect: string) => /^[^)]*=:/.test(effect);
/** For the owner of the paths that a member may have the value of. The others are of literals and of results. */
const isOfNamespace = (owner: string) => !/[{)]/.test(owner);

function isTarget(n: Node) {
  const p = n.parent;
  if (p.left === n) return /^(Assignment|For)/.test(p.type);
  if (p.value === n) return p.parent.type === "ObjectPattern";
  return p.operator === "delete" || /^(UpdateExpression|ArrayPattern|RestElement)$/.test(p.type);
}
/** `(0, a.f)()` calls `a.f` too. */
const calleeOf = ({ callee }: Node): Node =>
  callee.type === "SequenceExpression" ? callee.expressions.at(-1) : callee;
const isStatement = ({ parent: p }: Node): boolean =>
  p.type === "ExpressionStatement" || (/^(Await|Chain|Logical|Conditional|Sequence)/.test(p.type) && isStatement(p));
/** Of a member expression, a property or a method. */
const keyOf = ({ computed, property, key = property }: Node): string =>
  !computed && key?.type === "Identifier" ? key.name : "*";
/** What a function or its class is declared as, or assigned to. */
function placeOf(fn: Fn): Node | undefined {
  const n = fn.classNode ?? fn.node;
  const p = n.parent;
  return n.type.endsWith("Declaration") ? n.id : p?.init === n ? p.id : p?.value === n ? p : p?.left;
}
function nameOf(fn: Fn): string | undefined {
  const id = placeOf(fn);
  return isTopLevel(id?.v) ? id.name : undefined;
}
/** The name that calls go by. */
function labelOf(n?: Node): string | undefined {
  if (n?.v) return isTopLevel(n.v) ? n.name : n.v.value && n.name + ":" + n.v.value.start;
  if (!n?.key && !n?.property) return;
  const { name, private: hidden } = n.key ?? n.property;
  if (hidden) return name + ":" + hidden.classNode.start;
  return keyOf(n) === "*" || BUILT_IN.has(name) ? undefined : name;
}
/** Shortens a path. */
function bounded(path: string) {
  let at = -1;
  for (let n = 0; n <= MAX_KEYS; n++) if ((at = path.indexOf(".", at + 1)) < 0) return path;
  return path.slice(0, at) + (path.endsWith(DOUBTFUL) ? DOUBTFUL : path.endsWith(LOOSE) ? LOOSE : BELOW);
}

/** The path of what may end up anywhere, if that expression has the value at this one. Only the uses that surely keep nothing are listed. */
function looseIn(n: Node, path: string): string | undefined {
  for (let p = n.parent, steps = 0; p && steps < MAX_NESTING; n = p, p = p.parent, steps++) {
    if (p.test === n || p.id === n || p.callee === n || p.property === n || isTarget(n)) return;
    if (/^(Binary|Unary|Switch|ForIn|ExpressionStatement|Export|Class)/.test(p.type)) return;
    if (p.type === "TemplateLiteral" && !p.parent.tag) return;
    if (p.operator === "&&" ? p.left === n : p.type === "SequenceExpression" && p.expressions.at(-1) !== n) return;
    if (/^(Logical|Conditional|Sequence|Await|Chain)/.test(p.type)) continue;
    if (/^(Spread|ForOf)/.test(p.type) || /^(Object|Array)Pattern/.test((p.id ?? p.left)?.type)) return path + ".*";
    if (p.object === n) {
      const key = keyOf(p);
      if (p.parent.callee === p) return GIVES_ELEMENTS.test(key) || WALKS.includes(key) ? path + ".*" : undefined;
      path += "." + key;
      continue;
    }
    const { object = p.callee } = p.callee ?? {};
    const name = object && !object.v ? object.name + (object === p.callee ? "" : "." + keyOf(p.callee)) : "";
    if (READS_ARGUMENT.test(name) || /^__(export|reExport|to(CommonJS|ESM))\d*$/.test(object?.name)) return;
    if (p.body === n && /^__export/.test(p.parent.parent?.parent?.callee?.name)) return;
    return COPIES_ARGUMENT.test(name) ? path + ".*" : path;
  }
  return n.parent && path;
}

/** By a method of that value or of a member. The third parameter of a callback is the receiver. */
function isGivenAway(n: Node) {
  while (n.parent?.object === n) n = n.parent;
  if (!n.object || n.parent.callee !== n) return false;
  const [callback] = n.parent.arguments;
  return (callback?.v?.value ?? callback)?.params?.length > 2 || (GIVES_AWAY.test(keyOf(n)) && !isStatement(n.parent));
}

type Out = (effect: string) => unknown;
export function storesOf(
  main: Fn,
  { statements, outline, functions, captures, watched, without }: Part,
  hasRecords: boolean,
): Stores {
  const found = new Map<Statement | string, Set<string>>();
  const add = (owner: Statement | string, effect: string) =>
    found.getOrInsertComputed(owner, () => new Set()).add(effect);
  const isWrapped = (n: Node) => outline.wrappers.has(n.parent.callee?.name);
  function runsAtOnce(n: Node) {
    const { callee } = n.parent;
    if (!isFunction(n)) return n.type !== "PropertyDefinition" || n.static;
    return callee === n || WALKS.includes(callee?.property?.name) || isWrapped(n);
  }
  /** The function that has to be called for this one to run, if any. */
  function callerOf(fn: Fn) {
    while (fn.parent && !fn.node.module && !fn.classNode && runsAtOnce(fn.node)) fn = fn.parent;
    return fn.parent && !fn.node.module ? fn : undefined;
  }
  function ownerOf(n: Node, fn: Fn) {
    const caller = callerOf(fn);
    if (caller) return (nameOf(caller) ?? "") + "(";
    while (n && !statements.has(n)) n = n.parent;
    return statements.get(n);
  }

  const summaries = new Map<Var, Set<string>>();
  let nesting = 0;
  function effectsOn(v: Var) {
    let all = summaries.get(v);
    if (all) return [...all];
    if (nesting > MAX_NESTING) return [BELOW];
    (summaries.set(v, (all = new Set())), nesting++);
    const out = (effect: string) => {
      if (all.size < MAX_EFFECTS << +isStore(effect) || all.has(effect)) return all.add(effect);
      // What does not fit may happen anywhere in the object.
      const rest = effect.replace(/^[^>=?(]*/, "");
      if (rest.length < 2 || (rest[0] === "=" && all.size < 4 * MAX_EFFECTS)) all.add(BELOW + rest);
    };
    for (const { node, fn } of v.refs) follow(node, fn, "", out);
    return (nesting--, all);
  }
  function effectsOnThis(fn: Fn) {
    const self = implicitVar(fn, "this");
    return self?.fn === fn ? [...effectsOn(self)].filter(effect => !isFarFetched(effect)) : [];
  }
  const withThis = [...functions].filter(fn => fn.parent && !fn.classNode && implicitVar(fn, "this")?.fn === fn);
  const methods = Map.groupBy(hasRecords ? withThis : [], fn => fn.node.parent?.key?.name);
  /** That pattern gets the value at the path. */
  function bind(n: Node, path: string, out: Out): unknown {
    switch (n?.type) {
      case "Identifier":
        if (isTopLevel(n.v)) return out(path + "=" + n.name);
        return n.v && effectsOn(n.v).forEach(effect => out(path + effect));
      case "VariableDeclaration":
        return bind(n.declarations[0].id, path, out);
      case "AssignmentPattern":
        return bind(n.left, path, out);
      case "ObjectPattern":
        return n.properties.forEach((p: Node) => bind(p.value, path + "." + keyOf(p), out));
      case "ArrayPattern":
        return n.elements.forEach((element: Node) => bind(element, path + ".*", out));
    }
  }
  const contents = new Map<number, Set<string>>();
  /** That expression makes an object which has the value at the path under a key, or under two if it has entries. */
  function hold(n: Node, fn: Fn, keys: string, path: string, out: Out) {
    let all = contents.get(n.end);
    if (!all) {
      contents.set(n.end, (all = new Set()));
      followUp(n, fn, "", effect => /^[.=]/.test(effect) && all!.size < 2 * MAX_EFFECTS && all!.add(effect));
    }
    for (const effect of [...all]) {
      // The build may not have made it.
      if (effect[0] === "=" && keys !== ".*.*" && outline.variables.get(path)?.kind !== "function")
        for (const key of new Set([keys, ".*"])) out(`${path}={${n.end}${key}`);
      const [start] = (keys === ".*.*" ? /^(\.[^.>=?(]+){2}/ : /^\.[^.>=?(]+/).exec(effect) ?? [];
      if (start && (start === keys || start === ".*" || keys[1] === "*")) out(path + effect.slice(start.length));
    }
  }
  /** The function at the path may turn out to be an export. */
  function followResult(call: Node, fn: Fn, path: string, out: Out) {
    if (!path.includes(")")) follow(call, fn, path + ".)", out);
  }
  function callMethod(call: Node, fn: Fn, key: string, path: string, out: Out): unknown {
    const first = call.arguments[0]?.params?.[0];
    if (CHANGES_RECEIVER.test(key)) return out(path);
    if (MAY_CHANGE_RECEIVER.test(key) && (key === "subarray" || isStatement(call))) out(path);
    if (WALKS.includes(key)) bind(first, path + ".*", out);
    if (/^(get|at|find|findLast)$/.test(key)) return follow(call, fn, path + ".*", out);
    if (/^(values|entries|filter|slice)$/.test(key))
      return hold(call, fn, key === "entries" ? ".*.*" : ".*", path + ".*", out);
    if (key === "then") bind(first, path, out);
    if (!BUILT_IN.has(key)) followResult(call, fn, path + "." + key, out);
    const hidden: Node | undefined = calleeOf(call).property.private?.functions.method?.v?.value;
    if (hidden) for (const effect of effectsOnThis(hidden.fn)) out(path + effect);
    // A record has no methods to be found by, and does not leave its part.
    for (const method of methods.get(key)?.slice(0, MAX_PATHS) ?? [])
      for (const effect of effectsOnThis(method))
        if (isStore(effect)) out(path + "." + IF_RECORD + effect.replace("." + IF_RECORD, ""));
    if (isStatement(call) && !WALKS.includes(key) && !callerOf(fn)) out(path + "?");
  }
  function pass(call: Node, n: Node, fn: Fn, path: string, out: Out): unknown {
    const callee = calleeOf(call);
    const [{ object }, key, at] = [callee, keyOf(callee), call.arguments.slice(0, MAX_PATHS).indexOf(n)];
    if (/^(Object|Reflect)$/.test(object?.name)) {
      if (!at && key === "freeze") return follow(call, fn, path, out);
      if (at || !/^(values|entries)$/.test(key)) return !at && CHANGES_ARGUMENT.test(key) && out(path);
      return hold(call, fn, key === "entries" ? ".*.*" : ".*", path + ".*", out);
    }
    if (/^__to(CommonJS|ESM)\d*$/.test(callee.name)) return follow(call, fn, path, out);
    if (/^(Map|Set)$/.test(callee.name))
      return hold(call, fn, ".*", path + (callee.name === "Map" ? ".*.*" : ".*"), out);
    if (!at && /^(call|apply)$/.test(key) && CHANGES_RECEIVER.test(keyOf(object))) return out(path);
    const isGlobal = object?.type === "Identifier" && !object.v;
    const label = at >= 0 && !isGlobal && labelOf(key === "call" ? object : callee);
    if (label) out(path + ">" + label + "(" + (key !== "call" ? at : at ? at - 1 : "this"));
    bind(callee.params?.[at], path, out);
    if ((object ?? callee).v && !CHANGES_RECEIVER.test(key) && isStatement(call) && !callerOf(fn)) out(path + "?");
  }
  function giveBack(fn: Fn, path: string, out: Out) {
    const p = fn.node.parent;
    if (!fn.parent || !p) return;
    if (nameOf(fn)) return out(path + "=" + nameOf(fn) + ".)");
    if (p.callee === fn.node || p.callee?.property?.name === "then") return follow(p, fn.parent, path, out);
    const call = p.parent?.parent;
    if (/^__export/.test(call?.callee?.name)) out(path + "=" + call.arguments[0].name + "." + keyOf(p));
    else if (!without.includes("caution")) {
      const key = keyOf(placeOf(fn) ?? {});
      if (key !== "*" && !BUILT_IN.has(key)) out(path + "=:" + key);
    }
  }
  /** A long chain is not walked from each of its operands. */
  function followUp(n: Node, fn: Fn, path: string, out: Out) {
    if (nesting <= MAX_NESTING) (nesting++, follow(n, fn, path, out), nesting--);
  }
  /** The value of that expression is the one at the path. */
  function follow(n: Node, fn: Fn, path: string, out: Out): unknown {
    const p = n.parent;
    switch (p?.type) {
      case "LogicalExpression":
        if (p.left === n && p.operator === "&&") return;
      case "ConditionalExpression":
      case "SequenceExpression":
        if (p.test === n || (p.expressions && p.expressions.at(-1) !== n)) return;
      case "AwaitExpression":
      case "ChainExpression":
        return followUp(p, fn, path, out);
      case "MemberExpression":
        if (p.object !== n) return;
        if (isTarget(p)) return out(path);
        if (p.parent.callee === p) return callMethod(p.parent, fn, keyOf(p), path, out);
        if (p.parent.parent?.callee && calleeOf(p.parent.parent) === p)
          callMethod(p.parent.parent, fn, keyOf(p), path, out);
        return follow(p, fn, bounded(path + "." + keyOf(p)), out);
      case "CallExpression":
      case "NewExpression":
        if (p.callee !== n) return pass(p, n, fn, path, out);
        if (!isTopLevel(n.v)) return followResult(p, fn, path, out);
        return (out(path + "("), follow(p, fn, path + ".)", out));
      case "VariableDeclarator":
        return p.init === n && bind(p.id, path, out);
      case "AssignmentExpression":
      case "AssignmentPattern":
        return p.right === n && bind(p.left, path, out);
      case "ForOfStatement":
        if (p.right !== n) return;
        // It may be a Map.
        return (bind(p.left, path + ".*", out), bind(p.left.declarations?.[0].id.elements?.[1], path + ".*", out));
      case "ArrayExpression":
        return hold(p, fn, ".*", path, out);
      case "Property":
        return p.value === n && p.parent.type === "ObjectExpression" && hold(p.parent, fn, "." + keyOf(p), path, out);
      case "SpreadElement":
        return /^(Array|Object)/.test(p.parent.type) && hold(p.parent, fn, ".*", path + ".*", out);
      case "ArrowFunctionExpression":
      case "ReturnStatement":
        return (p.body ?? n) === n && giveBack(fn, path, out);
    }
  }

  const holders = new Set<number>();
  function note(owner: Statement | string | undefined, effect: string): unknown {
    const at = effect.indexOf("=");
    if (at < 0) return owner && add(owner, effect);
    add(effect.slice(at), effect.slice(0, at));
    const made = effect[at + 1] === "{" ? parseInt(effect.slice(at + 2)) : -1;
    if (made >= 0 && !holders.has(made) && holders.add(made))
      for (const effect of contents.get(made)!) if (effect[0] === "=") note(undefined, "{" + made + effect);
  }
  function noteLoose(node: Node, fn: Fn, root: string) {
    const path = !without.includes("caution") && looseIn(node, root);
    // The buffer of a view has the same bytes.
    for (const to of path ? [path, path.replace(/\.buffer$/, "")] : []) note(ownerOf(node, fn), bounded(to + LOOSE));
  }
  for (const { name, refs } of main.scope.vars.values()) {
    if (outline.variables.get(name)?.kind === "constant") continue;
    for (const { node, fn } of refs) {
      let owner: ReturnType<typeof ownerOf>;
      follow(node, fn, name, effect => note((owner ??= ownerOf(node, fn)), effect));
      noteLoose(node, fn, name);
      if (isGivenAway(node)) add(UNFOLLOWED, name);
      const p = node.parent;
      const isMember = p?.object === node && !/^(call|apply|bind)$/.test(keyOf(p));
      if (p && p.callee !== node && p.id !== node && p.left !== node && !isMember) add(ANYONE, name + "(");
    }
  }
  const captured = new Set<Var>();
  for (const fn of functions) {
    for (const v of fn.free)
      if (!isTopLevel(v) && !v.fn.node.async && (watched.has(v) || captures.get(fn)?.length)) captured.add(v);
    const label = fn.parent && labelOf(placeOf(fn));
    if (!label) continue;
    const on = (at: number | string) => (effect: string) => isFarFetched(effect) || add(">" + label + "(" + at, effect);
    fn.node.params?.forEach((n: Node, at: number) => bind(n, "", on(at)));
    if (placeOf(fn)!.v && !fn.classNode) effectsOnThis(fn).forEach(on("this"));
  }
  // A function with a capital is taken for a constructor.
  for (const fn of withThis)
    if (!/^[A-Z]/.test(fn.name))
      for (const effect of effectsOnThis(fn)) add(ANYONE, `@i${idOf(fn)}.${RECEIVERS}${effect}`);
  // Nothing is known of what a callback, or the user of a getter, does to what it is handed.
  const handedOut = (n: Node, fn: Fn, path = ""): string | undefined => {
    const p = n.parent;
    if (!p) return;
    if (p.object === n) return handedOut(p, fn, path + "." + keyOf(p));
    if (p.type === "ReturnStatement" ? fn.node.parent?.kind === "get" : p.callee !== n && p.callee?.v?.kind === "param")
      return path;
  };
  for (const method of withThis)
    for (const { node, fn } of /^[A-Z]/.test(method.name) ? [] : implicitVar(method, "this")!.refs) {
      const path = handedOut(node, fn);
      if (path) add(CALLBACKS, `@i${idOf(method)}.${RECEIVERS}${path}${LOOSE}`);
    }
  // Such a path has no root, since it starts at the receiver.
  for (const fn of withThis)
    for (const effect of effectsOn(implicitVar(fn, "this")!))
      if (effect[0] === "." && isReturned(effect)) note(undefined, effect);
  // The closures that the build has made.
  for (const v of captured)
    for (const { node, fn } of v.refs) {
      if (fn === v.fn || !node.parent) continue;
      const inCell = v.record ? "." + (VARIABLES + 8 * v.position!) : needsCell(v) ? "." + VARIABLES : "";
      const out = (effect: string, owner = ANYONE) => {
        if (isFarFetched(effect) && !(watched.has(v) && isReturned(effect))) return;
        if (watched.has(v)) return note(ownerOf(node, fn), "@" + watched.get(v)!.replaceAll(" ", ",") + effect);
        for (let f = fn, at; (at = captures.get(f)?.indexOf(v.record ?? v)!) >= 0; f = f.parent!)
          add(owner, "@i" + idOf(f) + "." + (CAPTURES + 8 * at) + effect);
      };
      if (watched.has(v)) noteLoose(node, fn, "@" + watched.get(v)!.replaceAll(" ", ","));
      else if (isTarget(node)) out("");
      else if (handedOut(node, fn) !== undefined) out(inCell + handedOut(node, fn) + LOOSE, CALLBACKS);
      follow(node, fn, watched.has(v) ? "" : inCell, effect => out(effect));
    }
  return Array.from(found, ([owner, effects]) => [owner, [...effects].join(" ")]);
}

/** Finds the paths from each parameter to what is stored to. */
function pathsFromParameters(effects: Map<string, string>) {
  const [paths, callers] = [new Map<string, Set<string>>(), new Map<string, [parameter: string, path: string][]>()];
  const work: [parameter: string, path: string][] = [];
  function add(parameter: string, path: string, most = MAX_PATHS) {
    const known = paths.getOrInsertComputed(parameter, () => new Set());
    if (known.size >= most || known.has(path)) return;
    if (known.add(path).size <= MAX_PATHS) work.push([parameter, path]);
  }
  for (const [parameter, all] of effects)
    for (const effect of parameter[0] === ">" ? all.split(" ") : []) {
      const at = effect.indexOf(">");
      if (at >= 0) callers.getOrInsertComputed(effect.slice(at), () => []).push([parameter, effect.slice(0, at)]);
      // A large program has many methods of one name.
      else if (isStore(effect)) add(parameter, bounded(effect), Infinity);
    }
  for (const [callee, rest] of work)
    for (const [parameter, path] of callers.get(callee) ?? []) add(parameter, bounded(path + rest));
  return paths;
}

/**
 * Four lists for prebuilt.h: statements, edges, paths and the variables that are not followed. Each target has an odd number, which no address is. Those of ANYONE and CALLBACKS come first. A doubtful path has the next one.
 * A negative word is the complement of an index of the names, which are links or top-level variables (behind a space).
 */
export function resolveStores(texts: string[], embeds: boolean) {
  const stores: Stores = texts.flatMap(text => JSON.parse(text));
  const [statements, edges, paths] = [[] as number[], [] as number[], [] as number[]];
  const [effects, numbers] = [new Map<string, string>(), new Map([[ANYONE, 1]]).set(CALLBACKS, 3)];
  const names = new Map<string, number>();
  const named = (name: string) => names.getOrInsert(name, ~names.size);
  for (const [owner, all] of stores)
    if (typeof owner === "string") effects.set(owner, effects.has(owner) ? effects.get(owner) + " " + all : all);
  const givenAway = effects.get(UNFOLLOWED)?.split(" ") ?? [];
  effects.delete(UNFOLLOWED);
  const ofParameters = pathsFromParameters(effects);
  const numberOf = (target: string) => numbers.getOrInsert(bounded(target), 2 * numbers.size + 1);
  const choices = new Map<string, { byFirstKey: Map<string, string[]>; word?: number }>();
  /** For paths without a root. */
  function condense(all: string[]) {
    if (all.length <= MAX_PATHS) return all;
    const key = "^" + choices.size;
    choices.set(key, { byFirstKey: Map.groupBy(all.filter(Boolean), path => path.split(".")[1]) });
    return all.includes("") ? ["", "." + key] : ["." + key];
  }
  for (const [parameter, all] of ofParameters)
    if (all.size > MAX_PATHS) ofParameters.set(parameter, new Set(condense([...all])));
  function targetsOf(effect: string) {
    const end = effect.indexOf(">");
    if (end >= 0) {
      const all = ofParameters.get(effect.slice(end));
      return all ? Array.from(all, rest => effect.slice(0, end) + rest + (rest && DOUBTFUL)) : [];
    }
    return isStore(effect) || effects.has(effect) ? [effect] : [];
  }
  const derived = new Map<string, number>();
  let allowance = 64 * MAX_DERIVED + effects.size;
  /** The other paths that may lead to the same object. */
  function derive(start: string, target: string) {
    if (!effects.has("=" + start)) return [];
    // What has let the value get there has let go of it already.
    if (target.endsWith(LOOSE) && !start.includes(".")) return [];
    const whole = start + (target.endsWith(DOUBTFUL) ? "" : target.endsWith(LOOSE) ? LOOSE : BELOW);
    if (target !== start && target !== whole && (derived.get(start)! > MAX_DERIVED || allowance < 0)) return [whole];
    const sources = effects.get("=" + start)!.split(" ");
    derived.set(start, (derived.get(start) ?? 0) + sources.length);
    allowance -= sources.length;
    return sources.map(source => source + target.slice(start.length));
  }
  const aliases = Map.groupBy(
    effects.keys().filter(owner => owner[0] === "=" && owner.includes(".")),
    owner => owner.slice(1, owner.indexOf(".")),
  );
  /** Those paths of a choice that others can be derived from. */
  function choose([root, key, ...rest]: string[]) {
    const choice = choices.get(key);
    const chosen = choice && aliases.get(root)?.flatMap(alias => choice.byFirstKey.get(alias.split(".")[1]) ?? []);
    return chosen?.map(path => [root + path, ...rest].join(".") + DOUBTFUL) ?? [];
  }
  const results = new Map<string, { ofReceiver: string[]; others: string[] }>();
  const resultsOf = (root: string) =>
    results.getOrInsertComputed(root, () => {
      const all = [...new Set(effects.get("=" + root)?.split(" "))];
      return { ofReceiver: condense(all.filter(path => path[0] === ".")), others: all.filter(path => path[0] !== ".") };
    });
  /** The same for a path through the result of a method, which is only known by its name. */
  function deriveFromResult(path: string[]) {
    const at = path.indexOf(")");
    if (at < 2 || "." + path.at(-1) === LOOSE) return [];
    const [receiver, root] = [path.slice(0, at - 1).join("."), ":" + path[at - 1]];
    const { ofReceiver, others } = resultsOf(root);
    const sources = ofReceiver.map(source => receiver + source).concat(others.length ? root : []);
    return sources.map(source => [source, ...path.slice(at + 1)].join(".") + DOUBTFUL);
  }
  /** The names of many methods have their own. Beyond it, all that is below their results is taken to change. */
  const allowancesOfResults = [0, 0].fill(64 * MAX_DERIVED + 4 * effects.size);
  /** These do not depend on the receiver, so all calls share them. */
  function deriveFromName(root: string, target: string) {
    const { others } = resultsOf(root);
    const isTooMuch = (allowancesOfResults[+(others.length > MAX_PATHS)] -= others.length) < 0;
    if (isTooMuch && target !== root + BELOW) return [root + BELOW];
    return others.map(source => source + target.slice(root.length));
  }
  const ofStatements: number[] = [];
  for (const [owner, all] of stores) {
    if (typeof owner === "string") continue;
    const before = ofStatements.length;
    for (const effect of all.split(" "))
      for (const target of targetsOf(effect.replace("?", "")))
        ofStatements.push(named(owner[0] + (effect.endsWith("?") ? "?" : "")), numberOf(target));
    if (ofStatements.length > before) statements.push(named(owner[0]), owner[1]);
  }
  const [before, needed] = [new Map<number, number[]>(), new Set<number>()];
  const keysOf = (target: string) => target.replace(DOUBTFUL, "").split(".");
  function wordOf(key: string): number {
    const choice = choices.get(key);
    if (choice) return (choice.word ??= addChoice([...choice.byFirstKey.values()].flat()));
    return key === "*" ? (embeds ? ANY_ROW : ANY_KEY) : /^\d/.test(key) ? +key : named("s" + key);
  }
  /** They pass for the keys of a path that starts nowhere, each behind its length. */
  function addChoice(all: string[]) {
    const words = all.map(keysOf).flatMap(([, ...keys]) => [keys.length, ...keys.map(wordOf)]);
    const start = paths.push(numberOf(ANYONE), NOWHERE, words.length);
    for (const word of words) paths.push(word);
    return 8 * start + CHOICE;
  }
  function addPath(number: number, target: string) {
    const [root, ...keys] = keysOf(target);
    const isDoubtful = target.endsWith(DOUBTFUL) || root.startsWith("@i");
    const link = root[0] === "@" ? root.slice(1).replaceAll(",", " ") : " " + root;
    (needed.add(number), paths.push(number + +isDoubtful, named(link), keys.length, ...keys.map(wordOf)));
  }
  function lead(from: number, targets: string[]) {
    for (const target of new Set(targets.map(bounded)))
      if (target.startsWith("@i")) addPath(from, target);
      else before.getOrInsertComputed(numberOf(target), () => []).push(from);
  }
  for (const [target, number] of numbers)
    if (target.endsWith("(")) lead(number, effects.get(target)?.split(" ").flatMap(targetsOf) ?? []);
    else if (target[0] === ":") lead(number, deriveFromName(keysOf(target)[0], target));
    else {
      const path = keysOf(target);
      lead(number, derive(path[0], target).concat(path[1] ? derive(path[0] + "." + path[1], target) : []));
      lead(number, deriveFromResult(path).concat(choose(path)));
      if (target[0] !== "{" && !path.includes(")")) addPath(number, target);
    }
  for (const to of needed) for (const from of before.get(to) ?? []) (needed.add(from), edges.push(from, to));
  for (let n = 0; n < ofStatements.length; n += 2)
    if (needed.has(ofStatements[n + 1])) edges.push(ofStatements[n], ofStatements[n + 1]);
  const unfollowed = [...aliases.values()]
    .flat()
    .filter(isOfNamespace)
    .flatMap(member => effects.get(member)!.split(" "))
    .concat(givenAway)
    .map(path => named(" " + keysOf(path)[0]));
  return { words: new Int32Array(statements.concat(0, edges, 0, paths, 0, unfollowed, 0)), names: [...names.keys()] };
}
export type ResolvedStores = ReturnType<typeof resolveStores>;

/** The guesses of a statement are at the address behind its own. What has no address gets one that nothing has. */
export function wordsOfStores(
  { words, names }: ResolvedStores,
  at: (link: string) => number,
  variableAt: (name: string) => number,
) {
  const addresses = names.map(name => {
    const isGuess = +name.endsWith("?");
    const address = name[0] === " " ? variableAt(name.slice(1)) : at(name.slice(0, name.length - isGuess));
    return address ? address + isGuess : name[0] === "s" ? 0 : NOWHERE;
  });
  return words.map(word => (word < 0 ? addresses[~word] : word));
}
