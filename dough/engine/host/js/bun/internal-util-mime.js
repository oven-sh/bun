// From Bun's src/js/internal/util/mime by tools/port-node.ts
"use strict";
const { $natives } = require("internal/node-natives");
var { MIMEParams, MIMEType } = $natives.createJSMIMEBinding, in_default = {
  MIMEParams,
  MIMEType
};
module.exports = in_default;
