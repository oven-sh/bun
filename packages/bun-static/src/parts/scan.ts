// What one part has to tell outline.ts. It has to survive JSON.

import { isBuiltin } from "node:module";
import { isMostlyStatic } from "../library";
import { constantsOfMeta } from "../open/lower";
import { statementsOf } from "../parse";
import {
  boundNames,
  children,
  isAwait,
  isClass,
  isFunction,
  isHoistedClass,
  startsSloppyEntry,
  syncedImport,
  UNDECLARED,
  type Node,
} from "../scope";
import { mayBeDeclared } from "./annotations";
import { chunkAt, chunks } from "./chunks";
import {
  ANY_MEMBER,
  hashOfName,
  idAt,
  INITIALIZER,
  PLAIN,
  type Callee,
  type Event,
  type Step,
  type TopLevel,
  type Treatment,
} from "./outline";
import { Claimant } from "./pure";
import { unsealedIn } from "./sealed";
import { PatternGuesser } from "./sources";

export interface Scanned {
  events: Event[];
  /** A hash of each name that it spells. */
  mentioned: number[];
  /** Members go by name alone. */
  assigned: string[];
  assignedMembers: string[];
  unsealed: string[];
  modules: string[];
  /** What it needs of the prelude, and few programs do. */
  values: string[];
  /** Those that it seems to make at run time. */
  patterns: string[];
  callsEval: boolean;
  /** The bundler's helpers that it defines, and the names that it has taken for such. */
  helpers: string[];
  assumed: string[];
}

export const HELPERS: [RegExp, RegExp][] = [
  [
    /^__esm\d*$/,
    /^\(fn,res,err\)=>\(\)=>\{if\(fn\)try\{res=fn\(fn=0\);\}catch\(e\)\{err=\[e\];\}if\(err\)throwerr\[0\];returnres;\}$/,
  ],
  [/^__commonJS\d*$/, /^\(cb,(mod\)=>\(\)=>(\(mod\|\||\{if\(!mod\)try\{)cb\(|make,mod(,at=0)?\)=>\(parent\))/],
  [
    /^__export\d*$/,
    /^\(target,all(,isOpen(,rules)?)?\)=>\{for\(varnameinall\)__defProp\(target,name,\{get:all\[name\],/,
  ],
  [/^__exportCjs\d*$/, /^\(target,getters,setters\)=>\{for\(varnameingetters\)__defProp\(target,name,\{get:/],
];
const [ESM, COMMON_JS, EXPORT] = HELPERS.keys();
const TOP_LEVEL_AWAIT = ["beginTopLevel", "endTopLevel", "rejectModule", "runParts"];
/** The values of the prelude that it may find a use of, besides BigInts. */
export const FOUND_VALUES = [...TOP_LEVEL_AWAIT, "ownStack", "hasRealStack", "importMeta", "__evalIn"];
/** As bundle.ts writes one. */
const IMPORT = /^(?:\(m=>\(\{\.\.\.m,default:m\}\)\)\()?__module\("([^"]+)"\)\)?(?:\.([\w$]+))?$/;

function literal(n: Node): { value: unknown } | undefined {
  if (n.type === "Literal") return n.regex || n.bigint ? undefined : { value: n.value };
  if (n.type === "TemplateLiteral") return n.expressions.length ? undefined : { value: n.quasis[0].value.cooked };
  if (n.type === "UnaryExpression" && typeof n.argument.value === "number" && "-!".includes(n.operator))
    return { value: n.operator === "-" ? -n.argument.value : !n.argument.value };
}
/** Whether it makes no difference when this is evaluated. */
function isInert(n: Node): boolean {
  if (!n || isFunction(n) || n.regex || literal(n)) return true;
  if (n.type === "ArrayExpression") return n.elements.every(isInert);
  if (n.type === "ObjectExpression") return n.properties.every((p: Node) => p.key && !p.computed && isInert(p.value));
  return (
    isClass(n) &&
    !n.superClass &&
    n.body.body.every((m: Node) => m.key && !m.computed && (!m.static || isInert(m.value)))
  );
}
/** Its parts, but for those that wait for a call or a `new`. */
function eachEvaluated(n: Node, visit: (part: Node) => void) {
  if (isFunction(n)) return;
  visit(n);
  for (const child of n.type === "PropertyDefinition" && !n.static ? [n.key] : children(n)) eachEvaluated(child, visit);
}
const isPrimitive = (n: Node) => !n || !!literal(n) || /^(Unary|Binary|Update|TemplateLiteral)/.test(n.type);
function hookOf({ computed, kind, property, key = property }: Node, value: Node): string[] {
  if (!key || isPrimitive(value)) return [];
  const name = key.name ?? `${key.value}`;
  // The built-ins of another prototype read members of their own choice.
  if (computed || /^(toString|valueOf|__proto__)$/.test(name)) return [ANY_MEMBER];
  return kind === "get" || kind === "set" ? [name] : [];
}
/** A built-in above it reads members of its own choice. */
const hasPrototypeHook = (n: Node) =>
  isClass(n) &&
  n.body.body.some(
    (m: Node) => !m.static && /^(method|get|set)$/.test(m.kind) && (n.superClass || hookOf(m, m.value).length),
  );
const mayBePrototype = ({ computed, property, key = property }: Node) =>
  key && (literal(key) ? literal(key)!.value === "prototype" : computed || key.name === "prototype");
const readsPrototype = (n: Node) =>
  n.type === "ObjectPattern" ? n.properties.some(mayBePrototype) : n.type === "MemberExpression" && mayBePrototype(n);
/** What the text of an array, the end of a pattern, a stack trace and a new symbol call. */
const CALLED_BY_BUILT_INS = /^(join|return|prepareStackTrace|for|Symbol)$/;
const hasMember = (n: Node): boolean => n.type === "MemberExpression" || children(n).some(hasMember);
/** The members that it defines which run without a call, and whose object is there without `new`. */
function hooksOf(n: Node): string[] {
  if (n.type === "ObjectExpression") return n.properties.flatMap((p: Node) => hookOf(p, p.value));
  if (n.type !== "AssignmentExpression") return n.static ? hookOf(n, n.value) : [];
  // A bare name may be a member of the global object.
  const target = n.left.name ? { ...n.left, property: n.left } : n.left;
  if (CALLED_BY_BUILT_INS.test(target.property?.name)) return [ANY_MEMBER];
  return target.type.endsWith("Pattern") && hasMember(target) ? [ANY_MEMBER] : hookOf(target, n.right);
}
const converts = (...operands: Node[]) => (operands.every(isPrimitive) ? undefined : "valueOf");
/** The member that it may run by itself, apart from what its operands do. */
function memberUsedBy(n: Node): string | undefined {
  switch (n.type) {
    case "MemberExpression":
      return n.computed ? ANY_MEMBER : n.property.name;
    case "ArrayPattern":
    case "ObjectPattern":
    case "WithStatement":
      return ANY_MEMBER;
    case "AssignmentExpression":
      // A setter of the host may look into what it is given.
      if (n.left.property && !isPrimitive(n.right) && !isFunction(n.right)) return ANY_MEMBER;
      return n.operator === "=" ? undefined : converts(n.left);
    case "BinaryExpression":
      return /^[!=]==$/.test(n.operator) ? undefined : converts(n.left, n.right);
    case "UnaryExpression":
    case "UpdateExpression":
      return /^[-+~]/.test(n.operator) ? converts(n.argument) : undefined;
    case "TemplateLiteral":
      return converts(...n.expressions);
    case "CallExpression":
      return (n.callee.object ?? n.callee).name === "Symbol" ? converts(n.arguments[0]) : undefined;
  }
  return n.computed ? converts(n.key) : undefined;
}
const returns = (n: Node): boolean => n.type === "ReturnStatement" || (!isFunction(n) && children(n).some(returns));

/** The statements of a module, with those that the bundler has joined taken apart. */
export const stepsOf = (wrapped: Node): Node[] =>
  wrapped.body.body.flatMap((s: Node) =>
    s.expression?.type === "SequenceExpression"
      ? s.expression.expressions.map((e: Node) => ({ ...s, start: e.start, end: e.end, expression: e }))
      : s,
  );
const declaresVar = (n: Node): boolean =>
  n.kind === "var" || (!/Expression|Function/.test(n.type) && children(n).some(declaresVar));
const varsIn = (n: Node): Node[] =>
  n.kind === "var" ? n.declarations : /Expression|Function|Class/.test(n.type) ? [] : children(n).flatMap(varsIn);
/** Names that a function, a block or a loop declares for all of itself. The body of a function has its "var". */
function localsOf(n: Node): Set<string> {
  if (n.locals) return n.locals;
  if (isFunction(n)) n.body.isBody = true;
  const lexical = (s: Node) => (s?.kind === "let" ? s.declarations : []);
  const declared = n.params ?? [...[n.init, n.left, n.body].flat().flatMap(lexical), ...(n.isBody ? varsIn(n) : [])];
  return (n.locals = new Set<string>(declared.flatMap((d: Node) => boundNames(d.id ?? d).map(id => id.name))));
}
const survivesJSON = (value: unknown) => value !== Infinity && value !== -Infinity && !Object.is(value, -0);

/** Returns nothing if a chunk does not start with a statement. "impostors" only have the names of helpers. */
export function scan(source: string, from: number, to: number, impostors: string[]): Scanned | undefined {
  const events: Event[] = [];
  const tell = (...event: Event) => void events.push(event);
  const text = (n: Node) => source.slice(n.start, n.end);
  const [assigned, assignedMembers, modules, values, helpers, assumed, mentioned] = Array.from(
    { length: 7 },
    () => new Set<string>(),
  );
  const claimant = new Claimant();
  let [hasRun, usesThis, isGeneral, callsEval] = [false, false, false, false];

  function helperOf(name = "") {
    const helper = impostors.includes(name) ? -1 : HELPERS.findIndex(([named]) => named.test(name));
    return (helper >= 0 && assumed.add(name), helper);
  }
  const around: Node[] = [];
  const guesser = new PatternGuesser(source, (name, scopes) =>
    scopes.slice(0, scopes.findLastIndex(scope => localsOf(scope).has(name)) + 1),
  );
  function visit(n: Node, isTopLevel: boolean): void {
    if (isAwait(n) && !around.some(isFunction)) for (const code of TOP_LEVEL_AWAIT) values.add(code);
    switch (n.type) {
      case "Identifier":
        if (n.name === "__evalIn") values.add(n.name);
        return void (mentioned.add(n.name), (isGeneral ||= n.name === "arguments"));
      case "Literal":
        return void (n.bigint && values.add(`${n.value}n`));
      case "UnaryExpression":
        if (n.argument.bigint) values.add(`${-n.argument.value}n`);
        if (n.operator === "delete" && (n.argument.expression ?? n.argument).property?.name === "stack")
          values.add("ownStack");
        break;
      case "BinaryExpression":
        if (n.operator === "in" && n.left.value === "stack") values.add("hasRealStack");
        break;
      case "ThisExpression":
        return void (usesThis = true);
      case "MetaProperty":
        if (n.meta.name === "import") values.add("importMeta");
        return void (isGeneral = true);
      case "AssignmentExpression":
      case "UpdateExpression":
      case "ForInStatement":
      case "ForOfStatement": {
        const target = n.left ?? n.argument;
        for (const { name } of boundNames(target))
          if (!around.some(scope => localsOf(scope).has(name))) assigned.add(name);
        if (target.property && target.object.type !== "ThisExpression") assignedMembers.add(target.property.name);
        for (const member of [target, target.object])
          if (member?.object?.name) assigned.add(`${member.object.name}.${member.property.name}`);
        break;
      }
      case "MemberExpression":
        // Its constructor may then run into a setter. See pure.ts for the name.
        if (n.property.name === "prototype") assigned.add(`${n.object.name}()`);
        if (!n.computed && n.object.meta?.name === "import" && Object.hasOwn(constantsOfMeta(""), n.property.name))
          return void (isGeneral = true);
        if (!n.computed) return visit(n.object, isTopLevel);
        break;
      case "VariableDeclaration":
        if (isTopLevel && n.kind === "var")
          for (const d of n.declarations) for (const { name } of boundNames(d.id)) declare(name, "var", d);
        break;
      case "ImportExpression":
        if (isMostlyStatic(n.source.value) || /^(node:)?process$/.test(n.source.value)) modules.add(n.source.value);
        break;
      case "NewExpression":
        if (n.callee.name === "RegExp") guesser.guess(n, around);
        break;
      case "CallExpression": {
        if (n.callee.name === "RegExp") guesser.guess(n, around);
        callsEval ||= n.callee.name === "eval" && !n.optional;
        const name = n.arguments[0]?.value;
        if (typeof name === "string" && /require|module/i.test((n.callee.property ?? n.callee).name) && isBuiltin(name))
          modules.add(name);
      }
    }
    const inner = isTopLevel && !isFunction(n) && !isClass(n);
    const isScope = isFunction(n) || /^(Block|For|ForIn|ForOf)Statement$/.test(n.type);
    if (isScope) around.push(n);
    for (const child of children(n)) visit(child, inner);
    if (isScope) around.pop();
  }
  function runsCode(n: Node): boolean {
    if (isFunction(n) || (n.type === "PropertyDefinition" && !n.static && !n.computed)) return false;
    const isHarmless = n.callee && (helperOf(n.callee.name) >= 0 || /^Symbol(\.for)?$/.test(text(n.callee)));
    return (!isHarmless && /^(Call|New|Tagged|Await|ForOf|Spread|Import)/.test(n.type)) || children(n).some(runsCode);
  }
  function noteRunning(n: Node) {
    if (hasRun) return;
    if ((hasRun = runsCode(n))) return tell("run");
    const [used, prototypes] = [new Set<string | undefined>(), new Set<string>()];
    const stored = new Map<Node, string>();
    let mayShadow = false;
    eachEvaluated(n, part => {
      mayShadow ||= /^(Block|Class|For|Switch|With)/.test(part.type);
      for (const member of hooksOf(part)) tell("hook", member);
      used.add(memberUsedBy(part));
      if (hasPrototypeHook(part)) tell("prototypeHook");
      if (part.kind === "set" && part.static === false) tell("prototypeSetter", hookOf(part, part.value)[0]);
      const { left } = part;
      if (part.operator === "=" && left.property && !left.computed)
        for (const target of [left, left.object]) stored.set(target, left.property.name);
      if (readsPrototype(part) && !stored.has(part)) prototypes.add((!mayShadow && part.object?.name) || "");
    });
    for (const [part, member] of stored) if (readsPrototype(part)) tell("prototypeStore", member);
    for (const member of used) if (member) tell("operation", member);
    for (const name of prototypes) tell("prototype", name);
  }
  function declare(name: string, kind: string, { end }: Node) {
    mentioned.add(name);
    tell("declare", name, kind, end);
  }
  function calleeOf(f: Node): Callee {
    [usesThis, isGeneral] = [false, f.params.length > 4 || f.params.at(-1)?.type === "RestElement"];
    visit(f, false);
    return { id: idAt(f.start, PLAIN), params: isGeneral || mayBeDeclared(f) ? -1 : f.params.length, usesThis };
  }
  const hope = (name: string, { start }: Node, treatment: Treatment, facts: Partial<TopLevel>) =>
    tell("hope", name, start, treatment, facts);
  const lazily = (name: string, n: Node) => hope(name, n, "lazy", { kind: "lazy", id: idAt(n.start, INITIALIZER) });
  function noteImport(name: string, { start }: Node, value: Node, declarator?: Node) {
    const [spelling, module, member = ""] = IMPORT.exec(text(value)) ?? [];
    if (!spelling || !isBuiltin(module)) return false;
    modules.add(module);
    tell("import", name, start, spelling, module, member, declarator ? declarator.start : 0);
    return true;
  }
  function noteModule(name: string, { start }: Node, body: Node) {
    const statements = stepsOf(body);
    const isPlain = statements.length < 6e4 && !statements.some(s => /Declaration$/.test(s.type) || declaresVar(s));
    const steps = statements.map((s): Step => {
      const { type, operator, left, right, callee, arguments: args } = (isPlain && s.expression) || {};
      if (operator === "=" && left.type.endsWith("Pattern"))
        return (visit(left, false), visit(right, false), { unpacks: boundNames(left).map(id => id.name) });
      // The bundler moves such a constant out of the wrapper, so this is a flag that may say how far the module has come.
      if (operator !== "=" || !left.name || literal(right)?.value === true)
        return (visit(s, false), { calls: type === "CallExpression" && !args.length && callee.name });
      (visit(left, false), visit(right, false));
      return { start: s.start, sets: left.name, claim: claimant.claimOf(right) };
    });
    tell("module", name, start, idAt(body.start, PLAIN), steps);
  }
  function declarator(d: Node, kind: string) {
    const [{ name }, { init }] = [d.id, d];
    const isImport = name && init && noteImport(name, d, init);
    // It gives the prototype of namespaces (loader.ts), and runs none of the program's code.
    const isOurs = name === "__aboveExports";
    // The modules of library.ts cannot see the program.
    if (!isImport && !isOurs && !d.id.elements?.[0]?.name?.startsWith("__compiled_")) noteRunning(d);
    for (const id of boundNames(d.id)) declare(id.name, kind, name ? d : id);
    if (name && !init && kind === "var") tell("bare", name, true);
    if (name && init && !isImport) tell("define", name, claimant.claimOf(init));
    if (name && isFunction(init)) {
      const helper = HELPERS.findIndex(
        ([named, body]) => named.test(name) && body.test(text(init).replace(/\s|\B\d+/g, "")),
      );
      if (helper >= 0) helpers.add(name);
      if (!init.params.length && init.body.body?.length === 0 && name.startsWith("init_")) tell("empty", name);
      if (helper === ESM || helper === COMMON_JS) tell("wrapper", name);
      return hope(name, d, "function", { kind: "function", callee: calleeOf(init) });
    }
    const body = name && helperOf(init?.callee?.name) === ESM && init.arguments[0];
    if (body?.type === "ArrowFunctionExpression" && !body.async && !body.expression && !returns(body.body))
      return noteModule(name, d, body);
    visit(d, false);
    if (!name || !init || kind.includes("using")) return;
    const constant = literal(init);
    if (constant && survivesJSON(constant.value)) hope(name, d, "dropped", { kind: "constant", ...constant });
    else if (isOurs || isInert(init)) lazily(name, d);
  }

  let previous: Node | undefined;
  const noteFile = (end: number) => /^\/\/ /m.test(source.slice(previous?.end ?? from, end)) && tell("file");
  let next = chunkAt(from) + 1;
  for (const s of statementsOf(source, from, to)) {
    const { start } = s;
    if (start === chunks.cuts[next]) next++;
    if (s.end > chunks.cuts[next]) return;
    noteFile(start);
    if (startsSloppyEntry(s)) tell("sloppy", start);
    if (isClass(s)) tell("define", s.id.name, claimant.claimOf(s));
    const call = s.expression?.type === "CallExpression" && s.expression;
    const later = call.callee?.name === "__later" && call.arguments[0].body.body[0]?.expression;
    const before = previous?.declarations?.at(-1);
    if (later) tell("bare", later.left.name, false);
    const { left, right } = (call && syncedImport(call)) || {};
    if (left) tell("synced", left.name, right.object.arguments[0].value, right.property.name, start, before.start);
    if (s.type === "FunctionDeclaration") tell("function", s.id.name, calleeOf(s), claimant.claimOf(s));
    else if (s.declarations?.[0].id.name === UNDECLARED)
      for (const { id } of s.declarations) (declare(id.name, "var", id), tell("undeclared", id.name));
    else if (s.declarations) for (const d of s.declarations) declarator(d, s.kind);
    else if (!later || !noteImport(later.left.name, s, later.right, before)) {
      if (!left) noteRunning(s);
      visit(s, true);
      if (isClass(s)) declare(s.id.name, "let", s);
      if (isHoistedClass(s)) tell("hoisted", s.id.name, start);
      else if (isClass(s) && isInert(s)) lazily(s.id.name, s);
      const isExport = helperOf(call.callee?.name) === EXPORT && isInert(call.arguments[1]);
      if (isExport && before?.init?.properties?.length === 0 && before.id.name === call.arguments[0]?.name)
        tell("exports", before.id.name, before.start, start);
    }
    if (s.kind?.includes("using")) tell("using");
    previous = s;
  }
  noteFile(to);
  // The next part would start in a comment.
  if (/\/\*(?![^]*\*\/)|\/\/.*$/.test(to < source.length ? source.slice(previous?.end ?? from, to) : "")) return;
  return {
    events,
    mentioned: Array.from(mentioned, hashOfName),
    assigned: [...assigned],
    assignedMembers: [...assignedMembers],
    unsealed: unsealedIn(source.slice(from, to)),
    modules: [...modules],
    values: [...values],
    patterns: [...guesser.found],
    callsEval,
    helpers: [...helpers],
    assumed: [...assumed],
  };
}
