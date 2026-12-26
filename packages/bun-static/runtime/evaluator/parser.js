// Makes a tree of a text, and refuses all that has an early error. The types of nodes, and what each has in its fields:
//
// constant    value                             statements  list
// name        text, variable, use               block       a, scope
// hidden      variable                          expression  a
// member      a[b], text "super" or "#"         declaration text, list of declarators
// optional    a?.                               declarator  a = b
// chain       a, which has optional nodes       hoist       var a = b, for a function in a block
// call, new   a(list)                           if          if (a) b else c, or a ? b : c
// super       super(list), a this, b new.target for         for (d; a; c) b, scope
// unary       text a, also await and yield      do          do b while (a), scope
// prefix      text a                            each        for (a text b) c, text "in", "of" or "await", scope
// postfix     a text                            switch      switch (a) list of cases and statements, scope
// binary      a text b, as is logical           case        case a:
// brand       #a in b                           try         try a catch (b) c, scope
// assign      a text= b, as is assignIf         finally     try a finally b
// destructure a = b                             with        with (a) b, scope
// sequence    a, b                              label       text: a
// template    list of strings and expressions   break       text, as has continue
// regexp      /text/value                       return      a, as has throw
// array       list, with empty for a hole       field       this[a] = b
// object      list of properties, scope         initializer a, a static block
// spread      ...a                              empty
// key         [a]
// function    text(list) a, scope, and for an initializer the variable with the brand that it adds
// class       text extends b {list}, a its constructor, c and d what initializes an instance and the class, scope
// property    a: b, text "method", "get", "set", "prototype", or "key" with the variable for the key of a field

class Syntax {
  constructor(type, from, a, b, c) {
    this.type = type;
    this.from = from;
    this.to = previousEnd;
    this.a = a;
    this.b = b;
    this.c = c;
    this.d = this.list = this.variable = this.value = undefined;
    this.text = "";
    /** Of a name: "declared", "assigned", or "read" if nothing can change the object that it stands for. Of a call: "returned". */
    this.use = "";
    this.scope = scope;
    /** Whether evaluating it may change a variable. */
    this.assigns = lastAssignment >= from;
    this.isGrouped = false;
  }
}
let lastAssignment = -1;
/** How much has been read that is only valid if it turns out to be a pattern or parameters. */
let doubts = 0;
/** Whether the tree has objects that each evaluation of the text has to make anew. */
let hasOwnObjects = false;

/** Most functions of such a text never run, and the engine only compiles those that do. */
const [LARGE_TEXT, MANY_FUNCTIONS] = [2 ** 18, 1000];
let functionCount = 0;
/** What `isBetterInEngine` goes by. */
let [hasClass, hasCoroutine, hasLoop, hasUnknownMembers, sharesGlobals] = Array(5).fill(false);
function noteMember(name) {
  hasUnknownMembers ||= !$c_dyn_is_atom(name);
}

const node = (type, from, a, b, c) => new Syntax(type, from, a, b, c);
const nodes = () => [];
function withText(text, n) {
  n.text = text;
  return n;
}
function withList(list, n) {
  n.list = list;
  return n;
}
function withVariable(variable, n) {
  n.variable = variable;
  return n;
}
function constantNode(value, from) {
  const n = node("constant", from);
  n.value = value;
  return n;
}
const isDestructuring = n => (n.type === "array" || n.type === "object") && !n.isGrouped;
const isAnonymous = n => (n.type === "function" || n.type === "class") && !n.text;
const named = (n, name) => (isAnonymous(n) ? withText(name, n) : n);
/** Forgets what has been read since, to read it in another way. */
function rewind(position, referenceCount, hoistedCount, doubtCount) {
  $truncate(references, referenceCount);
  $truncate(hoisted, hoistedCount);
  doubts = doubtCount;
  readFrom(position);
}

// Patterns

function parseIdentifier() {
  const from = start;
  need(kind === WORD && !isReserved(token));
  return reference(next(), from);
}
/** Of an assignment or a `delete`. */
function asTarget(n) {
  if (n.type === "name") {
    need(!isImplicit(n.text) && n.text !== "eval");
    lastAssignment = $max(lastAssignment, n.from);
    n.use ||= "assigned";
  } else {
    need(n.type === "member" && !isLocked(builtinOf(n.a), n.b.value));
    n.a.use = "";
    sharesGlobals ||= n.a.text === "globalThis";
  }
  return n;
}
const hasOwnGetter = name =>
  $max($c_dyn_flags(globalThis, name), 0) & ACCESSOR && !$c_dyn_own(globalThis, name)[0]?.$$isStub;
/** What `A` or `A.prototype` is, if that is a global variable. */
function builtinOf(n) {
  if (n.type === "name" && n.text < "a" && isBuiltinName(n.text) && !hasOwnGetter(n.text)) return globalThis[n.text];
  const o = n.type === "name" ? globalThis : n.type === "member" && n.b.value === "prototype" && builtinOf(n.a);
  return $is(o, "object") && !isExotic(o) ? $c_dyn_own(o, n.type === "name" ? n.text : "prototype") : undefined;
}
function parseKey() {
  const from = start;
  if (eat("[")) {
    const n = parseAssignment(true);
    expect("]");
    return node("key", from, n);
  }
  need(kind === WORD || kind === LITERAL);
  const name = kind === WORD ? token : `${literal}`;
  next();
  return constantNode(name, from);
}
/** `how` is the kind of the variables that it declares, or empty in an assignment. */
function parsePattern(how) {
  const [from, list] = [start, nodes()];
  if (!how) {
    const [before, referenced, lifted, doubted] = [previousEnd, references.length, hoisted.length, doubts];
    const n = parseAccesses(true);
    if (!isDestructuring(n)) return asTarget(n);
    rewind(before, referenced, lifted, doubted);
  }
  const end = eat("[") ? "]" : eat("{") ? "}" : "";
  if (!end) return declare(parseIdentifier(), how);
  while (listGoesOn(end, list.length))
    if (eat("...")) {
      const rest = parsePattern(how);
      need(token === end && (end === "]" || !isDestructuring(rest)));
      $push(list, node("spread", from, rest));
    } else if (end === "]") $push(list, token === "," ? node("empty", start) : parseDeclarator(how, true));
    else {
      const [before, key] = [previousEnd, parseKey()];
      if (!eat(":")) {
        need(token === "," || token === "}" || token === "=");
        readFrom(before);
        need(kind === WORD);
      }
      $push(list, node("property", from, key, parseDeclarator(how, true)));
    }
  return withList(list, node(end === "]" ? "array" : "object", from));
}
function parseDeclarator(how, allowsIn) {
  const [from, first, target] = [start, scope.variables.length, parsePattern(how)];
  const value = eat("=") ? parseAssignment(allowsIn) : undefined;
  if (value && target.type === "name" && !target.isGrouped) named(value, target.text);
  if (how) markReady(first);
  return node("declarator", from, target, value);
}

// Functions

/** The outer one of its two scopes has the name of a function expression. */
function enterFunction(routine) {
  need(++functionCount < MANY_FUNCTIONS || source.length < LARGE_TEXT);
  hasCoroutine ||= routine.isAsync || routine.yields;
  fn = routine;
  enterScope("block");
  enterScope("function");
}
function leaveFunction(from, parameters, body) {
  const n = withList(parameters, node("function", from, body));
  fn = fn.parent;
  return leaveScope(leaveScope(n));
}
function parseParameters() {
  const list = nodes();
  if (fn.kind === "arrow" && kind === WORD) $push(list, node("declarator", start, parsePattern("parameter")));
  else if (fn.kind === "get" || fn.kind === "set") {
    expect("(");
    if (fn.kind === "set") $push(list, parseDeclarator("parameter", true));
    expect(")");
  } else
    for (expect("("); listGoesOn(")", list.length);)
      if (eat("...")) {
        const first = scope.variables.length;
        $push(list, node("spread", start, parsePattern("parameter")));
        need(token === ")");
        markReady(first);
      } else $push(list, parseDeclarator("parameter", true));
  return list;
}
/** Up to a closing brace, or for a script to the end. */
function parseBody(from) {
  const list = nodes();
  for (let isPrologue = true; fn.kind === "script" ? kind !== END : !eat("}");) {
    const isString = kind === LITERAL && typeof literal === "string";
    const makesStrict = isString && literal === "use strict" && at - start === "'use strict'".length;
    const n = parseItem();
    $push(list, n);
    isPrologue &&= isString && n.a.type === "constant";
    if (!isPrologue || !makesStrict) continue;
    fn.isStrict = true;
    need(fn.hasSimpleParameters);
    for (const v of scope.variables) need(v.kind !== "parameter" || !isReserved(v.name));
  }
  return withList(list, node("statements", from));
}
/** From its parameters on. */
function parseRoutine(routine, from, allowsIn) {
  enterFunction(routine);
  fn.isInParameters = true;
  const parameters = parseParameters();
  fn.isInParameters = false;
  if (fn.kind === "derived") hiddenVariable(scope, "this");
  fn.hasSimpleParameters = parameters.every(p => p.type !== "spread" && p.a.type === "name" && !p.b);
  if (!fn.hasSimpleParameters) enterScope("body");
  if (fn.kind === "arrow") need(!followsNewline && eat("=>"));
  const opening = start;
  need(fn.kind === "arrow" || token === "{");
  const body = eat("{") ? parseBody(opening) : node("return", opening, parseAssignment(allowsIn));
  if (!fn.hasSimpleParameters) leaveScope();
  return leaveFunction(from, parameters, body);
}
const startsFunction = () => token === "function" || (token === "async" && peek() === "function");
function parseFunction() {
  const [from, isAsync] = [start, eat("async")];
  expect("function");
  const routine = new Routine("function", isAsync, eat("*"));
  const name = kind === WORD ? next() : "";
  const n = withText(name, parseRoutine(routine, from, true));
  // The name is subject to the rules of the body.
  fn = routine;
  need(mayBeDeclared(name));
  fn = routine.parent;
  return n;
}
function parseArrow(allowsIn) {
  const from = start;
  const isAsync = token === "async" && peek() !== "=>";
  if (isAsync) need(eat("async") && !followsNewline);
  return parseRoutine(new Routine("arrow", isAsync, false), from, allowsIn);
}

// Members and classes

/** Takes a word in front of a key, unless it is the key itself. */
function eatModifier(word) {
  if (token !== word) return false;
  const before = previousEnd;
  next();
  const isModifier =
    kind !== MARK ||
    token === "[" ||
    (token === "*" && (word === "async" || word === "static")) ||
    (token === "{" && word === "static");
  if (isModifier && !(word === "async" && followsNewline)) return true;
  readFrom(before);
  return false;
}
function memberRoutine(kind, isAsync, yields, home, isStatic) {
  const routine = new Routine(kind, isAsync, yields);
  [routine.home, routine.isStatic] = [home, isStatic];
  return routine;
}
/** What a function under this key is called, if that is known. */
const nameOfKey = key => (key.type === "constant" ? textOnly(key.value) : key.text);
/** Unless it is a method or an accessor, only its key is read. `classKind` is "base" or "derived", or empty in a literal. */
function parseMember(classKind, isStatic) {
  const [from, isAsync, yields] = [start, eatModifier("async"), eat("*")];
  const form = isAsync || yields ? "method" : eatModifier("get") ? "get" : eatModifier("set") ? "set" : "";
  const keyFrom = start;
  const key = classKind && kind === PRIVATE_NAME ? reference(next(), keyFrom) : parseKey();
  if (!isStatic) noteMember(nameOfKey(key));
  if (!form && token !== "(") return node("property", from, key);
  const constructs = classKind !== "" && !isStatic && key.value === "constructor";
  need(!constructs || !form);
  const routine = memberRoutine(constructs ? classKind : form || "method", isAsync, yields, scope, isStatic);
  const f = parseRoutine(routine, from, true);
  if (key.type !== "key") f.text = form === "get" || form === "set" ? `${form} ${nameOfKey(key)}` : nameOfKey(key);
  return withText(routine.kind, node("property", from, key, f));
}
function parseProperty() {
  const [from, word] = [start, kind === WORD ? token : ""];
  if (eat("...")) return node("spread", from, parseAssignment(true));
  const p = parseMember("", false);
  if (p.b) return p;
  if (eat(":")) {
    p.b = parseAssignment(true);
    if (p.a.value === "__proto__") p.text = "prototype";
    else named(p.b, nameOfKey(p.a));
  } else {
    need(word !== "" && !isReserved(word));
    p.b = reference(word, from);
    if (eat("=")) (doubts++, parseAssignment(true));
  }
  return p;
}
function parseObject(from) {
  const list = nodes();
  enterScope("block");
  for (let prototypes = 0; listGoesOn("}", list.length);) {
    const p = parseProperty();
    if (p.text === "prototype" && prototypes++) doubts++;
    $push(list, p);
  }
  return leaveScope(withList(list, node("object", from)));
}

/** The variable with the key that marks the objects that have the private methods of a class. */
const brandName = isStatic => (isStatic ? "static brand" : "instance brand");
/** The variable of a field has its key, and that of a method the function. A getter and a setter each have another. */
function declarePrivate(name, form, isStatic) {
  const member = form === "get" || form === "set" ? "accessor" : form || "field";
  const old = findVariable(scope, name);
  need(name !== "#constructor");
  need(!old || (member === "accessor" && old.member === member && old.isStatic === isStatic));
  const v = hiddenVariable(scope, name);
  [v.member, v.isStatic] = [member, isStatic];
  if (member === "accessor") addVariable(scope, `${form} ${name}`, "let").isInRecord = true;
}
/** One that is not in the text. It starts without statements. */
function impliedFunction(kind, isStatic) {
  enterFunction(memberRoutine(kind, false, false, scope, isStatic));
  return leaveFunction(start, nodes(), withList(nodes(), node("statements", start)));
}
/** Reads something as a part of such a function. */
function inside(f, read) {
  const outer = scope;
  [scope, fn] = [f.scope, f.scope.fn];
  const n = read();
  [scope, fn] = [outer, outer.fn];
  return n;
}
function impliedConstructor(classKind) {
  const f = impliedFunction(classKind, false);
  if (classKind === "base") return f;
  hiddenVariable(f.scope, "this");
  f.scope.fn.listsArguments = true;
  const call = inside(f, () => superCall(start, undefined));
  $push(f.a.list, node("expression", start, call));
  return f;
}
/** Without a list, it passes on the arguments of the constructor. */
function superCall(from, list) {
  hiddenVariable(ownerOfThis(fn).home, "the class");
  return withList(list, node("super", from, reference("this", from), reference("new.target", from)));
}
const initializerOf = (n, isStatic) =>
  isStatic ? (n.d ??= impliedFunction("initializer", true)) : (n.c ??= impliedFunction("initializer", false));
/** Behind its key. */
function parseField(n, m, isStatic) {
  let key = m.a;
  need(key.value !== "constructor");
  const initializer = initializerOf(n, isStatic);
  const value = eat("=") ? inside(initializer, () => parseAssignment(true)) : constantNode(undefined, start);
  named(value, nameOfKey(key));
  if (key.type === "key") {
    m.variable = hiddenVariable(scope, `key ${m.from}`);
    $push(n.list, withText("key", m));
    key = withVariable(m.variable, node("hidden", m.from));
  }
  $push(initializer.a.list, node("field", m.from, key, value));
  endStatement();
}
function parseClassMember(n, classKind) {
  const isStatic = eatModifier("static");
  if (isStatic && eat("{")) {
    const [initializer, home] = [initializerOf(n, true), scope];
    const block = inside(initializer, () => {
      enterFunction(memberRoutine("initializer", false, false, home, true));
      return leaveFunction(start, nodes(), parseBody(start));
    });
    return void $push(initializer.a.list, node("initializer", start, block));
  }
  const m = parseMember(classKind, isStatic);
  need(!isStatic || m.a.value !== "prototype");
  if (m.a.type === "name") {
    declarePrivate(m.a.text, m.text, isStatic);
    if (m.b && !findVariable(scope, brandName(isStatic)))
      initializerOf(n, isStatic).variable = hiddenVariable(scope, brandName(isStatic));
  }
  if (!m.b) parseField(n, m, isStatic);
  else if (m.text !== classKind) $push(n.list, m);
  else {
    need(!n.a);
    n.a = m.b;
  }
}
/** The outer one of its two scopes has its name, and the inner one its private names. */
function parseClass() {
  const [from, wasStrict] = [start, fn.isStrict];
  fn.isStrict = true;
  expect("class");
  const name = kind === WORD && token !== "extends" ? next() : "";
  need(mayBeDeclared(name));
  const variable = addVariable(enterScope("block"), name, "const");
  const parent = eat("extends") ? parseAccesses(true) : undefined;
  const classKind = parent ? "derived" : "base";
  enterScope("block");
  const n = withText(name, withList(nodes(), node("class", from, undefined, parent)));
  hasClass = true;
  for (expect("{"); !eat("}");) if (!eat(";")) parseClassMember(n, classKind);
  n.a ??= impliedConstructor(classKind);
  n.a.from = from;
  n.to = n.a.to = variable.readyFrom = previousEnd;
  n.assigns = lastAssignment >= from;
  fn.isStrict = wasStrict;
  return leaveScope(leaveScope(n));
}

// Expressions

/** The elements of an array, or the arguments of a call. */
function parseItems(end) {
  const list = nodes();
  while (listGoesOn(end, list.length)) {
    const from = start;
    if (eat("...")) $push(list, node("spread", from, onlyRead(parseAssignment(true))));
    else $push(list, token === "," && end === "]" ? node("empty", from) : parseAssignment(true));
  }
  return list;
}
function onlyRead(n) {
  if (n?.type === "name") n.use = "read";
  return n;
}
function parseRegularExpression() {
  const [from, end] = [start, skipRegularExpression()];
  const [text, flags] = [source.slice(from + 1, end), source.slice(end + 1, at)];
  need($c_re_is_valid(text, flags) && (__mentions.indices || !flags.includes("d")));
  next();
  const n = withText(text, node("regexp", from));
  n.value = flags;
  return n;
}
/** The text of each string is how it is written. */
function parseTemplate() {
  const [from, list] = [start, nodes()];
  for (;;) {
    const [first, piece] = [at, constantNode(readQuoted(BACKTICK), from)];
    $push(list, withText(source.slice(first, at - 1), piece));
    if (codeAt(at - 1) === BACKTICK) break;
    readFrom(at + 1);
    $push(list, parseExpression(true));
    need(token === "}");
  }
  next();
  return withList(list, node("template", from));
}
/** The arguments for the tag of a template. */
function parseTagged() {
  const { list, from } = parseTemplate();
  const cooked = [];
  const raw = [];
  const args = nodes();
  for (let n = 0; n < list.length; n += 2) {
    need(!list[n].text.includes("\r"));
    $push(cooked, list[n].value);
    $push(raw, list[n].text);
  }
  hasOwnObjects = true;
  $push(args, constantNode(templateObject(cooked, raw), from));
  for (let n = 1; n < list.length; n += 2) $push(args, list[n]);
  return args;
}
/** Or the parameters of an arrow function, which are read again once that is known. */
function parseGroup(from) {
  let n;
  do {
    if (token === ")" || eat("...")) doubts++;
    const item = token === ")" ? node("empty", from) : parseAssignment(true);
    n = n ? node("sequence", from + 1, n, item) : item;
  } while (eat(","));
  expect(")");
  n.isGrouped = true;
  return n;
}
function parseSuper(from, allowsCalls) {
  const owner = ownerOfThis(fn);
  if (allowsCalls && owner.kind === "derived" && eat("(")) return superCall(from, parseItems(")"));
  need(owner.home !== undefined);
  const [self, isComputed] = [reference("this", from), eat("[")];
  need(isComputed || (eat(".") && kind === WORD));
  const key = isComputed ? parseExpression(true) : parseKey();
  if (isComputed) expect("]");
  const home = hiddenVariable(owner.home, owner.isStatic ? "the class" : "the home");
  return withVariable(home, withText("super", node("member", from, self, key)));
}
function parseNew(from) {
  if (eat(".")) {
    need(eat("target") && ownerOfThis(fn).kind !== "script");
    return reference("new.target", from);
  }
  const callee = parseAccesses(false);
  return withList(eat("(") ? parseItems(")") : nodes(), node("new", from, callee));
}
function parsePrimary(allowsCalls) {
  const [from, value] = [start, literal];
  if (kind === LITERAL) return (next(), constantNode(value, from));
  if (startsFunction()) {
    const n = parseFunction();
    if (n.text) addVariable(n.scope.parent, n.text, "callee");
    return n;
  }
  if (kind === WORD && !isReserved(token)) return reference(next(), from);
  if (token === "/" || token === "/=") return parseRegularExpression();
  if (token === "`") return parseTemplate();
  if (token === "class") return parseClass();
  switch (next()) {
    case "(":
      return parseGroup(from);
    case "[":
      return withList(parseItems("]"), node("array", from));
    case "{":
      return parseObject(from);
    case "this":
      return reference("this", from);
    case "null":
      return constantNode(null, from);
    case "true":
      return constantNode(true, from);
    case "false":
      return constantNode(false, from);
    case "new":
      return parseNew(from);
    case "super":
      return parseSuper(from, allowsCalls);
  }
  return giveUp();
}
function callNode(from, n, list) {
  const callee = n.type === "optional" ? n.a : n;
  need(callee.type !== "chain" && !(callee.type === "name" && callee.text === "eval"));
  if (callee.type === "member") {
    const { a: object, b: key } = callee;
    // The method gets the object.
    (object.type === "optional" ? object.a : object).use = "";
    if (key.value === "apply") onlyRead(list[object.text === "Reflect" ? 2 : 1]);
    if (key.value === "from" && object.type === "name" && object.text === "Array") onlyRead(list[0]);
    if (key.value === "call" && (object.type === "member" ? object.b.value : object.text) === "slice")
      onlyRead(list[0]);
  }
  return withList(list, node("call", from, n));
}
function parseAccesses(allowsCalls) {
  const from = start;
  for (let n = parsePrimary(allowsCalls), isChain = false; ;) {
    const isOptional = eat("?.");
    if (isOptional) {
      need(allowsCalls);
      isChain = true;
      n = node("optional", from, n);
    }
    if (eat("[")) {
      const key = parseExpression(true);
      expect("]");
      n = node("member", from, onlyRead(n), key);
    } else if (allowsCalls && eat("(")) n = callNode(from, n, parseItems(")"));
    else if (isOptional || eat(".")) {
      const keyFrom = start;
      need(kind === WORD || kind === PRIVATE_NAME);
      // Only the engine knows which function has called another, and with what.
      if (token === "caller" || token === "arguments")
        need(!source.includes(n.type === "name" ? `function ${n.text}` : `callee.${token}`));
      if (n.text === "this") noteMember(token);
      if (kind === WORD) n = node("member", from, onlyRead(n), parseKey());
      else n = withText("#", node("member", from, n, reference(next(), keyFrom)));
    } else if (token === "`") {
      need(!isChain);
      n = callNode(from, n, parseTagged());
    } else return isChain ? node("chain", from, n) : n;
  }
}
function parseDelete(from) {
  const operand = parseUnary();
  const member = operand.type === "chain" ? operand.a : operand;
  need(member.type === "member" && !member.text);
  const n = withText("delete", node("unary", from, asTarget(member)));
  return member === operand ? n : node("chain", from, n);
}
function parseUnary() {
  const from = start;
  switch (token) {
    case "++":
    case "--":
      return withText(next(), node("prefix", from, asTarget(parseUnary())));
    case "await":
      if (!fn.isAsync || fn.isInParameters) break;
    case "!":
    case "-":
    case "+":
    case "~":
    case "typeof":
    case "void":
    case "delete": {
      const operator = next();
      const n = operator === "delete" ? parseDelete(from) : withText(operator, node("unary", from, parseUnary()));
      need(token !== "**");
      return n;
    }
  }
  const n = parseAccesses(true);
  if ((token !== "++" && token !== "--") || followsNewline) return n;
  return withText(next(), node("postfix", from, asTarget(n)));
}
function parseBrandCheck() {
  const from = start;
  const name = reference(next(), from);
  expect("in");
  return node("brand", from, name, parseBinary(RELATIONAL + 1, true));
}
/** With operators whose precedence is at least `lowest`. */
function parseBinary(lowest, allowsIn) {
  const from = start;
  let n = kind === PRIVATE_NAME && allowsIn && lowest <= RELATIONAL ? parseBrandCheck() : parseUnary();
  for (;;) {
    const level = numberOnly(PRECEDENCE[token] ?? 0) | 0;
    if (level < lowest || (token === "in" && !allowsIn)) return n;
    const operator = next();
    const right = parseBinary(operator === "**" ? level : level + 1, allowsIn);
    if (operator === "??") need(!isAndOr(n) && !isAndOr(right));
    n = withText(operator, node(level > HIGHEST_LOGICAL ? "binary" : "logical", from, n, right));
  }
}
const isAndOr = n => n.type === "logical" && !n.isGrouped && n.text !== "??";
function parseYield(from, allowsIn) {
  if (!followsNewline && eat("*")) return withText("yield*", node("unary", from, parseAssignment(allowsIn)));
  const isBare = endsStatement() || token === ")" || token === "]" || token === "," || token === ":";
  return withText("yield", node("unary", from, isBare ? constantNode(undefined, from) : parseAssignment(allowsIn)));
}
function parseAssignment(allowsIn) {
  const from = start;
  if (fn.yields && !fn.isInParameters && eat("yield")) return parseYield(from, allowsIn);
  const [before, referenced, lifted, doubted] = [previousEnd, references.length, hoisted.length, doubts];
  const n = parseBinary(1, allowsIn);
  const isArrow =
    token === "=>" || (kind === WORD && n.type === "name" && n.text === "async" && !followsNewline && peek() === "=>");
  if (isArrow || (token === "=" && isDestructuring(n))) {
    rewind(before, referenced, lifted, doubted);
    if (isArrow) return parseArrow(allowsIn);
    const target = parsePattern("");
    expect("=");
    return node("destructure", from, target, parseAssignment(allowsIn));
  }
  if (eat("?")) {
    const then = parseAssignment(true);
    expect(":");
    return node("if", from, n, then, parseAssignment(allowsIn));
  }
  // No comparison is left that could end like this.
  if (kind !== MARK || codeAt(at - 1) !== EQUALS) return n;
  const operator = $c_key_slice(source, start, at - 1);
  const isLogical = operator === "&&" || operator === "||" || operator === "??";
  next();
  const made = node(isLogical ? "assignIf" : "assign", from, asTarget(n), parseAssignment(allowsIn));
  if ((isLogical || !operator) && n.type === "name" && !n.isGrouped) named(made.b, n.text);
  return withText(operator, made);
}
function parseExpression(allowsIn) {
  const from = start;
  let n = parseAssignment(allowsIn);
  while (eat(",")) n = node("sequence", from, n, parseAssignment(allowsIn));
  return n;
}

// Statements

/** Passes on a statement that a semicolon ends. */
function ended(n) {
  endStatement();
  return n;
}
function parseCondition() {
  expect("(");
  const n = parseExpression(true);
  expect(")");
  return n;
}
const startsDeclaration = () => token === "var" || token === "let" || token === "const";
/** Without `allowsIn`, it is in the head of a loop. */
function parseDeclaration(allowsIn) {
  const [from, how, list] = [start, next(), nodes()];
  do $push(list, parseDeclarator(how, allowsIn));
  while (eat(","));
  if (allowsIn || token === ";")
    for (const d of list) need(d.b !== undefined || (how !== "const" && d.a.type === "name"));
  return withText(how, withList(list, node("declaration", from)));
}
function parseClassDeclaration() {
  const [first, n] = [scope.variables.length, parseClass()];
  need(n.text !== "");
  const name = declare(reference(n.text, n.from), "let");
  markReady(first);
  return node("declarator", n.from, name, n);
}
function parseFunctionDeclaration() {
  const f = parseFunction();
  const { from, text } = f;
  need(text !== "");
  const name = declare(reference(text, from), holdsVars(scope) ? "var" : "let");
  $push(scope.functions, node("declarator", from, name, f));
  if (holdsVars(scope) || fn.isStrict) return node("empty", from);
  // In sloppy code, one in a block is also a variable of the function around it.
  need(!f.scope.fn.isAsync && !f.scope.fn.yields);
  const outer = declare(reference(text, from), "var");
  outer.scope = scope.parent;
  return node("hoist", from, outer, reference(text, from));
}
/** A statement or a declaration. */
function parseItem() {
  if (startsDeclaration()) return ended(parseDeclaration(true));
  if (token === "class") return parseClassDeclaration();
  return startsFunction() ? parseFunctionDeclaration() : parseStatement();
}
function parseBlock() {
  const [from, list] = [start, nodes()];
  enterScope("block");
  for (expect("{"); !eat("}");) $push(list, parseItem());
  return leaveScope(node("block", from, withList(list, node("statements", from))));
}
/** From `in` or `of` on. */
function parseEach(from, target, awaits) {
  const how = next();
  need(how === "of" || (how === "in" && !awaits));
  const subject = onlyRead(how === "in" ? parseExpression(true) : parseAssignment(true));
  const n = withText(awaits ? "await" : how, node("each", from, target, subject));
  markReady(0);
  expect(")");
  n.c = parseStatement();
  return leaveScope(n);
}
function parseFor() {
  hasLoop = true;
  const awaits = fn.isAsync && eat("await");
  expect("(");
  enterScope("block");
  const from = start;
  let first;
  if (startsDeclaration()) {
    first = parseDeclaration(false);
    if (token !== ";") {
      const { a: target, b: value } = first.list[0];
      need(first.list.length === 1 && !value);
      return parseEach(target.type === "name" ? target.from : from, target, awaits);
    }
  } else if (token !== ";") {
    need(token !== "async");
    const [before, referenced, lifted, doubted] = [previousEnd, references.length, hoisted.length, doubts];
    first = node("expression", from, parseExpression(false));
    if (token !== ";") {
      rewind(before, referenced, lifted, doubted);
      return parseEach(from, parsePattern(""), awaits);
    }
  }
  need(!awaits && eat(";"));
  const test = token === ";" ? undefined : parseExpression(true);
  expect(";");
  const step = token === ")" ? undefined : parseExpression(true);
  expect(")");
  const n = node("for", from, test, parseStatement(), step);
  n.d = first;
  return leaveScope(n);
}
function parseDo(from) {
  hasLoop = true;
  enterScope("block");
  const body = parseStatement();
  expect("while");
  const n = node("do", from, parseCondition(), body);
  eat(";");
  return leaveScope(n);
}
function parseSwitch(from) {
  const [subject, list] = [parseCondition(), nodes()];
  const { variables } = enterScope("block");
  let [hasDefault, earlier] = [false, 0];
  for (expect("{"); !eat("}");)
    if (token === "case" || token === "default") {
      // A jump to this place passes over the declarations so far.
      while (earlier < variables.length) variables[earlier++].readyTo = start;
      const isDefault = next() === "default";
      need(!(isDefault && hasDefault));
      hasDefault ||= isDefault;
      $push(list, node("case", from, isDefault ? undefined : parseExpression(true)));
      expect(":");
    } else {
      need(list.length > 0);
      $push(list, parseItem());
    }
  return leaveScope(withList(list, node("switch", from, subject)));
}
function parseTry(from) {
  let n = parseBlock();
  need(token === "catch" || token === "finally");
  if (eat("catch")) {
    enterScope("catch");
    const target = eat("(") ? parsePattern("let") : undefined;
    markReady(0);
    if (target) expect(")");
    n = leaveScope(node("try", from, n, target, parseBlock()));
  }
  return eat("finally") ? node("finally", from, n, parseBlock()) : n;
}
function parseWith(from) {
  need(!fn.isStrict);
  const subject = parseCondition();
  addVariable(enterScope("with"), "", "let");
  return leaveScope(node("with", from, subject, parseStatement()));
}
function parseStatement() {
  const from = start;
  switch (token) {
    case "{":
      return parseBlock();
    case ";":
      next();
      return node("empty", from);
    case "var":
      return parseItem();
    case "if":
      next();
      return node("if", from, parseCondition(), parseStatement(), eat("else") ? parseStatement() : undefined);
    case "return":
      need(fn.kind !== "script" && fn.kind !== "initializer");
      next();
      return ended(node("return", from, endsStatement() ? undefined : parseExpression(true)));
    case "for":
      next();
      return parseFor();
    case "while":
      next();
      hasLoop = true;
      enterScope("block");
      return leaveScope(node("for", from, parseCondition(), parseStatement()));
    case "do":
      next();
      return parseDo(from);
    case "switch":
      next();
      return parseSwitch(from);
    case "break":
    case "continue": {
      const n = node(next() === "break" ? "break" : "continue", from);
      return ended(withText(kind === WORD && !followsNewline ? next() : "", n));
    }
    case "throw":
      next();
      need(!followsNewline);
      return ended(node("throw", from, parseExpression(true)));
    case "try":
      next();
      return parseTry(from);
    case "with":
      next();
      return parseWith(from);
    case "debugger":
      next();
      return ended(node("empty", from));
  }
  need(token !== "class" && !startsFunction());
  const n = parseExpression(true);
  if (n.type !== "name" || n.isGrouped || isUnspellable(n.text) || !eat(":")) return ended(node("expression", from, n));
  $pop(references);
  return withText(n.text, node("label", from, parseStatement()));
}

/** What `Function` has put together. The parameters must not reach past the brace at `opening`, nor the body end early. */
function parseMadeFunction(opening) {
  const f = parseFunction();
  need(f.a.from === opening && kind === END);
  return node("expression", 0, f);
}
/** The result is a function, whose parameter has the variables around the text if it `isDirect`. */
function parseScript(text, isStrict, isDirect, opening, undeclared) {
  [lastAssignment, doubts, hasOwnObjects] = [-1, 0, false];
  functionCount = 0;
  hasClass = hasCoroutine = hasLoop = hasUnknownMembers = sharesGlobals = false;
  startTokens(text);
  fn = new Routine("script", false, false);
  fn.isStrict = isStrict;
  enterScope(isDirect ? "around" : "block");
  if (isDirect) addVariable(scope, "", "let");
  enterScope("function");
  const body = opening ? parseMadeFunction(opening) : parseBody(0);
  need(!doubts);
  // These would belong to the function around the text, or be global.
  need(fn.isStrict || scope.variables.every(v => v.kind !== "var"));
  resolveAll(undeclared);
  return leaveFunction(0, nodes(), body);
}
function forgetText() {
  scope = fn = literal = undefined;
  source = token = sourceName = "";
  $truncate(references, 0);
  $truncate(hoisted, 0);
}
