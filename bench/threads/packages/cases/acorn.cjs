const { finish, together } = require("../lib.mjs");
const golden = require("../golden/acorn.json");
const acorn = require("acorn");

// acorn looks ahead after `let`, `async` and directives with one /g regular expression.
function work(id) {
  together();
  return Array.from({ length: 100 }, (_, i) => {
    const pad = " ".repeat(id + 1);
    const source = Array.from({ length: 20 }, (_, n) => `async${pad}function f${n}() {${pad}"use strict"; let${pad}x = ${i}; await x; }`).join("\n");
    return JSON.stringify(acorn.parse(source, { ecmaVersion: 2022 }));
  });
}

finish(id => new Thread(work, id), golden);
