// RUN(TYPEOF): lower
// TYPEOF-LABEL: function {{*}}name="typeOfModule"
// TYPEOF: = PropGet {{*}}key="module" [isFreeName, isForTypeOf]
// TYPEOF: Return

// RUN(KIND): lower
// KIND-NOT: kind=CommonJsModule

import { sep } from "node:path";

function typeOfModule() {
  return typeof module;
}

if (typeOfModule() === "object") module.exports = sep;
console.log(typeOfModule, sep);
