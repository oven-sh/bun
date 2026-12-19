// Which initializers of a module have no effects and give the same result whenever they run, so that they can wait for their first use.

import { isClass, isFunction, type Node } from "../scope";

/** A "list" is a literal of primitives. Calling a "factory" is pure, and so is constructing a "record", which is a class. */
type Sort = "value" | "primitive" | "pattern" | "list" | "factory" | "class" | "record";
/** A part does not know the sorts of variables. This is that of one, or else a sort if all terms are primitive and "value" if not. */
type Term = Sort | { of: string } | [Sort, ...Term[]];
/** The top-level variables and the globals that the sort of one value rests on. */
export interface Claim {
  term?: Term;
  uses?: string[];
  globals?: string[];
  needs?: [Term, Sort][];
  /** Only its callers depend on what the body of a function or a class uses. */
  body?: Claim;
}

/** A program may test for a feature of patterns this way. */
function isRefused(args: Node[]) {
  try {
    if (args.every(n => n.type === "Literal")) new RegExp(args[0]?.value, args[1]?.value);
  } catch {
    return true;
  }
}

export class Purity {
  /** Of the variables that have got their value so far. In a cycle of imports, another module may look before one is set. */
  #claims = new Map<string, { sort?: Sort; claim?: Claim; module?: string }>();

  #sortOf(term: Term): Sort {
    if (typeof term === "string") return term;
    if (Array.isArray(term)) return term.every((x, n) => !n || this.#sortOf(x) === "primitive") ? term[0] : "value";
    const sort = this.#claims.get(term.of)?.sort;
    return !sort || sort === "list" ? "value" : sort;
  }
  #judge({ term, needs }: Claim) {
    return term && !needs?.some(([x, sort]) => this.#sortOf(x) !== sort) ? this.#sortOf(term) : undefined;
  }
  /** Returns whether its value may turn out to be pure. */
  define(name: string, claim: Claim, module?: string) {
    const sort = this.#judge(claim);
    const ofBody = sort && claim.body && this.#judge(claim.body);
    if (ofBody) this.#claims.set(`${name}()`, { sort: ofBody, claim: claim.body, module });
    this.#claims.set(name, { sort, claim: sort && claim, module });
    return !!sort;
  }
  /** The variables whose claims hold. A claim only rests on earlier ones, or on a function that is hoisted. */
  settle(
    isStable: (name: string) => boolean,
    isHoisted: (name: string) => boolean,
    isGlobal: (name: string) => boolean,
  ) {
    const holds = new Set<string>();
    for (const [name, { claim, module }] of this.#claims) {
      const { uses = [], globals = [] } = claim ?? {};
      const isKnown = (used: string) =>
        (holds.has(used) && (this.#claims.get(used)!.module ?? module) === module) || isHoisted(used);
      if (isStable(name) && uses.every(isKnown) && globals.every(isGlobal)) holds.add(name);
    }
    return holds;
  }
}

export class Claimant {
  #claim!: Claim;
  #locals?: Map<string, Node>;

  claimOf(value: Node): Claim {
    const claim: Claim = (this.#claim = {});
    if (!(claim.term = this.#sortOf(value))) return {};
    if (isFunction(value) || isClass(value)) {
      const body: Claim = (this.#claim = {});
      body.term = isClass(value) ? this.#recordOf(value) : this.#runsPurely(value) ? "factory" : undefined;
      if (body.term) claim.body = body;
    }
    return claim;
  }
  #isGlobal(n: Node, names: RegExp) {
    const name = n.type === "MemberExpression" && !n.computed ? `${n.object.name}.${n.property.name}` : n.name;
    return (
      names.test(name) &&
      !this.#locals?.has((n.object ?? n).name) &&
      (this.#claim.globals ??= []).push((n.object ?? n).name, name, `${name}.prototype`) > 0
    );
  }
  #use(name: string) {
    return ((this.#claim.uses ??= []).push(name), { of: name });
  }
  /** What depends on a variable is taken to hold for now. */
  #is(term: Term | undefined, sort: Sort) {
    return typeof term === "object" ? (this.#claim.needs ??= []).push([term, sort]) > 0 : term === sort;
  }
  #isPure = (n: Node) => !n || !!this.#sortOf(n);
  #isPrimitive = (n: Node) => !!n && this.#is(this.#sortOf(n), "primitive");
  #hasPureKey = (m: Node) =>
    !!m.key && (!m.computed || this.#isGlobal(m.key, /^Symbol\.\w+$/) || this.#isPrimitive(m.key));
  #sortOf(n: Node): Term | undefined {
    const when = (condition: unknown, sort: Term) => (condition ? sort : undefined);
    const joined = (nodes: Node[], narrow: Sort) => {
      const sorts = nodes.map(x => (x ? this.#sortOf(x) : "value"));
      const rest = sorts.filter(sort => sort !== "primitive") as Term[];
      const isMixed = rest.some(sort => typeof sort === "string");
      return when(sorts.every(Boolean), isMixed ? "value" : rest.length ? [narrow, ...rest] : narrow);
    };
    if (isFunction(n)) return "value";
    if (isClass(n)) {
      const { superClass: parent, body } = n;
      const isPure = (m: Node) => this.#hasPureKey(m) && (!m.static || this.#isPure(m.value));
      return when(
        (!parent || this.#isGlobal(parent, /^(Type|Range)?Error$/) || this.#is(this.#sortOf(parent), "class")) &&
          body.body.every(isPure),
        "class",
      );
    }
    switch (n.type) {
      case "Literal":
        return n.regex ? "pattern" : n.bigint ? "value" : "primitive";
      case "Identifier": {
        if (this.#locals?.has(n.name)) return "value";
        return this.#isGlobal(n, /^(undefined|NaN|Infinity)$/) ? "primitive" : this.#use(n.name);
      }
      case "TemplateLiteral":
        return when(n.expressions.every(this.#isPrimitive), "primitive");
      case "TaggedTemplateExpression":
        return this.#isGlobal(n.tag, /^String\.raw$/) ? this.#sortOf(n.quasi) : undefined;
      case "UnaryExpression":
        return when((/^(!|void|typeof)$/.test(n.operator) ? this.#isPure : this.#isPrimitive)(n.argument), "primitive");
      case "BinaryExpression":
        return when(
          !n.operator.startsWith("in") &&
            [n.left, n.right].every(/^[!=]==$/.test(n.operator) ? this.#isPure : this.#isPrimitive),
          "primitive",
        );
      case "LogicalExpression":
        return joined([n.left, n.right], "primitive");
      case "ConditionalExpression":
        return joined([n.test, n.consequent, n.alternate], "primitive");
      case "SequenceExpression":
        return joined(n.expressions, "value");
      case "ArrayExpression":
        return joined(n.elements, "list");
      case "ObjectExpression":
        return when(
          n.properties.every((p: Node) => this.#hasPureKey(p) && this.#isPure(p.value)),
          "value",
        );
      case "MemberExpression":
        return when(
          !n.computed && n.property.name === "source" && this.#is(this.#sortOf(n.object), "pattern"),
          "primitive",
        );
      case "AssignmentExpression": {
        const { object, computed, property } = n.left;
        const owner = this.#locals?.get(object?.type === "ThisExpression" ? "this" : object?.name);
        const isPlain =
          n.operator === "=" &&
          !computed &&
          !(isFunction(owner) ? /^(__proto__|name|length)$/ : /^__proto__$/).test(property?.name);
        const refuses = (m: Node) =>
          (m.kind === "get" || (m.kind && m.key.type === "PrivateIdentifier")) && m.key.name === property?.name;
        const takesIt = isFunction(owner) || (isClass(owner ?? n) && !owner.body.body.some(refuses));
        return when(takesIt && isPlain && this.#isPure(n.right), "value");
      }
      case "CallExpression":
      case "NewExpression": {
        const { callee, arguments: args } = n;
        const [isNew, [first]] = [n.type === "NewExpression", args];
        const isList = (x: Node) => x?.type === "ArrayExpression";
        if (this.#isGlobal(callee, /^RegExp$/))
          return when(args.every(this.#isPrimitive) && !isRefused(args), "pattern");
        if (!isNew && this.#isGlobal(callee, /^Symbol(\.for)?$/)) return when(args.every(this.#isPrimitive), "value");
        if (!isNew && !callee.computed && callee.property?.name === "join")
          return when(this.#is(this.#sortOf(callee.object), "list") && args.every(this.#isPrimitive), "primitive");
        const isKnown = this.#isGlobal(callee, isNew ? /^(Weak)?(Map|Set)$/ : /^Object\.freeze$/)
          ? !first ||
            (isNew
              ? isList(first) && (callee.name === "Set" || (callee.name === "Map" && first.elements.every(isList)))
              : /^(Array|Object)Expr/.test(first.type))
          : callee.name &&
            !this.#locals?.has(callee.name) &&
            this.#use(callee.name) &&
            this.#is(this.#use(`${callee.name}()`), isNew ? "record" : "factory");
        return when(isKnown && args.every(this.#isPure), "value");
      }
    }
  }
  /** "self" is the class of a constructor. */
  #runsPurely(f: Node, self?: Node) {
    const statements: Node[] = f.expression ? [{ argument: f.body, type: "ReturnStatement" }] : f.body.body;
    if (f.async || f.generator || statements.length > 12) return false;
    const values: Node[] = [];
    const locals = new Map<string, Node>([
      ["this", self],
      ...(f.type === "FunctionExpression" && f.id ? [[f.id.name] as any] : []),
    ]);
    const declare = (id: Node, value?: Node, isOwn = true) =>
      id.name && !locals.has(id.name) && (values.push(value), locals.set(id.name, isOwn ? value : undefined));
    const isSimple = (s: Node) =>
      isFunction(s)
        ? declare(s.id, s)
        : s.declarations
          ? !s.kind.includes("using") && s.declarations.every((d: Node) => declare(d.id, d.init, isFunction(d.init)))
          : /^(Return|Expression)Statement$/.test(s.type) && values.push(s.argument ?? s.expression);
    if (!f.params.every((p: Node) => declare(p.left ?? p.argument ?? p, p.right, false)) || !statements.every(isSimple))
      return false;
    this.#locals = locals;
    const isPure = values.every(this.#isPure);
    return ((this.#locals = undefined), isPure);
  }
  #recordOf(n: Node): Sort | undefined {
    const isPure = (m: Node) =>
      m.kind === "constructor" ? this.#runsPurely(m.value, n) : m.kind !== "set" && this.#isPure(m.value);
    return !n.superClass && n.body.body.every(isPure) ? "record" : undefined;
  }
}
