"use on demand";
import { zeros } from "../../../rust/buf.ts";
import type { Bytes } from "../../../rust/bytes.ts";
import { StandaloneModuleGraph } from "../../standalone-graph/compiled-program.ts";

/** tools/finish.ts writes it. */
export function note(): Bytes {
  const ref = StandaloneModuleGraph.getRef();
  const program = ref !== null ? ref.compiledProgram : null;
  const bytes = program !== null ? (program.image.length - 32 >= 32 ? program.image.subarray(32, 64) : null) : null;
  return bytes ?? zeros(32);
}
