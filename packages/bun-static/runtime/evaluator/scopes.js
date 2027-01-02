// Finds out which variable each name stands for, and where that has to be kept.

class Variable {
  constructor(name, kind, scope) {
    this.name = name;
    /** "var", "let", "const", "parameter", "callee" for the name of a function expression, or "implicit". */
    this.kind = kind;
    this.scope = scope;
    /** Between these positions of the source, its own function is sure to find it initialized. */
    this.readyFrom = 0;
    this.readyTo = source.length;
    /** Where its name last occurs in the source, or -1. */
    this.lastUse = -1;
    /** Whether it is in the record of its scope, since an inner function uses it or it has to be checked. */
    this.isInRecord = false;
    /** Its register, or its position in the record. */
    this.place = 0;
    /** For a private name, "field", "method" or "accessor". */
    this.member = "";
    this.isStatic = false;
  }
}
class Scope {
  constructor(kind) {
    /**
     * "function", "body" if the parameters have a scope of their own, "block", "catch", or one whose only variable has
     * an object to look for names in: "with", or "around" for the variables around a direct `eval`.
     */
    this.kind = kind;
    this.parent = scope;
    this.fn = fn;
    this.variables = [];
    /** By name, once there are many. */
    this.positions = undefined;
    /** The declarations of functions, which run when it is entered. */
    this.functions = [];
    /** The register of its record, or 0 if it needs none. */
    this.record = 0;
  }
}
class Routine {
  constructor(kind, isAsync, yields) {
    /** "script", "function", "arrow", "method", "get", "set", "base" or "derived" for a constructor, or "initializer". */
    this.kind = kind;
    this.parent = fn;
    this.isStrict = !!fn?.isStrict;
    this.isAsync = isAsync;
    this.yields = yields;
    this.isInParameters = false;
    this.listsArguments = false;
    this.hasSimpleParameters = true;
    /** The scope of the class or the literal that it is a member of. */
    this.home = undefined;
    this.isStatic = false;
    /** The variable `arguments`, if its elements have to follow the parameters. */
    this.mappedArguments = undefined;
  }
}
const MAX_SEARCHED = 8;

/** Where the parser is. */
let scope, fn;
/** The names that it has read, and those among them that `var` declares. */
const [references, hoisted] = [[], []];

const enterScope = kind => (scope = new Scope(kind));
/** Passes on the node that has been made inside. */
function leaveScope(n) {
  scope = scope.parent;
  return n;
}
const holdsVars = s => s.kind === "function" || s.kind === "body";
const holdsObject = s => s.kind === "with" || s.kind === "around";
function ownerOfThis(f) {
  while (f.kind === "arrow") f = f.parent;
  return f;
}

function findVariable({ variables, positions }, name) {
  if (positions) {
    const n = positions[name];
    return typeof n === "number" ? variables[n] : undefined;
  }
  for (const v of variables) if (v.name === name) return v;
}
function addVariable(s, name, kind) {
  const old = findVariable(s, name);
  if (old) {
    need(kind === "var" && (old.kind === "var" || old.kind === "parameter"));
    return old;
  }
  const made = new Variable(name, kind, s);
  $push(s.variables, made);
  if (s.positions) s.positions[name] = s.variables.length - 1;
  else if (s.variables.length > MAX_SEARCHED) {
    s.positions = Object.create(null);
    for (let n = 0; n < s.variables.length; n++) s.positions[s.variables[n].name] = n;
  }
  return made;
}
/** One that has no name in the text. Any function within the scope may use it. */
function hiddenVariable(s, name) {
  const v = findVariable(s, name) ?? addVariable(s, name, "let");
  v.isInRecord = true;
  return v;
}
/** The variables of the current scope from the `first` on are initialized by what has been read up to here. */
function markReady(first) {
  for (let n = first; n < scope.variables.length; n++)
    if (scope.variables[n].kind !== "var") scope.variables[n].readyFrom = previousEnd;
}

/** It errs towards yes. */
function isReserved(word) {
  const when = RESERVED[word];
  if (when === undefined) return false;
  if (when === ALWAYS) return true;
  if (when === IF_STRICT) return fn.isStrict;
  for (let f = fn; f; f = f.parent)
    if (when === IF_YIELDING ? f.isStrict || f.yields : f.isAsync || f.kind === "initializer") return true;
  return false;
}
const mayBeDeclared = name => !isReserved(name) && name !== "arguments" && name !== "eval";
/** No `with` can hide these. */
const isUnspellable = name => name === "this" || name === "new.target" || firstCode(name) === HASH;
const isImplicit = name => name === "this" || name === "arguments" || name === "new.target";

function reference(name, from) {
  const n = withText(name, node("name", from));
  $push(references, n);
  return n;
}
function declare(n, kind) {
  need(mayBeDeclared(n.text));
  let s = scope;
  while (kind === "var" && !holdsVars(s)) s = s.parent;
  if (s.kind === "body" || s.parent.kind === "catch") need(!findVariable(s.parent, n.text));
  const v = addVariable(s, n.text, kind);
  if (kind === "var") $push(hoisted, n);
  else [n.variable, n.use] = [v, "declared"];
  return n;
}

const isBuiltinName = name => GLOBAL_NAMES.includes(` ${textOnly(name)} `);
const mayBeOfEngine = name => engineLeads && $c_dyn_flags(globalThis, name) < 0 && !isBuiltinName(name);
function resolve(n) {
  const { text: name, scope: from } = n;
  const mayBeImplicit = isImplicit(name);
  let mayBeProperty = false;
  for (let s = from; s && !n.variable; s = s.parent) {
    mayBeProperty ||= holdsObject(s);
    if (s.fn !== from.fn && holdsObject(s) && !isUnspellable(name)) s.variables[0].isInRecord = true;
    n.variable = findVariable(s, name);
    if (!n.variable && mayBeImplicit && s.kind === "function" && s.fn.kind !== "arrow")
      n.variable = addVariable(s, name, "implicit");
  }
  const v = n.variable;
  if (!v && !mayBeProperty) sharesGlobals ||= n.use === "assigned" || mayBeOfEngine(name);
  // What a text gives to `eval` may go to the engine, and declare variables there.
  if (!v) return need(!isUnspellable(name) && name !== "__proto__" && name !== "eval");
  if (v.scope.fn !== from.fn || n.from < v.readyFrom || n.from > v.readyTo) v.isInRecord = true;
  if (name === "arguments") checkArguments(n);
}
/** In sloppy code, the elements are the parameters under another name. Here they are a copy, which has to be kept from changing. */
function checkArguments({ variable, use }) {
  const { fn, variables } = variable.scope;
  need(fn.kind !== "script" && fn.kind !== "initializer");
  // The engine adds the hidden members of a strict one late, which shows in the order of its keys.
  if (fn.isStrict && use !== "read") need(!hasAny(source, ["getOwnPropertyNames", "Reflect.ownKeys"]));
  fn.listsArguments = true;
  if (fn.isStrict || !fn.hasSimpleParameters || variables[0].kind !== "parameter") return;
  need(use === "read");
  fn.mappedArguments = variable;
  // An inner function may assign a parameter.
  variable.isInRecord = true;
}
/** `undeclared` gets the names that the text does not declare, if it is given. */
function resolveAll(undeclared) {
  for (const n of references) {
    if (!n.variable) resolve(n);
    if (n.variable) n.variable.lastUse = $max(n.variable.lastUse, n.from);
    else if (undeclared) $push(undeclared, n.text);
  }
  for (const { variable } of hoisted) need(variable.kind === "var" || variable.kind === "parameter");
}
