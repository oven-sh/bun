// Turns the trees of parser.js into the instructions of static_tier/evaluator.h, which calls these helpers for all but the simplest cases.

const compileText = (() => {
  "use single";
  // prettier-ignore
  const [MOVE, LOAD, STORE, CELL, SHARE, LIST, OBJECT, GET, SET, SET_LOOSELY, DEFINE, CALL, NEW, JUMP, IF, UNLESS, IF_NULLISH, RETURN, THROW, CATCH,
    NOT, TYPEOF, KEY, TEXT, NUMERIC, INCREASE, DECREASE, FIRST_OPERATOR] = Array(28).keys();
  const OPERATORS = "=== == < <= > >= + - * / % & | ^ << >> >>> ** in instanceof".split(" ");
  const [RECEIVER, CALLEE, GIVEN, FIRST_PARAMETER] = Array(4).keys();
  const [MAX_REGISTERS, MAX_LISTED, ANYWHERE] = [8192, 64, -1];

  // Run time

  const describe = x =>
    typeof x === "string"
      ? `"${x}"`
      : $is(x, "object")
        ? `an instance of ${textOnly(x.constructor?.name) || "Object"}`
        : typeof x === "symbol"
          ? "a Symbol"
          : `${x}`;
  function complain(op, x, whole, head) {
    if (op === LOAD || op === STORE) throwReferenceError(`Cannot access '${whole}' before initialization.`);
    if (op === CALL) throwTypeError(`${head} is not a function. (In '${whole}', '${head}' is ${describe(x)})`);
    if (op !== NEW) throwTypeError(`${x} is not an object (evaluating '${whole}')`);
    throwTypeError(
      `${typeof x === "function" ? "function" : describe(x).replace("an instance of ", "")} is not a constructor (evaluating '${whole}')`,
    );
  }
  function operate(op, a, b) {
    switch (op) {
      case KEY:
        return propertyKey(a);
      case TEXT:
        return `${a}`;
      case NUMERIC:
        return a++;
      case INCREASE:
        return ++a;
      case DECREASE:
        return --a;
    }
    // prettier-ignore
    switch ((op | 0) - FIRST_OPERATOR) {
      case 1: return a == b;
      case 2: return a < b;
      case 3: return a <= b;
      case 4: return a > b;
      case 5: return a >= b;
      case 6: return a + b;
      case 7: return a - b;
      case 8: return a * b;
      case 9: return a / b;
      case 10: return a % b;
      case 11: return a & b;
      case 12: return a | b;
      case 13: return a ^ b;
      case 14: return a << b;
      case 15: return a >> b;
      case 16: return a >>> b;
      case 17: return a ** b;
      case 18: return a in b;
    }
    return a instanceof b;
  }
  const UNARY = { "-": x => -x, "+": x => +x, "~": x => ~x };
  const remove = (o, key, isStrict) => (isStrict ? delete o[key] : deleteProperty(toObject(o), propertyKey(key)));
  const applyTo = (f, self, list) => $call(f, self, ...list);
  const constructWith = (f, list) => new f(...list);
  const spreadOnto = (list, items) => void (Array.isArray(list) && append(list, items));
  const restOf = (list, from) => tail(listOnly(list), from | 0);
  const newPattern = (text, flags) => new RegExp(textOnly(text), textOnly(flags));
  const looseReceiver = x => (x == null ? globalThis : toObject(x));
  const argumentsOf = function () {
    return arguments;
  };
  function newArguments(given, callee) {
    const list = applyTo(argumentsOf, undefined, given);
    return (callee && addCallee(list, callee), list);
  }
  const isInScope = (o, name) => name in o && !($is((o = o[Symbol.unscopables]), "object") && o[name]);
  const refuseNullish = (x, key) =>
    throwTypeError(
      key === undefined
        ? "Cannot destructure null or undefined value"
        : `Cannot destructure property '${key}' from null or undefined value`,
    );
  /** A stepper gives itself at the end, and closes its iterator if it is told to. */
  function keyStepper(subject) {
    const [keys, o] = [keysOf(subject, true), Object(subject)];
    let at = 0;
    return function step() {
      while (at < keys.length) if (isStillListed(o, keys[at++])) return keys[at - 1];
      return step;
    };
  }
  function valueStepper(subject) {
    const method = subject[Symbol.iterator];
    const iterator = iteratorResult(typeof method === "function" ? $call(method, subject) : throwNotIterable(subject));
    const { next } = iterator;
    return function step(closes, isThrowing) {
      try {
        const f = closes ? iterator.return : next;
        const result = closes && f == null ? undefined : iteratorResult($call(f, iterator));
        return closes || result.done ? step : result.value;
      } catch (error) {
        if (!isThrowing) throw error;
      }
    };
  }
  function firstValues(subject, count) {
    const [step, out] = [valueStepper(subject), []];
    for (let value; out.length < count; $push(out, value)) if ((value = step()) === step) return out;
    return (step(true), out);
  }
  function closure(unit, cells, form, name, length, text) {
    const f =
      form === "function"
        ? function callee(...args) {
            "use prototype";
            return $c_dyn_evaluate(unit, cells, this, callee, args);
          }
        : {
            f(...args) {
              return $c_dyn_evaluate(unit, cells, this, undefined, args);
            },
          }.f;
    $c_dyn_put(f, "length", length, UNLISTED | READ_ONLY);
    $c_dyn_put(f, "name", name, UNLISTED | READ_ONLY);
    return ((f.$$evaluated = textOnly(text)), f);
  }

  // Instructions

  class Unit {
    constructor(fn) {
      this.fn = fn;
      this.code = [0, 0];
      this.labels = [0];
      this.constants = [
        undefined,
        source,
        complain,
        operate,
        "undefined",
        "object",
        "boolean",
        "number",
        "string",
        "symbol",
        "bigint",
        "function",
        undefined,
      ];
      this.top = this.registers = this.handler = 0;
      this.exit = undefined;
    }
  }
  const NOTHING = ~12;
  /** What a jump out of a statement has to know. */
  class Exit {
    constructor(n, name, next) {
      this.outer = unit.exit;
      this.n = n;
      this.name = name;
      this.end = label();
      this.next = next;
      this.handler = unit.handler;
      this.stepper = 0;
    }
  }
  let unit;
  let [source, budget, isDirect] = ["", 0, false];

  const label = () => ($push(unit.labels, 0), unit.labels.length - 1);
  const place = at => void (unit.labels[at] = unit.code.length);
  const constant = value =>
    value === undefined ? NOTHING : ($push(unit.constants, value), -unit.constants.length | 0);
  function reserve(count) {
    if ((unit.top += count) > MAX_REGISTERS) refuseText();
    unit.registers = $max(unit.registers, unit.top);
    return (unit.top - count) | 0;
  }
  const addWords = (a, b, c, d) => (
    addTo(unit.code, a | 0),
    addTo(unit.code, b | 0),
    addTo(unit.code, c | 0),
    addTo(unit.code, d | 0)
  );
  /** `n` is what an error quotes. */
  function emit(op, a, b, c, n) {
    if (--budget < 0) refuseText();
    (addWords(op, a, b, c), addWords(unit.handler, n?.from, n?.a?.to, n?.to));
    return a | 0;
  }
  const result = (op, to, b, c, n) => emit(op, to === ANYWHERE ? reserve(1) : to, b, c, n);
  const move = (to, from) => (to === from ? to : result(MOVE, to, from));
  function helper(f, ...operands) {
    const first = reserve(2 + operands.length);
    move(first, constant(f));
    operands.forEach((operand, n) => move(first + 2 + n, operand));
    unit.top = first + 1;
    return emit(CALL, first, first, operands.length);
  }
  function operator(text, to, a, b) {
    if (text !== "!=" && text !== "!==") return result(FIRST_OPERATOR + OPERATORS.indexOf(text), to, a, b);
    return result(NOT, to, operator(text === "!=" ? "==" : "===", ANYWHERE, a, b));
  }
  const store = (o, key, operand, n) => emit(unit.fn.isStrict ? SET : SET_LOOSELY, o, key, operand, n);

  // Variables

  const cellOf = v => (v.scope.fn === unit.fn ? v.register : ~unit.fn.captures.indexOf(v));
  const load = (v, n) => (v.hasCell ? result(LOAD, ANYWHERE, cellOf(v), 0, n) : v.register);
  const initialize = (v, operand) => (v.hasCell ? emit(STORE, operand, cellOf(v)) : move(v.register, operand));
  function declare(scope) {
    for (const v of scope.variables) {
      v.register = reserve(1);
      if (v.hasCell) emit(CELL, v.register, NOTHING, +(v.kind !== "var"));
      else if (v.kind === "var" && scope.kind === "body") move(v.register, NOTHING);
    }
  }
  function hoist(scope) {
    for (const d of scope.functions) statement(d);
  }
  const enter = scope => (declare(scope), hoist(scope));
  /** A register with the object of a `with` that has the name, or with undefined. 0 if there is no `with`. */
  function holderOf(n) {
    let [holder, found] = [0, 0];
    for (let s = n.scope; s !== n.variable?.scope && n.text !== "this"; s = s.parent) {
      if (s.kind !== "with") continue;
      if (!holder) ((holder = reserve(1)), (found = label()));
      emit(IF, found, helper(isInScope, move(holder, load(s.variables[0])), constant(n.text)));
    }
    if (holder) (move(holder, NOTHING), place(found));
    return holder;
  }
  function read(n, holder, isOptional) {
    if (!holder && n.variable) return load(n.variable, n);
    if (!holder && n.text === "undefined") return NOTHING;
    const [to, other, done, name] = [reserve(1), label(), label(), constant(n.text)];
    if (holder) emit(UNLESS, other, holder);
    emit(GET, to, holder || constant(globalThis), name);
    if (!holder && !isOptional) emit(IF_NULLISH, other, to);
    (emit(JUMP, done), place(other));
    move(to, holder ? read(n, 0, isOptional) : helper(readGlobal, name));
    return (place(done), to);
  }
  function write(n, holder, operand) {
    const v = n.variable;
    if (holder) {
      const [other, done] = [label(), label()];
      (emit(UNLESS, other, holder), store(holder, constant(n.text), operand), emit(JUMP, done));
      (place(other), write(n, 0, operand), place(done));
    } else if (v) v.hasCell ? emit(STORE, operand, cellOf(v), +!!n.value, n) : move(v.register, operand);
    else (unit.fn.isStrict && read(n, 0, false), store(constant(globalThis), constant(n.text), operand));
  }
  const homeOf = (n, holder) => (n.variable && !n.variable.hasCell && !holder ? n.variable.register : ANYWHERE);
  function bind(n, operand) {
    if (n.type === "name") return write(n, holderOf(n), operand);
    if (n.type === "member") return void store(stable(n.a, n), value(n.b, ANYWHERE), operand, n);
    if (n.type === "empty") return;
    const o = n.type === "array" ? helper(firstValues, operand, constant(n.list.length)) : move(ANYWHERE, operand);
    const [bad, good] = [label(), label()];
    (emit(IF_NULLISH, bad, o),
      emit(JUMP, good),
      place(bad),
      helper(refuseNullish, o, constant(n.list[0]?.a?.value)),
      place(good));
    n.list.forEach((p, at) =>
      n.type === "array"
        ? bind(p, result(GET, ANYWHERE, o, constant(at)))
        : bindOr(p.b, result(GET, ANYWHERE, o, value(p.a, ANYWHERE))),
    );
  }
  function bindOr(d, register) {
    const done = label();
    if (d.b) (emit(UNLESS, done, operator("===", ANYWHERE, register, NOTHING)), into(register, d.b));
    (place(done), bind(d.a, register));
  }

  // Expressions

  function into(to, n) {
    const { top } = unit;
    move(to, value(n, to));
    return ((unit.top = top), to);
  }
  /** An operand that the rest of an expression cannot change. */
  const stable = (n, rest) => (rest.assigns ? into(reserve(1), n) : value(n, ANYWHERE));
  const isLong = list => list.length > MAX_LISTED || list.some(n => n.type === "spread");
  function array(list, to) {
    const first = unit.top;
    if (!isLong(list)) return (list.forEach(n => into(reserve(1), n)), result(LIST, to, first, list.length));
    emit(LIST, reserve(1), first, 0);
    for (const n of list) {
      if (n.type === "spread") helper(spreadOnto, first, value(n.a, ANYWHERE));
      else emit(DEFINE, first, result(GET, ANYWHERE, first, constant("length")), value(n, ANYWHERE));
      unit.top = first + 1;
    }
    return first;
  }
  let chainEnd = 0;
  function call(n, to) {
    const [first, callee] = [reserve(2), n.a.type === "optional" ? n.a.a : n.a];
    if (callee.type === "member") emit(GET, first, into(first + 1, callee.a), value(callee.b, ANYWHERE), callee);
    else if (callee.type !== "name") (into(first, callee), move(first + 1, NOTHING));
    else {
      const holder = holderOf(callee);
      move(first, read(callee, holder, false));
      // Only a real `with` gives a receiver.
      move(first + 1, holder && !isDirect ? holder : NOTHING);
    }
    if (callee !== n.a) emit(IF_NULLISH, chainEnd, first);
    unit.top = first + 2;
    if (isLong(n.list))
      return n.type === "new"
        ? helper(constructWith, first, array(n.list, ANYWHERE))
        : helper(applyTo, first, first + 1, array(n.list, ANYWHERE));
    for (const argument of n.list) into(reserve(1), argument);
    unit.top = first + 1;
    return emit(n.type === "new" ? NEW : CALL, to === ANYWHERE ? first : to, first, n.list.length, n);
  }
  function shortCircuit(text, operand, done) {
    if (text !== "??") return void emit(text === "||" ? IF : UNLESS, done, operand);
    const other = label();
    (emit(IF_NULLISH, other, operand), emit(JUMP, done), place(other));
  }
  function assign(n, isUsed) {
    const [left, rest] = [n.a, n.type === "assign" || n.type === "assignIf" ? n.b : n.a];
    const isName = left.type === "name";
    const o = isName ? holderOf(left) : stable(left.a, n);
    const key = isName
      ? 0
      : n.text && left.b.type !== "constant"
        ? result(KEY, ANYWHERE, value(left.b, ANYWHERE), o)
        : stable(left.b, rest);
    const [home, done] = [isName ? homeOf(left, o) : ANYWHERE, label()];
    let old = !n.text ? 0 : isName ? read(left, o, false) : result(GET, ANYWHERE, o, key, left);
    let made = 0;
    if (!n.text) made = value(rest, home);
    else if (n.type === "assignIf") (shortCircuit(n.text, (made = move(ANYWHERE, old)), done), into(made, rest));
    else if (n.type === "assign")
      made = operator(n.text, home, rest.assigns ? move(ANYWHERE, old) : old, value(rest, ANYWHERE));
    else {
      if (isUsed && n.type === "postfix") old = result(NUMERIC, ANYWHERE, old);
      made = result(n.text === "++" ? INCREASE : DECREASE, home, old);
    }
    isName ? write(left, o, made) : store(o, key, made, n);
    return (place(done), n.type === "postfix" ? old : made);
  }
  function unary(n, to) {
    const { a, text } = n;
    if (text === "delete") return helper(remove, stable(a.a, a), value(a.b, ANYWHERE), constant(unit.fn.isStrict));
    if (text === "-" && a.type === "constant" && typeof a.value === "number") return constant(-a.value);
    const operand = a.type === "name" ? read(a, holderOf(a), text === "typeof") : value(a, ANYWHERE);
    if (text === "typeof" || text === "!") return result(text === "!" ? NOT : TYPEOF, to, operand);
    return text === "void" ? NOTHING : helper(UNARY[text], operand);
  }
  /** Jumps if the truth of the expression is `wanted`. */
  function branch(n, wanted, to) {
    const { top } = unit;
    if (n.type === "unary" && n.text === "!") branch(n.a, !wanted, to);
    else if (n.type === "logical" && n.text !== "??") {
      const [done, decides] = [label(), n.text === "||"];
      (branch(n.a, decides, decides === wanted ? to : done), branch(n.b, wanted, to), place(done));
    } else emit(wanted ? IF : UNLESS, to, value(n, ANYWHERE));
    unit.top = top;
  }
  /** Returns the operand that has the result. Only the last instruction may write `to`, since that can be a variable. */
  function value(n, to) {
    const { top } = unit;
    switch (n.type) {
      case "constant":
        return constant(n.value);
      case "name":
        return read(n, holderOf(n), false);
      case "key":
        return result(KEY, to, value(n.a, ANYWHERE), constant(true));
      case "member":
      case "binary": {
        const [a, b] = [stable(n.a, n.b), value(n.b, ANYWHERE)];
        unit.top = top;
        return n.type === "member" ? result(GET, to, a, b, n) : operator(n.text, to, a, b);
      }
      case "call":
      case "new":
        return call(n, to);
      case "assign":
      case "assignIf":
      case "prefix":
      case "postfix":
        return assign(n, true);
      case "unary":
        return unary(n, to);
      case "sequence":
        return (effect(n.a), value(n.b, to));
      case "array":
        return array(n.list, to);
      case "pattern":
        return helper(newPattern, constant(n.a.value), constant(n.b.value));
      case "function": {
        const { captures, kind } = n.scope.fn;
        for (const v of captures) result(SHARE, ANYWHERE, cellOf(v));
        const optional = n.list.findIndex(p => p.type === "spread" || p.b !== undefined);
        const cells = result(LIST, ANYWHERE, top, captures.length);
        return helper(
          closure,
          constant(routine(n)),
          cells,
          constant(kind),
          constant(n.text),
          constant(optional < 0 ? n.list.length : optional),
          constant(source.slice(n.from, n.to)),
        );
      }
    }
    const [out, other, done] = [reserve(1), label(), label()];
    switch (n.type) {
      case "logical":
        (shortCircuit(n.text, into(out, n.a), done), into(out, n.b));
        break;
      case "if":
        (branch(n.a, false, other), into(out, n.b), emit(JUMP, done), place(other), into(out, n.c));
        break;
      case "optional":
        emit(IF_NULLISH, chainEnd, into(out, n.a));
        break;
      case "chain": {
        const outer = chainEnd;
        ((chainEnd = other), into(out, n.a), (chainEnd = outer));
        (emit(JUMP, done), place(other), move(out, NOTHING));
        break;
      }
      case "template":
        move(out, constant(""));
        for (const part of n.list)
          (operator("+", out, out, result(TEXT, ANYWHERE, value(part, ANYWHERE))), (unit.top = out + 1));
        break;
      default:
        emit(OBJECT, out, 0, $min(n.list.length || 4, MAX_LISTED));
        for (const p of n.list) {
          if (p.type === "spread") helper(spread, out, value(p.a, ANYWHERE));
          else emit(DEFINE, out, value(p.a, ANYWHERE), value(p.b, ANYWHERE));
          unit.top = out + 1;
        }
    }
    return (place(done), out);
  }
  function effect(n) {
    const { top } = unit;
    n.type === "postfix" ? assign(n, false) : value(n, ANYWHERE);
    unit.top = top;
  }

  // Statements

  const open = (n, name, next) => (unit.exit = new Exit(n, name, next));
  const close = exit => void ((unit.exit = exit.outer), (unit.handler = exit.handler));
  function step(stepper, count) {
    const first = reserve(4);
    move(first, stepper);
    for (let n = 0; n < count; n++) move(first + 2 + n, constant(true));
    return emit(CALL, first, first, count);
  }
  /** Runs what has to be run on the way out to `target`, and then the jump or the return. */
  function leaveFor(target, op, a, b) {
    const { exit, handler } = unit;
    for (let e = exit; e !== target; e = e.outer) {
      close(e);
      if (e.stepper) step(e.stepper, 1);
      else if (e.n.type === "finally") statement(e.n.b);
    }
    emit(op, a, b);
    ((unit.exit = exit), (unit.handler = handler));
  }
  function jump(n) {
    let [e, loop] = [unit.exit, undefined];
    for (; e && (n.text ? e.name !== n.text : !e.next && (n.type === "continue" || e.n.type !== "switch")); e = e.outer)
      if (e.next) loop = e;
    if (e && n.text && n.type === "continue") e = e.n.a === loop?.n ? loop : undefined;
    if (!e) refuseText();
    n.type === "break" ? leaveFor(e.outer, JUMP, e.end) : leaveFor(e, JUMP, e.next);
  }
  function loop(n) {
    const [head, test] = [label(), label()];
    // Each turn has variables of its own.
    const renew = () => n.scope.variables.forEach(v => v.hasCell && emit(CELL, v.register, load(v), 0));
    declare(n.scope);
    if (n.d) (statement(n.d), renew());
    const exit = open(n, "", label());
    if (n.type === "for") emit(JUMP, test);
    (place(head), statement(n.b), place(exit.next), renew());
    if (n.c) effect(n.c);
    (place(test), n.a ? branch(n.a, true, head) : emit(JUMP, head));
    (close(exit), place(exit.end));
  }
  function each(n) {
    declare(n.scope);
    const stepper = helper(n.text === "in" ? keyStepper : valueStepper, value(n.b, ANYWHERE));
    const [exit, failed] = [open(n, "", label()), label()];
    place(exit.next);
    const item = step(stepper, 0);
    emit(IF, exit.end, operator("===", ANYWHERE, item, stepper));
    if (n.text === "of") ((exit.stepper = stepper), (unit.handler = failed));
    (declare(n.scope), bind(n.a, item), statement(n.c), emit(JUMP, exit.next), close(exit));
    (place(failed), emit(CATCH, item), step(stepper, 2), emit(THROW, 0, item), place(exit.end));
  }
  function cases(n) {
    const subject = into(reserve(1), n.a);
    enter(n.scope);
    const [exit, test, labels] = [open(n, "", 0), reserve(1), n.list.map(label)];
    n.list.forEach(
      (c, at) => c.type === "case" && c.a && emit(IF, labels[at], operator("===", test, subject, value(c.a, test))),
    );
    emit(JUMP, labels[n.list.findIndex(c => c.type === "case" && !c.a)] ?? exit.end);
    n.list.forEach((c, at) => (c.type === "case" ? place(labels[at]) : statement(c)));
    (close(exit), place(exit.end));
  }
  function attempt(n) {
    const [exit, failed] = [open(n, "", 0), label()];
    unit.handler = failed;
    (statement(n.a), leaveFor(exit.outer, JUMP, exit.end), close(exit), place(failed));
    const error = result(CATCH, ANYWHERE);
    if (n.type === "finally") (statement(n.b), emit(THROW, 0, error));
    else (declare(n.b.scope), n.b.a && bind(n.b.a, error), statement(n.b.b));
    place(exit.end);
  }
  function statement(n) {
    const { top } = unit;
    switch (n.type) {
      case "expression":
        effect(n.a);
        break;
      case "block":
        (enter(n.scope), statement(n.a));
        break;
      case "statements":
      case "declaration":
        for (const s of n.list) if (s.b || n.text !== "var") statement(s);
        break;
      case "declarator": {
        const holder = n.a.type === "name" ? holderOf(n.a) : 0;
        const operand = n.b ? value(n.b, homeOf(n.a, holder)) : NOTHING;
        holder ? write(n.a, holder, operand) : bind(n.a, operand);
        break;
      }
      case "if": {
        const [other, done] = [label(), label()];
        (branch(n.a, false, other), statement(n.b), n.c && emit(JUMP, done));
        (place(other), n.c && statement(n.c), place(done));
        break;
      }
      case "return": {
        const operand = !n.a ? NOTHING : unit.exit || n.b ? into(reserve(1), n.a) : value(n.a, ANYWHERE);
        (n.b && statement(n.b), leaveFor(undefined, RETURN, 0, operand));
        break;
      }
      case "throw":
        emit(THROW, 0, value(n.a, ANYWHERE));
        break;
      case "for":
      case "do":
        loop(n);
        break;
      case "each":
        each(n);
        break;
      case "switch":
        cases(n);
        break;
      case "try":
      case "finally":
        attempt(n);
        break;
      case "break":
      case "continue":
        jump(n);
        break;
      case "with":
        (declare(n.scope), initialize(n.scope.variables[0], helper(toObject, value(n.a, ANYWHERE))), statement(n.b));
        break;
      case "label": {
        for (let e = unit.exit; e; e = e.outer) if (e.name === n.text) refuseText();
        const exit = open(n, n.text, 0);
        (statement(n.a), close(exit), place(exit.end));
      }
    }
    unit.top = top;
  }

  function routine(n) {
    const [outer, { scope, list }] = [unit, n];
    const { fn } = scope;
    unit = new Unit(fn);
    reserve(FIRST_PARAMETER + list.length);
    (declare(scope.parent), declare(scope));
    for (const v of scope.parent.variables) initialize(v, CALLEE);
    for (const v of scope.variables)
      if (v.name === "this") initialize(v, fn.isStrict ? RECEIVER : helper(looseReceiver, RECEIVER));
      else if (v.name === "arguments")
        initialize(v, helper(newArguments, GIVEN, !fn.isStrict && source.includes("callee") ? CALLEE : NOTHING));
    list.forEach((p, at) => {
      if (p.type === "spread") return bind(p.a, helper(restOf, GIVEN, constant(at)));
      if (homeOf(p.a, 0) !== ANYWHERE) p.a.variable.register = FIRST_PARAMETER + at;
      bindOr(p, FIRST_PARAMETER + at);
    });
    n.a.scope === scope ? hoist(scope) : enter(n.a.scope);
    (statement(n.a), emit(RETURN, 0, NOTHING));

    const { labels, constants } = unit;
    const code = int32sOf(unit.code);
    ((code[0] = unit.registers), (code[1] = list.length));
    for (let at = 2; at < code.length; at += 8) {
      if (code[at] >= JUMP && code[at] <= IF_NULLISH) code[at + 1] = labels[code[at + 1]];
      code[at + 4] = labels[code[at + 4]];
    }
    return ((unit = outer), (constants[0] = code), constants);
  }

  /** What the built-ins only do for a program that spells it. */
  const SWITCHED_OFF = Object.entries({
    lastMatch: ["RegExp.$", "RegExp.l", "RegExp.r", "RegExp["],
    ownPatterns: ["Symbol.match", "Symbol.replace", "Symbol.search", "Symbol.split", ".exec =", ".exec="],
    spreadable: ["isConcatSpreadable"],
    indices: [".indices"],
    rawJSON: ["rawJSON"],
    transfer: [".transfer"],
    groups: ["console.group"],
    hooksTraces: ["prepareStackTrace"],
    listsHidden: ["getOwnPropertyNames"],
  }).flatMap(([what, words]) => (__mentions[what] ? [] : words));
  /** Null if it is left to the engine. */
  return (text, isStrict, hasScope, opening) => {
    try {
      ((source = text), (budget = 8 * text.length + 100), (isDirect = hasScope));
      return (hasScope && !isStrict && text.includes("with")) || SWITCHED_OFF.some(word => text.includes(word))
        ? null
        : routine(parseText(text, isStrict, hasScope, opening));
    } catch (error) {
      if (error !== null && !(error instanceof RangeError)) throw error;
      return null;
    } finally {
      ((unit = undefined), (source = ""));
    }
  };
})();

const recentTexts = new Map();
let recentLength = 0;
/** `opening` is where the body starts, if the text is that of `Function`. */
function unitOfText(text, isStrict, hasScope, opening) {
  "use single";
  const how = 4 * opening + 2 * +hasScope + +isStrict;
  const known = recentTexts.get(text);
  if (known?.[0] === how) return known[1];
  if ((recentLength += text.length + 500) > 200000) (recentTexts.clear(), (recentLength = 0));
  const unit = $c_dyn_may_evaluate() ? compileText(text, isStrict, hasScope, opening) : null;
  return (recentTexts.set(text, [how, unit, undeclaredInText]), unit);
}
/** The names that the text of a sloppy direct `eval` may look for. It is compiled now, for that call. */
function namesInText(text, scan) {
  const known = recentTexts.get(text);
  if (known?.[2]) return known[2];
  if (known) recentTexts.delete(text);
  const names = (undeclaredInText = []);
  try {
    return unitOfText(text, false, true, 0) ? names : (recentTexts.get(text)[2] = [...new Set(scan(text))]);
  } finally {
    undeclaredInText = undefined;
  }
}
function evaluateText(text, scope, self, isStrict, inEngine) {
  if (typeof text !== "string") return text;
  const unit = unitOfText(text, isStrict, scope !== undefined, 0);
  return unit ? $c_dyn_evaluate(unit, [], self, scope, []) : inEngine();
}
function functionOfText(given) {
  "use single";
  const parts = given.map(part => `${part}`);
  const head = `function anonymous(${parts.slice(0, -1).join()}\n) `;
  const unit = unitOfText(`${head}{\n${parts.at(-1) ?? ""}\n}`, false, false, head.length);
  return unit ? $c_dyn_evaluate(unit, [], undefined, undefined, []) : engine("new", Function, ...parts);
}
__native(globalThis.eval, text =>
  evaluateText(text, undefined, globalThis, false, () => forward(globalThis.eval, undefined, text)),
);
