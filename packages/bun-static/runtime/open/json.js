// Raw JSON, and the source text that a reviver may ask for.

const rawTextOf = x => (__mentions.rawJSON && $hasOwn(x, "$$raw") ? textOnly(x.$$raw) : "");
/** Reads valid JSON again. A node has what was parsed there, and either its text or its members. */
function sourcesOf(text, value) {
  "use shared";
  const start = $c_re_capture(0);
  if ($c_json_leaf(text) !== undefined)
    return { value, source: trimmed($c_str_slice(text, start, $c_re_capture(0) - 1), true, true), members: null };
  const [first, members] = [lastOfJSON(), $create(null)];
  // A string that is read for the second time may find no room.
  if (first !== 91 && first !== 123) throwTooLong();
  for (let n = 0; n ? lastOfJSON() === 44 : !$c_json_take(text, first + 2); n++) {
    if ($c_re_capture(0) > nextLookInJSON) needRoomForJSON(64 * n);
    const key = first === 91 ? n : ($c_json_key(text) ?? throwTooLong());
    members[key] = sourcesOf(text, $is(value, "object") ? $c_dyn_own(value, key) : undefined);
  }
  return ($c_json_take(text, 0), { value, source: "", members });
}
function reviveAt(holder, key, reviver, node) {
  "use shared";
  const value = holder[key];
  const known = node && Object.is(node.value, value) ? node : undefined;
  if ($is(value, "object")) {
    const names = isArray(value) ? undefined : keysOf(value, false);
    for (let n = 0, count = names ? names.length : toLength(value.length); n < count; n++) {
      const name = `${names ? names[n] : n}`;
      const revived = reviveAt(value, name, reviver, known?.members[name]);
      if (revived === undefined) deleteProperty(value, name);
      else if (!$state(value) && !$c_dyn_flags(value, name)) $define(value, name, revived);
      else defineOwn(value, name, plainly(revived));
    }
  }
  return $call(reviver, holder, key, value, known?.source ? { source: known.source } : {});
}
function reviveAll(value, reviver, text) {
  const count = $c_dyn_own(reviver, "length");
  if (text.length > HUGE) nextLookInJSON = 0;
  return reviveAt({ "": value }, "", reviver, count === 2 ? undefined : ($c_re_set(0, 0), sourcesOf(text, value)));
}
implement(JSON, {
  rawJSON(given) {
    const text = `${given}`;
    if (!text) throw new SyntaxError("JSON.rawJSON cannot accept empty string");
    for (const [c, where] of [
      [text[0], "starting"],
      [text.at(-1), "ending"],
    ])
      if (" \t\n\r".includes(c)) throw new SyntaxError(`JSON.rawJSON cannot accept string ${where} with '${c}'`);
    if ("[{".includes(text[0])) throw new SyntaxError("JSON Parse error: Could not parse value expression");
    const raw = (JSON.parse(text), $create(null));
    // json.h leaves an object with the second slot to the prelude.
    [raw.$$raw, raw.$$primitive, raw.rawJSON] = [text, undefined, text];
    return Object.freeze(raw);
  },
  isRawJSON: x => $is(x, "object") && !!rawTextOf(x),
});
