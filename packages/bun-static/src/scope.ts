// Resolves names, and decides for each captured variable whether closures can copy it or must share a cell.

export type Node = any;

export interface Var {
  id: number;
  name: string;
  kind: "var" | "let" | "const" | "function" | "param" | "self" | "this" | "arguments";
  fn: Fn;
  scope: Scope;
  refs: { node: Node; fn: Fn }[];
  reassigned: boolean;
  captured: boolean;
  /** See parts/settled.ts. */
  isSettled?: boolean;
  /** Source position from which the variable holds its value. */
  ready: number;
  /** Something may see the variable before `ready`. */
  early: boolean;
  /** A statement of postpone.ts sets it. */
  postponed?: boolean;
  /** Sloppy code assigns it without a declaration. Until then, reading it throws. */
  isUndeclared?: boolean;
  /** The function that initializes it, if one does. */
  value?: Node;
  initializer?: Node;
  /** Of a `var`: the parameter of its name, which is a variable apart. */
  startsAs?: Node;
  /** The cell that it shares with other variables of a large scope. */
  record?: Var;
  position?: number;
}

export interface Scope {
  parent: Scope | null;
  fn: Fn;
  node: Node;
  vars: Map<string, Var>;
  /** Function declarations, in the order in which they are created. */
  functions: Node[];
  records?: Var[];
}

export interface Fn {
  id: number;
  node: Node;
  name: string;
  parent: Fn | null;
  prelude: boolean;
  free: Set<Var>;
  /** Those of them that it only keeps. See `shareHeld`. */
  shared?: Var[];
  scope: Scope;
  self?: Var;
  isSloppy: boolean;
  /** See parts/declared.ts. */
  directives?: any[];
  /** The directives that it starts with, once `hasDirective` has asked. */
  prologue?: string[];
  /** Set on constructors. */
  classNode?: Node;
  /** A constructor that parts/records has made a plain function. */
  isDissolved?: boolean;
}

/** What a mention of a private name needs. The nodes are references, which only an open program resolves. */
export interface PrivateName {
  classNode: Node;
  isStatic: boolean;
  /** The definition, if it is a field. */
  field?: Node;
  functions: Partial<Record<"method" | "get" | "set", Node>>;
  /** What an object must have: the field, or the brand that comes with the functions. */
  slot: string;
  /** In a class that may be evaluated again: its own key for that slot if it is derived, and otherwise the value of its brand. */
  own?: Node;
}

/** The label of a statement that runs a CommonJS file ahead of its place in a bundle. */
export const AHEAD = "__ahead";

export const isFunction = (n: Node) =>
  n?.type === "ArrowFunctionExpression" || n?.type === "FunctionExpression" || n?.type === "FunctionDeclaration";
export const isAwait = (n: Node) => n.type === "AwaitExpression" || n.await || n.kind === "await using";
export const awaits = (n: Node): boolean => isAwait(n) || (!isFunction(n) && children(n).some(awaits));
export const awaitsIn = (n: Node): Node[] =>
  isFunction(n) ? [] : [...(isAwait(n) ? [n] : []), ...children(n).flatMap(awaitsIn)];
/** An async function that never awaits is none. */
export const isCoroutine = ({ node, parent }: Fn): boolean =>
  !!node.generator || (!!node.async && (!parent || (node.hasAwait ??= !!awaits(node.body))));
export const isClass = (n: Node) => n?.type === "ClassDeclaration" || n?.type === "ClassExpression";
export function says({ body }: Node, directive: string) {
  for (const s of body?.type === "BlockStatement" ? body.body : [])
    if (!s.directive || s.directive === directive) return !!s.directive;
  return false;
}
export const startsSloppyEntry = (s: Node) => s.expression?.value === "use sloppy";
export const needsCell = (v: Var) => v.captured && (v.reassigned || v.early) && !v.isSettled;
export const HIDDEN = "__slot_";
/** In front of a call in the system library, it makes the key of that symbol. See constants.ts. */
export const OF_SYMBOL = `/*${HIDDEN}*/`;
/** As a constant, it would be one of those keys. So a program's string of that kind never is one. */
export const isReserved = (x: unknown) => typeof x === "string" && (x.startsWith(HIDDEN) || x.startsWith(OF_SYMBOL));
/** The first name of the statement that lists such variables. */
export const UNDECLARED = "__undeclared";

export function children(n: Node): Node[] {
  // These are most of a tree.
  switch (n.type) {
    case "Identifier":
    case "Literal":
    case "ThisExpression":
      return [];
    case "MemberExpression":
      return [n.object, n.property];
    case "CallExpression":
      return [n.callee, ...n.arguments];
    case "AssignmentExpression":
    case "BinaryExpression":
    case "LogicalExpression":
      return [n.left, n.right];
    case "ExpressionStatement":
      return [n.expression];
    case "VariableDeclaration":
      return n.declarations.slice();
    case "VariableDeclarator":
      return n.init ? [n.id, n.init] : [n.id];
    case "BlockStatement":
      return n.body.slice();
    case "IfStatement":
    case "ConditionalExpression":
      return n.alternate ? [n.test, n.consequent, n.alternate] : [n.test, n.consequent];
    case "ReturnStatement":
    case "UnaryExpression":
    case "UpdateExpression":
      return n.argument ? [n.argument] : [];
    case "ObjectExpression":
      return n.properties.slice();
    case "Property":
      return [n.key, n.value];
  }
  const out: Node[] = [];
  for (const key in n) {
    const child = n[key];
    if (typeof child !== "object" || key === "parent") continue;
    if (Array.isArray(child)) for (const c of child) c?.type && out.push(c);
    else if (child?.type) out.push(child);
  }
  return out;
}

export function boundNames(p: Node): Node[] {
  switch (p?.type) {
    case "Identifier":
      return [p];
    case "ObjectPattern":
      return p.properties.flatMap((q: Node) => boundNames(q.value ?? q));
    case "ArrayPattern":
      return p.elements.flatMap(boundNames);
    case "AssignmentPattern":
      return boundNames(p.left);
    case "RestElement":
      return boundNames(p.argument);
  }
  return [];
}

/** What functions were called before the bundler renamed their variables. */
export let originalNames = new Map<string, string>();
/** A number for a position, by which a saved profile still knows a hidden key after edits elsewhere. See parts/chunks.ts. */
export let lasting = (position: number) => position;
export const useLasting = (given: typeof lasting) => void (lasting = given);
export const useNames = (names: Map<string, string>) => void (originalNames = names);

/** What is in front of the key in the name of an accessor or a private member. */
export const prefixOfName = (n: Node, p = n.parent) =>
  p?.value !== n || n.id ? "" : (/^[gs]et$/.test(p.kind) ? `${p.kind} ` : "") + (p.key?.slot ? "#" : "");
/** What the key of a method of an object literal most likely is, if that is the symbol of a protocol. */
export function symbolOfMethod({ method, computed, key }: Node): symbol | undefined {
  const name = method && computed && key.object?.name === "Symbol" && key.property.name;
  return /^(iterator|asyncIterator|dispose|asyncDispose)$/.test(name) ? Symbol[name as "iterator"] : undefined;
}
function inferredName(n: Node, prelude: boolean): string {
  const p = n.parent;
  const target =
    n.id ??
    (p?.init === n ? p.id : /^Assignment/.test(p?.type) && /^(&&|\|\||\?\?)?=$/.test(p.operator ?? "=") && p.left);
  if (target) return (!prelude && originalNames.get(target.name)) || (target.name ?? "");
  if (p?.kind === "init" && !p.method && (p.key.name ?? p.key.value) === "__proto__") return "";
  return p?.key && !p.computed ? String(p.key.name ?? p.key.value) : "";
}

export const isInField = (n: Node, ctor: Fn): boolean =>
  !!n && n !== ctor.node && (n.type === "PropertyDefinition" || isInField(n.parent, ctor));

export const contains = (n: Node, test: (n: Node) => boolean): boolean =>
  test(n) || children(n).some(c => contains(c, test));
/** The program may have a function of its own by such a name. */
const makesModule = (call?: Node) =>
  /^__(commonJS|esm)$/.test(call?.callee?.name) && /^(require|init)_/.test(call.parent.id?.name);
function isRepeated(n: Node) {
  for (let p = n.parent; p; p = p.parent) {
    const runsOnce = !p.id && (p.parent?.callee === p || makesModule(p.parent));
    if (isFunction(p) ? !runsOnce : /^(For|While|DoWhile|PropertyDefinition)/.test(p.type)) return true;
  }
  return false;
}
/** Only then can anything tell a parameter from a variable that the body declares under its name. */
const isKeptByDefault = ({ params }: Node, name: string) =>
  params?.some((p: Node) => contains(p, n => (isFunction(n) || isClass(n)) && contains(n, id => id.name === name)));
/** Whether a default may see this name of a pattern before it has its value. */
function isBeforeBinding(use: Node, id: Node) {
  for (let n = id; /Pattern$|^(Property|RestElement)$/.test(n.parent.type); n = n.parent)
    if (n.parent.left === n && n.end <= use.start && use.end <= n.parent.end) return true;
  return false;
}
/** The position that no path through `n` gets past unless `super()` has returned, if there is one. */
export function afterSuper(n: Node): number | undefined {
  switch (n?.type) {
    case "CallExpression":
      return n.callee.type === "Super" ? n.end : undefined;
    case "ExpressionStatement":
      return afterSuper(n.expression);
    case "BlockStatement":
    case "SequenceExpression":
      for (const part of n.body ?? n.expressions) {
        const at = afterSuper(part);
        if (at !== undefined) return at;
      }
      return;
    case "IfStatement":
    case "ConditionalExpression":
      return afterSuper(n.test) ?? (afterSuper(n.consequent) && afterSuper(n.alternate));
  }
}
export const privateMembers = (n: Node, isStatic?: boolean): Node[] =>
  n.body.body.filter((m: Node) => m.key?.type === "PrivateIdentifier" && m.static === (isStatic ?? m.static));
export const PRIVATE = HIDDEN + "private";
const privateSlot = (n: Node, name: string) => `${PRIVATE}${lasting(n.body.start)}_${name}`;
export const brandOf = (n: Node, isStatic: boolean) => privateSlot(n, isStatic ? " class" : " instance");
/** The first private field does for a brand if no code can see the object before it has that. */
function slotOfMethods(n: Node, isStatic: boolean) {
  const shows = (e: Node) =>
    e.type === "ThisExpression" || e.type === "Super" || (!!n.superClass && e.type === "CallExpression");
  for (const m of isStatic ? [] : n.body.body) {
    if (m.type !== "PropertyDefinition" || m.static) continue;
    if (m.value && contains(m.value, shows)) break;
    if (m.key.type === "PrivateIdentifier") return privateSlot(n, m.key.name);
  }
  return brandOf(n, isStatic);
}
/** That of a literal. Some minifiers write each string as a template. */
export const valueIn = (n: Node) => (n.quasis?.length === 1 ? n.quasis[0].value.cooked : n.value);
/** Bun evaluates such a class at the start of its file. */
export function isHoistedClass(s: Node) {
  const isLiteral = (n: Node): boolean =>
    n?.type === "Literal" ||
    (n?.operator === "-" && n.argument?.type === "Literal") ||
    (n?.name === "undefined" && !n.v) ||
    (n?.type === "TemplateLiteral" && !n.expressions.length);
  return (
    s.type === "ClassDeclaration" &&
    !s.superClass &&
    s.body.body.every(
      (m: Node) => m.key && !m.computed && (!m.static || !m.value || isFunction(m.value) || isLiteral(m.value)),
    )
  );
}

/** Of a mention of `arguments`. */
function mayChangeElements(n: Node) {
  const p = n.parent;
  if (p.object === n)
    return (
      /^(Update|\w+Pattern|Property|Rest)/.test(p.parent.type) ||
      (p.parent.left === p && !/Binary|Logical/.test(p.parent.type))
    );
  const [how, f] = [p.callee?.property?.name, p.callee?.object];
  if ((how === "apply" && p.arguments[1] === n) || how === "from") return false;
  if (how === "call" || how === "apply")
    return !/(slice|concat|join|map|filter|forEach|indexOf|reduce)\d*$/i.test((f.property ?? f).name);
  return !/^(Spread|ForOf)/.test(p.type);
}

export const functions: Fn[] = [];
/** Lets go of the trees of all other programs. The numbers stay as they are. */
export function keepFunctionsOf(...programs: Fn[]) {
  functions.forEach((fn, id) => {
    while (fn.parent) fn = fn.parent;
    if (!programs.includes(fn)) delete functions[id];
  });
}
let nextVar = 0;
/** With more captured variables than this in a scope, closures point at records of them instead of having copies. */
const MAX_COPIED = 24;
/** Up to this many stay out of those. See `holdersOfClosures`. */
const MAX_HOLDERS = 160;
const [RECORD_SIZE, PART_RECORD_SIZE] = [200, 1000];

/**
 * In an `open` program, `new.target` and what a class or `super` needs are variables too. Their names begin with "%".
 * If `program` is only a part, `topLevel` has the names that the whole declares.
 */
export function resolve(program: Node, prelude: boolean, open = false, topLevel?: { has(name: string): boolean }): Fn {
  const scopes: Scope[] = [];
  const uses: { node: Node; name: string; scope: Scope }[] = [];
  const written: Node[] = [];
  const withDefaults: Node[] = [];
  const declaredClasses: Node[] = [];
  let classDepth = 0;
  const sloppyFrom: number = program.sloppyFrom ?? program.body.find(startsSloppyEntry)?.start ?? Infinity;
  const redeclarations: { node: Node; scope: Scope }[] = [];
  /** Where an arrow function calls `super()`, and so initializes the fields. */
  const lateSuperCalls: { ctor: Fn; scope: Scope }[] = [];

  function newScope(parent: Scope | null, node: Node, fn = parent!.fn): Scope {
    const scope = { parent, fn, node, vars: new Map(), functions: [] };
    scopes.push(scope);
    return scope;
  }
  function newVar(scope: Scope, name: string, kind: Var["kind"], ready: number): Var {
    return {
      id: nextVar++,
      name,
      kind,
      fn: scope.fn,
      scope,
      refs: [],
      ready,
      reassigned: false,
      captured: false,
      early: false,
    };
  }
  function declare(scope: Scope, name: string, kind: Var["kind"], ready: number): Var {
    let v = scope.vars.get(name);
    if (v?.kind === "param" && isKeptByDefault(scope.node, name)) {
      const startsAs = kind === "var" && Object.assign(imply(scope.node.body, name, scope), { v });
      scope.vars.set(`%parameter ${name}`, v).set(name, (v = newVar(scope, name, kind, ready)));
      if (startsAs) Object.assign(v, { startsAs, reassigned: true, early: true });
    } else if (v) v.reassigned = v.early = true;
    else scope.vars.set(name, (v = newVar(scope, name, kind, ready)));
    return v;
  }
  function newFn(node: Node, outer: Scope | null): Fn {
    const fn = {
      id: functions.length,
      node,
      name: inferredName(node, prelude),
      parent: outer?.fn ?? null,
      prelude,
      prologue: undefined,
    } as Fn;
    functions.push(fn);
    fn.free = new Set();
    const inherits = outer?.fn.parent ? outer.fn.isSloppy : node.end > sloppyFrom;
    fn.isSloppy = says(node, "use sloppy") || (inherits && !classDepth && !says(node, "use strict"));
    const implicit = newScope(outer, node, fn);
    if (node.type !== "ArrowFunctionExpression") {
      declare(implicit, "this", "this", -1);
      declare(implicit, "arguments", "arguments", -1);
      if (open) declare(implicit, "%target", "const", -1);
    }
    if (node.type === "FunctionExpression" && node.id) fn.self = declare(implicit, node.id.name, "self", -1);
    fn.scope = newScope(implicit, node);
    return (node.fn = fn);
  }
  function bind(pattern: Node, scope: Scope, kind: Var["kind"], ready?: number): Var[] {
    if (kind === "param" && pattern?.type !== "Identifier") withDefaults.push(...boundNames(pattern));
    return boundNames(pattern).map(id => (id.v = declare(scope, id.name, kind, ready ?? id.end)));
  }

  /** A reference that the source does not spell. */
  function imply(at: Node, name: string, scope: Scope): Node {
    const node = { start: at.start, end: at.end, parent: at };
    return (uses.push({ node, name, scope }), node);
  }
  function visitSuper(n: Node, scope: Scope) {
    let fn = scope.fn;
    while (fn.node.type === "ArrowFunctionExpression") fn = fn.parent!;
    if (n.parent.callee !== n) {
      const isStatic = fn.node.type === "StaticBlock" || fn.node.static || fn.node.parent?.static;
      return (n.home = imply(n, isStatic ? "%class" : "%home", scope));
    }
    n.target = imply(n, "%target", scope);
    const self = fn.scope.parent!.vars.get("this")!;
    self.ready = Math.max(self.ready, n.parent.end);
    if (fn === scope.fn) return;
    lateSuperCalls.push({ ctor: fn, scope });
    n.home = imply(n, "%class", scope);
    self.early = fn.scope.parent!.parent!.vars.get("%class")!.early = true;
  }

  function visitPrivate(n: Node, scope: Scope) {
    let body = n.parent;
    const declares = (m: Node) => m.key?.type === n.type && m.key.name === n.name;
    while (body.type !== "ClassBody" || !body.body.some(declares)) body = body.parent;
    const [classNode, members]: [Node, Node[]] = [body.parent, body.body.filter(declares)];
    const [field, isStatic] = [members.find(m => !m.kind), members[0].static];
    n.slot = privateSlot(classNode, n.name);
    const slot = field ? n.slot : slotOfMethods(classNode, isStatic);
    const found: PrivateName = (n.private = { classNode, isStatic, field, slot, functions: {} });
    const refer = (name: string, value?: Node) => {
      if (!open) return {};
      const home: Scope = classNode.privateNames;
      if (!home.vars.has(name)) declare(home, name, value ? "function" : "const", value ? body.end : -1).value = value;
      return value && n.parent.key === n ? { v: home.vars.get(name) } : imply(n, name, scope);
    };
    for (const { kind, value } of field ? [] : members)
      found.functions[kind as "method"] = refer(`%${kind} ${n.slot}`, value);
    if (classNode.isRepeated) found.own = refer(`%${classNode.superClass ? slot : body.start}`);
  }
  function visitClass(n: Node, scope: Scope) {
    if (n.type === "ClassDeclaration") (bind(n.id, scope, "let", n.end), declaredClasses.push(n));
    if (n.type === "ClassDeclaration" && n.parent.type === "SwitchCase") n.id.v.early = true;
    if (n.id) n.innerName = declare((scope = n.nameScope = newScope(scope, n)), n.id.name, "const", n.end);
    if (n.type !== "ClassDeclaration" && n.id) n.id.v = n.innerName;
    if (n.superClass) visit(n.superClass, scope);
    const members = n.body.body;
    n.isRepeated = isRepeated(n);
    if (open && privateMembers(n).length) scope = n.privateNames = newScope(scope, n);
    const outer = scope;
    if (open) {
      scope = n.implied = newScope(scope, n);
      for (const name of ["%home", "%class"]) declare(scope, name, "const", -1);
    }
    let ctor = members.find((m: Node) => m.kind === "constructor")?.value;
    if (!ctor) {
      const at = { start: n.start, end: n.end };
      const args = [
        { type: "SpreadElement", isImplicit: true, argument: { type: "Identifier", name: "arguments", ...at }, ...at },
      ];
      const expression = { type: "CallExpression", callee: { type: "Super", ...at }, arguments: args, ...at };
      const body = n.superClass ? [{ type: "ExpressionStatement", expression, ...at }] : [];
      ctor = { type: "FunctionExpression", params: [], body: { type: "BlockStatement", body, ...at }, ...at };
      link(ctor);
      if (open) ctor.parent = n.body;
    }
    visit(ctor, scope);
    n.ctor = Object.assign(ctor.fn, { classNode: n, name: inferredName(n, prelude) });
    const receiver = ctor.fn.scope.parent.vars.get("this");
    if (open && n.superClass && !prelude) receiver.ready = Math.max(receiver.ready, afterSuper(ctor.body) ?? ctor.end);
    for (const m of members) {
      if (m.kind === "constructor") continue;
      if (m.computed || m.key?.type === "PrivateIdentifier")
        visit(m.key, m.computed || m.static ? outer : ctor.fn.scope.parent);
      if (open && m.computed && m.type === "PropertyDefinition" && !m.static)
        m.savedKey = imply(m, declare(scope, `%key${m.start}`, "const", -1).name, ctor.fn.scope.parent);
      if (m.type === "MethodDefinition") visit(m.value, scope);
      else if (m.type === "StaticBlock") visitAll(m.body, (m.scope = newFn(m, scope).scope));
      else if (m.value) visit(m.value, m.static ? newFn(m, scope).scope : ctor.fn.scope.parent);
    }
  }

  function visitAll(nodes: Node[], scope: Scope) {
    for (const c of nodes) visit(c, scope);
  }
  function visit(n: Node, scope: Scope): unknown {
    if (isClass(n)) return (classDepth++, visitClass(n, scope), classDepth--);
    if (isFunction(n)) {
      // A default export may have no name.
      if (n.type === "FunctionDeclaration" && n.id) {
        bind(n.id, scope, "function", -1)[0].value = n;
        scope.functions.push(n);
      }
      const inner = newFn(n, scope).scope;
      for (const p of n.params) bind(p, inner, "param");
      visitAll(n.params, inner);
      if (n.body.type !== "BlockStatement") return visit(n.body, inner);
      return visitAll(n.body.body, (n.body.scope = inner));
    }
    switch (n.type) {
      case "Identifier":
        return n.v || (n.isUse = uses.push({ node: n, name: n.name, scope }));
      case "MetaProperty":
        for (let p = n; p && !/^Function/.test(p.type); p = p.parent)
          if (n.meta.name === "new" && p.parent?.type === "PropertyDefinition" && p.parent.value === p)
            return (n.isUndefined = true);
        return open && n.meta.name === "new" && uses.push({ node: n, name: "%target", scope });
      case "Super":
        if (open) visitSuper(n, scope);

      case "ThisExpression":
        return uses.push({ node: n, name: "this", scope });
      case "PrivateIdentifier":
        return visitPrivate(n, scope);
      case "VariableDeclaration":
        for (const d of n.declarations) {
          const loop = n.parent.left === n ? n.parent : null;
          const ready = loop ? loop.right.end : d.end;
          const kind = n.kind.endsWith("using") ? "const" : n.kind;
          for (const v of bind(d.id, kind === "var" ? scope.fn.scope : scope, kind, ready)) {
            for (const node of v.kind === "param" ? boundNames(d.id) : [])
              if (node.v === v) redeclarations.push({ node, scope });
            if (isFunction(d.init) && d.id.v === v) v.value = d.init;
            if (d.id.v === v) v.initializer ??= d.init;
            if (n.kind === "var" && (!d.init || n.parent.scope !== scope.fn.scope)) v.reassigned = v.early = true;
            if (n.parent.type === "SwitchCase") v.early = true;
            if (n.declarations[0].id.name === UNDECLARED) v.isUndeclared = v.captured = true;
          }
          // What it stores goes to the parameter of a `catch` that has its name.
          for (let s = scope; n.kind === "var" && s !== scope.fn.scope; s = s.parent!)
            for (const id of s.node.param ? boundNames(d.id) : [])
              if (id.name === s.node.param.name && id.v) ((id.v = undefined), written.push(id));
        }
        break;
      case "SwitchStatement":
        visit(n.discriminant, scope);
        return visitAll(n.cases, (n.scope = newScope(scope, n)));
      case "CatchClause":
        bind(n.param, (scope = n.scope = newScope(scope, n)), "param");
        break;
      case "ForInStatement":
      case "ForOfStatement":
        written.push(...boundNames(n.left));
      case "BlockStatement":
      case "ForStatement":
        scope = n.scope = newScope(scope, n);
        break;
      case "AssignmentExpression":
      case "UpdateExpression":
        written.push(...boundNames(n.left ?? n.argument));
        break;
      case "MemberExpression":
        if (n.object.name === "arguments" && n.property.name === "callee" && !n.computed && scope.fn.isSloppy)
          n.isCallee = scope.fn.scope.parent!.vars.has("arguments") && !scope.fn.node.params?.some((p: Node) => !p.v);
        if (!n.computed && n.property.type === "Identifier") return visit(n.object, scope);
        break;
      case "Property":
        if (open && (n.method || n.kind !== "init")) {
          if (!n.parent.implied) declare((n.parent.implied = newScope(scope, n.parent)), "%home", "const", -1);
          if (n.computed) visit(n.key, scope);
          return visit(n.value, n.parent.implied);
        }
        if (!n.computed) return visit(n.value, scope);
        break;
      case "LabeledStatement":
        return visit(n.body, scope);
      case "BreakStatement":
      case "ContinueStatement":
        return;
    }
    visitAll(children(n), scope);
  }

  function link(n: Node) {
    for (const c of children(n)) {
      c.parent = n;
      link(c);
    }
  }
  link(program);
  const main = newFn(program, null);
  visitAll(program.body, (program.scope = main.scope));

  if (topLevel) {
    for (const { name } of uses) if (topLevel.has(name)) declare(main.scope, name, "var", -1);
    for (const v of main.scope.vars.values()) v.reassigned = true;
  }
  for (const { node, name, scope } of uses) {
    for (let s: Scope | null = scope; s && !node.v; s = s.parent) {
      const v = s.vars.get(name);
      const isDefault = s === s.fn.scope && isFunction(s.node) && node.start < s.node.body.start;
      node.v = !isDefault || v?.kind === "param" ? v : v && s.vars.get(`%parameter ${name}`);
    }
  }
  for (const id of written) id.written = (id.v ?? {}).reassigned = true;
  // In a sloppy function, a parameter and its element of `arguments` are one variable.
  const mapped = new Map<Fn, boolean>();
  for (const { node } of uses) {
    const fn: Fn = node.v?.kind === "arguments" && !node.v.reassigned && node.v.fn;
    if (!fn?.isSloppy || !fn.node.params?.every((p: Node) => p.v)) continue;
    if (node.parent.object !== node || node.parent.computed) mapped.set(fn, mapped.get(fn) || mayChangeElements(node));
  }
  // Deleting the element parts the two for good.
  const refer = (at: Node, v: Var, scope: Scope) => Object.assign(imply(at, v.name, scope), { v });
  for (const { node, scope } of mapped.size ? [...uses] : []) {
    const [fn, p]: [Fn, Node] = [node.v?.fn, node.parent];
    if (
      node.v?.kind !== "arguments" ||
      !mapped.has(fn) ||
      p.object !== node ||
      !p.computed ||
      p.parent.operator !== "delete"
    )
      continue;
    p.parent.unmaps = fn.node.params.map(({ v }: Node, index: number) => {
      const loose = declare(fn.scope.parent!, `%loose${index}`, "var", -1);
      Object.assign(loose, { reassigned: (v.reassigned = true), early: false });
      return { parameter: refer(node, v, scope), loose: refer(node, loose, scope) };
    });
  }
  for (const { node, scope } of mapped.size ? [...uses, ...redeclarations] : []) {
    const fn: Fn = node.v?.fn;
    const index = mapped.has(fn) ? fn.node.params.findLastIndex((p: Node) => p.v === node.v) : -1;
    if (index < 0 || (node.isUse && !node.written && !mapped.get(fn))) continue;
    // In JavaScriptCore, the element keeps what was passed.
    if (fn.scope.functions.some(f => f.id.v === node.v)) continue;
    const implicit = fn.scope.parent!;
    if (!implicit.vars.has("%count")) declare(implicit, "%count", "const", -1);
    const [list, count] = ["arguments", "%count"].map(name =>
      Object.assign(imply(node, name, scope), { v: implicit.vars.get(name), isMapping: true }),
    );
    const loose = implicit.vars.get(`%loose${index}`);
    node.mapping = { index, list, count, isRead: mapped.get(fn), loose: loose && refer(node, loose, scope) };
  }
  // The name that a class has inside is only another variable if one of the two is assigned.
  const outerNames = new Map<Var, Var>();
  for (const n of declaredClasses) {
    if (!n.id || n.id.v.reassigned || n.innerName.reassigned) continue;
    outerNames.set(n.innerName, n.id.v);
    n.nameScope.vars.clear();
    n.innerName = n.id.v;
  }
  for (const { node } of outerNames.size ? uses : []) node.v = outerNames.get(node.v) ?? node.v;
  for (const { ctor, scope } of lateSuperCalls) {
    const isWithin = (fn: Fn | null, outer: Fn): boolean => !!fn && (fn === outer || isWithin(fn.parent, outer));
    const isOfFields = ({ start }: Node) => start < ctor.node.start || start >= ctor.node.end;
    for (const { node, name, scope: from } of uses.slice())
      if (node.v && isWithin(from.fn, ctor) && isOfFields(node) && !isWithin(node.v.fn, ctor))
        uses.push({ node, name, scope });
  }
  for (const { node, scope } of uses) {
    let v: Var | undefined = node.v;
    if (!v) continue;
    // A function that names itself would otherwise own a cell that owns the function.
    const own = v.value;
    if (own && !v.reassigned && node.start >= own.start && node.end <= own.end)
      v = node.v = (own.fn.self ??= newVar(own.fn.scope, v.name, "self", -1)) as Var;
    v.refs.push({ node, fn: scope.fn });
    // Another case may have skipped the declaration, which only a cell can tell.
    if (v.kind !== "function" && v.scope.node.cases?.some((c: Node) => v!.ready <= c.start && c.start <= node.start))
      v.captured = true;
    for (let f = scope.fn; f !== v.fn; f = f.parent!) {
      f.free.add(v);
      v.captured = true;
    }
  }

  for (const id of withDefaults) id.v.early ||= id.v.refs.some(({ node }: Node) => isBeforeBinding(node, id));
  scopes.forEach(sinkFunctions);
  for (const scope of scopes) {
    for (const v of scope.vars.values()) {
      for (let { node, fn } of v.refs) {
        if (v.kind === "this" && (v.ready < 0 || fn === v.fn || isInField(node, v.fn))) continue;
        for (; fn !== v.fn; fn = fn.parent!) node = fn.node;
        if (node.createdAt === undefined ? node.start < v.ready : node.createdAt <= v.ready) v.early = true;
      }
    }
  }
  for (const scope of open && !prelude ? scopes : []) {
    // The frame of a coroutine has no room for so many.
    const suspends = scope.fn.node.async || scope.fn.node.generator || (scope === main.scope && !topLevel);
    if (suspends && scope.vars.size > 2 * RECORD_SIZE && (scope.fn.parent || awaits(program)))
      for (const v of scope.vars.values()) v.captured = true;
    let captured = [...scope.vars.values()].filter(v => v.captured && v.name[0] !== "%");
    if (captured.length <= MAX_COPIED || scope === main.scope || /^(For|Catch)/.test(scope.node.type)) continue;
    const holders = topLevel && holdersOfClosures(scope);
    const plain = holders ? captured.filter(v => !holders.has(v)) : captured;
    if (captured.length - plain.length <= MAX_HOLDERS) captured = plain;
    const records: Var[] = (scope.records = []);
    const size = topLevel ? PART_RECORD_SIZE : RECORD_SIZE;
    captured.forEach((v, n) => {
      v.record = records[Math.floor(n / size)] ??= newVar(scope, "%record", "const", -1);
      v.position = n % size;
    });
  }
  return main;
}

/** The variables that seem to get a closure of their own scope. In a record they would make a cycle, which only the collector frees. */
function holdersOfClosures(scope: Scope) {
  const holders = new Set<Var>();
  const targets = (n: Node): Var[] =>
    n.type === "Identifier" ? [n.v] : n.object ? targets(n.object) : children(n).flatMap(targets);
  function follow(n: Node) {
    if (n.type === "FunctionDeclaration" || n.type === "ClassDeclaration") return void holders.add(n.id?.v);
    const p = n.parent;
    const target = p?.init === n ? p.id : p?.type === "AssignmentExpression" && p.right === n && p.left;
    if (target) for (const v of targets(target)) holders.add(v);
    else if (!p || isFunction(p) || /Statement|Unary|Binary|Template/.test(p.type) || p.test === n) return;
    else if (p.callee ? p.callee !== n && !ONLY_CALLS.test(p.callee.property?.name) : p.object !== n) follow(p);
  }
  const closures = new Set<Fn>();
  for (const v of scope.vars.values()) for (let { fn } of v.refs) for (; fn !== v.fn; fn = fn.parent!) closures.add(fn);
  for (const fn of closures) follow(fn.node);
  for (const v of holders)
    if (v && (v.fn === scope.fn || closures.has(v.fn))) for (const { node } of v.refs) follow(node);
  return holders;
}
const ONLY_CALLS = /^(some|every|find\w*|map|flatMap|filter|reduce|sort|replace)$/;

/** Creates each hoisted function as late as possible, so that it can copy what it captures. */
function sinkFunctions(scope: Scope) {
  // Of several with one name, the last counts.
  const last = new Map(scope.functions.map(f => [f.id.v, f]));
  const declared = scope.functions.filter(f => last.get(f.id.v) === f);
  if (!declared.length) return;
  const statements: Node[] = scope.node.cases ? [] : (scope.node.body.body ?? scope.node.body);
  const needs = new Map<Node, Node[]>();
  for (const f of declared) {
    for (let { node } of f.id.v.refs) {
      while (node && node.parent !== f.parent) node = node.parent;
      needs.get(node)?.push(f) ?? needs.set(node, [f]);
    }
  }
  scope.functions = [];
  const seen = new Set<Node>();
  function place(f: Node, before: number) {
    if (seen.has(f)) return;
    seen.add(f);
    for (const g of needs.get(f) ?? []) place(g, before);
    f.createdAt = f.id.v.ready = before - 0.5 + scope.functions.push(f) / (4 * declared.length);
  }
  for (const f of declared) if (f.id.v.reassigned || scope.node.cases) place(f, (statements[0] ?? scope.node).start);
  for (const s of statements) if (!isFunction(s)) for (const f of needs.get(s) ?? []) place(f, s.start);
  for (const f of declared) place(f, scope.node.end + 1);
}

/** A call by which the loader uses a function of the prelude. It does without that where the engine runs it. */
export function loaderCall({ type, expression: call }: Node): Node | undefined {
  const holder = type === "ChainExpression" && call.callee?.object;
  if (
    holder?.name === "__later" &&
    !holder.v &&
    /^(leadsOf|nextLead|swapContext|markNamespace)$/.test(call.callee.property.name)
  )
    return call;
}
/** The assignment in a call that `withNamespaces` has made of an import. */
export const syncedImport = ({ callee, arguments: args }: Node) =>
  callee?.object?.name === "__later" &&
  !callee.object.v &&
  callee.property.name === "andOnSync" &&
  args[0].body.body[0].expression;
