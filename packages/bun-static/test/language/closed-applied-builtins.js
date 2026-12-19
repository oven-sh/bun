// As an evaluator of expressions does.
function invoke(target, name, list) {
  const method = target[name];
  return method.apply(target, list);
}
const scope = { text: "abc", list: [3, 1], own: { twice: x => 2 * x } };
const calls = `[["text", "slice", [1]], ["list", "push", [${process.argv.length}]], ["list", "join"], ["own", "twice", [4]]]`;
for (const [target, name, list] of JSON.parse(calls)) console.log(invoke(scope[target], name, list));
