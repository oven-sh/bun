// What Bun's own "node-fetch" needs of native code.

require("./fetch");

function classes() {
  const [{ Request, Response }, { Blob, File }] = [require("./bodies"), require("./blobs")];
  return [Response, Request, Blob, require("./headers").Headers, require("./forms").FormData, File];
}
$provideLazily("NodeFetch.cpp:createNodeFetchInternalBinding", classes);
module.exports = { classes };
