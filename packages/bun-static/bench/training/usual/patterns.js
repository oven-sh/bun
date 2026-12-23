// Patterns that are put together at run time, as from globs, routes and grammars.

import { pick, repeat, text } from "../common.js";

const escape = text => text.replace(/[.*+?^$()[\]{}|\\]/g, "\\$&");
const ofGlob = glob => "^(?!\\.)" + escape(glob).replaceAll("\\*\\*/", "(?:.*/)?").replaceAll("\\*", "[^/]*?") + "$";
const ofRoute = route => "^" + route.replace(/:(\w+)/g, (_, name) => "(?<" + name + ">[^/#?]+)") + "/?$";
const ofWords = words => "\\b(?:" + words.map(escape).join("|") + ")\\b";
const sources = n => [
  ofGlob("src/**/*." + n),
  ofRoute("/users/:id/posts/" + n),
  ofWords(["if", "else", "for", "while", "return", "class", "let", "new", text(n)]),
  "([\"'])(?:\\\\.|(?!\\1)[^\\\\\\r\\n])*\\1|" + n,
  "(?<![\\w.])[-+]?(?:0x[\\da-f]+|\\d{1," + (n + 1) + "}(?:\\.\\d*)?)",
  "[a-z0-9._%+-]+@[a-z\\u00e0-\\u00ff]+\\.example" + n,
  "^\\s*(#{1,6})\\s+(.*?)\\s*" + n + "$",
  "\\s+" + escape(text(n)),
  escape(text(n)),
];

await repeat(40, n => {
  const lines = ["src/a/b." + n, "/users/7/posts/" + n, "# let x = 'a' + 0x1f " + text(n), "me@an.example" + n];
  for (const source of sources(n)) {
    const pattern = new RegExp(source, pick(["", "g", "i", "gm", "y"], n));
    for (const line of [...lines, lines.join("\n").repeat(9)])
      (pattern.test(line), pattern.exec(line)?.groups?.id, line.replace(pattern, "<$&>"), line.split(pattern));
  }
  text(n).match(new RegExp("\\p{L}+" + n, "u"));
});
