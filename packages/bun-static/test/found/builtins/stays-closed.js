import { attempt, check, one } from "./support.js";

check("an error without its cause", () => {
  const e = new Error("a", { cause: one });
  delete e.cause;
  delete e.message;
  return `${"cause" in e} ${e.message}`;
});
check("an error without its keys", () => {
  const e = new Error("a" + one);
  e.code = 1;
  for (const key of Object.keys(e)) delete e[key];
  return Object.keys(e).length + e.message;
});
check("a view that is not extensible", () => {
  const view = Object.preventExtensions(new Uint8Array(one));
  return (view[0] = 2) + attempt(() => (view.name = 1)) + Object.isExtensible(view);
});
check("the name of a frozen function", () => delete Object.freeze(() => one).name);
check("a name that nothing asks for", () => {
  const f = () => one;
  return delete f.name && f();
});
const tools = { collect: Array.fromAsync };
tools.collect([one]).then(list => console.log(list.length));
