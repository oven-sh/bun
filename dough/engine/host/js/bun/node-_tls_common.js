// From Bun's src/js/node/_tls_common by tools/port-node.ts
"use strict";
var { SecureContext, createSecureContext } = require("tls");
process.emitWarning("The _tls_common module is deprecated. Use `node:tls` instead.", "DeprecationWarning", "DEP0192");
function translatePeerCertificate(c) {
  if (!c)
    return null;
  if (c.issuerCertificate != null && c.issuerCertificate !== c)
    c.issuerCertificate = translatePeerCertificate(c.issuerCertificate);
  if (c.infoAccess != null) {
    let info = c.infoAccess, parsed = c.infoAccess = Object.create(null);
    info.replace(/([^\n:]*):([^\n]*)(?:\n|$)/g, (all, key, val) => {
      if (val.charCodeAt(0) === 34)
        val = JSON.parse(val);
      if (key in parsed)
        parsed[key].push(val);
      else
        parsed[key] = [val];
    });
  }
  return c;
}
var in_default = {
  SecureContext,
  createSecureContext,
  translatePeerCertificate
};
module.exports = in_default;

// From src/js/node/_tls_common.ts:
// Hardcoded module "node:_tls_common"
// Deprecated shim mirroring node's lib/_tls_common.js: re-exports the real
// implementations and warns on load.
// https://github.com/nodejs/node/blob/v26.3.0/lib/_tls_common.js
