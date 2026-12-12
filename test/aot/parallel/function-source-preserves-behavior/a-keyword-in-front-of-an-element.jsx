// The call that `toString()` gives for an element must not join the keyword in front of it.
/** @jsxRuntime classic */
/** @jsx h */
/** @jsxFrag F */
globalThis.h = (tag, props, ...children) => [tag, ...children];
globalThis.F = "fragment";
const cases = [
  function () { return<b/>; },
  function () { return<>text<i/></>; },
  function () { return typeof<b/>; },
];
for (const f of cases) console.log(JSON.stringify([f(), new Function("return (" + f + ")")()()]));
