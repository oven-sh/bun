// Raw JSON, and the source text that a reviver may ask for.

const rawTextOf = x => (__mentions.rawJSON && $hasOwn(x, "$$raw") ? textOnly(x.$$raw) : "");
/** Reads valid JSON again. A node has what was parsed there, and either its text or its members. */
function sourcesOf(reader, value) {
  "use shared";
  const [first, start] = [reader.peek(), reader.at];
  if (first !== 91 && first !== 123)
    return (reader.value(), { value, source: reader.text.slice(start, reader.at), members: null });
  const members = (reader.at++, $create(null));
  for (let n = 0; !reader.eat(first + 2); reader.eat(44)) {
    const key = first === 91 ? n++ : reader.string(true);
    members[key] = (reader.eat(58), sourcesOf(reader, $is(value, "object") ? $c_dyn_own(value, key) : undefined));
  }
  return { value, source: "", members };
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
  return reviveAt({ "": value }, "", reviver, count === 2 ? undefined : sourcesOf(new JSONReader(text), value));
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
