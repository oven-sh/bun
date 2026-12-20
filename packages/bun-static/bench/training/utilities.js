// node:util, node:url and node:querystring.

import query from "node:querystring";
import url from "node:url";
import util from "node:util";
import { fields, file, record, repeat, text } from "./common.js";

await repeat(8000, n => {
  const search = query.stringify(record(n));
  (query.parse(search), url.format(url.parse((n % 2 ? "https://example.com" : "") + "/a/b?" + search, n % 3 > 0)));
  (url.fileURLToPath(url.pathToFileURL(file(n))), util.isDeepStrictEqual(record(n), record(n)));
  (util.inspect(record(n), { depth: n % 4 }), util.format("%s %d %j", text(n), n, record(n), fields(n)));
});
