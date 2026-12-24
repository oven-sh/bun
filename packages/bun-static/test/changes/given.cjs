// Other code sees what the program adds to modules and classes, and the plain values that it stores there.
const { Database } = require("bun:sqlite");
const fs = require("node:fs");
const http = require("node:http");
const net = require("node:net");
const querystring = require("node:querystring");
const tty = require("node:tty");
const util = require("node:util");

const { parse } = JSON;
function change(n) {
  fs.added = () => n;
  fs.promises.added = { n };
  querystring.added = n;
  util.inspect.defaultOptions.depth = n;
  http.STATUS_CODES[200] = http.STATUS_CODES[499] = "Fine" + n;
  http.METHODS.push("OWN" + n);
  process.versions.added = `${n}`;
  for (const C of [net.Socket, tty.WriteStream, Database, Response, Bun.Glob, Intl.NumberFormat]) {
    C.added = n;
    C.prototype.added = function () {
      return this.constructor.name + n;
    };
  }
  JSON.parse = text => parse(text) + n;
  globalThis.Promise = class extends Promise {
    static added = n;
  };
}
const TEXTS = [
  "require('fs').added?.()",
  "require('fs/promises').added.n",
  "require('querystring').added",
  "require('util').inspect([[[[1]]]])",
  "[200, 499].map(code => require('http').STATUS_CODES[code])",
  "require('http').METHODS.slice(-2)",
  "[require('net').Socket, require('bun:sqlite').Database, Response, Intl.NumberFormat].map(C => C.added + new C().added?.())",
  "require('tty').WriteStream.prototype.added()",
  "new Bun.Glob('*').added()",
  "JSON.parse('10')",
  "Promise.added",
];
const show = () => console.log(TEXTS.map(text => require(process.argv[2])(text)).join(" "));
(change(1), show());
(change(2), show());
(delete fs.added, delete net.Socket.prototype.added, delete http.STATUS_CODES[499], http.METHODS.pop());
JSON.parse = parse;
show();
