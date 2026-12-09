import { parseYaml } from "../../bun/yaml/documents.ts";
import { CyclicAliases } from "../../bun/yaml/positions.ts";
import { $parsedAs } from "./formats.ts";

export abstract class YAML {
  static parse<T>(input: T): unknown {
    return $parsedAs("YAML", input, (bytes, log) => parseYaml(bytes, log, CyclicAliases.Allow));
  }
}
