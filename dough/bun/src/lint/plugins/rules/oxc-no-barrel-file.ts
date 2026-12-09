"use on demand";
"use among threads";
import { isText } from "../../../../rust/bytes.ts";
import { numberFract, u32OfFloat } from "../../../../rust/formatting.ts";
import { Vec, pinned, vecOf } from "../../../../rust/vec.ts";
import { body } from "../../ast/index.ts";
import { Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import type { Cx } from "../../context.ts";
import { type ModuleId, type Modules, OfModulesModuleId, modules, requestsOf } from "../../modules.ts";
import { objectNumber, optionsObject } from "../../options.ts";
import { moduleFlavor } from "../oxlint/index.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow barrel files containing `export *` statements when the total number of modules exceeds a threshold. */
export class NoBarrelFile implements Value {
  constructor(readonly threshold: u32) {}

  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Oxc, "no-barrel-file", Kind.Suggestion).getNeedsModules();
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new(options: Lasting<Json[]>): NoBarrelFile {
    const it = objectNumber(optionsObject(options, 0), "threshold");
    const threshold = it !== null && numberFract(+it) === 0 && it >= 0 && it <= (0xffffffff as number) ? it : null;
    return new NoBarrelFile(threshold !== null ? u32OfFloat(threshold) : 100);
  }

  start(file: File): true | null {
    if (!file.hasStmts([StmtTag.ExportStar])) return null;
    const modules = modulesOf(file);
    if (modules !== null && !modules.isComplete()) {
      // The other files' imports are read on demand.
      const flavor = moduleFlavor(file);
      modules.followPackages();
      modules.record(file.path, requestsOf(file, flavor).all(), true, flavor);
      return null;
    }
    return true;
  }

  finish(cx: Pinned<Cx<NoBarrelFile>>): void {
    const file = cx.base.file;
    const modules = modulesOf(file);
    // `counts`: the specifier span of each module that imports others, and how many it imports.
    const counts = pinned(new Vec<[Span, u32]>());
    let total: u32 = 0;
    // `export * as a from "m"` comes first.
    const all: Lasting<boolean[]> = [true, false];
    for (const hasAlias of all) {
      for (const statement of body(file).each(Stmt)) {
        const kind = statement.kind();
        if (!(kind.kind === StmtKindTag.ExportStar && kind.spec !== null)) continue;
        const specifier = kind.spec;
        const alias = kind.alias;
        if ((alias !== null) !== hasAlias) continue;
        // Count the module itself.
        total = (total + 1) >>> 0;
        let remoteModule: [Modules, ModuleId] | null;
        if (modules !== null) {
          const f = (it: Modules): [Modules, ModuleId] | null => {
            const resolve = it.resolve(file.path, specifier.bytes(), false);
            if (resolve === null) return null;
            return [it, resolve.module];
          };
          remoteModule = f(modules);
        } else {
          remoteModule = null;
        }
        const count = remoteModule !== null ? countLoadedModules(remoteModule[0], remoteModule[1]) : null;
        if (count !== null) {
          total = (total + count) >>> 0;
          const moduleSpecifierSpan = statement.moduleSpecifierSpan();
          if (moduleSpecifierSpan !== null) counts.push([moduleSpecifierSpan, count]);
        }
      }
    }
    if (total > this.threshold) {
      const gone = pinned(
        cx
          .report(counts.length > 0 ? counts.room[0][0] : Span.default(), NO_BARREL_FILE)
          .data<u32>("total", total)
          .data<u32>("threshold", this.threshold)
          .labelsWith(labels => {
            if (counts.length === 0) labels.first("File defined here.");
            const spans = counts.all();
            for (let i = 0; i < spans.length; i++) {
              const [span, count] = spans[i];
              const text = `${count} module${count > 1 ? "s" : ""}`;
              if (i === 0) labels.first_2(text);
              else labels.push_2(span, text);
            }
          }),
      );
      gone.drop();
    }
  }
}

const NO_BARREL_FILE: Message = Message.new(
  "",
  "Barrel file detected, {{total}} modules are loaded which exceeds the threshold of {{threshold}}.",
);

/** Without the `import` plugin oxlint has no information about other files. */
function modulesOf(file: File): Modules | null {
  "use inline";
  const fileModules = modules(file);
  return fileModules !== null && !isText(file.path, "<text>") && !file.language.withoutModules ? fileModules : null;
}

/**
 * Returns how many modules `module` imports, directly or indirectly, which can include itself. `null` if it imports
 * nothing.
 */
function countLoadedModules(modules: Modules, module: ModuleId): u32 | null {
  if (modules.imports(module).length === 0) return null;
  const traversed = pinned(HashSet.default2<ModuleId, typeof OfModulesModuleId>(OfModulesModuleId));
  const pending = pinned(vecOf<u32>([module]));
  while (pending.length > 0) {
    const module = pending.pop();
    for (const item of modules.imports(module)) {
      if (!traversed.insert(item.module)) continue;
      pending.push(item.module);
    }
  }
  return traversed.all.length >>> 0;
}
