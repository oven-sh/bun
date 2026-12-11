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
  /** Source position from which the variable holds its value. */
  ready: number;
  /** Something may see the variable before `ready`. */
  early: boolean;
  /** A statement of postpone.ts sets it. */
  postponed?: boolean;
  /** The function that initializes it, if one does. */
  value?: Node;
}

export interface Scope {
  parent: Scope | null;
  fn: Fn;
  node: Node;
  vars: Map<string, Var>;
  /** Function declarations, in the order in which they are created. */
  functions: Node[];
}

export interface Fn {
  id: number;
  node: Node;
  name: string;
  parent: Fn | null;
  prelude: boolean;
  free: Set<Var>;
  scope: Scope;
  self?: Var;
  /** Set on constructors. */
  classNode?: Node;
}

export const isFunction = (n: Node) => /^(Arrow)?Function(Expression|Declaration)$/.test(n?.type);
export const isClass = (n: Node) => n?.type === "ClassDeclaration" || n?.type === "ClassExpression";
export const needsCell = (v: Var) => v.captured && (v.reassigned || v.early);
export const HIDDEN = "__slot_";

export function children(n: Node): Node[] {
  const out: Node[] = [];
  for (const key in n) {
    if (key === "parent") continue;
    const child = n[key];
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

function inferredName(n: Node): string {
  if (n.id) return n.id.name;
  const p = n.parent;
  return p?.id?.name ?? p?.left?.name ?? (p?.key && !p.computed ? String(p.key.name ?? p.key.value) : "");
}

export const functions: Fn[] = [];
let nextVar = 0;

export function resolve(program: Node, prelude: boolean): Fn {
  const scopes: Scope[] = [];
  const uses: { node: Node; name: string; scope: Scope }[] = [];
  const written: Node[] = [];

  function newScope(parent: Scope | null, node: Node, fn = parent!.fn): Scope {
    const scope = { parent, fn, node, vars: new Map(), functions: [] };
    scopes.push(scope);
    return scope;
  }
  function newVar(scope: Scope, name: string, kind: Var["kind"], ready: number): Var {
    const flags = { reassigned: false, captured: false, early: false };
    return { id: nextVar++, name, kind, fn: scope.fn, scope, refs: [], ready, ...flags };
  }
  function declare(scope: Scope, name: string, kind: Var["kind"], ready: number): Var {
    let v = scope.vars.get(name);
    if (v) v.reassigned = v.early = true;
    else scope.vars.set(name, (v = newVar(scope, name, kind, ready)));
    return v;
  }
  function newFn(node: Node, outer: Scope | null): Fn {
    const fn = { id: functions.length, node, name: inferredName(node), parent: outer?.fn ?? null, prelude } as Fn;
    functions.push(fn);
    fn.free = new Set();
    const implicit = newScope(outer, node, fn);
    if (node.type !== "ArrowFunctionExpression") {
      declare(implicit, "this", "this", -1);
      declare(implicit, "arguments", "arguments", -1);
    }
    if (node.type === "FunctionExpression" && node.id) fn.self = declare(implicit, node.id.name, "self", -1);
    fn.scope = newScope(implicit, node);
    return (node.fn = fn);
  }
  function bind(pattern: Node, scope: Scope, kind: Var["kind"], ready?: number): Var[] {
    return boundNames(pattern).map(id => (id.v = declare(scope, id.name, kind, ready ?? id.end)));
  }

  function visitClass(n: Node, scope: Scope) {
    if (n.type === "ClassDeclaration") bind(n.id, scope, "let", n.end);
    else if (n.id) bind(n.id, (scope = newScope(scope, n)), "const", n.end);
    if (n.superClass) visit(n.superClass, scope);
    const members = n.body.body;
    let ctor = members.find((m: Node) => m.kind === "constructor")?.value;
    if (!ctor) {
      const at = { start: n.start, end: n.end, loc: n.loc };
      const args = [{ type: "SpreadElement", argument: { type: "Identifier", name: "arguments", ...at }, ...at }];
      const expression = { type: "CallExpression", callee: { type: "Super", ...at }, arguments: args, ...at };
      const body = n.superClass ? [{ type: "ExpressionStatement", expression, ...at }] : [];
      ctor = { type: "FunctionExpression", params: [], body: { type: "BlockStatement", body, ...at }, ...at };
      link(ctor);
    }
    visit(ctor, scope);
    n.ctor = Object.assign(ctor.fn, { classNode: n, name: inferredName(n) });
    for (const m of members) {
      if (m.kind === "constructor") continue;
      if (m.computed || m.key?.type === "PrivateIdentifier") visit(m.key, scope);
      if (m.type === "MethodDefinition") visit(m.value, scope);
      else if (m.type === "StaticBlock") visitAll(m.body, (m.scope = newFn(m, scope).scope));
      else if (m.value) visit(m.value, m.static ? newFn(m, scope).scope : ctor.fn.scope.parent);
    }
  }

  const visitAll = (nodes: Node[], scope: Scope) => nodes.forEach(c => visit(c, scope));
  function visit(n: Node, scope: Scope): unknown {
    if (isClass(n)) return visitClass(n, scope);
    if (isFunction(n)) {
      if (n.type === "FunctionDeclaration") {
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
        return n.v || uses.push({ node: n, name: n.name, scope });
      case "ThisExpression":
      case "Super":
        return uses.push({ node: n, name: "this", scope });
      case "PrivateIdentifier": {
        let owner = n.parent;
        const declares = (m: Node) => m.key?.type === n.type && m.key.name === n.name;
        while (owner.type !== "ClassBody" || !owner.body.some(declares)) owner = owner.parent;
        n.isMethod = owner.body.find(declares).type === "MethodDefinition";
        return (n.slot = `${HIDDEN}${owner.start}_${n.name}`);
      }
      case "VariableDeclaration":
        for (const d of n.declarations) {
          const loop = n.parent.left === n ? n.parent : null;
          const ready = loop ? loop.right.end : d.end;
          for (const v of bind(d.id, n.kind === "var" ? scope.fn.scope : scope, n.kind, ready)) {
            if (isFunction(d.init) && d.id.v === v) v.value = d.init;
            if (n.kind === "var" && (!d.init || n.parent.scope !== scope.fn.scope)) v.reassigned = v.early = true;
            if (n.parent.type === "SwitchCase") v.early = true;
          }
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
        if (!n.computed && n.property.type === "Identifier") return visit(n.object, scope);
        break;
      case "Property":
        if (!n.computed) return visit(n.value, scope);
        break;
      case "LabeledStatement":
        return visit(n.body, scope);
      case "BreakStatement":
      case "ContinueStatement":
      case "MetaProperty":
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

  for (const { node, name, scope } of uses) {
    for (let s: Scope | null = scope; s && !node.v; s = s.parent) {
      const v = s.vars.get(name);
      const isDefault = s === s.fn.scope && isFunction(s.node) && node.start < s.node.body.start;
      if (!isDefault || v?.kind === "param") node.v = v;
    }
  }
  for (const id of written) if (id.v) id.written = id.v.reassigned = true;
  for (const { node, scope } of uses) {
    let v: Var | undefined = node.v;
    if (!v) continue;
    // A function that names itself would otherwise own a cell that owns the function.
    const own = v.value;
    if (own && !v.reassigned && node.start >= own.start && node.end <= own.end)
      v = node.v = (own.fn.self ??= newVar(own.fn.scope, v.name, "self", -1)) as Var;
    v.refs.push({ node, fn: scope.fn });
    for (let f = scope.fn; f !== v.fn; f = f.parent!) {
      f.free.add(v);
      v.captured = true;
    }
  }

  scopes.forEach(sinkFunctions);
  for (const scope of scopes) {
    for (const v of scope.vars.values()) {
      for (let { node, fn } of v.refs) {
        for (; fn !== v.fn; fn = fn.parent!) node = fn.node;
        if ((node.createdAt ?? node.start) < v.ready) v.early = true;
      }
    }
  }
  return main;
}

/** Creates each hoisted function as late as possible, so that it can copy what it captures. */
function sinkFunctions(scope: Scope) {
  const declared = scope.functions;
  if (!declared.length) return;
  const statements: Node[] = scope.node.cases ? [] : (scope.node.body.body ?? scope.node.body);
  const needs = new Map<Node, Node[]>();
  for (const f of declared) {
    for (let { node } of f.id.v.refs) {
      while (node && node.parent !== f.parent) node = node.parent;
      needs.set(node, [...(needs.get(node) ?? []), f]);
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
