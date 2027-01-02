// Compiles expressions. Each function returns the operand that has the result.
//
// `to` is a register that suits the result. Only the last instruction may write it, since it can be a variable.

const [MAX_IN_REGISTERS, USUAL_ROOM] = [64, 4];

/** Puts the value into that very register. */
function into(register, n) {
  const { top } = unit;
  move(register, value(n, register));
  unit.top = top;
  return register;
}
/** If a variable `mayChange` before the operand is used, it is a copy. */
const operandOf = (n, mayChange) => (mayChange && n.type !== "constant" ? into(reserve(1), n) : value(n, ANYWHERE));

// Literals

const needsList = list => list.length > MAX_IN_REGISTERS || list.some(n => n.type === "spread" || n.type === "empty");
/** Returns the first of the registers. */
function inRegisters(list) {
  const { top } = unit;
  for (const n of list) into(reserve(1), n);
  return top;
}
function arrayValue(list, to) {
  if (!needsList(list)) return give(LIST, to, (unit.top = inRegisters(list)), list.length);
  const out = give(LIST, ANYWHERE, 0, 0);
  for (const n of list) {
    if (n.type === "spread") {
      const items = value(n.a, ANYWHERE);
      quoteRange(n.from, n.to, SPREAD_SITE);
      helper(addSpread, out, items);
    } else if (n.type === "empty") helper(addHole, out);
    else emit(PUSH, out, value(n, ANYWHERE));
    unit.top = out + 1;
  }
  return out;
}
/** A function or a class that has no name yet is called after the key. */
function valueUnder(key, n, prefix) {
  if (!isAnonymous(n)) return value(n, ANYWHERE);
  if (n.type === "class") return classValue(n, key);
  const f = closure(n, ANYWHERE);
  helper(nameByKey, f, key, constant(prefix));
  return f;
}
function defineMethod(object, { a, b, text }, where) {
  const [key, how] = [value(a, ANYWHERE), text === "get" ? 1 : text === "set" ? 2 : 0];
  helper(addMethod, object, key, valueUnder(key, b, how ? `${text} ` : ""), constant(how + where));
}
const isPlainMember = ({ type, text, a, b }) =>
  type !== "spread" && text !== "prototype" && text !== "get" && text !== "set" && isNameKey(a) && !isAnonymous(b);
/** The values come first, and the object is then made with all of them at once. */
function literalValue(list, to) {
  const [first, names] = [unit.top, []];
  for (const { a, b } of list) {
    into(reserve(1), b);
    $push(names, keyOfName(textOnly(a.value)));
  }
  const operand = constant(names);
  return withCache(give(OBJECT_OF, to, (unit.top = first), operand));
}
function objectValue({ list, scope }, to) {
  if (list.length && list.length <= MAX_IN_REGISTERS && !scope.variables.length && list.every(isPlainMember))
    return literalValue(list, to);
  const out = give(OBJECT, ANYWHERE, $min(list.length || USUAL_ROOM, MAX_IN_REGISTERS));
  allocate(scope);
  for (const home of scope.variables) initialize(home, out);
  const { top } = unit;
  for (const p of list) {
    if (p.type === "spread") helper(addProperties, out, value(p.a, ANYWHERE));
    else if (p.text === "prototype") helper(setPrototypeInLiteral, out, value(p.b, ANYWHERE));
    else if (p.text === "get" || p.text === "set") defineMethod(out, p, 0);
    else {
      const key = keyValue(p.a);
      emit(DEFINE, out, key, valueUnder(key, p.b, ""));
    }
    unit.top = top;
  }
  return out;
}
function templateValue({ list }) {
  const out = into(reserve(1), list[0]);
  for (let n = 1; n < list.length; n += 2) {
    operator("+", out, out, give(TO_TEXT, ANYWHERE, value(list[n], ANYWHERE)));
    if (list[n + 1].value) operator("+", out, out, constant(list[n + 1].value));
    unit.top = out + 1;
  }
  return out;
}

// Calls

/** The label that an optional chain goes to when it meets nothing. */
let chainEnd = 0;

/** `self` is the receiver, or if it `constructs`, new.target. */
function invoke(n, f, self, constructs, to) {
  const { list } = n;
  const site = constructs ? NEW_SITE : n.use === "returned" ? TAIL_CALL_SITE : CALL_SITE;
  if (needsList(list)) {
    const given = arrayValue(list, ANYWHERE);
    quoteRange(n.from, n.to, site);
    return give(constructs ? NEW_WITH_LIST : APPLY, to, f, self, given);
  }
  if (constructs || CALL_0 + list.length > CALL_4) {
    const first = inRegisters(list);
    quoteRange(n.from, n.to, site);
    return give(constructs ? NEW : CALL, to, f, self, first, list.length);
  }
  const operands = [];
  for (const argument of list) addTo(operands, operandOf(argument, n.assigns));
  quoteRange(n.from, n.to, site);
  const out = give(CALL_0 + list.length, to, f, self);
  for (const operand of operands) addWord(operand);
  return out;
}
function callValue(n, to) {
  const out = to === ANYWHERE ? reserve(1) : to;
  const { top } = unit;
  const callee = n.a.type === "optional" ? n.a.a : n.a;
  const p = n.type === "call" && (callee.type === "member" || callee.type === "name") && locate(callee, n.assigns);
  let f = p ? readPlace(p, ANYWHERE) : value(callee, ANYWHERE);
  if (n.assigns) f = move(ANYWHERE, f);
  if (callee !== n.a) jump(chainEnd, IF_NULLISH, f);
  const self = !p ? NOTHING : callee.type === "name" ? receiverFor(callee, p.object) : p.object;
  invoke(n, f, n.type === "new" ? f : self, n.type === "new", out);
  unit.top = top;
  return out;
}

// Operators

const isNegated = text => text === "!==" || text === "!=";
const withoutNegation = text => (text === "!==" ? "===" : text === "!=" ? "==" : text);
function operator(text, to, a, b) {
  const out = give(SAME + numberOfOperator(withoutNegation(text)), to, a, b);
  return isNegated(text) ? give(NOT, out, out) : out;
}
/** Jumps if a logical operator does not need its right side. */
const shortCircuit = (text, operand, done) =>
  jump(done, text === "||" ? IF : text === "&&" ? UNLESS : IF_PRESENT, operand);
/** Also of a declarator. */
function assign(n) {
  const { a, b, text } = n;
  const p = locate(a, b.assigns);
  if (!text) {
    const made = value(b, homeOf(p));
    writePlace(p, made, n);
    return made;
  }
  convertKey(p);
  let old = readPlace(p, ANYWHERE);
  if (b.assigns || n.type === "assignIf") old = move(ANYWHERE, old);
  if (n.type === "assign") {
    const made = operator(text, homeOf(p), old, value(b, ANYWHERE));
    writePlace(p, made, n);
    return made;
  }
  const done = label();
  shortCircuit(text, old, done);
  writePlace(p, into(old, b), n);
  place(done);
  return old;
}
function assignPattern({ a, b }) {
  const out = into(reserve(1), b);
  destructure(a, out);
  return out;
}
function update(n, givesOld) {
  const p = locate(n.a, false);
  convertKey(p);
  let old = readPlace(p, ANYWHERE);
  if (givesOld) old = give(TO_NUMERIC, ANYWHERE, old);
  const made = give(n.text === "++" ? INCREASE : DECREASE, homeOf(p), old);
  writePlace(p, made, n);
  return givesOld ? old : made;
}
const operandOfTypeof = n => (n.type === "name" ? readName(n, findHolder(n), true, ANYWHERE) : value(n, ANYWHERE));
function unaryValue(n, to) {
  const { a, text } = n;
  if (text === "typeof") return give(TYPEOF, to, operandOfTypeof(a));
  if (text === "-" && a.type === "constant" && typeof a.value === "number") return constant(-a.value);
  if (text === "delete") {
    const [object, key] = [operandOf(a.a, a.b.assigns), value(a.b, ANYWHERE)];
    quote(n);
    emit(NONNULL, object);
    return helper(removeKey, object, key, constant(unit.fn.isStrict));
  }
  const operand = value(a, ANYWHERE);
  // prettier-ignore
  switch (text) {
    case "!": return give(NOT, to, operand);
    case "-": return give(NEGATE, to, operand);
    case "+": return give(TO_NUMBER, to, operand);
    case "~": return give(INVERT, to, operand);
    case "await": return quoteRange(n.a.from, n.a.to, CALL_SITE), awaitValue(operand);
    case "yield": return yieldValue(operand);
    case "yield*": return delegate(n, operand);
  }
  return NOTHING;
}

// Conditions

const isNull = n => n.type === "constant" && n.value === null;
const TYPE_NUMBERS = wordTable(...TYPEOF_NAMES);
function branchOnComparison({ a, b, text }, wanted, target) {
  const [relation, outcome] = [withoutNegation(text), +(wanted !== isNegated(text))];
  const isEquality = relation === "===" || relation === "==";
  if (isEquality && a.type === "unary" && a.text === "typeof" && b.type === "constant") {
    const type = TYPE_NUMBERS[textOnly(b.value)];
    if (type) return jump(target, IF_TYPE, outcome, operandOfTypeof(a.a), numberOnly(type) - 1);
  }
  const [left, right] = [operandOf(a, b.assigns), value(b, ANYWHERE)];
  const isWithNullish = isEquality && (right === NOTHING || isNull(b));
  if (isWithNullish && relation === "==") jump(target, outcome ? IF_NULLISH : IF_PRESENT, left);
  else jump(target, isWithNullish ? IF_IDENTICAL : IF_SAME + numberOfOperator(relation), outcome, left, right);
}
/** Jumps if the truth of the expression is `wanted`. */
function branch(n, wanted, target) {
  const { top } = unit;
  if (n.type === "unary" && n.text === "!") branch(n.a, !wanted, target);
  else if (n.type === "logical" && n.text !== "??") {
    const [done, decisive] = [label(), n.text === "||"];
    branch(n.a, decisive, decisive === wanted ? target : done);
    branch(n.b, wanted, target);
    place(done);
  } else if (n.type === "binary" && numberOfOperator(withoutNegation(n.text)) < COMPARISONS)
    branchOnComparison(n, wanted, target);
  else jump(target, wanted ? IF : UNLESS, value(n, ANYWHERE));
  unit.top = top;
}
function logicalValue({ a, b, text }) {
  const [out, done] = [reserve(1), label()];
  shortCircuit(text, into(out, a), done);
  into(out, b);
  place(done);
  return out;
}
function conditionalValue({ a, b, c }) {
  const [out, otherwise, done] = [reserve(1), label(), label()];
  branch(a, false, otherwise);
  into(out, b);
  goTo(done);
  place(otherwise);
  into(out, c);
  place(done);
  return out;
}
function chainValue({ a }) {
  const [out, outer, done] = [reserve(1), chainEnd, label()];
  chainEnd = label();
  into(out, a);
  goTo(done);
  place(chainEnd);
  const isDeletion = a.type === "unary";
  move(out, isDeletion ? constant(true) : NOTHING);
  place(done);
  chainEnd = outer;
  return out;
}

function value(n, to) {
  const { top } = unit;
  switch (n.type) {
    case "name":
      return readName(n, findHolder(n), false, to);
    case "constant":
      return constant(n.value);
    case "member":
      return readPlace(locate(n, false), to);
    case "call":
    case "new":
      return callValue(n, to);
    case "binary": {
      const [left, right] = [operandOf(n.a, n.b.assigns), value(n.b, ANYWHERE)];
      if (n.text === "in" || n.text === "instanceof") quote(n);
      unit.top = top;
      return operator(n.text, to, left, right);
    }
    case "assign":
    case "assignIf":
      return assign(n);
    case "destructure":
      return assignPattern(n);
    case "prefix":
    case "postfix":
      return update(n, n.type === "postfix");
    case "unary":
      return unaryValue(n, to);
    case "logical":
      return logicalValue(n);
    case "if":
      return conditionalValue(n);
    case "sequence":
      effect(n.a);
      return value(n.b, to);
    case "function":
      return closure(n, to);
    case "class":
      return classValue(n, NOTHING);
    case "super":
      return superValue(n);
    case "array":
      return arrayValue(n.list, to);
    case "object":
      return objectValue(n, to);
    case "template":
      return templateValue(n);
    case "regexp":
      return helper(newRegExp, constant([n.text, n.value, undefined]));
    case "key":
      return give(TO_KEY, to, value(n.a, ANYWHERE));
    case "hidden":
      return load(n.variable, to);
    case "chain":
      return chainValue(n);
    case "optional": {
      const operand = value(n.a, ANYWHERE);
      jump(chainEnd, IF_NULLISH, operand);
      return operand;
    }
    case "brand": {
      const object = value(n.b, ANYWHERE);
      quote(n);
      helper(needObjectAfterIn, object);
      return hasPrivate(object, privateKeyOf(n.a.variable));
    }
  }
  return giveUp();
}
function effect(n) {
  const { top } = unit;
  n.type === "postfix" ? update(n, false) : value(n, ANYWHERE);
  unit.top = top;
}
