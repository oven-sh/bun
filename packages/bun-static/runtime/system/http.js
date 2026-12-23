// What node:http needs of native code. The parser follows node_http_parser.rs.

let knownSize;
const maxHeaderSize = () => (knownSize ??= +($optionValue("--max-http-header-size") ?? 16384) || 2 ** 30);
$provide("NodeHTTP.cpp:createNodeHTTPInternalBinding", { drainMicrotasks: $prelude.runJobs });
$provide("node_http_binding.bind.ts:getMaxHTTPHeaderSize", maxHeaderSize);
$provide("node_http_binding.bind.ts:setMaxHTTPHeaderSize", size => {
  $inEngine("node:http").maxHeaderSize = size;
  takeHeaderSize();
});
const takeHeaderSize = () => (knownSize = $inEngine("node:http.maxHeaderSize"));

/** The operations of static_http_parser.rs. The answer to a head is one of the first three. */
const [ADVANCE, UPGRADE, ABORT, FINISH, PAUSE, RESUME] = [0, 2, 3, 4, 5, 6];
const CONSTANTS = $data.parserConstants;
const { kOnMessageBegin, kOnHeaders, kOnHeadersComplete, kOnBody, kOnMessageComplete } = CONSTANTS;
const parseError = (bytesParsed, code, reason) =>
  Object.assign(new Error("Parse Error"), { bytesParsed, code, reason });
const releaser = id => () => $sys.responseParserFree(id);

/** The parsers of a server. Each has when its request began, unless it is between two, and how far that has come. */
class ConnectionsList extends Map {
  all() {
    return [...this.keys()];
  }
  idle() {
    return this.all().filter(parser => !this.get(parser).hasBegun);
  }
  expired(forHead, forAll) {
    [forHead, forAll] = [forHead >>> 0, forAll >>> 0];
    if (forAll && forHead > forAll) [forHead, forAll] = [forAll, forHead];
    return this.all().filter(parser => {
      const progress = this.get(parser);
      const age = performance.now() - progress.since;
      if (!(forAll && age > forAll) && !(forHead && age > forHead && !progress.hasHead)) return false;
      return ((progress.since = NaN), true);
    });
  }
}

class HTTPParser {
  #isOfServer;
  #list;
  #id = 0;
  #token;
  #input;
  /** Whether some fields have been passed on apart from a head. All later ones then go the same way. */
  #hasFlushed = false;
  initialize(type, resource, limit, lenientFlags, list) {
    this.remove();
    this.#hasFlushed = false;
    this.#isOfServer = type === CONSTANTS.REQUEST;
    (this.#list = list)?.set(this, { since: performance.now() });
    this.#id = $sys.responseParser(lenientFlags, Math.min(limit || maxHeaderSize(), 2 ** 28), this.#isOfServer);
    this.#token = $prelude.whenUnused(releaser(this.#id));
  }
  remove() {
    if (this.#id) ($sys.responseParserFree(this.#id), (this.#token.release = undefined));
    this.#id = 0;
    this.#list = void this.#list?.delete(this);
  }
  pause() {
    $sys.responseParserStep(this.#id, PAUSE);
  }
  resume() {
    $sys.responseParserStep(this.#id, RESUME);
  }
  close() {
    this.remove();
  }
  free() {}
  unconsume() {}
  getCurrentBuffer() {
    return Buffer.from(this.#input ?? []);
  }
  execute(given) {
    if (!ArrayBuffer.isView(given)) return;
    if (this.#input) throw new TypeError("HTTPParser.execute is not reentrant");
    const [id, input] = [this.#id, (this.#input = require("./contexts").ownBytes(given))];
    try {
      for (let operation = ADVANCE; id && id === this.#id;) {
        const facts = $sys.responseParserStep(id, operation, input, Math.max(this.maxHeaderPairs / 2, 0));
        const event = facts[0];
        operation = ADVANCE;
        if (event === "done") return facts[1];
        if (event === "error") return parseError(...facts.slice(1));
        if (event === "begin") this.#list?.set(this, { since: performance.now(), hasBegun: true });
        if (event === "head" && this.#list) this.#list.get(this).hasHead = true;
        if (event === "end") this.#list?.set(this, { since: NaN });
        if (event === "begin") this[kOnMessageBegin]?.();
        if (event === "fields" || (event === "end" && facts.length > 1))
          ((this.#hasFlushed = true), this[kOnHeaders](facts.slice(1), ""));
        if (event === "end") this[kOnMessageComplete]();
        if (event === "body" || event === "rest") this[kOnBody]($copyOfRange(input, facts[1], facts[2]));
        if (event === "rest") break;
        if (event !== "head") continue;
        const [, major, minor, status, isUpgrade, keepsAlive, text] = facts;
        const fields = this.#hasFlushed ? void this[kOnHeaders](facts.slice(7), "") : facts.slice(7);
        const line = this.#isOfServer ? [status, text, undefined, undefined] : [undefined, undefined, status, text];
        operation = this[kOnHeadersComplete](major, minor, fields, ...line, !!isUpgrade, !!keepsAlive) >>> 0;
        if (operation > UPGRADE) operation = ABORT;
      }
      return input.length;
    } catch (error) {
      throw ($sys.responseParserStep(id, ABORT), error);
    } finally {
      this.#input = undefined;
    }
  }
  finish() {
    const [event, ...facts] = $sys.responseParserStep(this.#id, FINISH);
    if (event === "end") this[kOnMessageComplete]();
    if (event === "error") return parseError(...facts);
  }
}

module.exports = {
  HTTPParser: Object.assign(HTTPParser, CONSTANTS),
  ConnectionsList,
  takeHeaderSize,
  defaultHeaderSize: () => Math.min(maxHeaderSize(), 2 ** 28),
  ...$data.parserMethods,
};
