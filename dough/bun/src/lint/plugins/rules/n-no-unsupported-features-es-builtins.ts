"use on demand";
"use among threads";
import { Builtins } from "../n/index.ts";
import type { Cx } from "../../context.ts";
import { ES_GLOBALS, NODE_GLOBALS, NODE_IMPORT_META, NODE_MODULES } from "../n/data.ts";
import type { File } from "../../runner.ts";
import type { Json } from "../../../sema/json.ts";
import { Kind, Meta, On, Plugin } from "../../rule.ts";
import { PART_EMPTY } from "../n/table.ts";

/** Disallow unsupported ECMAScript built-ins, or Node.js built-in APIs, on the specified version. */
export class UnsupportedBuiltins<NODE_BUILTINS extends boolean> implements Value {
  constructor(readonly value: Pinned<Builtins>) {}

  static META<NODE_BUILTINS extends Exact<boolean>>(nodeBuiltins: NODE_BUILTINS): Pinned<Meta> {
    "use inline";
    return Meta.withPlugin(
      Plugin.Node,
      nodeBuiltins ? "no-unsupported-features/node-builtins" : "no-unsupported-features/es-builtins",
      Kind.Problem,
    )
      .recommended()
      .reportsOnExit();
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new<NODE_BUILTINS extends Exact<boolean>>(
    options: Lasting<Json[]>,
    nodeBuiltins: NODE_BUILTINS,
  ): UnsupportedBuiltins<NODE_BUILTINS> {
    "use inline";
    return new UnsupportedBuiltins<NODE_BUILTINS>(
      nodeBuiltins
        ? Builtins.new(options, NODE_GLOBALS, NODE_MODULES, NODE_IMPORT_META)
        : Builtins.new(options, ES_GLOBALS, PART_EMPTY, PART_EMPTY),
    );
  }

  start(file: File): true | null {
    return this.value.hasCandidates(file) || null;
  }

  finish(cx: Pinned<Cx<UnsupportedBuiltins<NODE_BUILTINS>>>): void {
    this.value.check(cx);
  }
}
