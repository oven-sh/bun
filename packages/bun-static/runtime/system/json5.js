// Bun.JSON5 and Bun.JSONC. The writer follows JSON5Object.rs.
// Spelled: \bJSON[5C]\b

const { Ancestors, bigIntError, isList, isSkipped, isWritten, parse, quoter, stepOf, unboxed } = require("./formats");

const quoteControls = quoter("'", /[\0-\x1f'\\\x7f]/g, "\x000\bb\tt\nn\vv\ff\rr", "\\x");
const quote = text => quoteControls(text).replaceAll("\u2028", "\\u2028").replaceAll("\u2029", "\\u2029");

function toJSON5(root, step) {
  const ancestors = new Ancestors();
  function write(given, line) {
    const x = unboxed(given);
    if (typeof x === "bigint") throw bigIntError("JSON5");
    if (!$isObject(x)) return typeof x === "string" ? quote(x) : `${x}`;
    const [items, inner, hasKeys] = [[], line + step, !isList(x)];
    ancestors.enter("JSON5", x);
    if (hasKeys)
      for (const key of Object.keys(x)) {
        const value = x[key];
        if (!isSkipped(value))
          items.push(`${$sys.json5IsName(key) ? key : quote(key)}:${step && " "}${write(value, inner)}`);
      }
    else
      for (let n = 0, { length } = x; n < length; n++) {
        const value = x[n];
        items.push(isSkipped(value) ? "null" : write(value, inner));
      }
    ancestors.delete(x);
    const text = step && items.length ? `${inner}${items.join(`,${inner}`)},${line}` : items.join();
    return hasKeys ? `{${text}}` : `[${text}]`;
  }
  return write(root, "\n");
}

$provide("Bun.JSON5", {
  parse(input) {
    const value = parse("JSON5", input);
    return value === undefined ? $leaveToEngine("Bun.JSON5.parse", input) : value;
  },
  stringify: (value, replacer, space) =>
    isWritten("JSON5", value, replacer) ? toJSON5(value, stepOf(space)) : undefined,
});
$provide("Bun.JSONC", {
  parse(input) {
    const value = parse("JSONC", input);
    return value === undefined ? $leaveToEngine("Bun.JSONC.parse", input) : value;
  },
});
