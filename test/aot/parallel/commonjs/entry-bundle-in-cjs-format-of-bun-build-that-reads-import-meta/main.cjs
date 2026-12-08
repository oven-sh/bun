// @bun @bun-cjs
// The entry point is a bundle in the commonjs format of bun build, and its function has the parameter for import.meta.
(function(exports, require, module, __filename, __dirname, $Bun_import_meta) {"use strict";
const { basename } = require("node:path");
const { pathToFileURL } = require("node:url");
function read() {
  return $Bun_import_meta.file;
}
console.log(typeof $Bun_import_meta, read() === basename(__filename), $Bun_import_meta.path === __filename);
console.log($Bun_import_meta.url === pathToFileURL(__filename).href, typeof $Bun_import_meta.resolve);
console.log(arguments.length, arguments[5] === $Bun_import_meta, arguments[4] === __dirname);
console.log(typeof this, (function () { return this; })() === undefined, String(read).includes("$Bun_import_meta.file"), "$Bun_import_meta");
try {
  $Bun_import_meta.nothing();
} catch (error) {
  console.log(error.message);
}
exports.a = 1;
})
