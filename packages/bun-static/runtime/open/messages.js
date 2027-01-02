// The static side of static_tier/messages.h.

const CopyStep = { LEAF: 0, RECORD: 3, MAP: 6, SET: 7, DATE: 8 };

const isLeafOfMessage = o =>
  $is(o, "host")
    ? typeof o.$$id === "number" && $c_host_is_leaf(o.$$id | 0)
    : $is(o, "typed") ||
      $hasOwn(o, "$$bytes") ||
      $hasOwn(o, "$$view") ||
      $hasOwn(o, "$$pattern") ||
      $hasOwn(o, "$$makeReal");
/** A CopyStep, and the values that follow it. Undefined if the engine has to look for itself. */
function partsToPost(x, leaves) {
  if (typeof x === "bigint" || ($is(x, "object") && isLeafOfMessage(x))) return ($push(leaves, x), [CopyStep.LEAF]);
  if (typeof x !== "object" || !x || $is(x, "indexed") || !isOrdinaryData(x)) return;
  // It may have been marked as uncloneable.
  if ($hasOwn(x, "$$anchor")) return;
  // The engine's code may have changed its copy just now.
  if ($hasOwn(x, "$$time") && exposedIds.has(x)) return ($push(leaves, x), [CopyStep.LEAF]);
  if ($hasOwn(x, "$$time")) return [CopyStep.DATE, +timeOf(x)];
  // node:worker_threads calls their methods.
  if (isMap(x) ? $prototypeOf(x) !== Map.prototype : isSet(x) && $prototypeOf(x) !== Set.prototype) return;
  const names = listKeys(x, WITH_NAMES);
  const parts = $any([isMap(x) ? CopyStep.MAP : isSet(x) ? CopyStep.SET : CopyStep.RECORD]);
  const add = value => void $push(listOnly(parts), value);
  if (isMap(x) || isSet(x) ? names.length : $c_dyn_has_slots(objectOnly(x))) return;
  if (isMap(x)) $call(MAP_WALK, x, (value, key) => (add(key), add(value)));
  else if (isSet(x)) $call(SET_WALK, x, add);
  for (let n = 0; n < names.length; n++) {
    const found = plainOwnValue(x, names[n]);
    if (!found) return;
    (add(names[n]), add(found[0]));
  }
  return parts;
}
/** Returns the operands unless it has made the request. */
function requestWithCopy(operation, operands) {
  "use shared";
  return operation === "call" ? postCopy(operands) : operation === "construct" ? startWorker(operands) : operands;
}
const isStaticObject = x => $is(x, "object") && !$is(x, "host");
const isOneOfBuiltins = (f, first, second) =>
  $is(f, "object") && isBuiltin(f) && (f.$$path === first || f.$$path === second);
/** Whether to read the options runs no code, which could change the message. */
function areInert(x, depth) {
  "use shared";
  if (!$is(x, "object") || (depth && isLeafOfMessage(x))) return true;
  if (depth > 1 || $is(x, "host") || !isOrdinaryData(x)) return false;
  if ($is(x, "array")) return $isRegular(x) && $isUntouched(x);
  if ($prototypeOf(x) !== Object.prototype || Symbol.iterator in x || "transfer" in Object.prototype) return false;
  const names = listKeys(x, WITH_NAMES | WITH_UNLISTED);
  for (let n = 0; n < names.length; n++) {
    const found = plainOwnValue(x, names[n]);
    if (!found || (names[n] !== "workerData" && !areInert(found[0], depth + 1))) return false;
  }
  return true;
}
/** Once the engine has run other code, it asks for the copy itself when it gets to the serializer. */
let asksForCopies = false;
function sendPlanned(o) {
  const leaves = listOnly($any([]));
  return awaitWithCopy("takePlanned", leaves, [o]) !== leaves && Copy.SERIALIZED;
}
function postCopy(operands) {
  if (asksForCopies || operands.length < 3 || operands.length > 4 || !isStaticObject(operands[2])) return operands;
  const [f, self, message, options] = operands;
  const serializes = $is(f, "host")
    ? $c_host_serializes(f.$$id | 0)
    : isOneOfBuiltins(f, '["node:v8",["value","serialize"]]', '["bun:jsc",["value","serialize"]]');
  if (!serializes || !areInert(options, 0)) return operands;
  const hasList = $is(options, "array");
  const values = listOnly($any([f, self, hasList ? undefined : options]));
  const result = awaitWithCopy("post", values, hasList ? [message, options] : [message]);
  if (result === f) asksForCopies = true;
  return result === f || result === values ? operands : result;
}
function startWorker(operands) {
  const [, F, , options] = operands;
  if (operands.length !== 4 || !isOneOfBuiltins(F, '["node:worker_threads",["value","Worker"]]', '["Worker"]'))
    return operands;
  const data = isStaticObject(options) && isOrdinaryData(options) && plainOwnValue(options, "workerData")?.[0];
  if (!isStaticObject(data) || !areInert(options, 0)) return operands;
  const values = listOnly($any([...operands, data]));
  const made = awaitWithCopy("startWorker", values, [data]);
  return made === values ? operands : made;
}
/** Adds the leaves to the values, and returns those unless it has made the request. */
function awaitWithCopy(operation, values, list) {
  "use shared";
  const plan = $c_dyn_plan_copy($any(list), x => $any(partsToPost(x, values)));
  // Each leaf is an argument in the engine.
  if (!plan || values.length > 8192) return values;
  const outer = $c_dyn_offer_plan(plan, undefined);
  try {
    return awaitInContext(operation, values);
  } finally {
    $c_dyn_offer_plan(outer, plan);
  }
}
