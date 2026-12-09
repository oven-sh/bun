// From Bun's src/js/internal/url by tools/port-node.ts
"use strict";
const { $natives } = require("internal/node-natives");
var [domainToASCII, domainToUnicode, idnaToASCII] = $natives.createNodeURLBinding;
function urlToHttpOptions(url) {
  let options = {
    __proto__: null,
    ...url,
    protocol: url.protocol,
    hostname: typeof url.hostname === "string" && url.hostname.startsWith("[") ? url.hostname.slice(1, -1) : url.hostname,
    hash: url.hash,
    search: url.search,
    pathname: url.pathname,
    path: `${url.pathname || ""}${url.search || ""}`,
    href: url.href
  }, port = url.port;
  if (port !== "")
    options.port = Number(port);
  let username = url.username, password;
  if (username || (password = url.password))
    options.auth = `${decodeURIComponent(username)}:${decodeURIComponent(password ?? url.password)}`;
  return options;
}
function isURL(self) {
  return Boolean(self?.href && self.protocol && self.auth === void 0 && self.path === void 0);
}
function toPathIfFileURL(fileURLOrPath) {
  if (fileURLOrPath instanceof URL)
    return Bun.fileURLToPath(fileURLOrPath);
  return isURL(fileURLOrPath) ? require("url").fileURLToPath(fileURLOrPath) : fileURLOrPath;
}
var in_default = {
  domainToASCII,
  domainToUnicode,
  idnaToASCII,
  isURL,
  toPathIfFileURL,
  urlToHttpOptions
};
module.exports = in_default;
