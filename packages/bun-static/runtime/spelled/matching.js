// Spelled: \bdeepMatch\b
// It compares private fields, which the engine cannot see.

function privateValue(start, key) {
  for (let o = start; o; o = $prototypeOf(o)) {
    const fields = $c_dyn_private_fields(o);
    for (let n = 0; n < fields.length; n += 2) if (fields[n] === key) return [fields[n + 1]];
  }
}
/** The same keys as `for...in`, and symbols. */
function keysToMatch(start) {
  const keys = new Set();
  for (let o = start; o; o = prototypeOf(o)) {
    for (const key of listKeys(o, WITH_NAMES | WITH_SYMBOLS)) keys.add(key);
    const fields = isExotic(o) ? [] : $c_dyn_private_fields(o);
    for (let n = 0; n < fields.length; n += 2)
      if (fields[n] > 0 || (fields[n + 1] !== true && n + 2 < fields.length)) keys.add(fields[n]);
  }
  return keys;
}
function matches(subset, o, seen) {
  "use shared";
  if (!$is(subset, "object") || !$is(o, "object") || subset === o) return Object.is(subset, o);
  const partners = seen.get(subset) ?? new Set();
  if (partners.has(o)) return true;
  seen.set(subset, partners.add(o));
  const keys = keysToMatch(subset);
  if (isArray(o) && isArray(subset) && (o.length !== subset.length || keysToMatch(o).size !== keys.size)) return false;
  for (const key of keys) {
    const isPrivate = typeof key === "number";
    const found = isPrivate ? privateValue(o, key) : (key === "__proto__" ? hasOwn(o, key) : key in o) && [o[key]];
    if (!found) return false;
    const wanted = isPrivate ? privateValue(subset, key)?.[0] : subset[key];
    if (isPrivate && key < 0 ? wanted !== found[0] : !matches(wanted, found[0], seen)) return false;
  }
  return true;
}
if (__open && __mentions.matchesPrivately)
  HOST["Bun.deepMatch"] = function deepMatch(...args) {
    if (!$is(args[0], "object") || !$is(args[1], "object")) return forward(deepMatch, undefined, ...args);
    return matches($any(args[0]), $any(args[1]), new Map());
  };
