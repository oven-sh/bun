// What waits for a promise. static_tier/promises.h keeps it.

const [IS_PENDING, IS_FULFILLED, IS_REJECTED, STATE_MARKS, KIND_MARKS] = [1, 2, 3, 3, 28];
const [FOLLOWS, HANDLES_ERROR, ARRIVES] = [8, 20, 28];
const [REACTION_VALUE, REACTION_TARGET, REACTION_DETAIL, REACTION_TO_ERROR, REACTION_CONTEXT] = [0, 1, 2, 3, 4];
const [GATHERS_VALUES, GATHERS_OUTCOMES, GATHERS_ERRORS, GATHERS_NOTHING] = [0, 1, 2, 3];
const [GATHERED_PROMISE, GATHERED_CONTEXT, GATHERED_LIST] = [0, 1, 2];

function fulfill(promise, value) {
  "use shared";
  (forgetLeads(promise), noteContext(promise), $c_dyn_settle(promise, 0, value));
}
function settleRejected(promise, reason) {
  (forgetLeads(promise), noteContext(promise), $c_dyn_settle(promise, 1, reason));
}

const noteLateHandler = promise => {};
/** How many of the first ones stay where they are. */
const olderRejections = () => 0;
/** Comes before each subscription. */
const noteHandler = promise => void ($c_dyn_is_rejected(promise) && handleRejection(promise));
function handleRejection(promise) {
  "use shared";
  // Only the engine has subscribed so far.
  if (promise.$$handled === 1) engine("handle", promise);
  if (!promise.$$handled) noteLateHandler(promise);
  promise.$$handled = true;
  while (rejections.length > olderRejections() && rejections.at(-1).$$handled) takeRejectionContext(rejections.pop());
}
/** Comes behind each. See static_tier/reactions.h. */
const noteReaction = (promise, hasOthers) => void (hasOthers && sharesPromises && noteSharedReaction(promise));
function noteSharedReaction(promise) {
  "use shared";
  const id = exposedIds.get(promise);
  if (id !== undefined) $c_host_note_reaction(id | 0);
}
function subscribe(promise, given) {
  "use shared";
  const reaction = inCurrentContext(given);
  // `noteHandler` would take a call.
  if ($c_dyn_is_rejected(promise)) handleRejection(promise);
  noteReaction(promise, $c_dyn_subscribe(promise, reaction));
}
function addFollower(promise, follower) {
  "use shared";
  (noteHandler(promise), noteReaction(promise, $c_dyn_follow(promise, follower)));
}
function passWaiter(promise, inner) {
  (addFollower(inner, promise), noteReaction(inner, $c_dyn_pass_reaction(promise, inner)));
}

// Promise.all and the like. `other` is the capability of a class other than Promise.

function settleGathering(gathering, other, fails, value) {
  "use shared";
  if (other) return void $call(fails ? other.reject : other.resolve, undefined, value);
  const promise = $c_dyn_end_gathering(gathering);
  if (promise) fails ? rejectPromise(promise, value) : resolvePromise(promise, value);
}
function countArrival(gathering, other, results) {
  if ($c_dyn_count_items(gathering, -1)) return;
  const fails = $c_dyn_job_marks(gathering) === GATHERS_ERRORS;
  settleGathering(gathering, other, fails, fails ? new AggregateError(results) : results);
}
const settledResult = (fails, value) =>
  fails ? { status: "rejected", reason: value } : { status: "fulfilled", value };
function reactByArriving(gathering, at, fails, value) {
  "use shared";
  if (!$c_dyn_recorded(gathering, GATHERED_PROMISE)) return;
  const [kind, context] = [$c_dyn_job_marks(gathering), $c_dyn_recorded(gathering, GATHERED_CONTEXT)];
  if (__mentions.context && context) enterContext(context);
  if (kind !== GATHERS_OUTCOMES && kind !== (fails ? GATHERS_ERRORS : GATHERS_VALUES))
    return settleGathering(gathering, undefined, fails, value);
  const results = listOnly($c_dyn_recorded(gathering, GATHERED_LIST));
  results[numberOnly(at)] = kind === GATHERS_OUTCOMES ? settledResult(fails, value) : value;
  try {
    countArrival(gathering, undefined, results);
  } catch (error) {
    settleGathering(gathering, undefined, true, error);
  }
}

/** One that has marks is a record, which nothing but these functions may look at. */
function callJob(job) {
  "use inline";
  !$c_dyn_job_marks(job) ? job() : __inParts ? $c_dyn_react(job) : runRecord(job);
}
/** As `dyn_react`. */
function runRecord(job) {
  "use shared";
  const [state, kind] = [$c_dyn_job_marks(job) & STATE_MARKS, $c_dyn_job_marks(job) & KIND_MARKS];
  const [value, target] = [$c_dyn_recorded(job, REACTION_VALUE), $c_dyn_recorded(job, REACTION_TARGET)];
  const [detail, fails] = [$c_dyn_recorded(job, REACTION_DETAIL), state === IS_REJECTED];
  if (kind === FOLLOWS)
    return state === IS_PENDING
      ? void ($c_dyn_follow_fulfilled(job) || addFollower(value, target))
      : state === IS_FULFILLED
        ? fulfill(target, value)
        : rejectPromise(target, value);
  if (kind === ARRIVES) return reactByArriving(target, detail, fails, value);
  let f = fails === (kind === HANDLES_ERROR) ? detail : undefined;
  if ($c_dyn_is_long_job(job)) {
    const context = $c_dyn_recorded(job, REACTION_CONTEXT);
    if (__mentions.context && context) enterContext(context);
    if (fails) f = $c_dyn_recorded(job, REACTION_TO_ERROR);
  }
  try {
    if (typeof f !== "function" && fails) throw value;
    resolvePromise(target, typeof f === "function" ? f(value) : value);
  } catch (error) {
    rejectPromise(target, error);
  }
}
