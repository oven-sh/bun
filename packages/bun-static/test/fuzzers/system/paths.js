// node:path, and the conversions between paths and URLs. A lone surrogate is left out: static code keeps it as Node.js does, and Bun replaces it.

import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { call, cut, hide, int, isWild, junk, main, one, pick, rarely, some, steps, times } from "./kit.js";

hide(process.cwd(), "<cwd>");
hide(process.cwd().slice(-10), "<last>");
const word = () =>
  rarely(
    pick("/", "/", "/", ".", "..", "a", "b", "ab", ".js", "c.d"),
    "\\",
    "é",
    "あ",
    "😀",
    " ",
    "\0",
    "C:",
    "//",
    "%",
    "%2e",
    "?",
    "#",
    "\n",
    "\t",
    "~",
    "[",
    "^",
    "|",
    "...",
    "*",
  );
const any = () => times(int(8), word).join("");
const p = () => junk(any());
main(async () => {
  for (const _ of steps(20))
    one({
      join: () => call("join", (...a) => path.join(...a), ...times(int(4), p)),
      join2: () => call("join", (a, b) => path.posix.join(a, b), p(), p()),
      resolve: () => call("resolve", (...a) => path.resolve(...a), ...times(int(4), p)),
      normalize: () => call("normalize", a => path.normalize(a), p()),
      relative: () => call("relative", (a, b) => path.relative(a, b), p(), p()),
      dirname: () => call("dirname", a => path.dirname(a), p()),
      basename: () => call("basename", (...a) => path.basename(...a), ...cut(1, any(), pick(word(), any()))),
      suffix: (a = any()) =>
        call("basename", (a, b) => path.basename(a, b), a + rarely("", "/"), [...a].slice(int(a.length)).join("")),
      extname: () => call("extname", a => path.extname(a), p()),
      isAbsolute: () => call("isAbsolute", a => path.isAbsolute(a), p()),
      parse: () => call("parse", a => path.parse(a), p()),
      format: () =>
        call(
          "format",
          a => path.format(a),
          junk(some({ root: word(), dir: any(), base: any(), name: word(), ext: word() })),
        ),
      toURL: () => call("pathToFileURL", a => pathToFileURL(a).href, p()),
      fromURL: () =>
        call(
          "fileURLToPath",
          a => fileURLToPath(a),
          isWild
            ? pick("file:", "file://", "file://localhost/", "file:///", "http://a/") + any()
            : `file:///${any().replaceAll("%", "%25")}`,
        ),
      windows: (key = pick("join", "normalize", "dirname", "basename", "extname", "isAbsolute", "parse")) =>
        call(
          `win32.${key}`,
          (...a) => path.win32[key](...a),
          pick("", "C:", "\\\\", "c:\\", "\\\\?\\") + any(),
          ...cut(0, any()),
        ),
    });
});
