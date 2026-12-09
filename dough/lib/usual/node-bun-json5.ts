import { parseJson5 } from "../../bun/json5/parser.ts";
import { $parsedAs } from "./formats.ts";

export abstract class JSON5 {
  static parse<T>(input: T): unknown {
    return $parsedAs("JSON5", input, (bytes, log) => parseJson5(bytes, log));
  }
}
