// Parses code from a string. Whatever it does not know, or is not sure to be valid, it leaves to the engine.

function refuseText() {
  "use single";
  throw null;
}
/** If it is set, it gets the names that the text does not declare. */
let undeclaredInText;
const parseText = (() => {
  "use single";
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
      this.scope = scope;
      /** Whether evaluating it may change a variable. */
      this.assigns = lastAssignment >= from;
      this.isGrouped = false;
    }
  }
  class Variable {
    constructor(name, kind, scope) {
      this.name = name;
      this.kind = kind;
      this.scope = scope;
      this.ready = this.register = 0;
      this.isWritten = false;
      // A jump may pass over its declaration, which only a cell can tell.
      this.hasCell = scope.kind === "switch";
    }
  }
  class Scope {
    constructor(kind) {
      this.kind = kind;
      this.parent = scope;
      this.fn = fn;
      this.positions = undefined;
      this.variables = [];
      this.functions = [];
    }
  }
  class Routine {
    constructor(kind, isStrict) {
      this.kind = kind;
      this.parent = fn;
      this.isStrict = isStrict;
      this.captures = [];
    }
  }
  const table = entries => Object.assign(Object.create(null), Object.fromEntries(entries));
  const RESERVED = table(
    `async await break case catch class const continue debugger default delete do else enum eval export extends false finally for
    function if implements import in instanceof interface let new null package private protected public return static super switch
    this throw true try typeof var void while with yield`
      .split(/\s+/)
      .map(word => [word, true]),
  );
  // prettier-ignore
  const PRECEDENCE = table(
    ["??", "||", "&&", "|", "^", "&", "== != === !==", "< > <= >= in instanceof", "<< >> >>>", "+ -", "* / %", "**"]
      .flatMap((row, n) => row.split(" ").map(operator => [operator, n + 1])),
  );
  const [END, WORD, MARK, LITERAL] = Array(4).keys();

  let [source, token] = ["", ""];
  let [at, start, previousEnd, kind, lastAssignment] = [0, 0, 0, END, -1];
  let [followsNewline, hasArrows] = [false, false];
  let literal, scope, fn;
  const references = [];
  const hoisted = [];

  // Tokens

  const need = condition => void (condition || refuseText());
  const codeAt = n => source.charCodeAt(n) | 0;
  const isDigit = c => c >= 48 && c <= 57;
  const isOfWord = c => ((c | 32) >= 97 && (c | 32) <= 122) || isDigit(c) || c === 36 || c === 95;
  const isNewline = c => c === 10 || c === 13 || c >> 1 === 0x1014;
  function skipSpace() {
    for (followsNewline = false; ; at++) {
      const c = codeAt(at);
      if (c === 47 && codeAt(at + 1) === 47) while (at + 1 < source.length && !isNewline(codeAt(at + 1))) at++;
      else if (c === 47 && codeAt(at + 1) === 42) {
        const end = source.indexOf("*/", at + 2);
        for (need(end > 0); at <= end; at++) followsNewline ||= isNewline(codeAt(at));
      } else if (isNewline(c)) followsNewline = true;
      else if (c !== 32 && c !== 9) return;
    }
  }
  function escape() {
    const c = source.charAt(at++);
    if (c === "x" || c === "u") {
      let code = 0;
      for (let n = c === "x" ? 2 : 4; n--; at++) {
        need(digitValue(codeAt(at)) < 16);
        code = ((code << 4) | digitValue(codeAt(at))) & 65535;
      }
      return $c_str_unit(code);
    }
    need(c !== "" && c !== "\r" && !isDigit(codeAt(c === "0" ? at : at - 1)));
    return isNewline(codeAt(at - 1)) ? "" : "\0\b\t\n\v\f\r".charAt("0btnvfr".indexOf(c)) || c;
  }
  /** Goes past the quote, or in a template past the dollar sign of a substitution. */
  function quoted(quote) {
    for (let text = "", from = at; ;) {
      const c = codeAt(at++);
      if (c === quote || (quote === 96 && c === 36 && codeAt(at) === 123))
        return text + $c_key_slice(source, from, at - 1);
      need(at <= source.length && c !== 13 && (c !== 10 || quote === 96));
      if (c === 92) ((text += source.slice(from, at - 1) + escape()), (from = at));
    }
  }
  function number() {
    const digits = () => {
      while (isDigit(codeAt(at))) at++;
    };
    need(codeAt(at) !== 48 || !isDigit(codeAt(at + 1)));
    digits();
    if (codeAt(at) === 46) (at++, digits());
    if ((codeAt(at) | 32) === 101 && (codeAt(at + 1) === 43 || codeAt(at + 1) === 45)) at += 2;
    while (isOfWord(codeAt(at))) at++;
    const value = +source.slice(start, at);
    return (need(value === value), value);
  }
  function mark(c) {
    const [second, third] = [codeAt(++at), codeAt(at + 1)];
    if (c === 46) at += second === c && third === c ? 2 : 0;
    else if (c === 63 && second !== c) at += +(second === 46 && !isDigit(third));
    else if ((c === 61 && second === 62) || ((c === 43 || c === 45) && second === c)) at++;
    else if (c === 61 || c === 33) at += second !== 61 ? 0 : third === 61 ? 2 : 1;
    else if ("+-*/%&|^<>?".includes(source.charAt(start))) {
      if (second === c && c !== 37 && c !== 94) at += c === 62 && third === c ? 2 : 1;
      if (codeAt(at) === 61) at++;
    }
    // The comments of HTML.
    need(!(c === 60 && second === 33 && third === 45) && c < 127 && c !== 92);
  }
  function next() {
    const taken = token;
    previousEnd = at;
    skipSpace();
    const c = codeAt((start = at));
    kind = LITERAL;
    if (at >= source.length) kind = END;
    else if (c === 34 || c === 39) (at++, (literal = quoted(c)));
    else if (isDigit(c) || (c === 46 && isDigit(codeAt(at + 1)))) literal = number();
    else if (isOfWord(c)) for (kind = WORD; isOfWord(codeAt(at));) at++;
    else ((kind = MARK), mark(c));
    token = kind === LITERAL ? "" : $c_key_slice(source, start, at);
    return taken;
  }
  const eat = text => token === text && (next(), true);
  const expect = text => need(eat(text));
  /** For a list with commas. */
  const goesOn = (end, count) => !eat(end) && !(count && (expect(","), eat(end)));
  const endsStatement = () => token === ";" || token === "}" || followsNewline || kind === END;
  const semicolon = n => (need(endsStatement()), eat(";"), n);
  function startsArrow() {
    if (!hasArrows || (kind !== WORD && token !== "(")) return false;
    const before = previousEnd;
    if (token === "(")
      do next();
      while (kind === WORD || kind === LITERAL || (kind === MARK && ",{}[]:=-...".includes(token)));
    const found = (kind === WORD || token === ")") && (skipSpace(), source.startsWith("=>", at));
    return ((at = before), next(), found);
  }

  // Names

  const node = (type, from, a, b, c) => new Syntax(type, from, a, b, c);
  const withText = (text, n) => ((n.text = text), n);
  const withList = (list, n) => ((n.list = list), n);
  const nodes = () => [];
  function constant(value, from) {
    const n = node("constant", from);
    return ((n.value = value), n);
  }
  const enter = kind => (scope = new Scope(kind));
  const leave = n => ((scope = scope.parent), n);
  function find(s, name) {
    const n = s.positions?.get(name);
    return typeof n === "number" ? s.variables[n] : undefined;
  }
  function add(s, name, how) {
    const old = find(s, name);
    if (old) return (need(how === "var" && (old.kind === "var" || old.kind === "parameter")), old);
    const made = new Variable(name, how, s);
    (s.positions ??= new Map()).set(name, s.variables.length);
    return ($push(s.variables, made), made);
  }
  function reference(name, from) {
    const n = withText(name, node("name", from));
    return ($push(references, n), n);
  }
  function identifier() {
    const from = start;
    need(kind === WORD && !RESERVED[token]);
    return reference(next(), from);
  }
  function declare(n, how) {
    need(n.text !== "arguments");
    let s = scope;
    while (how === "var" && s.kind !== "function" && s.kind !== "body") s = s.parent;
    need(!(s.kind === "body" || s.parent?.kind === "catch") || !find(s.parent, n.text));
    const variable = add(s, n.text, how);
    if (how === "var") ((variable.isWritten = true), $push(hoisted, n));
    else n.variable = variable;
    return n;
  }
  function target(n) {
    need(n.type === "member" || (n.type === "name" && n.text !== "this" && n.text !== "arguments"));
    if (n.type === "name") ((n.value = true), (lastAssignment = n.from));
    else need(n.a.text !== "arguments" && !isLocked(builtinOf(n.a), n.b.value));
    return n;
  }
  /** What `A` or `A.prototype` is, if that is a global variable. */
  function builtinOf(n) {
    if (n.type === "name" && n.text < "a" && isNamedGlobal(n.text)) return globalThis[n.text];
    const o = n.type === "name" ? globalThis : n.type === "member" && n.b.value === "prototype" && builtinOf(n.a);
    return $is(o, "object") && !isExotic(o) ? $c_dyn_own(o, n.text || "prototype") : undefined;
  }
  function capture(variable, user) {
    for (; user !== variable.scope.fn; user = user.parent) {
      variable.hasCell = true;
      if (!user.captures.includes(variable)) $push(user.captures, variable);
    }
  }
  function resolve(n) {
    const isImplicit = n.text === "this" || n.text === "arguments";
    for (let s = n.scope; s && !n.variable; s = s.parent) {
      if (s.kind === "with" && n.text !== "this") capture(s.variables[0], n.scope.fn);
      n.variable = find(s, n.text);
      if (!n.variable && isImplicit && s.kind === "function" && s.fn.kind !== "arrow")
        n.variable = add(s, n.text, "implicit");
    }
    const { variable } = n;
    if (!variable) return void (undeclaredInText && $push(undeclaredInText, n.text));
    if (n.value) (need(variable.kind !== "const" && variable.kind !== "self"), (variable.isWritten = true));
    if (n.from < variable.ready) variable.hasCell = true;
    capture(variable, n.scope.fn);
  }
  /** In sloppy code it follows the parameters, which may not show. A method does not know its `callee`. */
  function checkArguments(n) {
    const { fn, variables } = n.variable.scope;
    need(fn.kind !== "script");
    if (fn.isStrict) return;
    need(fn.kind === "function" || !source.includes("callee"));
    const isRead = codeAt(n.to) === 91 || source.startsWith(".length", n.to) || n.a !== undefined;
    for (const v of variables) need(v.kind !== "parameter" || (isRead && !v.isWritten));
  }

  // Functions and patterns

  function key() {
    const [from, value] = [start, kind === LITERAL ? literal : token];
    if (!eat("[")) return (need(kind === WORD || kind === LITERAL), next(), constant(value, from));
    const n = assignment(true);
    return (expect("]"), node("key", from, n));
  }
  function pattern(how) {
    const [from, list] = [start, nodes()];
    if (eat("[")) {
      while (goesOn("]", list.length)) $push(list, token === "," ? node("empty", start) : declare(identifier(), how));
      return withList(list, node("array", from));
    }
    if (!eat("{")) return declare(identifier(), how);
    while (goesOn("}", list.length)) {
      const before = previousEnd;
      const name = key();
      if (!eat(":")) ((at = before), next(), need(kind === WORD));
      $push(list, node("property", from, name, declarator(how, true)));
    }
    return withList(list, node("object", from));
  }
  function markReady(n) {
    if (n.variable) n.variable.ready = n.variable.kind === "parameter" ? 0 : previousEnd;
    else if (n.list) for (const part of n.list) markReady(part.type === "property" ? part.b.a : part);
  }
  function named(n, name) {
    if (n.type === "function" && !n.text) n.text = name;
    return n;
  }
  function declarator(how, allowsIn) {
    const left = pattern(how);
    const value = eat("=") ? named(assignment(allowsIn), left.text) : undefined;
    return (markReady(left), node("declarator", left.from, left, value));
  }
  function directives(isSimple) {
    const before = previousEnd;
    while (kind === LITERAL && typeof literal === "string") {
      const isStrict = at - start === 12 && literal === "use strict";
      next();
      if (!eat(";") && kind !== END && token !== "}" && !(followsNewline && kind !== MARK && !PRECEDENCE[token])) {
        need(!followsNewline);
        break;
      }
      if (isStrict) (need(isSimple), (fn.isStrict = true));
    }
    ((at = before), next());
  }
  function routine(form, from, ownName, allowsIn) {
    fn = new Routine(form, fn.isStrict);
    enter("block");
    if (ownName) add(scope, ownName, "self");
    enter("function");
    const list = nodes();
    if (form === "arrow" && kind === WORD) $push(list, declarator("parameter", true));
    else
      for (expect("("); goesOn(")", list.length);)
        if (!eat("...")) $push(list, declarator("parameter", true));
        else ($push(list, node("spread", start, pattern("parameter"))), need(token === ")"));
    const isSimple = list.every(p => p.type !== "spread" && p.a.type === "name" && !p.b);
    if (!isSimple) {
      need(fn.isStrict || !source.includes("arguments"));
      for (const v of scope.variables) ((v.kind = "let"), (v.ready = previousEnd));
      enter("body");
    }
    if (form === "arrow") (need(!followsNewline), expect("=>"));
    const opening = start;
    const body =
      form === "arrow" && token !== "{"
        ? node("return", opening, assignment(allowsIn))
        : (expect("{"), directives(isSimple), statements(opening, "}"));
    if (!isSimple) leave();
    const n = withText(ownName, withList(list, node("function", from, body)));
    fn = fn.parent;
    return leave(leave(n));
  }

  // Expressions

  function items(end) {
    const list = nodes();
    while (goesOn(end, list.length))
      $push(list, eat("...") ? node("spread", start, assignment(true)) : assignment(true));
    return list;
  }
  function property() {
    const [from, word] = [start, kind === WORD ? token : ""];
    if (eat("...")) return node("spread", from, assignment(true));
    const name = key();
    const value = eat(":")
      ? assignment(true)
      : token === "("
        ? routine("method", from, "", true)
        : (need(word !== "" && !RESERVED[word]), reference(word, from));
    need(name.value !== "__proto__");
    if (value.type === "function") (need(name.type === "constant"), named(value, `${name.value}`));
    return node("property", from, name, value);
  }
  function regularExpression(from) {
    let isInClass = false;
    for (at = from + 1; isInClass || codeAt(at) !== 47; at++) {
      const c = codeAt(at);
      if (c === 92) at++;
      need(at < source.length && !isNewline(codeAt(at)));
      isInClass = c === 91 || (isInClass && c !== 93);
    }
    const end = at++;
    while (isOfWord(codeAt(at))) at++;
    const [text, flags] = [source.slice(from + 1, end), source.slice(end + 1, at)];
    need($c_re_is_valid(text, flags));
    return (next(), node("pattern", from, constant(text, from), constant(flags, from)));
  }
  function template(from) {
    const list = nodes();
    while (($push(list, constant(quoted(96), from)), codeAt(at - 1) !== 96)) {
      (at++, next());
      $push(list, expression(true));
      need(token === "}");
    }
    return (next(), withList(list, node("template", from)));
  }
  function primary() {
    const [from, value] = [start, literal];
    if (kind === LITERAL) return (next(), constant(value, from));
    if (kind === WORD && !RESERVED[token]) return reference(next(), from);
    if (token === "/" || token === "/=") return regularExpression(from);
    if (token === "`") return template(from);
    switch (next()) {
      case "this":
        return reference("this", from);
      case "null":
        return constant(null, from);
      case "true":
        return constant(true, from);
      case "false":
        return constant(false, from);
      case "[":
        return withList(items("]"), node("array", from));
      case "(": {
        const n = expression(true);
        return (expect(")"), (n.isGrouped = true), n);
      }
      case "{": {
        const list = nodes();
        while (goesOn("}", list.length)) $push(list, property());
        return withList(list, node("object", from));
      }
      case "function":
        need(!RESERVED[token] && token !== "arguments");
        return routine("function", from, kind === WORD ? next() : "", true);
      case "new": {
        const callee = accesses(false);
        return withList(eat("(") ? items(")") : nodes(), node("new", from, callee));
      }
    }
    return refuseText();
  }
  function accesses(allowsCalls) {
    const from = start;
    for (let n = primary(), isChain = false; ;) {
      const isOptional = eat("?.");
      if (isOptional) (need(allowsCalls), (isChain = true), (n = node("optional", from, n)));
      if (eat("[")) {
        const name = expression(true);
        n = (expect("]"), node("member", from, n, name));
      } else if (allowsCalls && eat("(")) {
        const callee = isOptional ? n.a : n;
        need(callee.type !== "chain");
        n = withList(items(")"), node("call", from, n));
        // This tells `checkArguments` that the list is only read.
        if (callee.type === "member" && callee.b.value === "apply" && n.list[1]?.type === "name") n.list[1].a = callee;
      } else if (isOptional || eat(".")) n = (need(kind === WORD), node("member", from, n, key()));
      else return (need(token !== "`"), isChain ? node("chain", from, n) : n);
    }
  }
  function unary() {
    const from = start;
    switch (token) {
      case "++":
      case "--":
        return withText(next(), node("prefix", from, target(unary())));
      case "!":
      case "-":
      case "+":
      case "~":
      case "typeof":
      case "void":
      case "delete": {
        const n = withText(next(), node("unary", from, unary()));
        if (n.text === "delete") (need(n.a.type === "member"), target(n.a));
        return (need(token !== "**"), n);
      }
    }
    const n = accesses(true);
    return (token === "++" || token === "--") && !followsNewline
      ? withText(next(), node("postfix", from, target(n)))
      : n;
  }
  function binary(lowest, allowsIn) {
    const from = start;
    for (let n = unary(); ;) {
      const level = +(PRECEDENCE[token] ?? 0) | 0;
      if (level < lowest || (token === "in" && !allowsIn)) return n;
      const operator = next();
      n = withText(
        operator,
        node(level > 3 ? "binary" : "logical", from, n, binary(operator === "**" ? level : level + 1, allowsIn)),
      );
      const mixes = side => side.type === "logical" && !side.isGrouped && side.text !== "??";
      need(level > 1 || !(mixes(n.a) || mixes(n.b)));
    }
  }
  function assignment(allowsIn) {
    const from = start;
    if (startsArrow()) return routine("arrow", from, "", allowsIn);
    const n = binary(1, allowsIn);
    if (eat("?")) return node("if", from, n, assignment(true), (expect(":"), assignment(allowsIn)));
    if (kind !== MARK || codeAt(at - 1) !== 61) return n;
    const operator = next().slice(0, -1);
    const isLogical = operator === "&&" || operator === "||" || operator === "??";
    const made = withText(operator, node(isLogical ? "assignIf" : "assign", from, target(n), assignment(allowsIn)));
    if ((isLogical || !operator) && n.type === "name") (need(!n.isGrouped), named(made.b, n.text));
    return made;
  }
  function expression(allowsIn) {
    const from = start;
    let n = assignment(allowsIn);
    while (eat(",")) n = node("sequence", from, n, assignment(allowsIn));
    return n;
  }

  // Statements

  function condition() {
    const n = (expect("("), expression(true));
    return (expect(")"), n);
  }
  const declares = () => token === "var" || token === "let" || token === "const";
  function declaration(allowsIn) {
    const [from, how, list] = [start, next(), nodes()];
    do $push(list, declarator(how, allowsIn));
    while (eat(","));
    if (allowsIn || token === ";")
      for (const d of list) need(d.b !== undefined || (how !== "const" && d.a.type === "name"));
    return withText(how, withList(list, node("declaration", from)));
  }
  function item() {
    const from = start;
    if (declares()) return semicolon(declaration(true));
    if (!eat("function")) return statement();
    const isOutermost = scope.kind === "function" || scope.kind === "body";
    need(isOutermost || fn.isStrict);
    const name = declare(identifier(), isOutermost ? "var" : "let");
    $push(scope.functions, node("declarator", from, name, withText(name.text, routine("function", from, "", true))));
    return node("empty", from);
  }
  function statements(from, end) {
    const list = nodes();
    while (end ? !eat(end) : kind !== END) $push(list, item());
    return withList(list, node("statements", from));
  }
  const block = () => (expect("{"), enter("block"), leave(node("block", start, statements(start, "}"))));
  function loop(from) {
    (expect("("), enter("block"));
    const first =
      token === ";" ? undefined : declares() ? declaration(false) : node("expression", from, expression(false));
    if (!eat(";")) {
      need((token === "in" || token === "of") && (!first.list || (first.list.length === 1 && !first.list[0].b)));
      const [left, how] = [first.list ? first.list[0].a : target(first.a), next()];
      const right = how === "in" ? expression(true) : assignment(true);
      if (first.list) markReady(left);
      return leave(withText(how, node("each", from, left, right, (expect(")"), statement()))));
    }
    const test = token === ";" ? undefined : expression(true);
    const step = (expect(";"), token === ")") ? undefined : expression(true);
    const n = node("for", from, test, (expect(")"), statement()), step);
    return ((n.d = first), leave(n));
  }
  function cases(from, subject) {
    const list = nodes();
    for (expect("{"), enter("switch"); !eat("}");)
      if (eat("case")) ($push(list, node("case", from, expression(true))), expect(":"));
      else if (!eat("default")) (need(list.length > 0), $push(list, item()));
      else
        (need(list.every(n => n.type !== "case" || n.a !== undefined)), $push(list, node("case", from)), expect(":"));
    return leave(withList(list, node("switch", from, subject)));
  }
  function handler(from) {
    enter("catch");
    const name = eat("(") ? declare(identifier(), "let") : undefined;
    if (name) expect(")");
    return leave(node("catch", from, name, block()));
  }
  function statement() {
    const from = start;
    switch (token) {
      case "{":
        return block();
      case ";":
        return (next(), node("empty", from));
      case "var":
        return item();
      case "function":
        return refuseText();
      case "if":
        return (next(), node("if", from, condition(), statement(), eat("else") ? statement() : undefined));
      case "for":
        return (next(), loop(from));
      case "while":
        return (next(), enter("block"), leave(node("for", from, condition(), statement())));
      case "do": {
        const body = (next(), enter("block"), statement());
        const n = node("do", from, (expect("while"), condition()), body);
        return (eat(";"), leave(n));
      }
      case "switch":
        return (next(), cases(from, condition()));
      case "break":
      case "continue": {
        const n = node(next() === "break" ? "break" : "continue", from);
        return semicolon(withText(kind === WORD && !followsNewline ? next() : "", n));
      }
      case "return":
        (need(fn.kind !== "script"), next());
        return semicolon(node("return", from, endsStatement() ? undefined : expression(true)));
      case "throw":
        return (next(), need(!followsNewline), semicolon(node("throw", from, expression(true))));
      case "try": {
        const body = (next(), block());
        const n = eat("catch") ? node("try", from, body, handler(from)) : body;
        return eat("finally") ? node("finally", from, n, block()) : (need(n !== body), n);
      }
      case "with": {
        const subject = (need(!fn.isStrict), next(), condition());
        add(enter("with"), "", "let");
        return leave(node("with", from, subject, statement()));
      }
    }
    const n = expression(true);
    if (n.type !== "name" || n.isGrouped || n.text === "this" || !eat(":"))
      return semicolon(node("expression", from, n));
    return withText(n.text, node("label", from, statement()));
  }

  /** The result is a function whose parameter has the variables around the text, if there are any. */
  function script(text, isStrict, hasScope, opening) {
    ((source = text), (at = 0), (lastAssignment = -1), (hasArrows = text.includes("=>")));
    fn = new Routine("script", isStrict);
    add(enter(hasScope ? "with" : "block"), "", "around");
    (enter("function"), next(), directives(true));
    const made = opening ? (next(), next(), withText("anonymous", routine("function", 0, "", true))) : undefined;
    need(!made || (made.a.from === opening && kind === END));
    const body = made ? node("return", 0, made) : statements(0, "");
    const last = body.list?.findLast(n => n.type !== "empty" && n.type !== "declaration");
    if (last) {
      (need(last.type === "expression"), (last.type = "return"));
      // Declarations may follow the value.
      const all = body.list;
      // Not `indexOf`, which would make the trees dynamic, and so open to the program's changes of built-ins.
      let at = all.length - 1;
      while (all[at] !== last) at--;
      if (at + 1 < all.length) {
        (withList(nodes(), body), (last.b = withList(nodes(), node("statements", last.from))));
        for (let n = 0; n < all.length; n++) $push(n > at ? last.b.list : body.list, all[n]);
      }
    }
    need(fn.isStrict || scope.variables.every(v => v.kind !== "var"));
    for (const n of references) if (!n.variable) resolve(n);
    for (const n of references) if (n.text === "arguments") checkArguments(n);
    for (const n of hoisted) need(n.variable.kind === "var" || n.variable.kind === "parameter");
    return withList(nodes(), node("function", 0, body));
  }
  return (text, isStrict, hasScope, opening) => {
    try {
      return script(text, isStrict, hasScope, opening);
    } finally {
      scope = fn = literal = undefined;
      source = token = "";
      ($truncate(references, 0), $truncate(hoisted, 0));
    }
  };
})();
