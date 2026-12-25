// A package names the ES module that require() can load under the condition "module-sync".
const only = require("only");
const first = require("first");
const made = require("callable");
const behind = require("behind");

import("first").then(imported => {
  console.log(only.name, first.name, imported.name, behind.name);
  console.log(typeof made, made(), imported.default === first.default);
});
