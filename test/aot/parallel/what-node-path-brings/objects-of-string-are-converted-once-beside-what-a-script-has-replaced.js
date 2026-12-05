// What a script has put in the place of process.cwd(), normalize() and resolve() is called behind the conversions, and is handed texts.
const { posix, win32 } = require("node:path");
const log = [];
const boxed = text => Object.assign(new String("as made"), { toString: () => (log.push(`<${text}>`), text) });
const fails = Object.assign(new String("as made"), { toString() { throw new RangeError("not converted"); } });
function say(call) {
  log.length = 0;
  try {
    const answer = call();
    console.log(typeof answer, JSON.stringify(answer), log.join());
  } catch (error) {
    console.log(error.name, error.code, error.message, log.join());
  }
}
function ask(path, root) {
  for (const count of [1, 2, 3, 4, 12]) {
    const all = Array.from({ length: count }, (_, index) => boxed(index % 3 === 2 ? ".." : "n" + index));
    say(() => path.join(...all));
    say(() => path.resolve(root, ...all));
    say(() => path.resolve(...all, root).length);
    say(() => path.resolve(...all).endsWith("n0"));
  }
  say(() => path.join(boxed("a")));
  say(() => path.join(boxed("")));
  say(() => path.join(boxed(""), ""));
  say(() => path.join(boxed("."), ""));
  say(() => path.join("a", boxed("b")));
  say(() => path.join(boxed("a"), "..", boxed("\u65e5")));
  say(() => path.join(5, boxed("b"), boxed("c")));
  say(() => path.join(boxed("a"), NaN));
  say(() => path.join(boxed("a"), fails, boxed("c")));
  say(() => path.resolve(boxed(root + "a")));
  say(() => path.resolve(boxed("a"), root + "b"));
  say(() => path.resolve(5, boxed(root + "a"), boxed("b")));
  say(() => path.resolve(boxed("a"), NaN));
  say(() => path.resolve(NaN, boxed("a")));
  say(() => path.resolve(fails, root + "a"));
  say(() => path.resolve(boxed("")) === path.resolve(""));
  say(() => path.resolve(boxed(".")) === path.resolve("."));
  say(() => path.relative(boxed(root + "a"), boxed(root + "b")));
  say(() => path.relative(boxed("a"), boxed("b")));
  say(() => path.relative(boxed("a"), boxed("a")));
  say(() => path.relative(5, boxed("b")));
  say(() => path.relative(boxed("a"), null));
  say(() => path.relative(fails, boxed("b")));
  say(() => typeof path.toNamespacedPath(boxed(root + "a")));
  say(() => typeof path.toNamespacedPath(boxed("")));
  say(() => typeof path.toNamespacedPath(fails));
  say(() => path.basename(boxed("a.b"), boxed(".b")));
  say(() => path.basename(5, boxed(".b")));
  for (const name of ["dirname", "extname", "isAbsolute", "normalize", "parse"]) say(() => path[name](boxed(root + "a.b")));
}
process.cwd = () => (log.push("cwd"), "/first/folder");
for (const [path, root] of [[posix, "/"], [win32, "C:\\"]]) {
  ask(path, root);
  const { normalize, resolve } = path;
  say(() => path.join(Object.assign(new String("as made"), { toString: () => ((path.normalize = text => `[${text}]`), "a") }), "b"));
  path.normalize = text => (log.push(`normalize ${typeof text}`), normalize(text));
  say(() => path.relative(Object.assign(new String("as made"), { toString: () => ((path.resolve = () => root), "a") }), "b"));
  say(() => path.toNamespacedPath(boxed("a")));
  path.resolve = () => "ab";
  say(() => path.toNamespacedPath(boxed("a")));
  path.resolve = (...texts) => (log.push("resolve"), resolve(...texts));
  ask(path, root);
}
