"use on demand";
"use among threads";
import { pinned } from "../../../../rust/vec.ts";
import type { Cx } from "../../context.ts";
import { fixerReplace } from "../../fix.ts";
import { requestedModules } from "../../oxlint/module-record.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { bitOfName } from "../../../model/lint/source.ts";
import type { Json } from "../../../sema/json.ts";

const NODE_TEST_BIT: u32 = bitOfName("node:test");

/** Disallow importing from `node:test`, preferring `vitest` instead. */
export class NoImportNodeTest implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Vitest, "no-import-node-test", Kind.Suggestion).getHasSuggestions();
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new(given: Lasting<Json[]>): NoImportNodeTest {
    return new NoImportNodeTest();
  }

  start(file: File): true | null {
    return mentionsBit(file, NODE_TEST_BIT) || null;
  }

  finish(cx: Pinned<Cx<NoImportNodeTest>>): void {
    const modules = pinned(requestedModules(cx.base.file));
    const result = modules.all().find(item => item[0].is("node:test")) ?? null;
    if (result !== null) {
      const nodeTestModule = result[1];
      if (nodeTestModule.length > 0) {
        const requestedModule = nodeTestModule.room[0];
        const span = requestedModule.span;
        cx.report(span, NO_IMPORT_NODE_TEST)
          .suggest(IMPORT_FROM_VITEST, fixer => pinned(fixerReplace(fixer, span, '"vitest"')))
          .drop();
      }
    }
  }
}

const NO_IMPORT_NODE_TEST: Message = Message.new("", "Do not import from `node:test`");
const IMPORT_FROM_VITEST: Message = Message.new("", "Import from `vitest` instead.");
