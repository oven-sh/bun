// From Bun's src/js/internal/streams/passthrough by tools/port-node.ts
"use strict";
const { $toClass } = require("internal/node-natives");
var Transform = require("internal/bun/streams/transform");
function PassThrough(options) {
  if (!(this instanceof PassThrough))
    return new PassThrough(options);
  Transform.call(this, options);
}
$toClass(PassThrough, "PassThrough", Transform);
PassThrough.prototype._transform = function(chunk, encoding, cb) {
  cb(null, chunk);
};
var in_default = PassThrough;
module.exports = in_default;
