// Code from strings. The other files are in a scope of their own, and `evaluator` has what this one needs from them.

const namesInText = (text, scan) => evaluator.undeclaredIn(text, scan);
const { parse: PARSE_DATA } = JSON;
/** The value of an array, or of an object in parentheses, if it is JSON. Only a key "__proto__" would mean something else. */
function valueOfJsonText(text) {
  "use shared";
  const isObject = text.startsWith("(") && text.endsWith(")");
  if ((!isObject && !text.startsWith("[")) || evaluator.isRecent(text)) return;
  let at = +isObject;
  while (at < text.length && "[{ \n\r\t".includes(text[at])) at++;
  const opening = text.slice(+isObject, at).trim();
  const beginsData = text[at] === '"' || (opening.endsWith("[") && text[at] >= "0" && text[at] <= "9");
  if (!opening || !beginsData || !"]} \n".includes(text[text.length - 1 - +isObject])) return;
  if (text.includes("__proto__") || text.includes("\\u00") || !$c_dyn_may_evaluate()) return;
  try {
    return PARSE_DATA(isObject ? text.slice(1, -1) : text);
  } catch {}
}
function evaluateText(text, around, self, isStrict, inEngine) {
  if (typeof text !== "string") return text;
  const data = text.length > 15 && valueOfJsonText(text);
  if (data) return (evaluator.noteText(text), data);
  const unit = evaluator.unitOfText(text, isStrict, around !== undefined, 0, undefined);
  return unit ? evaluator.runUnit(unit, self, around) : inEngine();
}
__native(globalThis.eval, text =>
  evaluateText(text, undefined, globalThis, false, () => forward(globalThis.eval, undefined, text)),
);

const isSloppyText = f => $c_dyn_is_sloppy_text(f);

/** Of src/parts/foreseen.ts. The profile may be of a program that had more switched on. */
const allowedMakers = new Set();
/** `keyword` is what the functions of the constructor `C` begin with. */
function madeFromText(C, keyword, given) {
  "use single";
  const parts = [];
  for (const part of given) $push(parts, `${part}`);
  let head = `${keyword} anonymous(`;
  for (let n = 0; n < parts.length - 1; n++) head += n ? `,${parts[n]}` : parts[n];
  head += "\n) ";
  const text = `${head}{\n${parts.at(-1) ?? ""}\n}`;
  const make = __inParts && $c_dyn_foreseen(text, head.length);
  if (make && (allowedMakers.has(make) || (evaluator.mayCompile(text) && allowedMakers.add(make)))) return make();
  const unit = evaluator.unitOfText(text, false, false, head.length, undefined);
  return unit ? evaluator.runUnit(unit, undefined, undefined) : engine("new", C, ...parts);
}
const functionOfText = parts => madeFromText(Function, "function", parts);
["async function", "function*", "async function*"].forEach((keyword, n) => {
  const C = FUNCTION_PROTOTYPES[n + 1].constructor;
  __native(C, function (...parts) {
    "use factory";
    return madeFromText(C, keyword, parts);
  });
});
