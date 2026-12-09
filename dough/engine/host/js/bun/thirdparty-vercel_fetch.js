// From Bun's src/js/thirdparty/vercel_fetch by tools/port-node.ts
"use strict";
const { $inheritsArrayBuffer } = require("internal/node-natives");
var in_default = (wrapper = Bun.fetch) => {
  async function vercelFetch(url, opts = {}) {
    if (opts.body && typeof opts.body === "object" && (!("buffer" in opts.body) || typeof opts.body.buffer !== "object" || !$inheritsArrayBuffer(opts.body.buffer))) {
      if (opts.body = JSON.stringify(opts.body), !opts.headers)
        opts.headers = /* @__PURE__ */ new Headers;
      opts.headers.set("Content-Type", "application/json");
    }
    try {
      return await wrapper(url, opts);
    } catch (error) {
      throw error.url = url, error.opts = opts, error;
    }
  }
  return vercelFetch.default = vercelFetch, vercelFetch;
};
module.exports = in_default;
