"use on demand";
"use among threads";
import { type Bytes, bytesOf } from "../../../rust/bytes.ts";

export const TEXT: Bytes = bytesOf(
  'declare module "bun" {\n  import * as BunModule from "bun";\n\n  type int32 = number & { readonly "bun.int32"?: true };\n\n  global {\n    export import Bun = BunModule;\n  }\n}\n\ndeclare module "bun:bundle" {\n  interface Registry {}\n\n  function feature(flag: Registry extends { features: infer Features extends string } ? Features : string): boolean;\n}\n',
);
