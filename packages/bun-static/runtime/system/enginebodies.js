// Copies of the headers and the bodies that the engine has, with what their members do not tell.

const { nothing, copyOf, anyBytesIn, newInEngine, callInEngine, readInEngine } = require("./interfaces");
const { Fields } = require("./headers");

/** Of "Head" in static_tier.rs. */
const WITH_BODY = 1;

/** See src/runtime/webcore/static_tier.rs. Undefined for what only inherits from Response. */
function described(response) {
  const description = $prelude.engine("describeResponse", response);
  if (!description) return;
  const [lines, facts, head, ...content] = description;
  const fields = new Fields({ headerLines: () => lines.split("\n").slice(0, -1), headerValue: undefined });
  return ((fields.facts = facts), [fields, content, head]);
}
function fieldsOfEngine(headers) {
  // With a body that has not been decoded, all fields stay.
  const [fields] = described(newInEngine("Response", " ", { __proto__: null, headers }));
  return (fields.arrange(Object.keys(callInEngine("Headers", "toJSON", headers, []))), fields);
}

function partOfEngine([
  blob,
  type,
  typeWasSet,
  facts,
  isEmbedded,
  isAscii,
  target,
  from,
  size,
  endsLikeStream,
  askedSize,
]) {
  const { newType, partOfBytes } = require("./contents");
  const part =
    target === undefined
      ? partOfBytes(copyOf(anyBytesIn($inEngine("Bun.peek")(callInEngine("Blob", "bytes", blob, [])))))
      : require("./bunfile").partOfFile(target);
  if (from !== undefined)
    Object.assign(part.range, { from, size, isSlice: true, endsLikeStream: !!endsLikeStream, askedSize });
  if (isEmbedded) part.embeddedSize = part.bytes.length;
  [part.facts, part.isAscii, part.name] = [facts, !!isAscii, readInEngine("Blob", "name", blob)];
  return part.typed(newType(type), !!typeWasSet);
}
/** Undefined for one of S3. */
function partOfBlob(blob) {
  const [, content] = described(newInEngine("Response", blob));
  return content[0] ? partOfEngine(content) : undefined;
}
function answerOfEngine(response) {
  const { BLOB, EMPTY, USED, NO_BODY, Body } = require("./body");
  const read = key => readInEngine("Response", key, response);
  const [fields, content, earlyHead] = described(response) ?? [];
  if (!fields) return;
  let body;
  if (content.length) {
    body = content[0] ? new Body(BLOB, partOfEngine(content)) : new Body(EMPTY);
    body.take = () => (callInEngine("Response", "blob", response, []).catch(() => {}), Body.prototype.take.call(body));
  } else if (read("bodyUsed")) body = new Body(USED);
  else {
    const stream = read("body");
    body = stream ? Body.ofSource($readableStateOf?.(stream), stream) : NO_BODY;
  }
  const head = body.isForeign ? Math.max(earlyHead, described(response)[2]) : undefined;
  // Bun lets a rewriter finish that has all its input.
  if (earlyHead === WITH_BODY) body.discard = nothing;
  return {
    head,
    status: read("status"),
    statusText: read("statusText"),
    fields: fields.count ? fields : undefined,
    body,
  };
}

module.exports = { fieldsOfEngine, partOfBlob, answerOfEngine };
