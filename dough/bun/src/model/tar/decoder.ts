"use on demand";
import { Buf } from "../../../rust/buf.ts";
import { Layer } from "../../tar/decoder.ts";
import type { ThrownTarErrorError } from "../../tar/error.ts";
import { Decoder } from "../../tar/gzip.ts";
import type { Dialect } from "../../tar/reader.ts";

export function LayerNew(dialect: Dialect): Pinned<Layer> | ThrownTarErrorError {
  return new Layer(Decoder.new(dialect), /* out */ new Buf(), /* pos */ 0, /* done */ false);
}
