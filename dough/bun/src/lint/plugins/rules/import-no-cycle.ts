"use on demand";
"use among threads";
import { Buf, stripPrefix, stripPrefixBytes } from "../../../../rust/buf.ts";
import { type Bytes, isSame, isText } from "../../../../rust/bytes.ts";
import { Ref, USIZE_MAX, orNull } from "../../../../rust/core.ts";
import { asUtf8 } from "../../../../rust/highway.ts";
import { allFrom } from "../../../../rust/lists.ts";
import { Vec, pinned, reversePart, vecOf } from "../../../../rust/vec.ts";
import { ch, letters, subarray } from "dough";
import { contains } from "../../../bun-core/string/immutable.ts";
import { sortSliceUnstable_U8sAndModulesModuleIdAndBool } from "../../../collections/index-sort.ts";
import { OfBytes4 } from "../../../common/manuals.ts";
import { ImportSpec } from "../../ast/decl.ts";
import { settings as astSettings } from "../../ast/index.ts";
import { nodeSpan } from "../../ast/node.ts";
import { Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import {
  type Declaration,
  Flavor,
  type ModuleId,
  type Modules,
  OfModulesModuleId,
  Request,
  RequestKind,
  ResolveBy,
  modules as modulesModules,
  requestsOf,
  setLines,
} from "../../modules.ts";
import { objectBoolOr, objectStrings, objectUsize, optionsObject } from "../../options.ts";
import { mayBeModule } from "../import-export-record.ts";
import { Resolvers, resolvedFile } from "../import-resolve.ts";
import { Settings } from "../import-settings.ts";
import { ImportTypes } from "../import-type.ts";
import { Systems, visit } from "../module-visitor.ts";
import { moduleFlavor } from "../oxlint/index.ts";
import { Regex } from "../../regex/index.ts";
import { ThrownValidatorSyntaxError } from "../../regex/validator.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import type { Span } from "../../span.ts";
import { VecDeque } from "../../../model/alloc/collections/vec-deque.ts";
import "../../../model/rustc-hash.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import { ExprTag } from "../../../sema/hir.ts";
import { type Json, jsonClone } from "../../../sema/json.ts";

/** Forbid a module from importing a module with a dependency path back to itself. */
export class NoCycle implements Value {
  constructor(
    readonly maxDepth: usize,
    readonly ignoreExternal: boolean,
    readonly allowUnsafeDynamicCyclicDependency: boolean,
    readonly disableScc: boolean,
    /** oxlint's option, which can be turned off there. eslint-plugin-import always ignores type imports. */
    readonly ignoreTypes: boolean,
    readonly commonjs: boolean,
    readonly amd: boolean,
    readonly esmodule: boolean,
    readonly ignore: Inline<Pinned<Vec<Pinned<Regex>>>>,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.Import, "no-cycle", Kind.Suggestion).getNeedsModules();
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new(options: Lasting<Json[]>): NoCycle {
    const options2 = optionsObject(options, 0);
    const maxDepth = objectUsize(options2, "maxDepth") ?? USIZE_MAX;
    const ignoreExternal = objectBoolOr(options2, "ignoreExternal", false);
    const allowUnsafeDynamicCyclicDependency = objectBoolOr(options2, "allowUnsafeDynamicCyclicDependency", false);
    const disableScc = objectBoolOr(options2, "disableScc", false);
    const ignoreTypes = objectBoolOr(options2, "ignoreTypes", true);
    const commonjs = objectBoolOr(options2, "commonjs", false);
    const amd = objectBoolOr(options2, "amd", false);
    const esmodule = objectBoolOr(options2, "esmodule", true);
    const all: Lasting<string[]> = objectStrings(options2, "ignore").all();
    const vec = pinned(new Vec<Pinned<Regex>>());
    for (const item of all) {
      const result: Pinned<Regex> | null = orNull(() => Regex.new(item, ""), ThrownValidatorSyntaxError);
      if (result === null) continue;
      vec.push(result);
    }
    return new NoCycle(
      maxDepth,
      ignoreExternal,
      allowUnsafeDynamicCyclicDependency,
      disableScc,
      ignoreTypes,
      commonjs,
      amd,
      esmodule,
      /* ignore */ vec.moved(),
    );
  }

  start(this: Pinned<NoCycle>, file: File): true | null {
    const fileModules = modulesModules(file);
    if (!(fileModules !== null && !isText(file.path, "<text>"))) return null;
    const flavor = moduleFlavor(file);
    if (fileModules.isComplete()) return true;
    const requests = pinned(requestsOf(file, flavor));
    if (flavor === Flavor.Oxlint) {
      if (!this.ignoreTypes) {
        const all = requests.all();
        for (let i = 0; i < all.length; i++) all[i] = all[i].withIsOnlyImportingTypes(false);
      }
      fileModules.record(file.path, requests.all(), false, flavor);
      return null;
    }
    // How a specifier resolves depends on the settings, in every file the graph reaches.
    if (Resolvers.of(astSettings(file)) === null) return null;
    fileModules.resolveBy(() => {
      const settings = jsonClone(astSettings(file));
      return new ResolveBy(
        (modules, from, specifier, isRequire) => {
          const resolvers = Resolvers.of(settings);
          if (resolvers === null) return null;
          const file2 = resolvedFile(resolvers.resolveFrom(modules, from, specifier, isRequire));
          return file2 !== null ? Buf.of(file2) : null;
        },
        (path, text) => {
          return hasExportMap(pinned(Settings.new(settings)), path, text);
        },
      );
    });
    const exportMap = hasExportMap(pinned(Settings.new(astSettings(file))), file.path, file.hir.text);
    if (!exportMap) requests.length = 0;
    // A cycle can go through a package.
    fileModules.followPackages();
    const checks = this.commonjs || this.amd || !exportMap ? pinned(this.checks(file)) : pinned(new Vec<Check>());
    const known = requests.length;
    for (const check of checks.all()) {
      if (!check.isRequire) continue;
      requests.push(
        new Request(
          check.specifier,
          /* span */ check.importer,
          /* line */ check.importer.start,
          RequestKind.Other,
          /* isOnlyImportingTypes */ false,
          /* mayReexportItself */ false,
        ),
      );
    }
    setLines(file.hir.text, subarray(requests.room, known, requests.length));
    // Cases the strongly connected components can't answer, because they're built from value imports only.
    const importsNoValue = known > 0 && allFrom(0, known, i => requests.room[i].isOnlyImportingTypes);
    const isAlwaysChecked =
      requests.length > known || this.disableScc || !this.ignoreTypes || importsNoValue || (!exportMap && checks.length !== 0);
    fileModules.record(file.path, requests.all(), isAlwaysChecked, flavor);
    return null;
  }

  finish(this: Pinned<NoCycle>, cx: Pinned<Cx<Pinned<NoCycle>>>): void {
    "use inline";
    if (moduleFlavor(cx.base.file) === Flavor.Oxlint) {
      this.checkAsOxlint(cx);
      return;
    }
    this.check(cx);
  }

  /** oxlint's rule: one report per specifier that leads back to the file, at its first occurrence. */
  checkAsOxlint(this: Pinned<NoCycle>, cx: Pinned<Cx<Pinned<NoCycle>>>): void {
    const file = cx.base.file;
    const modules = modulesModules(file);
    if (modules === null) return;
    const me = modules.find(file.path);
    if (me === null) return;
    // Modules are keyed by real path, so nothing leads back to a symlink's path.
    if (!modules.isPathOf(me, file.path)) return;
    const requests = pinned(requestsOf(file, Flavor.Oxlint));
    const seen = pinned(HashSet.default2<Bytes, typeof OfBytes4>(OfBytes4));
    for (const request of requests.all()) {
      if (!seen.insert(request.specifier) || (this.ignoreTypes && request.isOnlyImportingTypes)) continue;
      const resolve = modules.resolve(file.path, request.specifier, false);
      if (resolve === null) continue;
      const imported = resolve.module;
      const isCyclic =
        !isInNodeModules(modules.path(imported)) &&
        (imported === me
          ? !request.mayReexportItself
          : this.maxDepth === USIZE_MAX
            ? modules.component(imported) === modules.component(me)
            : oxlintFindPathWithin(modules, imported, me, Math.max(this.maxDepth - 1, 0)) !== null);
      if (isCyclic) {
        const report = pinned(cx.report(request.span, DETECTED_BY_OXLINT));
        let reportLives = true;
        try {
          if (imported === me) {
            const stmtsOf = file.stmtsOf(StmtTag.Import);
            reportLives = false;
            const firstLabel = pinned(report.firstLabel_2("this module references itself"));
            const x = stmtsOf.some(x2 => {
              return Stmt.fromRaw(file, x2).span().contains(request.span);
            });
            firstLabel
              .helpString(
                x ? "Remove the self-referencing import." : "Remove the self-referencing export and consider using a named export instead.",
              )
              .drop();
            continue;
          }
          let note: string = "";
          reportLives = false;
          const report2 = pinned(
            report.helpWith(() => {
              const rest = oxlintFindPathWithin(modules, imported, me, Math.max(this.maxDepth - 1, 0));
              const cyclePath = pinned(new Vec<[Bytes, u32]>());
              cyclePath.add(vecOf<[Bytes, u32]>([[request.specifier, imported]]).all());
              cyclePath.add((rest ?? pinned(new Vec<[Bytes, u32]>())).all());
              note = oxlintFormatCycle(modules, cyclePath.all());
              return OXLINT_HELP;
            }),
          );
          report2.note_3(note).drop();
        } finally {
          if (reportLives) report.drop();
        }
      }
    }
  }

  /** Returns what `moduleVisitor` visits, in source order, minus what the rule skips. */
  checks(this: Pinned<NoCycle>, file: File): Vec<Check> {
    const systems = pinned(new Systems(this.esmodule, this.commonjs, this.amd));
    const all = visit(file, systems).all();
    const vec = pinned(new Vec<Check>());
    for (const item of all) {
      const importer = item.importer;
      if (importer.kind === NodeKind.Stmt) {
        const stmt = importer.value;
        // False for an `import` without specifiers too, because upstream checks whether every specifier is a type.
        const kind = stmt.kind();
        if (kind.kind === StmtKindTag.Import && this.ignoreTypes) {
          const import_ = kind.value;
          if (!(
            !import_.isTypeOnly() &&
            (import_.default() !== null ||
              import_.namespace() !== null ||
              import_.named().some(ImportSpec, importSpec => !importSpec.isTypeOnly()))
          ))
            continue;
        }
      }
      if (!!this.ignore.all().some(x => x.test(item.specifier))) continue;
      const span2 = nodeSpan(item.importer);
      const { isRequire: x, importer: x2 } = item;
      const isDynamic = x2.kind === NodeKind.Expr && x2.value.tag() === ExprTag.ImportCall;
      vec.push(new Check(item.specifier, /* importer */ span2, /* isRequire */ x, isDynamic));
    }
    return vec.moved();
  }

  check(this: Pinned<NoCycle>, cx: Pinned<Cx<Pinned<NoCycle>>>): void {
    const file = cx.base.file;
    const modules = modulesModules(file);
    if (modules === null) return;
    const me = modules.find(file.path);
    if (me === null) return;
    const types = ImportTypes.of(file);
    if (types === null) return;
    const search = new Search(/* rule */ this, modules, Settings.new(astSettings(file)), types, file, me);
    // `scc` covers the modules that value imports lead to from here. Without any it's empty, and all modules
    // compare equal in it.
    const hasComponents =
      hasExportMap(search.settings, file.path, file.hir.text) &&
      requestsOf(file, Flavor.EslintPluginImport)
        .all()
        .some(x => !x.isOnlyImportingTypes && modules.resolve(file.path, x.specifier, false) !== null);
    const usesComponents = !this.disableScc && this.ignoreTypes && hasComponents;
    const traversed = pinned(HashSet.default2<ModuleId, typeof OfModulesModuleId>(OfModulesModuleId));
    for (const check_ of this.checks(file).all()) {
      if (search.ignores(check_.specifier, check_.isRequire) || (this.allowUnsafeDynamicCyclicDependency && check_.isDynamic)) continue;
      const imported = modules.resolve(file.path, check_.specifier, check_.isRequire);
      if (imported === null) continue;
      const imported2 = imported.module;
      if (imported2 === me || search.settings.isIgnored(modules.path(imported2)) || !search.isInMyComponent(imported2, usesComponents))
        continue;
      const route = search.findCycle(imported2, usesComponents, traversed);
      if (route === null) continue;
      if (route.length === 0) {
        cx.report(check_.importer, DETECTED).drop();
        continue;
      }
      const text = pinned(new Buf());
      const declarations = route.all();
      for (let i = 0; i < declarations.length; i++) {
        const declaration = declarations[i];
        if (i > 0) text.addShort(0x3e3dn, 2);
        text.add(declaration.specifier);
        text.push(ch(":"));
        text.addText(String(declaration.line));
      }
      cx.report(check_.importer, VIA).data("route", text).drop();
    }
  }
}

const DETECTED: Message = Message.new("", "Dependency cycle detected.");

const VIA: Message = Message.new("", "Dependency cycle via {{route}}");

const DETECTED_BY_OXLINT: Message = Message.new("", "Dependency cycle detected");

const OXLINT_HELP: string =
  "Refactor to remove the cycle. Consider extracting shared code into a separate module that both files can import.";

/** The arguments that `moduleVisitor` passes to its visitor. */
class Check implements Value {
  constructor(
    readonly specifier: Bytes,
    /** The span to report. */
    readonly importer: Span,
    readonly isRequire: boolean,
    /** `import()`. The only other call that's an importer is `require()`. For AMD the importer is the string. */
    readonly isDynamic: boolean,
  ) {}
}

/** True if `ExportMapBuilder.for` returns a map for the file at `path` with this text. */
function hasExportMap(settings: Pinned<Settings>, path: Bytes, text: Bytes): boolean {
  "use inline";
  return !settings.isIgnored(path) && mayBeModule(text);
}

/** State shared by all of a file's imports. */
class Search implements Value {
  constructor(
    readonly rule: Pinned<NoCycle>,
    readonly modules: Modules,
    readonly settings: Pinned<Settings>,
    readonly types: Pinned<ImportTypes>,
    readonly file: File,
    readonly me: ModuleId,
  ) {}

  /** `ignoreModule`. Like upstream, it resolves the name from the linted file even if another file imports it. */
  ignores(name: Bytes, isRequire: boolean): boolean {
    return this.rule.ignoreExternal && this.types.isExternalModule(name, this.types.resolvers.resolve(this.file, name, isRequire));
  }

  isInMyComponent(module: ModuleId, usesComponents: boolean): boolean {
    "use inline";
    return !usesComponents || this.modules.component(module) === this.modules.component(this.me);
  }

  /**
   * Breadth-first search for a path from `imported` back to the file. Returns the declarations along it, or `null`
   * if there's no path. `traversed`: the modules already visited, for this import or an earlier one in the file.
   */
  findCycle(
    imported: ModuleId,
    usesComponents: boolean,
    traversed: Pinned<HashSet<ModuleId, typeof OfModulesModuleId>>,
  ): Pinned<Vec<Declaration>> | null {
    // (module, index in `routes` of the declaration that led to it, depth)
    const untraversed = pinned(new VecDeque<[ModuleId, usize | null, usize]>(vecOf([[imported, null, 0]]), 0));
    // (declaration, index of the declaration that led to the module it's in)
    const routes = pinned(new Vec<[Declaration, usize | null]>());
    for (let item = untraversed.popFront(); item !== null; item = untraversed.popFront()) {
      const [module, route, depth] = item;
      if (this.settings.isIgnored(this.modules.path(module)) || !traversed.insert(module)) continue;
      for (const item of this.modules.imports(module)) {
        if (!this.isInMyComponent(item.module, usesComponents)) continue;
        if (traversed.has(item.module)) continue;
        const declarations = item.declarations.all();
        const vec = pinned(new Vec<Declaration>());
        for (const declaration of declarations) {
          if (!(!this.ignores(declaration.specifier, false) && !(this.rule.ignoreTypes && declaration.isOnlyImportingTypes))) continue;
          vec.push(declaration);
        }
        const toTraverse = vec.all();
        if (this.rule.allowUnsafeDynamicCyclicDependency) {
          const ref: Gc<Ref<Lasting<Declaration[]>>> = new Ref<Lasting<Declaration[]>>(toTraverse);
          let found: boolean = false;
          for (;;) {
            const left = ref.value;
            if (left.length === 0) break;
            ref.value = subarray(left, 1);
            if (left[0].isDynamic) {
              found = true;
              break;
            }
          }
          if (found) break;
        }
        if (item.module === this.me && toTraverse.length > 0) {
          const found = pinned(new Vec<Declaration>());
          let at: usize | null = route;
          for (;;) {
            const declaration2: [Declaration, usize | null] | null = at !== null ? (at < routes.length ? routes.room[at] : null) : null;
            if (declaration2 === null) break;
            const [declaration, before] = declaration2;
            found.push(declaration);
            at = before;
          }
          reversePart(found.room, 0, found.length);
          return found;
        }
        if (depth + 1 < this.rule.maxDepth) {
          for (const declaration of toTraverse) {
            routes.push([declaration, route]);
            untraversed.all.push([item.module, routes.length - 1, depth + 1]);
          }
        }
      }
    }
    return null;
  }
}

function isInNodeModules(path: Bytes): boolean {
  return contains(path, letters("/node_modules/"));
}

/**
 * oxlint's `ModuleGraphVisitor` with a `max_depth`. Returns the path from `start` to `needle` if it finds one, as
 * (specifier, module it resolves to) pairs. It searches depth first in specifier order, visits each module once, and
 * gives up entirely the first time it gets too deep.
 */
function oxlintFindPathWithin(modules: Modules, start: ModuleId, needle: ModuleId, maxDepth: usize): Pinned<Vec<[Bytes, ModuleId]>> | null {
  const traversed = pinned(HashSet.default2<ModuleId, typeof OfModulesModuleId>(OfModulesModuleId));
  const entries = pinned(new Vec<[Bytes, u32, boolean]>());
  for (const item of modules.imports(start)) {
    const isFollowed = !isInNodeModules(modules.path(item.module));
    for (const declaration of item.declarations.all()) {
      entries.push([declaration.specifier, item.module, isFollowed && !declaration.isOnlyImportingTypes]);
    }
  }
  sortSliceUnstable_U8sAndModulesModuleIdAndBool(entries.all());
  entries.dedup((x, y) => isSame(x[0], y[0]) && x[1] === y[1] && x[2] === y[2]);
  const bytess = entries.all();
  const list = pinned(vecOf(bytess));
  const stack = pinned(vecOf([list.all()]));
  const cyclePath = pinned(new Vec<[Bytes, u32]>());
  for (;;) {
    const last = stack.length - 1;
    if (stack.length === 0) break;
    const left = stack.room[last];
    if (left.length > 0) stack.room[last] = subarray(left, 1);
    if (left.length === 0) {
      if (stack.length > 0) stack.pop();
      if (cyclePath.length > 0) cyclePath.pop();
      continue;
    }
    const specifier = left[0][0];
    const module = left[0][1];
    const isFollowed = left[0][2];
    if (stack.length - 1 > maxDepth) return null;
    if (!isFollowed || !traversed.insert(module)) continue;
    cyclePath.push([specifier, module]);
    if (module === needle) return cyclePath;
    // (specifier, module, whether it's followed)
    const entries = pinned(new Vec<[Bytes, u32, boolean]>());
    for (const item of modules.imports(module)) {
      const isFollowed = !isInNodeModules(modules.path(item.module));
      for (const declaration of item.declarations.all()) {
        entries.push([declaration.specifier, item.module, isFollowed && !declaration.isOnlyImportingTypes]);
      }
    }
    sortSliceUnstable_U8sAndModulesModuleIdAndBool(entries.all());
    entries.dedup((x, y) => isSame(x[0], y[0]) && x[1] === y[1] && x[2] === y[2]);
    const bytess = entries.all();
    stack.push(vecOf(bytess).all());
  }
  return null;
}

/** oxlint's note. */
function oxlintFormatCycle(modules: Modules, cyclePath: Lasting<[Bytes, ModuleId][]>): string {
  let text: string = "These paths form a cycle:\n";
  for (let i = 0; i < cyclePath.length; i++) {
    const [specifier, module] = cyclePath[i];
    const path = modules.path(module);
    const rest = stripPrefixBytes(path, modules.cwd());
    const inCwd = rest !== null ? stripPrefix(rest, "/") : null;
    const start =
      i === 0 ? "\xe2\x95\xad\xe2\x94\x80\xe2\x94\x80\xe2\x96\xb6 " : "\xe2\x94\x82         \xe2\xac\x87 imports\n\xe2\x94\x82    ";
    const path2 = inCwd ?? path;
    text = text + `${start}${asUtf8(specifier)} (${asUtf8(path2)})\n`;
  }
  return (
    text +
    "\xe2\x95\xb0\xe2\x94\x80\xe2\x94\x80\xe2\x94\x80\xe2\x94\x80\xe2\x94\x80\xe2\x94\x80\xe2\x94\x80\xe2\x94\x80\xe2\x94\x80\xe2\x95\xaf imports the current file"
  );
}
