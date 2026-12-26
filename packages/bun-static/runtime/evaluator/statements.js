// Compiles statements.

/** A statement or a pattern that code may jump out of. */
class Exit {
  constructor(n) {
    this.n = n;
    this.outer = unit.exit;
    /** The one around it. */
    this.handler = unit.handler;
    /** The labels for `break` and, in a loop, for `continue`. */
    this.end = label();
    this.next = 0;
    /** What has to be done on the way out: close "steps", close an "iterator" that is async, or run "finally". */
    this.cleanup = "";
    /** It has the steps, the iterator, or the position to go back to. The next one then has the value that is on its way. */
    this.register = 0;
    /** The label of the `finally` block. */
    this.block = 0;
  }
}
const openExit = n => (unit.exit = new Exit(n));
function closeExit(exit) {
  unit.exit = exit.outer;
  place(exit.end);
}
function addCleanup(exit, register, cleanup) {
  [exit.register, exit.cleanup] = [register, cleanup];
  setHandler(label());
  return exit;
}
/** Starts the code of the current handler. What is before must not run into it. */
function catchInto(to, outerHandler) {
  place(unit.handler);
  setHandler(outerHandler);
  return give(CATCH, to);
}
/** Does what the exits inside `last` need. It leaves their handlers, and returns where the operand is afterwards. */
function cleanUp(last, operand) {
  for (let exit = unit.exit; exit !== last; exit = exit.outer) {
    if (!exit.cleanup) continue;
    // A text could have as many jumps as exits.
    need(--tokensLeft > 0);
    setHandler(exit.handler);
    if (exit.cleanup === "finally") {
      if (operand >= 0) operand = move(exit.register + 1, operand);
      jump(exit.block, VISIT, exit.register);
      continue;
    }
    quote(exit.n);
    exit.cleanup === "steps" ? emit(CLOSE, exit.register, CLOSES) : closeAsyncIterator(exit.register);
  }
  return operand;
}
function leaveTo(last, target) {
  const { handler } = unit;
  cleanUp(last, NOTHING);
  goTo(target);
  setHandler(handler);
}
function returnValue(operand) {
  const { handler } = unit;
  const result = cleanUp(undefined, operand);
  if (unit.end) {
    move(unit.result, result);
    goTo(unit.end);
  } else emit(RETURN, result);
  setHandler(handler);
}
function returnStatement({ a }) {
  const { fn } = unit;
  if (!a) return returnValue(NOTHING);
  if (fn.isStrict && !unit.handler && !unit.end && a.type === "call") a.use = "returned";
  const operand = value(a, ANYWHERE);
  returnValue(fn.isAsync && fn.yields ? awaitValue(operand) : operand);
}

function exitWithLabel(text) {
  let { exit } = unit;
  while (exit && !(exit.n.type === "label" && exit.n.text === text)) exit = exit.outer;
  return exit;
}
function breakStatement({ text }) {
  let exit = text ? exitWithLabel(text) : unit.exit;
  while (exit && !text && !exit.next && exit.n.type !== "switch") exit = exit.outer;
  exit ? leaveTo(exit.outer, exit.end) : giveUp();
}
function continueStatement({ text }) {
  let [loop, exit] = [exitWithLabel(text)?.n, unit.exit];
  while (loop?.type === "label") loop = loop.a;
  while (exit && !(exit.next && (!text || exit.n === loop))) exit = exit.outer;
  exit ? leaveTo(exit, exit.next) : giveUp();
}
function labeledStatement(n) {
  need(!exitWithLabel(n.text));
  const exit = openExit(n);
  statement(n.a);
  closeExit(exit);
}

// Loops

function loopStatement(n) {
  allocate(n.scope);
  if (n.d) n.d.type === "expression" ? effect(n.d.a) : statement(n.d);
  const exit = openExit(n);
  const body = label();
  const test = label();
  const { record } = n.scope;
  exit.next = label();
  if (record) emit(COPY_RECORD, record);
  if (n.type === "for") goTo(test);
  place(body);
  statement(n.b);
  place(exit.next);
  if (record) emit(COPY_RECORD, record);
  if (n.c) effect(n.c);
  place(test);
  n.a ? branch(n.a, true, body) : goTo(body);
  closeExit(exit);
}
function openIteration(n, iterable) {
  quote(n);
  return addCleanup(openExit(n), give(ITERATE, reserve(2), iterable), "steps");
}
/** What is before must not run into it. */
function closeIteration(exit) {
  const [error, done] = [catchInto(ANYWHERE, exit.handler), label()];
  if (exit.cleanup === "steps") emit(CLOSE, exit.register, ABANDONS);
  else {
    setHandler(label());
    closeAsyncIterator(exit.register);
    goTo(done);
    catchInto(ANYWHERE, exit.handler);
  }
  place(done);
  emit(THROW, error);
  closeExit(exit);
}
/** These three start a loop, and go as far as putting something into the register `item`. */
function eachValue(n, subject, item) {
  const exit = openIteration(n, subject);
  place((exit.next = label()));
  jump(exit.end, STEP, item, exit.register, READS);
  return exit;
}
function eachKey(n, subject, item) {
  const [exit, steps, listed] = [openExit(n), reserve(2), label()];
  move(steps, helper(keysToVisit, subject));
  move(steps + 1, constant(0));
  place((exit.next = label()));
  jump(exit.end, STEP, item, steps, READS);
  jump(listed, IF_OWN, subject, item);
  jump(exit.next, UNLESS, helper(isStillToVisit, subject, item));
  place(listed);
  return exit;
}
function eachAwaited(n, subject, item) {
  quote(n);
  emit(NONNULL, subject);
  const [exit, iterator] = [openExit(n), helper(asyncIteratorOf, subject)];
  const method = getNamed(ANYWHERE, iterator, "next");
  const isDirect = followsContext(subject, iterator, method);
  place((exit.next = label()));
  const step = helper(checkedStep, awaitStep(give(CALL_0, ANYWHERE, method, iterator), isDirect));
  jump(exit.end, IF, getNamed(ANYWHERE, step, "done"));
  getNamed(item, step, "value");
  return addCleanup(exit, iterator, "iterator");
}
function eachStatement(n) {
  const { a, text, scope } = n;
  allocate(scope);
  const subject = into(reserve(1), n.b);
  const item = a.use === "declared" && !a.variable.isInRecord ? a.variable.place : reserve(1);
  const exit =
    text === "of"
      ? eachValue(n, subject, item)
      : text === "in"
        ? eachKey(n, subject, item)
        : eachAwaited(n, subject, item);
  allocate(scope);
  bindTarget(a, locateTarget(a), item);
  statement(n.c);
  goTo(exit.next);
  exit.cleanup ? closeIteration(exit) : closeExit(exit);
}

// Others

function declareFunctions({ functions }) {
  for (const declarator of functions) {
    need(declarator.a.variable.kind !== "parameter" || !unit.fn.mappedArguments);
    statement(declarator);
  }
}
function enterBlock(s) {
  allocate(s);
  declareFunctions(s);
}
function declaratorStatement(n) {
  if (n.b) isDestructuring(n.a) ? assignPattern(n) : assign(n);
  else if (n.a.use === "declared") initialize(n.a.variable, NOTHING);
}
function ifStatement({ a, b, c }) {
  const [otherwise, done] = [label(), label()];
  branch(a, false, otherwise);
  statement(b);
  if (c) goTo(done);
  place(otherwise);
  if (c) statement(c);
  place(done);
}
/** The number or the string that a case has written out, or undefined. */
function keyOfCase({ type, text, a, value }) {
  if (type === "unary" && text === "-" && a.type === "constant" && typeof a.value === "number") return -a.value;
  if (type === "constant" && (typeof value === "number" || typeof value === "string")) return value;
}
const MIN_TABULATED = 16;
/** The keys of the first cases, as far as they have the same type, if those are worth a table. */
function tabulatedKeys(list) {
  const found = [];
  for (const { type, a } of list) {
    if (type !== "case" || !a) continue;
    const key = keyOfCase(a);
    if (key === undefined || (found.length && typeof key !== typeof found[0])) break;
    $push(found, key);
  }
  return found.length < MIN_TABULATED ? [] : found;
}
/** Goes to the position that a new table will have for the subject, if it has one. Returns the table. */
function jumpByTable(subject, type) {
  const [table, missing] = [Object.create(null), label()];
  jump(missing, IF_TYPE, 0, subject, TYPEOF_NAMES.indexOf(type));
  const position = give(GET, ANYWHERE, constant(table), subject);
  jump(missing, IF_NULLISH, position);
  emit(GO_BACK, position);
  place(missing);
  return table;
}
function switchStatement(n) {
  const subject = into(reserve(1), n.a);
  enterBlock(n.scope);
  const exit = openExit(n);
  const { top } = unit;
  const targets = [];
  const tabulated = tabulatedKeys(n.list);
  const table = tabulated.length ? jumpByTable(subject, typeof tabulated[0]) : undefined;
  let tested = 0;
  let otherwise = exit.end;
  for (const { type, a } of n.list) {
    if (type !== "case") continue;
    const target = label();
    addTo(targets, target);
    if (!a) otherwise = target;
    else if (tested++ >= tabulated.length) jump(target, IF_SAME, 1, subject, value(a, ANYWHERE));
    unit.top = top;
  }
  goTo(otherwise);
  let [count, entered] = [0, 0];
  for (const item of n.list) {
    if (item.type !== "case") statement(item);
    else {
      place(targets[count++]);
      if (item.a && entered < tabulated.length) table[tabulated[entered++]] ??= unit.code.length;
    }
  }
  closeExit(exit);
}
function forgetCompletion() {
  if (unit.completion) move(unit.completion, NOTHING);
}
function tryStatement({ a, b, c, scope }) {
  const { handler } = unit;
  const done = label();
  setHandler(label());
  statement(a);
  goTo(done);
  const error = catchInto(ANYWHERE, handler);
  forgetCompletion();
  allocate(scope);
  if (b) bindTarget(b, locateTarget(b), error);
  statement(c);
  place(done);
}
function finallyStatement(n) {
  const exit = addCleanup(openExit(n), reserve(2), "finally");
  const { register } = exit;
  exit.block = label();
  statement(n.a);
  leaveTo(exit.outer, exit.end);
  catchInto(register + 1, exit.handler);
  jump(exit.block, VISIT, register);
  emit(THROW, register + 1);

  place(exit.block);
  unit.exit = exit.outer;
  const completion = unit.completion && move(ANYWHERE, unit.completion);
  forgetCompletion();
  statement(n.b);
  move(unit.completion, completion);
  emit(GO_BACK, register);
  place(exit.end);
}
function withStatement({ a, b, scope }) {
  const subject = value(a, ANYWHERE);
  quote(a);
  emit(NONNULL, subject);
  allocate(scope);
  initialize(scope.variables[0], helper(objectFor, subject));
  statement(b);
}

/** Its value is undefined unless a statement inside has one. */
function compoundStatement(n) {
  forgetCompletion();
  // prettier-ignore
  switch (n.type) {
    case "if": return ifStatement(n);
    case "for": case "do": return loopStatement(n);
    case "each": return eachStatement(n);
    case "switch": return switchStatement(n);
    case "try": return tryStatement(n);
    case "finally": return finallyStatement(n);
    case "with": return withStatement(n);
  }
  giveUp();
}
const MAX_CLEARED = 64;
function statementList({ list, scope: { variables } }) {
  let done = 0;
  for (const item of list) {
    // A suspended frame should not keep what it no longer needs.
    if (unit.frame && variables.length <= MAX_CLEARED)
      for (const v of variables)
        if (!v.isInRecord && v.lastUse >= done && v.lastUse < item.from) move(v.place, NOTHING);
    done = item.from;
    statement(item);
  }
}
function statement(n) {
  const { top } = unit;
  // prettier-ignore
  switch (n.type) {
    case "expression": unit.completion ? into(unit.completion, n.a) : effect(n.a); break;
    case "statements": statementList(n); break;
    case "declaration": for (const item of n.list) statement(item); break;
    case "declarator": declaratorStatement(n); break;
    case "block": enterBlock(n.scope); statement(n.a); break;
    case "return": returnStatement(n); break;
    case "break": breakStatement(n); break;
    case "continue": continueStatement(n); break;
    case "throw": emit(THROW, value(n.a, ANYWHERE)); break;
    case "label": labeledStatement(n); break;
    case "hoist": if (n.a.variable.kind === "var") writeVariable(n.a, readVariable(n.b, ANYWHERE)); break;
    case "field": defineField(n); break;
    case "initializer": give(CALL_0, ANYWHERE, closure(n.a, ANYWHERE), RECEIVER); break;
    case "empty": break;
    default: compoundStatement(n);
  }
  unit.top = top;
}
