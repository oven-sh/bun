// Bun.YAML. The writer follows YAMLObject.rs.
// Spelled: \bYAML\b

const { bigIntError, isList, isSkipped, isWritten, parse, quoter, stepOf, unboxed } = require("./formats");

const LETTERS = "\x000\x07a\bb\tt\nn\vv\ff\rr\x1be\x85N\xa0_\u2028L\u2029P";
const quote = quoter('"', /[\0-\x1f"\\\x7f\x85\xa0\u2028\u2029]/g, LETTERS, "\\x");
const textOf = x => ($sys.yamlNeedsQuotes(x) ? quote(x) : x);
function scalarOf(x) {
  if (typeof x === "string") return textOf(x);
  if (typeof x === "bigint") throw bigIntError("YAML");
  if (typeof x !== "number" || Number.isFinite(x)) return Object.is(x, -0) ? "-0" : `${x}`;
  return x > 0 ? ".inf" : x < 0 ? "-.inf" : ".nan";
}
/** The key of an element is undefined. */
function forEachIn(o, f) {
  const keys = isList(o) ? undefined : Object.keys(o);
  for (let n = 0, { length } = keys ?? o; n < length; n++) {
    const value = o[keys ? keys[n] : n];
    if (!isSkipped(value)) f(unboxed(value), keys?.[n]);
  }
}

/** Names each collection that occurs more than once after the place where it first does. */
function anchorsIn(root) {
  const [places, anchors, counts] = [new Map(), new Map(), new Map([["root", 1]])];
  function nameFor(key) {
    if (key === null) return "root";
    const isName = key !== undefined && /^[\w.-]+$/.test(key) && !/^(item|value|root)\d+$/.test(key);
    const stem = isName || key === undefined ? key : "value";
    const count = counts.get(stem) ?? 0;
    counts.set(stem, count + 1);
    return (stem ?? "item") + (isName ? count || "" : count);
  }
  function visit(x, key) {
    if (typeof x === "bigint") throw bigIntError("YAML");
    if (!$isObject(x)) return;
    if (!places.has(x)) (places.set(x, key), forEachIn(x, visit));
    else if (!anchors.has(x)) anchors.set(x, { name: nameFor(places.get(x)), isWritten: false });
  }
  return (visit(root, null), anchors);
}

function toYAML(root, step) {
  const anchors = anchorsIn(unboxed(root));
  const newline = (depth, offset) => `\n${step.repeat(depth)}${"  ".repeat(offset)}`;
  /** "depth" counts the mappings around it, and "offset" the sequences. */
  function write(x, depth, offset, followsKey) {
    if (!$isObject(x)) return followsKey ? ` ${scalarOf(x)}` : scalarOf(x);
    const [anchor, line] = [anchors.get(x), step && newline(depth, offset)];
    let head = "";
    if (anchor) {
      head = `${followsKey ? line : ""}${anchor.isWritten ? "*" : "&"}${anchor.name}`;
      if (anchor.isWritten) return head;
      [head, anchor.isWritten, followsKey] = [head + (line || " "), true, false];
    }
    const items = [];
    forEachIn(x, (value, key) => {
      if (key === undefined) items.push(`${step && "- "}${write(value, depth, offset + 1, false)}`);
      else items.push(`${textOf(key)}${step ? ":" : ": "}${write(value, depth + 1, offset, !!step)}`);
    });
    if (step && items.length) return (followsKey ? line : head) + items.join(line);
    return (followsKey ? " " : head) + (isList(x) ? `[${items.join()}]` : `{${items.join()}}`);
  }
  return write(unboxed(root), 0, 0, false);
}

$provide("Bun.YAML", {
  parse(input) {
    const value = parse("YAML", input);
    return value === undefined ? $leaveToEngine("Bun.YAML.parse", input) : value;
  },
  stringify: (value, replacer, space) =>
    isWritten("YAML", value, replacer) ? toYAML(value, stepOf(space)) : undefined,
});
