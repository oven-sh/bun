import { parseToRows, TSCONFIG_OPTS } from "../../bun/json/document.ts";
import { $parsedAs } from "./formats.ts";

export abstract class JSONC {
  static parse<T>(input: T): unknown {
    return $parsedAs("JSONC", input, (bytes, log) => (bytes.length > 0 ? parseToRows(bytes, log, TSCONFIG_OPTS, false) : (log.addError(0, "Unexpected end of input", 0), null)));
  }
}
