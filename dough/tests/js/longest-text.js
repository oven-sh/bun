// The longest text there is. It is never written out.
const MOST = 2 ** 31 - 1, text = "a".repeat(MOST);
function show(name, f) {
  let r;
  try { r = f(); } catch (e) { r = e.name + ": " + e.message; }
  console.log(name, typeof r === "string" && r.length > 60 ? r.length : r);
}
show("most", () => require("buffer").constants.MAX_STRING_LENGTH === MOST);
show("repeat", () => text);
show("repeat more", () => "a".repeat(MOST + 1));
show("halves", () => "a".repeat(2 ** 30) + "b".repeat(2 ** 30 - 1));
show("more than halves", () => "a".repeat(2 ** 30) + "b".repeat(2 ** 30));
show("plus", () => text + "b");
show("plus nothing", () => text + "");
show("template", () => `${text}b`);
show("concat", () => text.concat("b"));
show("padEnd", () => "a".padEnd(MOST + 1));
show("error", () => String(new Error(text)));
show("bound", () => Object.defineProperty(() => {}, "name", { value: text }).bind().name);
show("tag", () => Object.prototype.toString.call({ [Symbol.toStringTag]: text }));
show("link", () => text.link("b"));
const sums = s => [s.length + 1, s.length + s.length, s.length * 2, (s.length + 1) | 0, -s.length - 2];
const grown = (s, by) => { let n = 0; try { for (;; n++) s += by; } catch (e) { return n + e.name; } };
for (let i = 0; i < 3000; i++) sums("ab".repeat(i & 7));
show("sums", () => sums(text).join());
show("grown", () => grown("a".repeat(MOST - 3000), "b"));
show("doubled", () => { let s = "ab", n = 0; try { for (;; n++) s += s; } catch (e) { return n + e.name; } });
