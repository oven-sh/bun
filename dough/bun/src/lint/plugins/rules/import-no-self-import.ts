"use on demand";
"use among threads";
import { isSame, isText } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import { settings } from "../../ast/index.ts";
import type { Cx } from "../../context.ts";
import { modules } from "../../modules.ts";
import { getLoadedModule, inHashOrder, isWaitingForModules, requestedModules } from "../../oxlint/module-record.ts";
import { portable } from "../../paths.ts";
import { Resolvers, resolvedFile } from "../import-resolve.ts";
import { Systems, Visitor } from "../module-visitor.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import type { Json } from "../../../sema/json.ts";

/** Forbid a module from importing itself. */
export class NoSelfImport implements Value {
  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.Import, "no-self-import", Kind.Problem).recommended().getNeedsModules();
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new(given: Lasting<Json[]>): NoSelfImport {
    return new NoSelfImport();
  }

  start(file: File): true | null {
    const isOxlint = file.language.isOxlint;
    // oxlint only knows about modules it has already read.
    if (isOxlint && isWaitingForModules(file)) return null;
    const isOnTheDisk = modules(file) !== null && !isText(file.path, "<text>");
    return (isOnTheDisk && visitor(isOxlint).mayVisit(file)) || null;
  }

  finish(cx: Pinned<Cx<NoSelfImport>>): void {
    const file = cx.base.file;
    const isOxlint = file.language.isOxlint;
    if (isOxlint) {
      // oxlint only has the top-level declarations, uses its own resolver, and reports the specifier.
      const fileModules = modules(file);
      const me = fileModules !== null ? fileModules.find(file.path) : null;
      if (me === null) return;
      const all = inHashOrder(pinned(requestedModules(file))).all();
      for (const [request, requestedModules2] of all) {
        const loadedModule = getLoadedModule(file, request.bytes());
        if (loadedModule !== null && loadedModule.module === me) {
          for (const requestedModule of requestedModules2.all()) cx.report(requestedModule.span, OXLINT).drop();
        }
      }
      return;
    }
    const visited = pinned(visitor(isOxlint).visit(file));
    const resolvers = Resolvers.of(settings(file));
    if (resolvers === null) return;
    const filePath = pinned(portable(file.path, file.path));
    for (const it of visited.all()) {
      const file2 = resolvedFile(resolvers.resolve(file, it.specifier, it.isRequire));
      if (file2 !== null && isSame(file2, filePath.bytes())) cx.report(it.importer, IMPORTS_ITSELF).drop();
    }
  }
}

const IMPORTS_ITSELF: Message = Message.new("", "Module imports itself.");
const OXLINT: Message = Message.new("", "A module importing itself is not allowed");

/** oxlint doesn't check `require`. */
function visitor(isOxlint: boolean): Visitor {
  "use inline";
  return Visitor.of(pinned(new Systems(true, !isOxlint, false)));
}
