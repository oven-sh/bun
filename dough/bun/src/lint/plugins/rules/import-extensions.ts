"use on demand";
"use among threads";
import { Buf, concat, stripSuffixBytes } from "../../../../rust/buf.ts";
import {
  type Bytes,
  NOTHING,
  cut,
  endsWithText,
  isAsciiUpper,
  isSame,
  isText,
  kept,
  lower,
  startsWithText,
} from "../../../../rust/bytes.ts";
import { Ref } from "../../../../rust/core.ts";
import { mappedBytes } from "../../../../rust/rare.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { bitOf, ch, letters } from "dough";
import { containsChar, immutableCountChar, indexOfCharUsize, rsplitOnceChar, splitOnceChar } from "../../../bun-core/string/immutable.ts";
import { type JsLines, jsLines, jsLinesNext } from "../../../bun-core/string/immutable/whitespace.ts";
import { OfBytes2 } from "../../../common/manuals.ts";
import { Expr } from "../../ast/expr.ts";
import { type Name, OfNameName } from "../../ast/name.ts";
import { StmtKindTag } from "../../ast/stmt.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import type { Minimatch } from "../../glob.ts";
import { objectArray, objectBoolOr, objectHas, objectObject, objectOf, objectStr, optionsGet } from "../../options.ts";
import { isEnabledGlobal } from "../../oxlint/ast-util.ts";
import { getLoadedModule, inHashOrder, isWaitingForModules, requestedModules } from "../../oxlint/module-record.ts";
import { fileExtension, fileName, globMatch } from "../../oxlint/text.ts";
import { extname } from "../../paths.ts";
import { globForPathGroup, globMatches } from "../import-minimatch.ts";
import { ResolvedKind, resolvedFile } from "../import-resolve.ts";
import { ImportTypes, isScoped } from "../import-type.ts";
import { Systems, type Visited, Visitor, visit } from "../module-visitor.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import type { Span } from "../../span.ts";
import { REQUIRE_BIT } from "../../tables.ts";
import { isBuiltinModule } from "../../utils/node.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import "../../../model/rustc-hash.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import { ExprTag } from "../../../sema/hir.ts";
import { type Json, jsonAsStr, jsonGet, jsonIsTruthy } from "../../../sema/json.ts";

const HAS_ANY_NEVER_RULES_TABLE: Lasting<Bytes[]> = [
  letters("js"),
  letters("jsx"),
  letters("ts"),
  letters("tsx"),
  letters("mjs"),
  letters("cjs"),
  letters("json"),
];

/** Ensure consistent use of file extension within the import path. */
export class Extensions implements Value {
  constructor(
    /** The options as the plugin parses them. The remaining fields are the options as oxlint parses them. */
    readonly props: Pinned<Props>,
    readonly ignorePackages: boolean,
    readonly requireExtension: ExtensionRule | null,
    readonly checkTypeImports: boolean,
    readonly extensions: Pinned<HashMap<Bytes, ExtensionRule, typeof OfBytes2>>,
    readonly pathGroupOverrides: Pinned<Vec<PathGroupOverride>>,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.Import, "extensions", Kind.Suggestion).getNeedsModules();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Call]).finish();
  }

  static new(options: Lasting<Json[]>): Extensions {
    const props = pinned(Props.new(options));
    const first = optionsGet(options, 0);
    if (first === null) return Extensions.fromJsonValue(props, null, null);
    if (jsonAsStr(first) === null) return Extensions.fromJsonValue(props, first, null);
    // If there's a `pattern`, its sibling keys are ignored.
    const it = optionsGet(options, 1);
    const root = it !== null ? (jsonGet(it, letters("pattern")) ?? it) : null;
    return Extensions.fromJsonValue(props, root, extensionRuleFromJson(first));
  }

  narrow(file: File): On {
    let on: Pinned<On> = On.new().finish();
    if (file.language.isOxlint && mentionsBit(file, REQUIRE_BIT)) on = on.withExprs([ExprTag.Call]);
    return on.copy();
  }

  start(file: File): Pinned<HashMap<Name, Pinned<Buf> | null, typeof OfNameName>> | null {
    if (!file.language.isOxlint)
      return Visitor.of(SYSTEMS).mayVisit(file) ? HashMap.default2<Name, Pinned<Buf> | null, typeof OfNameName>(OfNameName) : null;
    const enforcesNothing =
      this.requireExtension === null && this.extensions.rows.keys.length === 0 && this.pathGroupOverrides.length === 0;
    if (!enforcesNothing && !isWaitingForModules(file)) {
      // Resolved up front because `checkCall` needs these before `finish` runs.
      const resolved = pinned(HashMap.default2<Name, Pinned<Buf> | null, typeof OfNameName>(OfNameName));
      const all = requestedModules(file).all();
      for (const [moduleName] of all) {
        const loadedModule = getLoadedModule(file, moduleName.bytes());
        resolved.insert_2(moduleName, loadedModule !== null ? extensionOfPath(loadedModule.path()) : null);
      }
      return resolved;
    }
    return null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<Extensions, Pinned<HashMap<Name, Pinned<Buf> | null, typeof OfNameName>>>>): void {
    this.checkCall(e, cx);
  }

  finish(cx: Pinned<Cx<Extensions, Pinned<HashMap<Name, Pinned<Buf> | null, typeof OfNameName>>>>): void {
    // oxlint uses its module records, which only cover the linted files. The plugin uses the resolver.
    if (cx.base.file.language.isOxlint) {
      if (cx.state.rows.keys.length !== 0) {
        this.checkModuleRecord(cx);
        return;
      }
      return;
    }
    const types = ImportTypes.of(cx.base.file);
    if (types !== null) {
      for (const visited of visit(cx.base.file, SYSTEMS).all()) this.props.checkFileExtension(visited, types, cx);
    }
  }

  static fromJsonValue(props: Pinned<Props>, value: Json | null, default_: ExtensionRule | null): Extensions {
    const object = objectOf(value);
    // "ignorePackages" is "always" with `ignorePackages: true`.
    let default2: ExtensionRule | null;
    let defaultIgnorePackages: boolean;
    if (default_ !== null && default_ === ExtensionRule.IgnorePackages) {
      default2 = ExtensionRule.Always;
      defaultIgnorePackages = true;
    } else {
      default2 = default_;
      defaultIgnorePackages = false;
    }
    const ignorePackages = objectBoolOr(object, "ignorePackages", defaultIgnorePackages);
    const checkTypeImports = objectBoolOr(object, "checkTypeImports", false);
    const map = pinned(HashMap.default2<Bytes, ExtensionRule, typeof OfBytes2>(OfBytes2));
    for (const item of object) {
      const key = item[0].bytes();
      if (!!(
        isText(key, "ignorePackages") ||
        isText(key, "checkTypeImports") ||
        isText(key, "pattern") ||
        isText(key, "pathGroupOverrides")
      ))
        continue;
      const f = (it: [Pinned<Buf>, Json]): [Bytes, ExtensionRule] | null => {
        const json = extensionRuleFromJson(it[1]);
        if (json === null) return null;
        return [kept(it[0].bytes()), json];
      };
      const f2 = f(item);
      if (f2 === null) continue;
      const [k, v] = f2;
      map.insert(k, v);
    }
    const all = objectArray(object, "pathGroupOverrides");
    const pathGroupOverrides = pinned(new Vec<PathGroupOverride>());
    for (const item of all) {
      const f = (it: Json): PathGroupOverride | null => {
        const json = jsonGet(it, letters("action"));
        if (json === null) return null;
        const str = jsonAsStr(json);
        if (str === null) return null;
        let enforces: boolean;
        if (isText(str, "enforce")) enforces = true;
        else if (isText(str, "ignore")) enforces = false;
        else return null;
        const json2 = jsonGet(it, letters("pattern"));
        if (json2 === null) return null;
        const str2 = jsonAsStr(json2);
        if (str2 === null) return null;
        return new PathGroupOverride(kept(str2), enforces);
      };
      const pathGroupOverride = f(item);
      if (pathGroupOverride === null) continue;
      pathGroupOverrides.push(pathGroupOverride);
    }
    return new Extensions(
      props,
      ignorePackages,
      /* requireExtension */ default2,
      checkTypeImports,
      /* extensions */ map,
      pathGroupOverrides,
    );
  }

  hasRule(extension: Bytes): boolean {
    return this.extensions.has(extension);
  }

  isAlways(extension: Bytes): boolean {
    const isSame2 = this.extensions.lookUp(extension);
    return isSame2 !== undefined && isSame2 === ExtensionRule.Always;
  }

  isNever(extension: Bytes): boolean {
    const isSame2 = this.extensions.lookUp(extension);
    return isSame2 !== undefined && isSame2 === ExtensionRule.Never;
  }

  hasAnyNeverRules(): boolean {
    "use inline";
    return this.requireExtension === ExtensionRule.Never || HAS_ANY_NEVER_RULES_TABLE.some(x => this.isNever(x));
  }

  shouldFlagExtension(extension: Bytes, extensionIsWritten: boolean, hasResolvedExtension: boolean): boolean {
    const requireExtension = this.requireExtension;
    if (extensionIsWritten && requireExtension !== null && requireExtension === ExtensionRule.Never) return !this.isAlways(extension);
    if (extensionIsWritten) return this.isNever(extension);
    if (!extensionIsWritten && requireExtension !== null && requireExtension === ExtensionRule.Always && hasResolvedExtension)
      return !this.isNever(extension);
    if (!extensionIsWritten && requireExtension !== null && requireExtension === ExtensionRule.Always) return !this.hasAnyNeverRules();
    return this.isAlways(extension);
  }

  checkCall(e: Expr, cx: Pinned<Cx<Extensions, Pinned<HashMap<Name, Pinned<Buf> | null, typeof OfNameName>>>>): void {
    const it = e.asCall();
    if (!(it !== null && it.callee().isIdent("require") && !it.callee().isParenthesized())) return;
    for (const arg of it.args().each(Expr)) {
      if (arg.isParenthesized()) continue;
      const moduleName = arg.asString();
      if (moduleName === null) continue;
      this.processImport(moduleName, [e.span(), e], true, cx);
    }
  }

  checkModuleRecord(cx: Pinned<Cx<Extensions, Pinned<HashMap<Name, Pinned<Buf> | null, typeof OfNameName>>>>): void {
    const all = inHashOrder(pinned(requestedModules(cx.base.file))).all();
    for (const [moduleName, modules] of all) {
      for (const module of modules.all()) {
        if (this.checkTypeImports || !module.isType) this.processImport(moduleName, [module.statementSpan, null], module.isImport, cx);
      }
    }
  }

  /** `at`: the span to report, plus the `require()` call if there is one, which is the node oxlint runs the rule on. */
  processImport(
    name: Name,
    at: [Span, Expr | null],
    isImport: boolean,
    cx: Pinned<Cx<Extensions, Pinned<HashMap<Name, Pinned<Buf> | null, typeof OfNameName>>>>,
  ): void {
    const moduleName = name.bytes();
    const pathGroupAction = this.pathGroupOverrides.all().find(item => globMatch(item.pattern, moduleName)) ?? null;
    if ((pathGroupAction !== null && !pathGroupAction.enforces) || isBuiltinModule(moduleName) || isEnabledGlobal(cx.base.file, moduleName))
      return;
    // `ignorePackages` only applies to "always".
    if (this.ignorePackages && this.requireExtension === ExtensionRule.Always && isPackageImport(moduleName)) return;
    const value = cx.state.lookUp(name);
    let resolvedExtension: Bytes | null;
    if (value !== undefined) {
      resolvedExtension = value !== null ? value.bytes() : null;
    } else {
      resolvedExtension = null;
    }
    // A dot in a bare package name is part of the name, not an extension.
    const writtenExtension =
      isRootPackageImport(moduleName) && pathGroupAction === null ? null : getFileExtensionFromModuleName(moduleName);
    this.validateExtension(resolvedExtension, writtenExtension !== null ? cowDeref_U8s(writtenExtension) : null, at, isImport, cx);
  }

  validateExtension(
    resolvedExtension: Bytes | null,
    writtenExtension: Bytes | null,
    given: [Span, Expr | null],
    isImport: boolean,
    cx: Pinned<Cx<Extensions, Pinned<HashMap<Name, Pinned<Buf> | null, typeof OfNameName>>>>,
  ): void {
    const [span, call] = given;
    const importOrExport = isImport ? "import" : "export";
    // `./a.js` can resolve to `./a.ts`, and then the written extension counts. The `stories` in `./a.stories`,
    // which resolves to `./a.stories.tsx`, doesn't.
    const writtenIsGenuineExtension =
      writtenExtension !== null &&
      !(resolvedExtension !== null && isSame(resolvedExtension, writtenExtension)) &&
      (isStandardExtension(writtenExtension) || this.hasRule(writtenExtension));
    const extensionToCheck = writtenIsGenuineExtension ? writtenExtension : (resolvedExtension ?? writtenExtension);
    if (extensionToCheck === null) {
      if (this.requireExtension === ExtensionRule.Always && !this.hasAnyNeverRules()) {
        const message = EXTENSION_MISSING;
        pinned(
          (call !== null ? pinned(cx.report(span, message).calledWith(call)) : pinned(cx.report(span, message))).data(
            "import_or_export",
            importOrExport,
          ),
        ).drop();
      }
      return;
    }
    if (this.requireExtension === null && !isStandardExtension(extensionToCheck) && !this.hasRule(extensionToCheck)) return;
    const extensionIsWritten =
      writtenIsGenuineExtension ||
      (resolvedExtension !== null
        ? writtenExtension === null || resolvedExtension === null
          ? writtenExtension === null && resolvedExtension === null
          : isSame(writtenExtension, resolvedExtension)
        : writtenExtension !== null);
    if (!this.shouldFlagExtension(extensionToCheck, extensionIsWritten, resolvedExtension !== null)) return;
    if (extensionIsWritten) {
      const message = EXTENSION_SHOULD_NOT_BE_INCLUDED;
      const gone = pinned(
        pinned(
          (call !== null ? pinned(cx.report(span, message).calledWith(call)) : pinned(cx.report(span, message))).data<Pinned<Buf>>(
            "extension",
            Buf.of(extensionToCheck),
          ),
        ).data("import_or_export", importOrExport),
      );
      gone.drop();
      return;
    }
    const message = EXTENSION_MISSING;
    pinned(
      (call !== null ? pinned(cx.report(span, message).calledWith(call)) : pinned(cx.report(span, message))).data(
        "import_or_export",
        importOrExport,
      ),
    ).drop();
  }
}

const MISSING: Message = Message.new("", 'Missing file extension {{extension}}for "{{importPath}}"');

const UNEXPECTED: Message = Message.new("", 'Unexpected use of file extension "{{extension}}" for "{{importPath}}"');

const EXTENSION_SHOULD_NOT_BE_INCLUDED: Message = Message.new(
  "",
  'File extension "{{extension}}" should not be included in the {{import_or_export}} declaration.',
);

const EXTENSION_MISSING: Message = Message.new("", "Missing file extension in {{import_or_export}} declaration.");

const enum ExtensionRule {
  Always,
  Never,
  IgnorePackages,
}

function extensionRuleFromJson(value: Json): ExtensionRule | null {
  const str = jsonAsStr(value);
  if (str === null) return null;
  if (isText(str, "always")) return ExtensionRule.Always;
  if (isText(str, "never")) return ExtensionRule.Never;
  if (isText(str, "ignorePackages")) return ExtensionRule.IgnorePackages;
  return null;
}

class PathGroupOverride implements Value {
  constructor(
    readonly pattern: Bytes,
    /** True for `action: "enforce"`, false for `"ignore"`. */
    readonly enforces: boolean,
  ) {}
}

/** The result of upstream's `buildProperties`. */
class Props implements Value {
  constructor(
    public defaultConfig: ExtensionRule,
    readonly pattern: Inline<Pinned<HashMap<Bytes, ExtensionRule, typeof OfBytes2>>>,
    public ignorePackages: boolean,
    public checkTypeImports: boolean,
    /** Each glob, with true if its `action` is "enforce" and false if it's "ignore". */
    readonly pathGroupOverrides: Inline<Pinned<Vec<[Minimatch, boolean]>>>,
  ) {}

  moved(): Props {
    return new Props(this.defaultConfig, this.pattern.moved(), this.ignorePackages, this.checkTypeImports, this.pathGroupOverrides.moved());
  }

  /** `buildProperties` */
  static new(options: Lasting<Json[]>): Props {
    const result = pinned(
      new Props(
        /* defaultConfig */ ExtensionRule.Never,
        /* pattern */ HashMap.default2(OfBytes2),
        /* ignorePackages */ false,
        /* checkTypeImports */ false,
        /* pathGroupOverrides */ new Vec<[Minimatch, boolean]>(),
      ),
    );
    for (const obj of options) {
      if (jsonAsStr(obj) !== null) {
        result.defaultConfig = extensionRuleFromJson(obj) ?? result.defaultConfig;
        continue;
      }
      const obj2 = objectOf(obj);
      if (!(objectHas(obj2, "pattern") || objectHas(obj2, "ignorePackages") || objectHas(obj2, "checkTypeImports"))) {
        result.assign(obj2);
        continue;
      }
      result.assign(objectObject(obj2, "pattern"));
      result.ignorePackages = objectBoolOr(obj2, "ignorePackages", result.ignorePackages);
      result.checkTypeImports = objectBoolOr(obj2, "checkTypeImports", result.checkTypeImports);
      if (objectHas(obj2, "pathGroupOverrides")) {
        const all = objectArray(obj2, "pathGroupOverrides");
        const vec = pinned(new Vec<[Minimatch, boolean]>());
        vec.reserve(all.length);
        for (const item of all) {
          const it = objectOf(item);
          vec.push([globForPathGroup(it), objectStr(it, "action") === "enforce"]);
        }
        result.pathGroupOverrides.become(vec);
      }
    }
    if (result.defaultConfig === ExtensionRule.IgnorePackages) {
      result.defaultConfig = ExtensionRule.Always;
      result.ignorePackages = true;
    }
    return result.moved();
  }

  /** `Object.assign(result.pattern, obj)` */
  assign(this: Pinned<Props>, obj: Lasting<[Pinned<Buf>, Json][]>): void {
    for (const [extension, value] of obj) {
      // A value other than "always" or "never" enforces nothing. A falsy value falls back to the default.
      const rule = extensionRuleFromJson(value) ?? (jsonIsTruthy(value) ? ExtensionRule.IgnorePackages : null);
      if (rule !== null) {
        this.pattern.insert(kept(extension.bytes()), rule);
      } else {
        const i = this.pattern.find(extension.bytes());
        if (i !== null) this.pattern.rows.removeVec(i);
      }
    }
  }

  /** `getModifier` */
  modifier(this: Pinned<Props>, extension: Bytes): ExtensionRule {
    const isSame2 = this.pattern.lookUp(extension);
    return isSame2 !== undefined ? isSame2 : this.defaultConfig;
  }

  checkFileExtension(
    this: Pinned<Props>,
    visited: Visited,
    types: Pinned<ImportTypes>,
    cx: Pinned<Cx<Extensions, Pinned<HashMap<Name, Pinned<Buf> | null, typeof OfNameName>>>>,
  ): void {
    const importPathWithQueryString = visited.specifier;
    if (importPathWithQueryString.length === 0) return;
    const action = this.pathGroupOverrides.all().find(item => globMatches(item[0], importPathWithQueryString)) ?? null;
    if (action !== null) {
      const enforces = action[1];
      if (!enforces) return;
    }
    const isOverridden = action !== null;
    if (!isOverridden && types.isBuiltIn(importPathWithQueryString, null)) return;
    const importPath = withoutQueryString(importPathWithQueryString);
    if (!isOverridden && isExternalRootModule(importPath)) return;
    const resolvedPath = types.resolvers.resolve(cx.base.file, importPath, visited.isRequire);
    const extname2 = extname(resolvedFile(resolvedPath) ?? importPath);
    const extension: Bytes = 1 <= extname2.length ? cut(extname2, 1) : NOTHING;
    const rest = stripSuffixBytes(importPath, extension);
    const beforeExtension = rest !== null && extension.length !== 0 ? rest : null;
    const isWritten = beforeExtension !== null && endsWithText(beforeExtension, ".");
    if (!isWritten) {
      if (
        this.modifier(extension) === ExtensionRule.Always &&
        (this.checkTypeImports || !isTypeOnly(visited.importer)) &&
        !(this.ignorePackages && !isOverridden && (types.isExternalModule(importPath, resolvedPath) || isScoped(importPath)))
      ) {
        const quoted = extension.length === 0 ? pinned(new Buf()) : pinned(concat(letters('"'), extension, letters('" ')));
        cx.report(visited.source, MISSING)
          .data<Pinned<Buf>>("extension", quoted)
          .data<Bytes>("importPath", importPathWithQueryString)
          .drop();
        return;
      }
      return;
    }
    if (this.modifier(extension) === ExtensionRule.Never) {
      // `isResolvableWithoutExtension`. Without an extension, `file.slice(0, -0)` is empty.
      const extension2 = extname(importPath);
      const fileWithoutExtension = extension2.length === 0 ? NOTHING : cut(importPath, 0, importPath.length - extension2.length);
      const resolve = types.resolvers.resolve(cx.base.file, fileWithoutExtension, visited.isRequire);
      let isResolvableWithoutExtension: boolean;
      if (resolve.kind === ResolvedKind.File && resolvedPath.kind === ResolvedKind.File) {
        const without = resolve.value;
        const with_ = resolvedPath.value;
        isResolvableWithoutExtension = isSame(without.bytes(), with_.bytes());
      } else if (
        (resolve.kind === ResolvedKind.Builtin && resolvedPath.kind === ResolvedKind.Builtin) ||
        (resolve.kind === ResolvedKind.Nothing && resolvedPath.kind === ResolvedKind.Nothing)
      ) {
        isResolvableWithoutExtension = true;
      } else {
        isResolvableWithoutExtension = false;
      }
      if (isResolvableWithoutExtension) {
        cx.report(visited.source, UNEXPECTED)
          .data<Pinned<Buf>>("extension", Buf.of(extension))
          .data<Bytes>("importPath", importPathWithQueryString)
          .drop();
      }
    }
  }
}

const SYSTEMS: Pinned<Systems> = new Systems(true, true, false);

function isExternalRootModule(file: Bytes): boolean {
  "use inline";
  const char = immutableCountChar(file, ch("/"));
  if (char === 0) return !((file.length === 1 && file[0] === ch(".")) || isText(file, ".."));
  if (char === 1) return isScoped(file);
  return false;
}

/** `path.replace(/\?(.*)$/, "")`. `.` doesn't match a line break, so only the last line counts. */
function withoutQueryString(path: Bytes): Bytes {
  let iterator = jsLines(path);
  let sum: Bytes | null = null;
  for (;;) {
    const ref = new Ref<JsLines>(iterator);
    const result = jsLinesNext(ref);
    iterator = ref.value;
    if (result === null) break;
    sum = result;
  }
  const lastLine = sum ?? path;
  const at = indexOfCharUsize(lastLine, ch("?"));
  if (at !== null) return cut(path, 0, path.length - lastLine.length + at);
  return path;
}

/** `node.importKind === "type" || node.exportKind === "type"` */
function isTypeOnly(node: Node): boolean {
  if (node.kind !== NodeKind.Stmt) return false;
  const node2 = node.value;
  const kind = node2.kind();
  switch (kind.kind) {
    case StmtKindTag.Import:
      return kind.value.isTypeOnly();
    case StmtKindTag.ExportNamed:
      return kind.value.isTypeOnly();
    case StmtKindTag.ExportStar:
      return kind.typeOnly;
    default:
      return false;
  }
}

/** `Path.extension`, lowercased. */
function extensionOfPath(path: Bytes): Pinned<Buf> | null {
  "use inline";
  const extension = fileExtension(path);
  return extension !== null ? mappedBytes(extension, lower) : null;
}

function isStandardExtension(extension: Bytes): boolean {
  "use inline";
  if (
    isText(extension, "js") ||
    isText(extension, "jsx") ||
    isText(extension, "ts") ||
    isText(extension, "tsx") ||
    isText(extension, "mjs") ||
    isText(extension, "cjs") ||
    isText(extension, "json")
  )
    return true;
  return false;
}

/** `lodash`, `@babel/core`. Not `lodash/fp`. */
function isRootPackageImport(moduleName: Bytes): boolean {
  "use inline";
  return isPackageImport(moduleName) && immutableCountChar(moduleName, ch("/")) === bitOf(startsWithText(moduleName, "@"));
}

function isPackageImport(moduleName: Bytes): boolean {
  // `@/a` is a path alias, `@a/b` is a scoped package.
  if (moduleName.length >= 1 && (moduleName[0] === ch(".") || moduleName[0] === ch("/"))) return false;
  if (moduleName.length >= 2 && moduleName[0] === ch("@") && moduleName[1] === ch("/")) return false;
  if (moduleName.length >= 1 && moduleName[0] === ch("@")) {
    const rest = cut(moduleName, 1);
    // `~/a`, `#/a`
    return containsChar(rest, ch("/"));
  }
  if (moduleName.length >= 2 && moduleName[1] === ch("/")) return false;
  return true;
}

function getFileExtensionFromModuleName(moduleName: Bytes): Cow<Bytes, Pinned<Buf>> | null {
  const parts = splitOnceChar(moduleName, ch("?"));
  const path = parts !== null ? parts[0] : moduleName;
  const onceChar = rsplitOnceChar(fileName(path), ch("."));
  if (onceChar === null) return null;
  const extension = onceChar[1];
  const some = extension.some(x => isAsciiUpper(x));
  if (extension.length === 0) return null;
  if (some) return { kind: CowKind.Owned, value: mappedBytes(extension, lower) };
  return { kind: CowKind.Borrowed, value: extension };
}
