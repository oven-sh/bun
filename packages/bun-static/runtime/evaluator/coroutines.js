// Compiles `await` and `yield`. To the rest of the runtime, the frames look like those of compiled functions.

/** How a generator is resumed. */
const [GOES_ON, RETURNS, THROWS] = Array(3).keys();

/** Returns the register that has the mode afterwards. The next one has the value that was sent. */
const suspend = result => (emit(SUSPEND, result, unit.frame, unit.top), reserve(2));

const FOLLOWS_CONTEXTS = __inParts || __mentions.entersContext;
const followsContext = (iterable, iterator, next) =>
  FOLLOWS_CONTEXTS ? helper(stepsDirectly, iterable, iterator, next) : constant(false);
/** If the operand `isDirect` is true, it goes on in the context that ended the step. */
function awaitStep(operand, isDirect) {
  const { frame, owner } = unit;
  const hasFrame = label();
  jump(hasFrame, IF, frame);
  emit(NEW_FRAME, frame, owner);
  place(hasFrame);
  if (__inParts) {
    emit(AWAIT, frame, operand, isDirect);
    return give(AWAITED, suspend(owner), frame);
  }
  const promise = helper(resumeAfter, operand, frame);
  if (HAS_LEADS) helper(noteAwaiter, promise, owner);
  suspend(owner);
  return helper(outcomeOf, promise, isDirect);
}
const awaitValue = operand => awaitStep(operand, constant(false));
function closeAsyncIterator(iterator) {
  const [method, done] = [getNamed(ANYWHERE, iterator, "return"), label()];
  jump(done, IF_NULLISH, method);
  helper(checkedStep, awaitValue(give(CALL_0, ANYWHERE, method, iterator)));
  place(done);
}

/** The first call of a generator goes as far as this. */
function makeGenerator() {
  const { fn, frame, owner } = unit;
  emit(NEW_FRAME, frame, NOTHING);
  const mode = suspend(move(owner, helper(fn.isAsync ? asyncGeneratorFor : generatorFor, frame, CALLEE)));
  // An async one only starts in order to go on.
  fn.isAsync ? helper(requestedMode, owner) : obey(mode);
}
/** Gives an item to whoever runs the generator. Returns what `suspend` does. */
function giveItem(item) {
  const { fn, frame, owner } = unit;
  if (!fn.isAsync) {
    emit(HAND, frame, FRAME_VALUE, item);
    return suspend(constant(true));
  }
  const requested = label();
  jump(requested, IF, helper(answerWithItem, owner, item));
  const mode = suspend(NOTHING);
  place(requested);
  move(mode, helper(requestedMode, owner));
  move(mode + 1, helper(requestedValue, owner));
  return mode;
}
const unlessMode = (mode, wanted, target) => jump(target, IF_SAME, 0, mode, constant(wanted));
/** Returns the value that was sent. */
function obey(mode) {
  const [sent, other, done] = [mode + 1, label(), label()];
  jump(done, UNLESS, mode);
  unlessMode(mode, THROWS, other);
  emit(THROW, sent);
  place(other);
  returnValue(unit.fn.isAsync ? awaitValue(sent) : sent);
  place(done);
  return sent;
}
const yieldValue = operand => obey(giveItem(unit.fn.isAsync ? awaitValue(operand) : operand));

/** Passes a request on to an async iterator. The register `method` starts with its `next`. */
function stepOfAsyncDelegate(iterator, method, isDirect, mode, sent) {
  const { handler } = unit;
  const awaited = label();
  const other = label();
  const found = label();
  if (FOLLOWS_CONTEXTS) isDirect = move(ANYWHERE, isDirect);
  jump(found, UNLESS, mode);
  if (FOLLOWS_CONTEXTS) move(isDirect, constant(false));
  unlessMode(mode, RETURNS, other);
  setHandler(label());
  move(sent, awaitValue(sent));
  goTo(awaited);
  catchInto(sent, handler);
  move(mode, constant(THROWS));

  place(other);
  jump(found, IF_PRESENT, getNamed(method, iterator, "throw"));
  closeAsyncIterator(iterator);
  helper(throwMessage, constant(LACKS_THROW));

  place(awaited);
  jump(found, IF_PRESENT, getNamed(method, iterator, "return"));
  returnValue(awaitValue(sent));

  place(found);
  return helper(checkedStep, awaitStep(give(CALL_0 + 1, ANYWHERE, method, iterator, sent), isDirect));
}
function delegate(n, iterable) {
  const { isAsync } = unit.fn;
  const again = label();
  const last = label();
  const done = label();
  quote(n);
  emit(NONNULL, iterable);
  const iterator = isAsync
    ? helper(asyncIteratorOf, iterable)
    : give(CALL_0, ANYWHERE, give(GET, ANYWHERE, iterable, constant(Symbol.iterator)), iterable);
  const method = getNamed(ANYWHERE, iterator, "next");
  const isDirect = isAsync ? followsContext(iterable, iterator, method) : NOTHING;
  const [mode, sent] = [move(ANYWHERE, constant(GOES_ON)), move(ANYWHERE, NOTHING)];
  place(again);
  const step = isAsync
    ? stepOfAsyncDelegate(iterator, move(ANYWHERE, method), isDirect, mode, sent)
    : helper(stepOfDelegate, iterator, method, mode, sent);
  jump(last, IF, getNamed(ANYWHERE, step, "done"));
  const request = giveItem(getNamed(ANYWHERE, step, "value"));
  move(mode, request);
  move(sent, request + 1);
  goTo(again);

  place(last);
  const result = getNamed(ANYWHERE, step, "value");
  unlessMode(mode, RETURNS, done);
  returnValue(result);
  place(done);
  return result;
}
