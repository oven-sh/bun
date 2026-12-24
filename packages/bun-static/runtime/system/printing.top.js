$prelude.hooks.print = $printToConsole;
/** The prototypes of the library's classes that take the place of native ones. */
var $interfaces;
function $noteInterface(prototype) {
  ($interfaces ??= new Set()).add(prototype);
}
/** The prototypes of those for whose objects Bun prints the result of "toJSON". */
var $printedAsJSON;
function $printsAsJSON(prototype) {
  ($printedAsJSON ??= new Set()).add(prototype);
}
/** Whether the function is in a file of this directory, and so takes the place of native code. */
function $isOfLibrary(f) {
  return $prelude.isWrittenBefore(f, $endOfOwnFiles);
}
/** Returns what Bun prints for an error of its resolver. loading.js sets it. */
var $loggedTextOf;
function $printToConsole(name, fd, values) {
  require("./messages").print(name, fd, values);
}

/** Set by node-sqlite.js, whose objects have native getters themselves. */
var $isOfSQLite;
