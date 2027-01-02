// Compiles functions, each into a unit of its own, and classes.

/** A Form of evaluator.h. */
function formOf({ kind, isAsync, yields, isStrict }) {
  if (isAsync || yields) return +isAsync + 2 * +yields;
  return kind === "function" ? 4 + +isStrict : kind === "base" ? 6 : kind === "derived" ? 7 : 0;
}

function initializeImplicit(v) {
  const { fn } = unit;
  if (v.name === "new.target") return initialize(v, TARGET);
  if (v.name === "this") return initialize(v, fn.isStrict ? RECEIVER : give(LOOSE_THIS, RECEIVER, RECEIVER));
  const hasCallee = !fn.isStrict && fn.hasSimpleParameters;
  initialize(v, helper(newArguments, unit.given, hasCallee ? CALLEE : NOTHING));
}
/** All that comes before the first statement. */
function startFunction({ a, list, scope, variable }) {
  const { fn } = unit;
  for (let k = 0; k < list.length; k++)
    if (list[k].type !== "spread" && list[k].a.variable) list[k].a.variable.place = FIRST_PARAMETER + k;
  allocate(scope.parent);
  allocate(scope);
  const { top } = unit;
  for (const v of scope.parent.variables) initialize(v, fn.kind === "script" ? FIRST_PARAMETER : CALLEE);
  for (const v of scope.variables) if (v.kind === "implicit") initializeImplicit(v);
  if (fn.kind === "base" || fn.kind === "derived") needNew(fn.home);
  if (fn.kind === "base") initializeInstance(fn.home, RECEIVER);
  if (variable) addPrivate(load(variable, ANYWHERE), constant(true), true);
  for (let k = 0; k < list.length; k++) {
    const p = locateTarget(list[k].a);
    bindElement(list[k], p, list[k].type === "spread" ? unit.rest : FIRST_PARAMETER + k);
  }
  unit.top = top;
  if (a.scope !== scope) allocate(a.scope);
  declareFunctions(a.scope);
  if (fn.yields) makeGenerator();
}
/** Where `return` leads in a coroutine or a derived constructor. */
function endFunction(scope) {
  const { fn, frame, owner, result } = unit;
  if (fn.isAsync) {
    helper(fn.yields ? answerWithError : rejectCall, owner, catchInto(ANYWHERE, 0));
    emit(RETURN, owner);
  }
  place(unit.end);
  if (fn.isAsync) {
    helper(fn.yields ? answerWithResult : resolveCall, owner, result);
    emit(RETURN, owner);
  } else if (fn.yields) {
    emit(HAND, frame, FRAME_RESULT, result);
    emit(RETURN, constant(false));
  } else {
    const other = label();
    jump(other, IF_IDENTICAL, 0, result, NOTHING);
    quoteNothing(PLAIN_SITE);
    emit(RETURN, loadHidden(scope, "this"));
    place(other);
    emit(RETURN, helper(checkedInstance, result));
  }
}
function compileFunction(n) {
  const outer = unit;
  const { list, scope } = n;
  const { fn } = (unit = new Unit(scope, n.from));
  let [length, parameters] = [0, +(fn.kind === "script")];
  while (length < list.length && list[length].type !== "spread" && !list[length].b) length++;
  for (const { type } of list) if (type !== "spread") parameters++;

  reserve(FIRST_PARAMETER + parameters);
  if (fn.listsArguments) unit.given = give(GIVEN, ANYWHERE, 0);
  if (parameters < list.length) unit.rest = give(GIVEN, ANYWHERE, parameters);
  if (fn.isAsync || fn.yields) [unit.frame, unit.owner] = [reserve(1), reserve(1)];
  if (unit.frame || fn.kind === "derived") [unit.result, unit.end] = [reserve(1), label()];
  if (fn.kind === "script") unit.completion = move(ANYWHERE, NOTHING);
  // An error in the parameters rejects a promise, but is thrown to the caller of a generator.
  if (fn.isAsync && !fn.yields) {
    move(unit.owner, helper(promiseOfCall));
    setHandler(label());
  }
  startFunction(n);
  if (fn.isAsync && fn.yields) setHandler(label());
  statement(n.a);
  returnValue(unit.completion || NOTHING);
  if (unit.end) endFunction(scope);

  // The registers of a coroutine get into the heap.
  const cleared = unit.frame ? unit.registers - FIRST_PARAMETER : parameters;
  const made = finishUnit(n, formOf(fn), length, parameters, cleared);
  unit = outer;
  return made;
}
const closure = (n, to) => give(CLOSURE, to, constant(compileFunction(n)), recordAround(n.scope.parent.parent));

// Classes. The scope of one is its `home`.

function needNew(home) {
  const done = label();
  jump(done, IF_PRESENT, TARGET);
  helper(throwCalledClass, constant(home.parent.variables[0].name));
  place(done);
}
function initializeInstance(home, self) {
  const initializer = findVariable(home, "the initializer");
  if (initializer) give(CALL_0, ANYWHERE, load(initializer, ANYWHERE), self);
}
function defineField(n) {
  const isPrivate = n.a.type === "name";
  const key = keyValue(n.a);
  const operand = valueUnder(key, n.b, "");
  quote(n);
  isPrivate ? addPrivate(key, operand, false) : emit(DEFINE, RECEIVER, key, operand);
}
function superValue(n) {
  const self = reserve(1);
  const { home } = ownerOfThis(unit.fn);
  const [target, parent] = [value(n.b, ANYWHERE), helper(parentOf, loadHidden(home, "the class"))];
  if (n.list) invoke(n, parent, target, true, self);
  else {
    quoteNothing(IMPLIED_SUPER_SITE);
    emit(NEW_WITH_LIST, self, parent, target, unit.given);
  }
  useRecord(BIND_THIS, self, n.a.variable);
  initializeInstance(home, self);
  return self;
}
function initializeIfUsed(home, name, operand) {
  const v = findVariable(home, name);
  if (v) initialize(v, operand);
}
/** Unless the operand `key` is nothing, the class is called after that. */
function classValue(n, key) {
  const C = reserve(1);
  const home = n.scope;
  const { fn } = unit;
  const wasStrict = fn.isStrict;
  fn.isStrict = true;
  allocate(home.parent);
  const parent = n.b ? into(reserve(1), n.b) : NOTHING;
  const prototype = n.b ? helper(prototypeBelow, parent) : give(OBJECT, ANYWHERE, USUAL_ROOM);
  const initializer = n.c && hiddenVariable(home, "the initializer");
  allocate(home);
  const { top } = unit;
  for (const v of home.variables) {
    if (v.member === "field" || v === n.c?.variable || v === n.d?.variable) initialize(v, helper(privateKey));
    unit.top = top;
  }

  closure(withText(n.text, n.a), C);
  if (key !== NOTHING) helper(nameByKey, C, key, constant(""));
  helper(joinClass, C, prototype, parent);
  initializeIfUsed(home, "the class", C);
  initializeIfUsed(home, "the home", prototype);
  if (initializer) initialize(initializer, closure(n.c, ANYWHERE));
  for (const member of n.list) {
    const { a, b, text } = member;
    if (text === "key") initialize(member.variable, value(a, ANYWHERE));
    // A private method has the name of its variable.
    else if (a.type === "name") initializeIfUsed(home, b.text, closure(b, ANYWHERE));
    else defineMethod(b.scope.fn.isStatic ? C : prototype, member, IN_CLASS);
    unit.top = top;
  }
  initialize(home.parent.variables[0], C);
  if (n.d) give(CALL_0, ANYWHERE, closure(n.d, ANYWHERE), C);
  fn.isStrict = wasStrict;
  return C;
}
