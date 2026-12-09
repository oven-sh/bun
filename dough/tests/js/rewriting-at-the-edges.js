const on = (selector, html, act) => {
  const told = [];
  try {
    told.push(new HTMLRewriter().on(selector, { element: e => void (act?.(e), told.push(e.tagName, e.removed, e.selfClosing)) }).transform(html));
  } catch (e) {
    told.push(e.message);
  }
  console.log(selector, told.join());
};
for (const selector of [":root + a", "a ~ b + c", ":root*", ":not(:root p)", ":not(p :root)", ":nth-last-child(x)", '[A="b"]:root', ":empty,["]) on(selector, "<a>");
for (const how of "~^$*|") for (const value of ["", "a", "a b", "a "]) on(`[a${how}=""]`, `<p a="${value}">`);
for (const how of ["prepend", "append", "setInnerContent", "before"]) on("a", "<a/>x</a>", e => (e.setAttribute("b", "c"), e[how]("d")));
on("*", "<a><b></b></a><i>", e => e.tagName === "a" && e.setInnerContent("x"));
on("*", "<script a=><p></script><b>");
new HTMLRewriter().onDocument({ text: t => console.log(t.text) }).transform("<script a=><p></script>");
const fs = require("fs"), directory = fs.openSync(__dirname, "r");
console.log(fs.readvSync(directory, [Buffer.alloc(0)]));
console.log(new (class extends EventTarget {})(), new (class extends WeakRef {})({}));
