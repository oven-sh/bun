// Code from strings. The other files are in a scope of their own, and `evaluator` has what this one needs from them.

const namesInText = (text, scan) => evaluator.undeclaredIn(text, scan);
function evaluateText(text, around, self, isStrict, inEngine) {
  if (typeof text !== "string") return text;
  const unit = evaluator.unitOfText(text, isStrict, around !== undefined, 0, undefined);
  return unit ? evaluator.runUnit(unit, self, around) : inEngine();
}
__native(globalThis.eval, text =>
  evaluateText(text, undefined, globalThis, false, () => forward(globalThis.eval, undefined, text)),
);

const isSloppyText = f => $c_dyn_is_sloppy_text(f);

/** `keyword` is what the functions of the constructor `C` begin with. */
function madeFromText(C, keyword, given) {
  "use single";
  const parts = [];
  for (const part of given) $push(parts, `${part}`);
  let head = `${keyword} anonymous(`;
  for (let n = 0; n < parts.length - 1; n++) head += n ? `,${parts[n]}` : parts[n];
  head += "\n) ";
  const unit = evaluator.unitOfText(`${head}{\n${parts.at(-1) ?? ""}\n}`, false, false, head.length, undefined);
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
