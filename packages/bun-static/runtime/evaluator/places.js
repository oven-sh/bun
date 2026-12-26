// Compiles the uses of variables and properties.

// Variables

/** The register of the innermost record that a scope leads to. */
function recordAround(s) {
  for (; s?.fn === unit.fn; s = s.parent) if (s.record) return s.record;
  return OUTER_RECORD;
}
/** Makes room for the variables of a scope. Each time, they get a new record. */
function allocate(s) {
  let count = 0;
  for (const v of s.variables) if (v.isInRecord && v.kind !== "var") v.place = ++count;
  const uninitialized = count;
  for (const v of s.variables)
    if (v.isInRecord) {
      if (v.kind === "var") v.place = ++count;
    } else if (!v.place) {
      v.place = reserve(1);
      if (v.kind === "var") move(v.place, NOTHING);
    }
  need(count <= MAX_OPERAND);
  if (count) emit(NEW_RECORD, (s.record ||= reserve(1)), recordAround(s.parent), count, uninitialized);
}
function useRecord(op, operand, v) {
  if (v.scope.fn === unit.fn) return give(op, operand, v.scope.record, 0, v.place);
  let depth = 0;
  for (let s = unit.outerScope; s !== v.scope; s = s.parent) if (s.record) depth++;
  need(depth <= MAX_OPERAND);
  return give(op, operand, OUTER_RECORD, depth, v.place);
}
const load = (v, to) => (v.isInRecord ? useRecord(LOAD, to, v) : v.place);
const loadHidden = (s, name) => load(findVariable(s, name), ANYWHERE);
const initialize = (v, operand) => void (v.isInRecord ? useRecord(INITIALIZE, operand, v) : move(v.place, operand));
/** For the error that it is not initialized. */
function quoteVariable({ variable, text, from }) {
  if (!variable.isInRecord || variable.kind === "var") return;
  quoteRange(from, text === "this" ? from : from + text.length, PLAIN_SITE);
}
function readVariable(n, to) {
  quoteVariable(n);
  return load(n.variable, to);
}
function writeVariable(n, operand) {
  const v = n.variable;
  if (n.use === "declared") return initialize(v, operand);
  if (v.kind === "callee" && !unit.fn.isStrict) return;
  if (v.kind === "callee" || v.kind === "const") {
    readVariable(n, ANYWHERE);
    return void helper(throwConstant);
  }
  quoteVariable(n);
  v.isInRecord ? useRecord(STORE, operand, v) : move(v.place, operand);
  const { mappedArguments } = v.scope.fn;
  if (v.kind !== "parameter" || !mappedArguments) return;
  let position = 0;
  while (v.scope.variables[position] !== v) position++;
  helper(followParameter, load(mappedArguments, ANYWHERE), constant(position), operand);
}

/** A register with the object of a `with` that has the name, or with undefined. 0 if there is no `with`. */
function findHolder(n) {
  if (n.use === "declared" || isUnspellable(n.text)) return 0;
  let [holder, found] = [0, 0];
  for (let s = n.scope; s !== n.variable?.scope; s = s.parent) {
    if (!holdsObject(s)) continue;
    if (!holder) [holder, found] = [reserve(1), label()];
    // A text could have as many `with` statements as names.
    need(--tokensLeft > 0);
    jump(found, IF_IN_SCOPE, move(holder, load(s.variables[0], holder)), constant(n.text));
  }
  if (!holder) return 0;
  move(holder, NOTHING);
  place(found);
  return holder;
}
/** What a function gets as `this` if it is called by a name. The variables around the text are no `with`. */
function receiverFor(n, holder) {
  if (!holder) return NOTHING;
  let [outermost, hasWith] = [n.scope, false];
  for (; outermost.parent; outermost = outermost.parent) hasWith ||= outermost.kind === "with";
  if (!hasWith) return NOTHING;
  if (outermost.kind !== "around" || n.variable) return holder;
  const done = label();
  jump(done, IF_IDENTICAL, 0, holder, load(outermost.variables[0], ANYWHERE));
  move(holder, NOTHING);
  place(done);
  return holder;
}
/** If it `mayBeMissing`, it is undefined then. */
function readName(n, holder, mayBeMissing, to) {
  if (holder) {
    const [out, elsewhere, done] = [reserve(1), label(), label()];
    jump(elsewhere, UNLESS, holder);
    getNamed(out, holder, n.text);
    if (unit.fn.isStrict) {
      jump(done, IF_PRESENT, out);
      helper(needIn, holder, constant(n.text));
    }
    goTo(done);
    place(elsewhere);
    move(out, readName(n, 0, mayBeMissing, out));
    place(done);
    return out;
  }
  if (n.variable) return readVariable(n, to);
  if (n.text === "undefined") return NOTHING;
  quote(n);
  return mayBeMissing ? getNamed(to, constant(globalThis), n.text) : give(GLOBAL, to, constant(n.text));
}
function writeName(n, holder, operand) {
  if (!holder && !n.variable && unit.fn.isStrict) quote(n);
  if (!holder) return n.variable ? writeVariable(n, operand) : writeInScope(constant(globalThis), n.text, operand);
  const [elsewhere, done] = [label(), label()];
  jump(elsewhere, UNLESS, holder);
  writeInScope(holder, n.text, operand);
  goTo(done);
  place(elsewhere);
  writeName(n, 0, operand);
  place(done);
}
function writeInScope(object, name, operand) {
  if (unit.fn.isStrict) helper(needIn, object, constant(name));
  putProperty(object, constant(name), operand);
}

// Properties

/** The name is no index. */
const getNamed = (to, object, name) =>
  name === "length" ? give(GET_LENGTH, to, object) : getByName(to, object, nameConstant(name));
const getByName = (to, object, key) =>
  key < 0 ? withCache(give(GET_NAMED, to, object, key)) : give(GET, to, object, key);
const isNameKey = ({ type, value }) =>
  type === "constant" && typeof value === "string" && isOfWord(firstCode(value)) && !isDigit(firstCode(value));
const putProperty = (object, key, operand) => emit(unit.fn.isStrict ? SET : SET_LOOSELY, object, key, operand);
function putNamed(object, name, operand) {
  const key = nameConstant(name);
  if (key < 0) withCache(emit(unit.fn.isStrict ? SET_NAMED : SET_NAMED_LOOSELY, object, key, operand));
  else putProperty(object, key, operand);
}
/** Of a key that is being defined or taken apart. */
const keyValue = n => (isNameKey(n) ? nameConstant(textOnly(n.value)) : value(n, ANYWHERE));

/** The key that an object has if it has this private name. */
const privateKeyOf = v => (v.member === "field" ? load(v, ANYWHERE) : loadHidden(v.scope, brandName(v.isStatic)));
function hasPrivate(object, key) {
  const [out, done] = [move(ANYWHERE, constant(true)), label()];
  jump(done, IF_OWN, object, key);
  move(out, constant(false));
  place(done);
  return out;
}
/** Returns the key. */
function needPrivate(object, v) {
  const [key, done] = [privateKeyOf(v), label()];
  const what = v.member === "field" ? "invalid private field" : "private method or acessor";
  jump(done, IF_OWN, object, key);
  emit(NONNULL, object);
  helper(throwMessage, constant(`Cannot access ${what}${QUOTES_ACCESS}`));
  place(done);
  return key;
}
/** `operand` is the value for a setter. */
function callPrivateAccessor(object, v, form, operand) {
  const f = findVariable(v.scope, `${form} ${v.name}`);
  if (!f) return helper(throwMessage, constant(`Trying to access an undefined private ${form}ter`));
  return give(form === "get" ? CALL_0 : CALL_0 + 1, ANYWHERE, load(f, ANYWHERE), object, operand);
}
function getPrivate(object, v, to) {
  const key = needPrivate(object, v);
  if (v.member === "accessor") return callPrivateAccessor(object, v, "get");
  return v.member === "field" ? give(GET, to, object, key) : load(v, to);
}
function setPrivate(object, v, operand) {
  const key = needPrivate(object, v);
  v.member === "field" ? emit(SET, object, key, operand) : callPrivateAccessor(object, v, "set", operand);
}
function addPrivate(key, operand, isBrand) {
  helper(beforePrivate, RECEIVER, hasPrivate(RECEIVER, key), constant(isBrand));
  emit(DEFINE, RECEIVER, key, operand);
}

// Either

/** A name or a member whose parts have been evaluated. The object of a name is its holder. */
class Place {
  constructor(n, object) {
    this.n = n;
    this.object = object;
    this.key = NOTHING;
    /** Where `super` starts to look. */
    this.parent = 0;
  }
}
/** `mayChange`: a variable may be assigned before the place is used. */
function locate(n, mayChange) {
  if (n.type === "name") return new Place(n, findHolder(n));
  const p = new Place(n, operandOf(n.a, mayChange || n.b.assigns));
  if (n.text !== "#" && (n.text || !isNameKey(n.b))) p.key = operandOf(n.b, mayChange);
  if (n.text === "super") p.parent = helper(parentOf, load(n.variable, ANYWHERE));
  return p;
}
/** For a place that is both read and written. */
function convertKey(p) {
  if (p.n.type === "name" || p.n.text === "#" || p.n.b.type === "constant") return;
  quoteRange(p.n.from, p.n.to, UPDATE_SITE);
  emit(NONNULL, p.parent || p.object);
  p.key = give(TO_KEY, ANYWHERE, p.key);
}
function readPlace({ n, object, key, parent }, to) {
  if (n.type === "name") return readName(n, object, false, to);
  quote(n);
  if (n.text === "#") return getPrivate(object, n.b.variable, to);
  if (!parent) return isNameKey(n.b) ? getNamed(to, object, textOnly(n.b.value)) : give(GET, to, object, key);
  emit(NONNULL, parent);
  return helper(getInherited, parent, key, object);
}
/** An error quotes `whole`. */
function writePlace({ n, object, key, parent }, operand, whole) {
  if (n.type === "name") return writeName(n, object, operand);
  quote(whole);
  if (n.text === "#") return setPrivate(object, n.b.variable, operand);
  if (!parent)
    return isNameKey(n.b) ? putNamed(object, textOnly(n.b.value), operand) : putProperty(object, key, operand);
  emit(NONNULL, parent);
  helper(unit.fn.isStrict ? setInherited : setInheritedLoosely, parent, key, operand, object);
}
/** The register in which to make a value for the place. */
function homeOf({ n, object }) {
  const v = n.type === "name" && !object ? n.variable : undefined;
  if (!v || v.isInRecord) return ANYWHERE;
  return n.use === "declared" || (v.kind !== "const" && v.kind !== "callee") ? v.place : ANYWHERE;
}

// Patterns

/** The place comes before its value. A pattern has none. */
const locateTarget = n => (isDestructuring(n) ? undefined : locate(n, true));
const bindTarget = (n, p, operand) => (p ? writePlace(p, operand, n) : destructure(n, operand));
/** The declarator may have a default, which takes the place of undefined in the register. */
function bindElement(d, p, register) {
  if (d.b) {
    const done = label();
    jump(done, IF_IDENTICAL, 0, register, NOTHING);
    into(register, d.b);
    place(done);
  }
  bindTarget(d.a, p, register);
}
function destructureObject({ list, from }, operand) {
  const first = list[0]?.type === "property" && list[0].a.type === "constant" ? list[0].a : undefined;
  const marks = +(!!first && !isOfWord(codeAt(first.from)));
  first ? quoteRange(first.from + marks, first.to - marks, KEY_SITE) : quoteRange(from, from, KEY_SITE);
  emit(NONNULL, operand);
  const taken = list.some(p => p.type === "spread") ? give(LIST, ANYWHERE, 0, 0) : 0;
  const { top } = unit;
  for (const { type, a, b } of list) {
    if (type === "spread") {
      const [p, rest] = [locate(a, true), give(OBJECT, ANYWHERE, USUAL_ROOM)];
      helper(addOthers, rest, operand, taken);
      writePlace(p, rest, a);
    } else {
      const [key, p] = [keyValue(a), locateTarget(b.a)];
      if (taken) emit(PUSH, taken, key);
      const isNamed = isNameKey(a) && a.value !== "length";
      bindElement(b, p, isNamed ? getByName(ANYWHERE, operand, key) : give(GET, ANYWHERE, operand, key));
    }
    unit.top = top;
  }
}
function destructureArray(n, operand) {
  const [exit, item] = [openIteration(n, operand), reserve(1)];
  const steps = exit.register;
  for (const element of n.list) {
    const [p, done] = [element.a && locateTarget(element.a), label()];
    if (element.type === "spread") {
      const [rest, again] = [give(LIST, ANYWHERE, 0, 0), label()];
      place(again);
      jump(done, STEP, item, steps, READS);
      emit(PUSH, rest, item);
      goTo(again);
      place(done);
      bindTarget(element.a, p, rest);
    } else {
      jump(done, STEP, move(item, NOTHING), steps, element.a ? READS : SKIPS);
      place(done);
      if (element.a) bindElement(element, p, item);
    }
    unit.top = item + 1;
  }
  leaveTo(exit.outer, exit.end);
  closeIteration(exit);
}
/** The operand is no variable. */
function destructure(n, operand) {
  const { top } = unit;
  n.type === "array" ? destructureArray(n, operand) : destructureObject(n, operand);
  unit.top = top;
}
