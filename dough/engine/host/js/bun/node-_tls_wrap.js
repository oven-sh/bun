// From Bun's src/js/node/_tls_wrap by tools/port-node.ts
"use strict";
var { TLSSocket, Server, createServer, connect } = require("tls");
process.emitWarning("The _tls_wrap module is deprecated. Use `node:tls` instead.", "DeprecationWarning", "DEP0192");
var in_default = {
  TLSSocket,
  Server,
  createServer,
  connect
};
module.exports = in_default;
