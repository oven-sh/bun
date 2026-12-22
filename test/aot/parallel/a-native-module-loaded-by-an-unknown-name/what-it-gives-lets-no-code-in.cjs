// A load by a name that the build does not know may give Bun, process or node:module. The program may read their members, and it stays closed: what would let code in that no build has seen is refused.
// No word that the program spells says so, and a text that names a function constructor would open it: each name is made of its characters.
const word = (...characters) => String.fromCharCode(...characters);
const say = async (what, act) => {
  try {
    await act();
    console.log(what, "ran");
  } catch (error) {
    console.log(what, error.name, error.code);
  }
};
(async () => {
  for (const name of [
    word(98, 117, 110),
    word(112, 114, 111, 99, 101, 115, 115),
    word(110, 111, 100, 101, 58, 109, 111, 100, 117, 108, 101),
  ]) {
    for (const load of [() => require(name), () => import(name)]) {
      const found = await load();
      const holder = found.default ?? found;
      let read = 0;
      for (const key of Object.getOwnPropertyNames(holder)) {
        try {
          read += typeof holder[key] === "undefined" ? 0 : 1;
        } catch {}
      }
      console.log(read > 10);
      const method =
        holder[
          Object.getOwnPropertyNames(holder).find(
            key => /^[a-z]+$/.test(key) && typeof Object.getOwnPropertyDescriptor(holder, key).value === "function",
          )
        ];
      await say("a function constructor", () =>
        method[word(99, 111, 110, 115, 116, 114, 117, 99, 116, 111, 114)]("return 1")(),
      );
    }
  }
  const bun = require(word(98, 117, 110));
  await say("plugin", () => bun[word(112, 108, 117, 103, 105, 110)]({ name: "p", setup() {} }));
  const Module = require(word(110, 111, 100, 101, 58, 109, 111, 100, 117, 108, 101));
  const made = new Module("made");
  await say("compile", () => made[word(95, 99, 111, 109, 112, 105, 108, 101)]("exports.ran = 1", "/made.js"));
})();
/* Output:
true
a function constructor EvalError undefined
true
a function constructor EvalError undefined
true
a function constructor EvalError undefined
true
a function constructor EvalError undefined
true
a function constructor EvalError undefined
true
a function constructor EvalError undefined
plugin Error ERR_CODE_NOT_COMPILED
compile EvalError undefined
*/
