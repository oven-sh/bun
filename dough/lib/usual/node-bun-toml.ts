import { parseToml } from "../../bun/toml/parser.ts";
import { $parsedAs } from "./formats.ts";

export abstract class TOML {
  static parse<T>(input: T): unknown {
    return $parsedAs("TOML", input, (bytes, log) => parseToml(bytes, log));
  }
}
