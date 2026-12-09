"use on demand";
"use among threads";
import { Buf, concat, stripPrefix, stripPrefixBytes, stripSuffix } from "../../../../rust/buf.ts";
import { type Bytes, bytesNear, cut, isSame, isText, startsWithText } from "../../../../rust/bytes.ts";
import { eqIgnoreAsciiCase } from "../../../../rust/formatting.ts";
import { Vec, mappedList, pinned, vecOf } from "../../../../rust/vec.ts";
import { ch, letters, subarray } from "dough";
import { query } from "../../../ahead.ts";
import { splitOnceChar } from "../../../bun-core/string/immutable.ts";
import { joinNormalized } from "../../paths.ts";
import type { File } from "../../runner.ts";
import { typesCompilerOptions, typesGetAmbientModule, typesGetCurrentDirectory } from "../index.ts";
import { type SourceFile, TsNode } from "../node.ts";
import { TsSymbol } from "../symbol.ts";
import { isIntersectionType, isUnionType } from "../tsutils.ts";
import type { Type } from "../ty.ts";
import { hasRoomOnTheStack, includes_Str3, includes_VecU8 } from "./index.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import {
  NODE_FLAGS_GLOBAL_AUGMENTATION,
  NODE_FLAGS_NAMESPACE,
  type NodeRef,
  SYMBOL_FLAGS_ALIAS,
} from "../../../sema/check/services/vocabulary.ts";
import { type Json, JsonKind, jsonAsStr, jsonGet } from "../../../sema/json.ts";
import { Kind } from "../../../sema/node.ts";

/** `TypeOrValueSpecifier`: how rule options refer to types and values. */
export const enum TypeOrValueSpecifierKind {
  /** `"name"`: anything with that name, wherever it's declared. */
  Name,
  /**
   * `FileSpecifier`, `{ from: "file", name, path }`: declared in that file, which is relative to the current
   * directory. Without a path, declared in any file under the current directory.
   */
  File,
  /** `LibSpecifier`, `{ from: "lib", name }`: declared in TypeScript's default library. */
  Lib,
  /** `PackageSpecifier`, `{ from: "package", name, package }`: declared in that package. */
  Package,
}
export type TypeOrValueSpecifier =
  | { readonly kind: TypeOrValueSpecifierKind.Name; readonly value: Pinned<Buf> }
  | { readonly kind: TypeOrValueSpecifierKind.File; readonly name: Pinned<Vec<Pinned<Buf>>>; readonly path: Pinned<Buf> | null }
  | { readonly kind: TypeOrValueSpecifierKind.Lib; readonly name: Pinned<Vec<Pinned<Buf>>> }
  | { readonly kind: TypeOrValueSpecifierKind.Package; readonly name: Pinned<Vec<Pinned<Buf>>>; readonly package_: Pinned<Buf> };

/**
 * Parses an element of an option that has `typeOrValueSpecifiersSchema`. `null` for anything the schema doesn't
 * allow.
 */
function typeOrValueSpecifierParse(value: Json): TypeOrValueSpecifier | null {
  const name = jsonAsStr(value);
  if (name !== null) return { kind: TypeOrValueSpecifierKind.Name, value: pinned(Buf.of(name)) };
  const json = jsonGet(value, letters("name"));
  if (json === null) return null;
  let name2: Pinned<Vec<Pinned<Buf>>>;
  if (json.kind === JsonKind.String) {
    const name = json.value;
    name2 = vecOf([name.clone()]);
  } else if (json.kind === JsonKind.Array) {
    const names = json.value;
    const all = names.all();
    const vec = pinned(new Vec<Pinned<Buf>>());
    const found = all.every(item => {
      const str = jsonAsStr(item);
      if (str !== null) vec.push(Buf.of(str));
      return str !== null;
    });
    if (!found) return null;
    name2 = vec;
  } else {
    return null;
  }
  const json2 = jsonGet(value, letters("from"));
  if (json2 === null) return null;
  const str = jsonAsStr(json2);
  if (str === null) return null;
  if (isText(str, "file")) {
    const json = jsonGet(value, letters("path"));
    const bytes = json !== null ? jsonAsStr(json) : null;
    return { kind: TypeOrValueSpecifierKind.File, name: name2, path: bytes !== null ? pinned(Buf.of(bytes)) : null };
  }
  if (isText(str, "lib")) return { kind: TypeOrValueSpecifierKind.Lib, name: name2 };
  if (isText(str, "package")) {
    const json = jsonGet(value, letters("package"));
    if (json === null) return null;
    const jsonStr = jsonAsStr(json);
    if (jsonStr === null) return null;
    return { kind: TypeOrValueSpecifierKind.Package, name: name2, package_: pinned(Buf.of(jsonStr)) };
  }
  return null;
}

/** `typeof specifier === 'string' ? [specifier] : getSpecifierNames(specifier.name)` */
export function typeOrValueSpecifierNames(self: TypeOrValueSpecifier): Lasting<Pinned<Buf>[]> {
  "use inline";
  if (self.kind === TypeOrValueSpecifierKind.Name) {
    const name = self.value;
    return [name];
  }
  return self.name.all();
}

/**
 * Parses an option that has `typeOrValueSpecifiersSchema`:
 * `parse_type_or_value_specifiers(options.object(0).array("allow"))`.
 */
export function parseTypeOrValueSpecifiers(values: Lasting<Json[]>): Vec<TypeOrValueSpecifier> {
  "use inline";
  const all = pinned(new Vec<TypeOrValueSpecifier>());
  for (const value of values) {
    const typeOrValueSpecifier = typeOrValueSpecifierParse(value);
    if (typeOrValueSpecifier === null) continue;
    all.push(typeOrValueSpecifier);
  }
  return all.moved();
}

/** `specifierNameMatches(type, names)` */
function specifierNameMatches(ty: Type, names: Lasting<Pinned<Buf>[]>): boolean {
  const isOxlint = ty.file.language.isOxlint;
  const symbol = ty.aliasSymbol() ?? ty.getSymbol();
  // In typescript-go `boolean`, `true` and `false` aren't intrinsic types.
  if (symbol !== null && includes_VecU8(names, symbol.escapedName()) && !(isOxlint && hasInternalSymbolName(symbol))) return true;
  const it = ty.intrinsicName();
  return it !== null && includes_VecU8(names, bytesNear(it)) && !(isOxlint && (it === "boolean" || it === "true" || it === "false"));
}

/**
 * typescript-go spells a compiler-generated name (`__type`, `__object`, `__function`, `__class`) with
 * `ast.InternalSymbolNamePrefix`, so a specifier's name never matches such a symbol. A declaration that's actually
 * written with that name has it as its `name`.
 */
function hasInternalSymbolName(symbol: TsSymbol): boolean {
  const name = symbol.escapedName();
  if (!startsWithText(name, "__")) return false;
  const file = symbol.file;
  const declarations = query(file, q => q.declarations(symbol.id));
  const found = declarations.some(item => {
    const declaration = TsNode.of(file, item);
    const declarationName = declaration.getName();
    return declarationName !== null && isSame(declarationName.text(), name);
  });
  return !found;
}

/** `getCanonicalFileName(a) === getCanonicalFileName(b)`, for normalized paths. */
function isSameFileName(program: File, a: Bytes, b: Bytes): boolean {
  // tsgolint compares the names verbatim.
  const isOxlint = program.language.isOxlint;
  if (typesCompilerOptions(program).useCaseSensitiveFileNames || isOxlint) return isSame(a, b);
  return eqIgnoreAsciiCase(a, b);
}

/** `typeDeclaredInFile(relativePath, declarationFiles, program)` */
function typeDeclaredInFile(relativePath: Bytes | null, declarationFiles: Lasting<SourceFile[]>, program: File): boolean {
  const currentDirectory = typesGetCurrentDirectory(program);
  if (relativePath === null) {
    const cwd = stripSuffix(currentDirectory, "/") ?? currentDirectory;
    let found: boolean = false;
    for (;;) {
      const left = declarationFiles;
      if (left.length === 0) break;
      declarationFiles = subarray(left, 1);
      const declaration = left[0];
      const all = declaration.fileName();
      if (cwd.length <= all.length) {
        const start = cut(all, 0, cwd.length);
        if (isSameFileName(program, start, cwd)) {
          found = true;
          break;
        }
      }
    }
    return found;
  }
  const absolutePath = pinned(joinNormalized(currentDirectory, relativePath));
  const absolutePath2 = stripSuffix(absolutePath.bytes(), "/") ?? absolutePath.bytes();
  let found: boolean = false;
  for (;;) {
    const left = declarationFiles;
    if (left.length === 0) break;
    declarationFiles = subarray(left, 1);
    const declaration = left[0];
    if (isSameFileName(program, declaration.fileName(), absolutePath2)) {
      found = true;
      break;
    }
  }
  return found;
}

/**
 * `typeDeclaredInLib(declarationFiles, program)`. A type without a declaration is intrinsic (`string`, `number`) and
 * counts as part of the library.
 */
function typeDeclaredInLib(declarationFiles: Lasting<SourceFile[]>): boolean {
  const left = declarationFiles;
  if (left.length > 0) declarationFiles = subarray(left, 1);
  if (left.length === 0) return true;
  const first = left[0];
  if (first.isDefaultLibrary()) return true;
  let found: boolean = false;
  for (;;) {
    const left = declarationFiles;
    if (left.length === 0) break;
    declarationFiles = subarray(left, 1);
    if (left[0].isDefaultLibrary()) {
      found = true;
      break;
    }
  }
  return found;
}

/**
 * Returns the `declare module "name" {}` that contains the node, looking through `namespace a {}` and `global {}`.
 * tsgolint only looks through `namespace a {}`, so inside `global {}` it finds nothing.
 */
function findParentModuleDeclaration(node: TsNode, isOxlint: boolean): TsNode | null {
  const transparent = isOxlint ? NODE_FLAGS_NAMESPACE : NODE_FLAGS_NAMESPACE | NODE_FLAGS_GLOBAL_AUGMENTATION;
  const iterator = pinned(node.ancestors());
  for (const node2 of [node] as const) {
    const kind = node2.kind();
    if (kind === Kind.ModuleDeclaration && (node2.flags() & transparent) === 0) {
      const name = node2.getName();
      return name !== null && name.kind() === Kind.StringLiteral ? node2 : null;
    }
    if (kind === Kind.SourceFile) return null;
  }
  for (let node = iterator.iteratorNext(); node !== null; node = iterator.iteratorNext()) {
    const kind = node.kind();
    if (kind === Kind.ModuleDeclaration && (node.flags() & transparent) === 0) {
      const name = node.getName();
      return name !== null && name.kind() === Kind.StringLiteral ? node : null;
    }
    if (kind === Kind.SourceFile) return null;
  }
  return null;
}

/** True if `symbol` has a declaration in a `declare module "name" {}`. */
export function isDeclaredInAmbientModule(symbol: TsSymbol, name: Bytes): boolean {
  const file = symbol.file;
  const declarations = query(file, q => q.declarations(symbol.id));
  let declarations2 = mappedList<NodeRef, TsNode>(declarations, item => TsNode.of(file, item)).all();
  let found: boolean = false;
  for (;;) {
    const left = declarations2;
    if (left.length === 0) break;
    declarations2 = subarray(left, 1);
    const declaration = left[0];
    const parentModuleDeclaration = findParentModuleDeclaration(declaration, false);
    const name2 = parentModuleDeclaration !== null ? parentModuleDeclaration.getName() : null;
    if (name2 !== null && isSame(name2.text(), name)) {
      found = true;
      break;
    }
  }
  return found;
}

/**
 * True if `declaration` is visible to every file. It has to be at the top level of a declaration file that is a
 * script, or of a `declare global {}` in a declaration file.
 */
function isGlobalDeclaration(declaration: TsNode): boolean {
  const file = declaration.getSourceFile();
  if (!file.isDeclarationFile()) return false;
  const iterator = pinned(declaration.ancestors());
  for (let node = iterator.iteratorNext(); node !== null; node = iterator.iteratorNext()) {
    switch (node.kind()) {
      case Kind.ModuleBlock:
        break;
      case Kind.ModuleDeclaration:
        return (node.flags() & NODE_FLAGS_GLOBAL_AUGMENTATION) !== 0;
      case Kind.SourceFile:
        return file.symbol() === null;
      default:
        return false;
    }
  }
  return false;
}

/**
 * True if `ty` is a global class or interface whose name is in `names`. Any declaration file can declare it: a
 * `lib.*.d.ts`, or one from `@types/node` or `bun-types`. A class with that name in a module isn't the global.
 */
export function isGlobalType(ty: Type, names: [string, string, string]): boolean {
  const tySymbol = ty.getSymbol();
  if (tySymbol === null) return false;
  if (!includes_Str3(names, tySymbol.getName())) return false;
  const file = tySymbol.file;
  const declarations = query(file, q => q.declarations(tySymbol.id));
  return declarations.some(x => isGlobalDeclaration(TsNode.of(file, x)));
}

/** `checker.getAmbientModules().find(ambientModule => ambientModule.name === '"name"')` */
function findAmbientModule(program: File, packageName: Bytes): TsSymbol | null {
  "use inline";
  return typesGetAmbientModule(program, packageName);
}

function typeExportedFromDeclareModule(packageName: Bytes, symbol: TsSymbol | null, program: File): boolean {
  if (symbol === null) return false;
  const moduleSymbol = findAmbientModule(program, packageName);
  if (moduleSymbol === null) return false;
  const self = moduleSymbol.getExportsOfModule();
  const file = self.file;
  return self.ids.some(x => {
    const exportedSymbol = TsSymbol.new(file, x);
    const resolvedSymbol = exportedSymbol.hasFlags(SYMBOL_FLAGS_ALIAS) ? exportedSymbol.getAliasedSymbol() : exportedSymbol;
    return resolvedSymbol.eq(symbol);
  });
}

/**
 * True if `packagePath` is `packageName` or something inside it, by whole components: `semver` covers `semver` and
 * `semver/classes/semver.d.ts`, not `semver-compare`.
 */
function pathIsInPackage(packagePath: Bytes, packageName: Bytes): boolean {
  "use inline";
  const rest = stripPrefixBytes(packagePath, packageName);
  if (rest !== null) return rest.length === 0 || startsWithText(rest, "/");
  return false;
}

/** `packageName.replace(/^@([^/]+)\//, '$1__')`: `@scope/name` is `scope__name` in `@types`. */
function typesPackageName(packageName: Bytes): Cow<Bytes, Pinned<Buf>> {
  const self_ = stripPrefix(packageName, "@");
  const scoped = self_ !== null ? splitOnceChar(self_, ch("/")) : null;
  if (scoped !== null) {
    const [scope, name] = scoped;
    if (scope.length !== 0) return { kind: CowKind.Owned, value: pinned(concat(scope, letters("__"), name)) };
  }
  return { kind: CowKind.Borrowed, value: packageName };
}

/** `typeDeclaredInPackageDeclarationFile(packageName, symbol, ..)` */
function typeDeclaredInPackageDeclarationFile(packageName: Bytes, symbol: TsSymbol | null, program: File): boolean {
  const isOxlint = program.language.isOxlint;
  // tsgolint doesn't check the module's exports.
  let tsNodes: Lasting<TsNode[]> | null;
  if (symbol !== null) {
    const file = symbol.file;
    const declarations = query(file, q => q.declarations(symbol.id));
    tsNodes = mappedList<NodeRef, TsNode>(declarations, item => TsNode.of(file, item)).all();
  } else {
    tsNodes = null;
  }
  const all: Lasting<Lasting<TsNode[]>[]> = tsNodes !== null ? [tsNodes] : [];
  const vec = pinned(new Vec<TsNode>());
  for (const part of all) {
    for (const item of part) vec.push(item);
  }
  let declarations = vec.all();
  let found: boolean = false;
  for (;;) {
    const left = declarations;
    if (left.length === 0) break;
    declarations = subarray(left, 1);
    const declaration = left[0];
    const parentModuleDeclaration = findParentModuleDeclaration(declaration, isOxlint);
    const name = parentModuleDeclaration !== null ? parentModuleDeclaration.getName() : null;
    if (name !== null && isSame(name.text(), packageName)) {
      found = true;
      break;
    }
  }
  let holds: boolean = found;
  if (!holds) {
    let tsNodes: Lasting<TsNode[]> | null;
    if (symbol !== null) {
      const file = symbol.file;
      const declarations = query(file, q => q.declarations(symbol.id));
      tsNodes = mappedList<NodeRef, TsNode>(declarations, item => TsNode.of(file, item)).all();
    } else {
      tsNodes = null;
    }
    const tsNodes2: Lasting<Lasting<TsNode[]>[]> = tsNodes !== null ? [tsNodes] : [];
    const vec = pinned(new Vec<SourceFile>());
    for (const part of tsNodes2) {
      for (const item of part) vec.push(item.getSourceFile());
    }
    let declarationFiles = vec.all();
    const cow = typesPackageName(packageName);
    let holds2: boolean = false;
    for (;;) {
      const left = declarationFiles;
      if (left.length === 0) break;
      declarationFiles = subarray(left, 1);
      const declaration = left[0];
      const packageIdName = declaration.packageName();
      if (packageIdName !== null) {
        const withoutTypes = stripPrefix(packageIdName, "@types/") ?? packageIdName;
        if (
          (pathIsInPackage(packageIdName, packageName) || pathIsInPackage(withoutTypes, cowDeref_U8s(cow))) &&
          declaration.isFromExternalLibrary()
        ) {
          holds2 = true;
          break;
        }
      }
    }
    holds = holds2;
  }
  return holds || (!isOxlint && typeExportedFromDeclareModule(packageName, symbol, program));
}

/**
 * `typeMatchesSpecifier(type, specifier, program)`: true if the type has the name and is declared where the specifier
 * says. Every constituent of a union has to match, but only one of an intersection. tsgolint matches a union as a
 * whole, and likewise each part of an intersection.
 */
function typeMatchesSpecifier(ty: Type, specifier: TypeOrValueSpecifier): boolean {
  if (!hasRoomOnTheStack()) return false;
  if (ty.file.language.isOxlint) {
    if (wholeTypeMatches(ty, specifier)) return true;
    if (!isIntersectionType(ty)) return false;
    const iterator = pinned(ty.types().iter());
    let found: boolean = false;
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      if (wholeTypeMatches(next, specifier)) {
        found = true;
        break;
      }
    }
    return found;
  }
  if (isUnionType(ty)) {
    const iterator = pinned(ty.types().iter());
    let found: boolean = true;
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      if (!typeMatchesSpecifier(next, specifier)) {
        found = false;
        break;
      }
    }
    return found;
  }
  if (wholeTypeMatches(ty, specifier)) return true;
  if (!isIntersectionType(ty)) return false;
  const iterator = pinned(ty.types().iter());
  let found: boolean = false;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (typeMatchesSpecifier(next, specifier)) {
      found = true;
      break;
    }
  }
  return found;
}

function wholeTypeMatches(ty: Type, specifier: TypeOrValueSpecifier): boolean {
  if (ty.isError() || ty.isUnresolved() || !specifierNameMatches(ty, typeOrValueSpecifierNames(specifier))) return false;
  const program = ty.file;
  switch (specifier.kind) {
    case TypeOrValueSpecifierKind.Name:
      return true;
    case TypeOrValueSpecifierKind.File: {
      const path = specifier.path;
      const relativePath2 = path !== null ? path.bytes() : null;
      const aliasSymbol = ty.getSymbol() ?? ty.aliasSymbol();
      let tsNodes: Lasting<TsNode[]> | null;
      if (aliasSymbol !== null) {
        const file = aliasSymbol.file;
        const declarations = query(file, q => q.declarations(aliasSymbol.id));
        tsNodes = mappedList<NodeRef, TsNode>(declarations, item => TsNode.of(file, item)).all();
      } else {
        tsNodes = null;
      }
      const all: Lasting<Lasting<TsNode[]>[]> = tsNodes !== null ? [tsNodes] : [];
      const vec = pinned(new Vec<SourceFile>());
      for (const part of all) {
        for (const item of part) vec.push(item.getSourceFile());
      }
      return typeDeclaredInFile(relativePath2, vec.all(), program);
    }
    case TypeOrValueSpecifierKind.Lib: {
      const aliasSymbol = ty.getSymbol() ?? ty.aliasSymbol();
      let tsNodes: Lasting<TsNode[]> | null;
      if (aliasSymbol !== null) {
        const file = aliasSymbol.file;
        const declarations = query(file, q => q.declarations(aliasSymbol.id));
        tsNodes = mappedList<NodeRef, TsNode>(declarations, item => TsNode.of(file, item)).all();
      } else {
        tsNodes = null;
      }
      const all: Lasting<Lasting<TsNode[]>[]> = tsNodes !== null ? [tsNodes] : [];
      const vec = pinned(new Vec<SourceFile>());
      for (const part of all) {
        for (const item of part) vec.push(item.getSourceFile());
      }
      return typeDeclaredInLib(vec.all());
    }
    case TypeOrValueSpecifierKind.Package: {
      const package_ = specifier.package_;
      const tySymbol = ty.getSymbol();
      return typeDeclaredInPackageDeclarationFile(package_.bytes(), tySymbol ?? ty.aliasSymbol(), program);
    }
  }
}

/** `typeMatchesSomeSpecifier(type, specifiers, program)` */
export function typeMatchesSomeSpecifier(ty: Type, specifiers: Lasting<TypeOrValueSpecifier[]>): boolean {
  return specifiers.some(x => typeMatchesSpecifier(ty, x));
}

/**
 * `valueMatchesSpecifier(node, specifier, program, type)`: true if `node`, an `Expr`, a `Pat` or an `Ident`, has
 * the name, and for a package specifier, if its type `ty` is also declared there.
 */
function valueMatchesSpecifier<U extends { getStaticName(): Bytes | null }>(node: U, specifier: TypeOrValueSpecifier, ty: Type): boolean {
  const staticName = node.getStaticName();
  if (!(staticName !== null && staticName.length !== 0)) return false;
  if (!includes_VecU8(typeOrValueSpecifierNames(specifier), staticName)) return false;
  if (specifier.kind === TypeOrValueSpecifierKind.Package) {
    const package_ = specifier.package_;
    const symbol = ty.getSymbol() ?? ty.aliasSymbol();
    return typeDeclaredInPackageDeclarationFile(package_.bytes(), symbol, ty.file);
  }
  return true;
}

/** `valueMatchesSomeSpecifier(node, specifiers, program, type)` */
export function valueMatchesSomeSpecifier<U extends { getStaticName(): Bytes | null }>(
  node: U,
  specifiers: Lasting<TypeOrValueSpecifier[]>,
  ty: Type,
): boolean {
  return specifiers.some(x => valueMatchesSpecifier(node, x, ty));
}
