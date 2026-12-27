// What fetch gives for an address that needs no network, as src/runtime/webcore/fetch.rs.

const { codedTypeError } = require("./interfaces");
const { Fields } = require("./headers");
const { newType, partOfBytes } = require("./contents");
const { BLOB, Body } = require("./body");
const { receivedResponse } = require("./bodies");

function responseOfData({ href }) {
  const content = $sys.contentOfDataURL(href);
  if (!content) throw new RangeError("Out of memory");
  const [type, bytes] = content;
  if (!bytes) throw codedTypeError("ERR_INVALID_URL", "failed to fetch the data URL");
  const [fields, lower] = [new Fields(), type.toLowerCase()];
  fields.add("Content-Type", type, false);
  const part = partOfBytes(bytes).typed(newType(lower, lower, true), false);
  return receivedResponse(200, "OK", fields, new Body(BLOB, part), href, false);
}
function responseOfFile({ host, pathname }) {
  if (host || pathname.length >= 1024 || /^\/\/|%(2f|00|[89a-f]|(?![\da-f]{2}))/i.test(pathname)) return;
  const path = decodeURIComponent(pathname);
  require("./uploads").withTypeErrors(() => {
    if (require("./files").binding.statSync(path).isDirectory())
      throw require("./errors").systemError(-21, "read", path);
  });
  const part = require("./bunfile").partOfFile(path);
  if (part.range.store.isEmbedded) part.range.load(part);
  return receivedResponse(
    200,
    "",
    undefined,
    new Body(BLOB, part),
    require("node:url").pathToFileURL(path).href,
    false,
  );
}
/** Undefined if the engine has to answer. */
function localResponse(call) {
  const { url } = call;
  if (url.protocol === "data:") return responseOfData(url);
  const hasOptions =
    call.request || ["body", "headers", "signal", "method"].some(key => call.option(key) !== undefined);
  if (url.protocol === "file:") return hasOptions ? undefined : responseOfFile(url);
  if (url.protocol !== "blob:" && url.protocol !== "s3:" && url.host)
    throw codedTypeError("ERR_INVALID_ARG_VALUE", "protocol must be http:, https: or s3:");
}

module.exports = { localResponse };
