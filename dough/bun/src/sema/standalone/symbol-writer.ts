"use on demand";
"use among threads";
import { Buf, utf8Of } from "../../../rust/buf.ts";
import { bytesNear } from "../../../rust/bytes.ts";
import { Ref, unreachable } from "../../../rust/core.ts";
import { firstIf, formatted } from "../../../rust/formatting.ts";
import { Vec, mappedList, partitionPoint, pinned, roomy, vecOf } from "../../../rust/vec.ts";
import { ch } from "dough";
import { type Cow, CowKind, cowDeref2, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import { KNOWN_default, anonymous_function, empty, export_equals, object_literal } from "../atom.ts";
import {
  type Decl,
  DeclKind,
  FnOwnerKind,
  SYM_FLAGS_CLASS_MEMBER,
  SYM_FLAGS_ENUM_MEMBER,
  SYM_FLAGS_TYPE_PARAMETER,
  type ScopeId,
  getValueOfDecl,
  scopeIdIsSome,
} from "../bind/index.ts";
import { type VisitedNode, enclosingScopeOfVisitedNode, visitedNodes } from "./visit-node.ts";
import { Enclosing } from "../check/enclosing-declaration.ts";
import { filesLocOfDeclaration, filesStartOfDeclaration, startInsideParentheses } from "../check/errors.ts";
import {
  EndOfChain,
  Meaning,
  accessibleAliasOfProperty,
  isExternalModuleSymbol,
  specifierForModuleSymbol,
  symbolChainEx,
} from "../check/errors-declaration-emit.ts";
import { atomText } from "../check/explain.ts";
import type { Checker } from "../check/flow.ts";
import { atoms, checkerBound, checkerHir } from "../check/index.ts";
import { declarationsOfMember } from "../check/late-bound.ts";
import {
  YieldModuleSymbol,
  nameOfFunctionExpression,
  nameOfObjectLiteral,
  nameOfTypeLiteral,
  propToString,
  pushAccess as checkPrintPushAccess,
  quoted,
  symbolOfMemberOwner,
  symbolToString,
} from "../check/print.ts";
import { declaringClass } from "../check/relate.ts";
import {
  type Declaration,
  DeclarationKind,
  type Found,
  FoundKind,
  FoundPropKind,
  SymbolFinder,
  type Undeclared,
  UndeclaredKind,
  equalsDeclaration,
  getValueOfDeclaration,
} from "../check/services/symbol-at-location.ts";
import { isMemberSymbol, typeOfProp } from "../check/shape.ts";
import { computeEcmaLineStarts, endOfTokenBefore } from "../check/spans.ts";
import {
  type ExprId,
  ExprKindTag,
  FLAGS_REPARSED,
  FileKind,
  PatKindTag,
  ResolutionMode,
  type TypeNodeId,
  fileInIsInJsdoc,
  fileInIsInWith,
} from "../hir.ts";
import { text as semaMessagesText } from "../messages.ts";
import { type FileId, OfFileId, type Sym } from "../program.ts";
import { basename } from "../resolve.ts";
import {
  MAPPER_ID_IDENTITY,
  PROP_FLAGS_WRITE_PARTIAL,
  Prop,
  type PropSource,
  PropSourceKind,
  equalsPropSource,
  propSourceCloneIn,
} from "../types.ts";
import { listDeref } from "../util.ts";

/** `typeWriterResult` */
export class SymbolAtLocation implements Value {
  constructor(
    readonly start: u32,
    readonly end: u32,
    /** `Symbol(C.m, Decl(a.ts, 3, 11))` */
    readonly symbolText: string,
  ) {}
}

/** `symbol.Parent` of a property. */
const enum PropertyParentKind {
  Symbol,
  /**
   * A function expression that has no `SymbolId`, identified by the name
   * `getNameOfSymbolAsWritten` returns for it.
   */
  Named,
}
type PropertyParent =
  { readonly kind: PropertyParentKind.Symbol; readonly value: Sym } | { readonly kind: PropertyParentKind.Named; readonly value: string };

/** `typeWriterWalker.getSymbols`, in no particular order. The file must have been checked, as in the harness. */
export function symbolsAtLocations(self: Checker, file: FileId): Vec<SymbolAtLocation> {
  "use inline";
  const nodes = pinned(visitedNodes(self, file));
  const writer = pinned(SymbolWriter.new(self, file));
  for (const node of nodes.all()) writer.writeSymbolOfVisitedNode(node);
  return writer.results.moved();
}

class SymbolWriter implements Value {
  constructor(
    readonly c: Checker,
    readonly file: FileId,
    readonly results: Inline<Pinned<Vec<SymbolAtLocation>>>,
    /** `ECMALineMap`, by file. */
    readonly lineStarts: Inline<Pinned<HashMap<FileId, Pinned<Vec<u32>>, typeof OfFileId>>>,
  ) {}

  static new(c: Checker, file: FileId): SymbolWriter {
    const capacity = checkerHir(c, file).exprs.length;
    return new SymbolWriter(c, file, /* results */ roomy<SymbolAtLocation>(capacity), /* lineStarts */ HashMap.default2(OfFileId));
  }

  /** `writeTypeOrSymbol`, in the walk for symbols. */
  writeSymbolOfVisitedNode(this: Pinned<SymbolWriter>, node: VisitedNode): void {
    const finder = pinned(new SymbolFinder(this.c, this.file));
    const found = finder.getSymbolAtVisitedNode(node.kind);
    if (found !== null) {
      const scope = enclosingScopeOfVisitedNode(this.c, this.file, node.kind);
      this.writeNode(node.start, node.end, scope, found);
    }
  }

  writeNode(this: Pinned<SymbolWriter>, start: u32, end: u32, scope: ScopeId, found: Found): void {
    const hir = checkerHir(this.c, this.file);
    // `NodeFlagsInWithStatement`, `NodeFlagsReparsed`
    if (fileInIsInWith(hir, start) || fileInIsInJsdoc(hir, start)) return;
    // Fall back to the file scope if the binder didn't record a scope.
    const scope2 = scopeIdIsSome(scope) ? scope : 0;
    let name: string;
    let declarations: Pinned<Vec<[u32, Declaration]>>;
    switch (found.kind) {
      case FoundKind.Symbol: {
        const symbol = found.value;
        const describeSymbol = this.describeSymbol(symbol, scope2);
        name = describeSymbol[0];
        declarations = describeSymbol[1];
        break;
      }
      case FoundKind.Property: {
        const prop = found.first;
        const prop2 = prop.kind === FoundPropKind.Existing ? prop.value : prop.value;
        const describeProperty = this.describeProperty(prop2, scope2);
        name = describeProperty[0];
        declarations = describeProperty[1];
        break;
      }
      case FoundKind.Properties: {
        const prop = found.first;
        // `propSet`
        const source = prop.source;
        const parts: Lasting<Pinned<Prop>[]> = source.kind === PropSourceKind.Intersected ? source.second : [];
        const props = pinned(new Vec<Pinned<Prop>>());
        for (const part of parts) {
          if ((part.flags & PROP_FLAGS_WRITE_PARTIAL) !== 0) continue;
          props.push(part);
        }
        if (props.length === 1) {
          const single = props.room[0];
          const describeProperty = this.describeProperty(single, scope2);
          name = describeProperty[0];
          declarations = describeProperty[1];
        } else {
          const describeProperties = this.describeProperties(props.all(), scope2);
          name = describeProperties[0];
          declarations = describeProperties[1];
        }
        break;
      }
      case FoundKind.Anonymous: {
        const { file, declaration } = found;
        name = this.nameOfAnonymousSymbol(file, declaration);
        declarations = vecOf([[file, declaration]]);
        break;
      }
      case FoundKind.Undeclared: {
        const undeclared = found.value;
        name = this.nameOfUndeclaredSymbol(undeclared);
        declarations = new Vec<[u32, Declaration]>();
        break;
      }
      case FoundKind.Prototype: {
        const class_ = found.value;
        name = this.qualifiedByParent({ kind: PropertyParentKind.Symbol, value: class_ }, "prototype", scope2);
        declarations = new Vec<[u32, Declaration]>();
        break;
      }
      case FoundKind.SyntheticDefault: {
        const module = found.value;
        const symbolChainForSymbolToString = lookupSymbolChainForSymbolToString(this.c, module, true, Enclosing.atScope(this.file, scope2));
        const startsWithGlobalThis = symbolChainForSymbolToString[0];
        let chain = symbolChainForSymbolToString[1];
        // `hasNonGlobalAugmentationExternalModuleSymbol`: a JSON file isn't an external
        // module, so it's printed. An import of it resolves to its `export =`, so no alias
        // refers to the file.
        const isJson = checkerHir(this.c, module.file).kind === FileKind.Json;
        if (isJson) chain = vecOf([module]);
        // `getSymbolChain`: "symbol is a module export=, so it kinda looks like it's own parent".
        const isItsOwnParent = isJson || this.c.files.export(module, export_equals) !== null;
        let name2: string = "default";
        if (chain.length !== 0) {
          name2 = this.symbolChainToString(startsWithGlobalThis, chain.all());
          if (!isItsOwnParent) {
            const ref = new Ref<string>(name2);
            ref.value = pushAccess(ref.value, "default", false);
            name2 = ref.value;
          }
        }
        name = name2;
        declarations = new Vec<[u32, Declaration]>();
        break;
      }
      case FoundKind.IndexSignature: {
        const { parent, declarations: declarations2 } = found;
        const x = this.qualifiedByParent(parent !== null ? { kind: PropertyParentKind.Symbol, value: parent } : null, "__index", scope2);
        const all = declarations2.all();
        const vec = pinned(new Vec<[u32, Declaration]>());
        vec.reserve(all.length);
        for (const item of all) vec.push([item[0], { kind: DeclarationKind.Bound, value: { kind: DeclKind.Member, value: item[1] } }]);
        name = x;
        declarations = vec;
        break;
      }
    }
    let symbolText: string = "";
    symbolText += "Symbol(";
    symbolText += name;
    const all = declarations.all();
    for (let count = 0; count < all.length; count++) {
      const [file, declaration] = all[count];
      if (count >= 5) {
        symbolText += ` ... and ${declarations.length - count} more`;
        break;
      }
      symbolText += ", ";
      const ref = new Ref<string>(symbolText);
      this.pushDeclaration(ref, file, declaration);
      symbolText = ref.value;
    }
    symbolText += utf8Of(ch(")"));
    this.results.push(new SymbolAtLocation(start, end, symbolText));
  }

  /** `getNameOfSymbolAsWritten` for a symbol that only `declaration` declares. */
  nameOfAnonymousSymbol(this: Pinned<SymbolWriter>, file: FileId, declaration: Declaration): string {
    const hir = checkerHir(this.c, file);
    switch (declaration.kind) {
      case DeclarationKind.Expression: {
        const e = declaration.value;
        if (hir.exprs[e].kind.kind === ExprKindTag.Fn) return semaMessagesText(nameOfFunctionExpression(this.c, file, e).bytes());
        return this.nameOfObjectLiteral(file, declaration.value);
      }
      case DeclarationKind.TypeNode: {
        const node = declaration.value;
        return this.nameOfTypeLiteral(file, node);
      }
      case DeclarationKind.ThisParameter: {
        const function_ = declaration.value;
        // `DeclarationNameToString`
        const kind = hir.pats[hir.params[hir.fns[function_].thisParam].pat].kind;
        if (kind.kind === PatKindTag.Ident) {
          const name = kind.value;
          return formatted(f => f.pad(cowDeref2(atoms(this.c).text(name))));
        }
        return "(Missing)";
      }
      case DeclarationKind.Bound:
        return "";
    }
  }

  nameOfUndeclaredSymbol(this: Pinned<SymbolWriter>, undeclared: Undeclared): string {
    switch (undeclared.kind) {
      case UndeclaredKind.Name: {
        const name = undeclared.value;
        return semaMessagesText(atomText(this.c, name).bytes());
      }
      case UndeclaredKind.Path: {
        const names = undeclared.value;
        const all = names.all();
        const path = mappedList<u32, Cow<string, string>>(all, item =>
          item === empty ? { kind: CowKind.Borrowed, value: "unknown" } : atoms(this.c).text(item),
        );
        return path
          .all()
          .map(x => cowDeref2<string>(x))
          .join(".");
      }
      case UndeclaredKind.Const:
        return "const";
      case UndeclaredKind.ImportMeta:
        return "ImportMetaExpression.meta";
      case UndeclaredKind.GlobalThis:
        return "globalThis";
    }
  }

  /** `getNameOfSymbolAsWritten` for the symbol of an object literal. */
  nameOfObjectLiteral(this: Pinned<SymbolWriter>, file: FileId, e: ExprId): string {
    "use inline";
    return semaMessagesText(nameOfObjectLiteral(this.c, file, e).bytes());
  }

  /** `getNameOfSymbolAsWritten` for the symbol of a type literal. */
  nameOfTypeLiteral(this: Pinned<SymbolWriter>, file: FileId, node: TypeNodeId): string {
    "use inline";
    return semaMessagesText(nameOfTypeLiteral(this.c, file, node).bytes());
  }

  declarationsOfSymbol(this: Pinned<SymbolWriter>, symbol: Sym): Vec<[FileId, Declaration]> {
    const files = this.c.files;
    const all = listDeref<[FileId, Decl]>(files.declsOf(symbol));
    if (all.length > 0) {
      const file = all[0][0];
      const first = all[0][1];
      if ((files.flags(symbol) & SYM_FLAGS_CLASS_MEMBER) !== 0) return this.declarationsOfMember(file, first);
    }
    const declarations = files.declsOf(symbol);
    const decls = listDeref<[FileId, Decl]>(declarations);
    const vec = pinned(new Vec<[u32, Declaration]>());
    vec.reserve(decls.length);
    for (const decl of decls) vec.push([decl[0], { kind: DeclarationKind.Bound, value: decl[1] }]);
    return vec.moved();
  }

  /** `getSymbolOfDeclaration(declaration).Declarations` */
  declarationsOfMember(this: Pinned<SymbolWriter>, file: FileId, declaration: Decl): Vec<[FileId, Declaration]> {
    const declarations = declarationsOfMember(this.c, file, declaration);
    const all = listDeref<[FileId, Decl]>(declarations);
    const vec = pinned(new Vec<[u32, Declaration]>());
    vec.reserve(all.length);
    for (const item of all) vec.push([item[0], { kind: DeclarationKind.Bound, value: item[1] }]);
    return vec.moved();
  }

  declarationsOfProperty(this: Pinned<SymbolWriter>, prop: Pinned<Prop>, depth: u32): Vec<[FileId, Declaration]> {
    const source = prop.source;
    let parts: Lasting<Pinned<Prop>[]>;
    switch (source.kind) {
      case PropSourceKind.Literal: {
        const { first: file, second: property } = source;
        return this.declarationsOfMember(file, { kind: DeclKind.Property, value: property });
      }
      case PropSourceKind.Symbol: {
        const symbol = source.value;
        return this.declarationsOfSymbol(symbol);
      }
      case PropSourceKind.Intersected: {
        const sourceParts = source.second;
        parts = sourceParts;
        break;
      }
      case PropSourceKind.Copy: {
        const sourceParts = source.second;
        parts = sourceParts;
        break;
      }
      case PropSourceKind.ReverseMapped: {
        const sourceParts = source.second;
        parts = sourceParts;
        break;
      }
      case PropSourceKind.Mapped: {
        const declarations = pinned(new Vec<[u32, Declaration]>());
        for (const part of prop.declaredByModifiersProperty()) declarations.add(this.declarationsOfProperty(part, depth).all());
        return declarations.moved();
      }
      default:
        return new Vec<[u32, Declaration]>();
    }
    const declarations = pinned(new Vec<[u32, Declaration]>());
    for (const part of parts) declarations.add(this.declarationsOfProperty(part, depth).all());
    return declarations.moved();
  }

  /** `symbol.Parent` of a property. A type literal's or an object literal's symbol is never printed. */
  parentOfProperty(this: Pinned<SymbolWriter>, prop: Pinned<Prop>): PropertyParent | null {
    const source = prop.source;
    let file: u32;
    let member: u32;
    if (source.kind === PropSourceKind.Symbol) {
      const symbol = source.value;
      const valueDeclaration = this.c.files.valueDeclaration(symbol);
      if (valueDeclaration === null) return null;
      if (valueDeclaration[1].kind === DeclKind.Member) {
        const valueDeclarationFile = valueDeclaration[0];
        const member2 = getValueOfDecl(valueDeclaration[1]);
        file = valueDeclarationFile;
        member = member2;
      } else {
        if (valueDeclaration[1].kind === DeclKind.Expando) {
          const file = valueDeclaration[0];
          const first = getValueOfDecl(valueDeclaration[1]);
          // `bindExpandoPropertyAssignment`
          const bound = checkerBound(this.c, file);
          const files = this.c.files;
          const parent = bound.symbol(bound.symbolOfExpr(first)).parent;
          const owner = bound.symbol(parent);
          const x = owner.decls[0];
          if (owner.name === anonymous_function && x.kind === DeclKind.Fn) {
            const function_ = x.value;
            const boundOwner = bound.fns[function_].owner;
            if (boundOwner.kind !== FnOwnerKind.Expr) return null;
            const e = boundOwner.value;
            return { kind: PropertyParentKind.Named, value: semaMessagesText(nameOfFunctionExpression(this.c, file, e).bytes()) };
          }
          if (owner.name === object_literal) return null;
          return { kind: PropertyParentKind.Symbol, value: files.sym(file, parent) };
        }
        const sym = declaringClass(this.c, prop);
        return sym !== null ? { kind: PropertyParentKind.Symbol, value: sym } : null;
      }
    } else {
      if (source.kind === PropSourceKind.Copy && source.third) {
        const of = source.second;
        return this.parentOfProperty(of[0]);
      }
      return null;
    }
    const sym = symbolOfMemberOwner(this.c, file, member);
    return sym !== null ? { kind: PropertyParentKind.Symbol, value: sym } : null;
  }

  /** `Decl(a.ts, 3, 11)` */
  pushDeclaration(this: Pinned<SymbolWriter>, text: Ref<string>, file: FileId, declaration: Declaration): void {
    const path = this.c.files.module(file).path.pretty;
    const fileName = semaMessagesText(basename(path));
    text.value += "Decl(";
    text.value += fileName;
    // `isDefaultLibraryFile`
    if (fileName.startsWith("lib.") && fileName.endsWith(".d.ts")) {
      text.value += ", --, --)";
      return;
    }
    const pos = this.posOfDeclaration(file, declaration);
    const [line, character]: [usize, usize] = this.lineAndCharacter(file, pos);
    text.value += `, ${line}, ${character})`;
  }

  /** `declaration.Pos()` */
  posOfDeclaration(this: Pinned<SymbolWriter>, file: FileId, declaration: Declaration): u32 {
    const hir = checkerHir(this.c, file);
    // The first token's start and the declaration's flags.
    let start: u32;
    let flags: u32;
    switch (declaration.kind) {
      case DeclarationKind.Bound: {
        const decl = declaration.value;
        const loc = filesLocOfDeclaration(this.c.files, file, decl);
        if (loc !== null) return loc.pos;
        const startOfDeclaration2 = filesStartOfDeclaration(this.c.files, file, decl);
        const declFlags =
          decl.kind === DeclKind.Fn ? hir.fns[decl.value].flags : decl.kind === DeclKind.TypeParam ? hir.typeParams[decl.value].flags : 0;
        start = startOfDeclaration2;
        flags = declFlags;
        break;
      }
      case DeclarationKind.Expression: {
        const e = declaration.value;
        start = startInsideParentheses(this.c, file, e);
        flags = 0;
        break;
      }
      case DeclarationKind.TypeNode: {
        const node = declaration.value;
        start = hir.types[node].pos;
        flags = 0;
        break;
      }
      case DeclarationKind.ThisParameter: {
        const function_ = declaration.value;
        const this_ = hir.params[hir.fns[function_].thisParam];
        start = this_.pos;
        flags = this_.flags;
        break;
      }
    }
    // `Pos()` is the end of the previous token. `finishReparsedNode`: a node synthesized from a
    // JSDoc tag has the tag's position, and the JSDoc comment scanner has no trivia.
    if ((flags & FLAGS_REPARSED) !== 0) return start;
    return endOfTokenBefore(this.c, file, start);
  }

  /** `GetECMALineAndUTF16CharacterOfPosition` */
  lineAndCharacter(this: Pinned<SymbolWriter>, file: FileId, pos: u32): [usize, usize] {
    const text = cowDeref_U8s(checkerHir(this.c, file).text);
    const starts = this.lineStarts.getOrInsertWith(file, () => computeEcmaLineStarts(text));
    const line = partitionPoint(starts.room, 0, starts.length, given => given <= pos) - 1;
    const to = Math.min(pos, text.length);
    const from = Math.min(starts.room[line], to);
    let sum: usize = 0;
    for (let i = from; i < to; i++) sum += utf16Length(text[i]);
    return [line, sum];
  }

  describeSymbol(this: Pinned<SymbolWriter>, symbol: Sym, at: ScopeId): [string, Pinned<Vec<[FileId, Declaration]>>] {
    // `lookupSymbolChainWorker`
    const flags = this.c.files.flags(symbol);
    const isTypeParameter = (flags & SYM_FLAGS_TYPE_PARAMETER) !== 0;
    let startsWithGlobalThis: boolean;
    let chain: Pinned<Vec<Sym>>;
    if (isTypeParameter) {
      startsWithGlobalThis = false;
      chain = vecOf([symbol]);
    } else {
      const symbolChainForSymbolToString = lookupSymbolChainForSymbolToString(this.c, symbol, false, Enclosing.atScope(this.file, at));
      startsWithGlobalThis = symbolChainForSymbolToString[0];
      chain = symbolChainForSymbolToString[1];
    }
    return [this.symbolChainToString(startsWithGlobalThis, chain.all()), this.declarationsOfSymbol(symbol)];
  }

  describeProperty(this: Pinned<SymbolWriter>, prop: Pinned<Prop>, at: ScopeId): [string, Pinned<Vec<[FileId, Declaration]>>] {
    // A member is handled as a property because `describeSymbol` can't reach it.
    const propSource = prop.source;
    switch (propSource.kind) {
      case PropSourceKind.Symbol: {
        const symbol = propSource.value;
        if (!isMemberSymbol(this.c, symbol)) return this.describeSymbol(symbol, at);
        break;
      }
      case PropSourceKind.Copy:
        if (propSource.third) {
          const of = propSource.second;
          if (of.length === 1) return this.describeProperty(of[0], at);
        }
        break;
      case PropSourceKind.Intersected: {
        const parts = propSource.second;
        // `isInstantiation`: instantiations of one property that have the same type are one property.
        const propSet = pinned(new Vec<Pinned<Prop>>());
        for (const part of parts) {
          if (propSet.length > 0) {
            const single = propSet.room[0];
            if (
              equalsPropSource(single.source, part.source) &&
              typeOfProp(this.c, single, MAPPER_ID_IDENTITY) === typeOfProp(this.c, part, MAPPER_ID_IDENTITY)
            )
              continue;
          }
          propSet.push(part.cloneIn());
        }
        if (propSet.length === 1) {
          const single = propSet.room[0];
          // A copy has the name, parent and declarations of the symbol it was copied from.
          return this.describeProperty(single, at);
        }
        return this.describeProperties(vecOf(propSet.all().slice()).all(), at);
      }
    }
    const declarations = pinned(this.declarationsOfProperty(prop, 0));
    const alias = accessibleAliasOfProperty(this.c, prop, Enclosing.atScope(this.file, at));
    if (alias !== null) return [this.symbolChainToString(false, [alias]), declarations];
    // `getNameOfSymbolAsWritten`: the name's source text in the first declaration.
    const fileId = declarations.length > 0 ? declarations.room[0] : null;
    let source: PropSource;
    if (
      fileId !== null &&
      fileId[1].kind === DeclarationKind.Bound &&
      (getValueOfDeclaration(fileId[1]).kind === DeclKind.Member || getValueOfDeclaration(fileId[1]).kind === DeclKind.ParameterProperty)
    ) {
      const file = fileId[0];
      const decl = getValueOfDeclaration(fileId[1]);
      const symbol = checkerBound(this.c, file).symbolOfDeclaration(decl);
      source = { kind: PropSourceKind.Symbol, value: this.c.files.sym(file, symbol) };
    } else if (fileId !== null && fileId[1].kind === DeclarationKind.Bound && getValueOfDeclaration(fileId[1]).kind === DeclKind.Property) {
      const file = fileId[0];
      const property = getValueOfDecl(getValueOfDeclaration(fileId[1]));
      source = { kind: PropSourceKind.Literal, first: file, second: property };
    } else {
      source = propSourceCloneIn(prop.source);
    }
    const base = pinned(prop.cloneIn());
    const name = semaMessagesText(propToString(this.c, new Prop(base.name, base.flags, source, base.mapper, base.nameType)).bytes());
    // `lookupSymbolChainWorker`: `class C<T> { T: number }` is one symbol, and a type parameter isn't qualified.
    const x = declarations.all().some(([, x3]) => {
      return x3.kind === DeclarationKind.Bound && x3.value.kind === DeclKind.TypeParam;
    });
    const parent = x ? null : this.parentOfProperty(prop);
    return [this.qualifiedByParent(parent, name, at), declarations];
  }

  /** `createUnionOrIntersectionProperty`: all the declarations, and the value declaration's parent if there's only one. */
  describeProperties(
    this: Pinned<SymbolWriter>,
    props: Lasting<Pinned<Prop>[]>,
    at: ScopeId,
  ): [string, Pinned<Vec<[FileId, Declaration]>>] {
    const declarations = pinned(new Vec<[u32, Declaration]>());
    let firstValueDeclaration: [FileId, Declaration] | null = null;
    let hasNonUniformValueDeclaration: boolean = false;
    for (const prop of props) {
      const own = pinned(this.declarationsOfProperty(prop, 0));
      const known = firstValueDeclaration;
      if (known === null && own.length > 0) {
        const first = own.room[0];
        firstValueDeclaration = first;
      } else if (known !== null && own.length > 0) {
        const first = own.room[0];
        if (!(known[0] === first[0] && equalsDeclaration(known[1], first[1]))) hasNonUniformValueDeclaration = true;
      }
      declarations.add(own.all());
    }
    if (props.length === 0) return ["", declarations];
    const first = props[0];
    const name = semaMessagesText(propToString(this.c, first).bytes());
    const parent = hasNonUniformValueDeclaration ? null : this.parentOfProperty(first);
    return [this.qualifiedByParent(parent, name, at), declarations];
  }

  /**
   * `getSymbolChain` for a symbol that isn't in any symbol table: its parent's chain followed by
   * `name`.
   */
  qualifiedByParent(this: Pinned<SymbolWriter>, parent: PropertyParent | null, name: string, at: ScopeId): string {
    if (parent === null) return name;
    let x: string;
    if (parent !== null && parent.kind === PropertyParentKind.Named) {
      x = parent.value;
    } else {
      if (!(parent !== null && parent.kind === PropertyParentKind.Symbol)) unreachable();
      const parent2 = parent.value;
      const [startsWithGlobalThis, chain]: [boolean, Pinned<Vec<Sym>>] = lookupSymbolChainForSymbolToString(
        this.c,
        parent2,
        true,
        Enclosing.atScope(this.file, at),
      );
      if (chain.length === 0) return name;
      x = this.symbolChainToString(startsWithGlobalThis, chain.all());
    }
    let text = x;
    text = pushAccess(text, name, false);
    return text;
  }

  /** `createExpressionFromSymbolChain` */
  symbolChainToString(this: Pinned<SymbolWriter>, startsWithGlobalThis: boolean, chain: Lasting<Sym[]>): string {
    let text: string = "";
    if (startsWithGlobalThis) text += "globalThis";
    for (let index = 0; index < chain.length; index++) {
      const symbol = chain[index];
      const isInitial = index === 0 && !startsWithGlobalThis;
      const name = this.getNameOfSymbolAsWritten(symbol, isInitial);
      if (isInitial) {
        text = name;
      } else {
        const isEnumMember = (this.c.files.flags(symbol) & SYM_FLAGS_ENUM_MEMBER) !== 0;
        text = pushAccess(text, name, isEnumMember);
      }
    }
    return text;
  }

  /**
   * `getNameOfSymbolAsWritten`, or the specifier `createExpressionFromSymbolChain` prints for an
   * external module. `isInitial` is `FlagsInInitialEntityName`.
   */
  getNameOfSymbolAsWritten(this: Pinned<SymbolWriter>, symbol: Sym, isInitial: boolean): string {
    const isDefaultExport = this.c.files.symbol(symbol).name === KNOWN_default;
    // `isDefaultBindingContext`, at file granularity.
    if (isDefaultExport && (!isInitial || symbol.file !== this.file)) return "default";
    const name = semaMessagesText(symbolToString(this.c, symbol).bytes());
    // `startsWithSingleOrDoubleQuote`: a function that `declare module "m" {}` augments keeps
    // its own name.
    if (firstIf(name, [ch('"'), ch("'")]) !== "\u0100" && isExternalModuleSymbol(this.c, symbol)) {
      const at = Enclosing.atScope(this.file, 0);
      const specifier = pinned(specifierForModuleSymbol(this.c, symbol, at, ResolutionMode.None));
      // `getSpecifierForModuleSymbol`: without a file, `StripQuotes(symbol.Name)` (`isAmbientModuleSymbolName`).
      if (specifier.length !== 0) return semaMessagesText(quoted(specifier.bytes(), ch('"'), true).bytes());
    }
    return name;
  }
}

/** `print::pushAccess` */
function pushAccess(text: string, name: string, isEnumMember: boolean): string {
  "use inline";
  const access = pinned(new Buf());
  checkPrintPushAccess(access, bytesNear(name), isEnumMember, true);
  text += semaMessagesText(access.bytes());
  return text;
}

/**
 * Returns the number of UTF-16 code units in the character whose UTF-8 encoding contains `byte`.
 * The whole count is attributed to the first byte, so continuation bytes return 0.
 */
function utf16Length(byte: u8): usize {
  if (byte >= 128 && byte <= 191) return 0;
  switch (byte) {
    case 240:
    case 241:
    case 242:
    case 243:
    case 244:
    case 245:
    case 246:
    case 247:
    case 248:
    case 249:
    case 250:
    case 251:
    case 252:
    case 253:
    case 254:
    case 255:
      return 2;
  }
  return 1;
}

/**
 * `lookupSymbolChain` as `symbolToExpression` calls it for `symbolToStringEx(symbol, enclosingDeclaration, SymbolFlagsNone,
 * ..)`, without `yieldModuleSymbol`. Returns whether the chain starts with `globalThis`, and the rest of the chain.
 * `isParent` means `symbol` is the parent of a symbol that isn't in any symbol table, so `endOfChain` is false and the
 * meaning is `SymbolFlagsNamespace`. The chain is then empty if `symbol` has no printable name.
 */
function lookupSymbolChainForSymbolToString(self: Checker, symbol: Sym, isParent: boolean, at: Enclosing): [boolean, Pinned<Vec<Sym>>] {
  let meaning: Meaning;
  let endOfChain: EndOfChain;
  if (isParent) {
    meaning = Meaning.Namespace;
    endOfChain = EndOfChain.No;
  } else {
    meaning = Meaning.None;
    endOfChain = EndOfChain.Yes;
  }
  const chain = pinned(symbolChainEx(self, symbol, at, meaning, YieldModuleSymbol.No, endOfChain));
  const startsWithGlobalThis = chain.length > 1 && chain.room[0].equals(self.files.globalThisSymbol);
  if (startsWithGlobalThis) chain.remove(0);
  return [startsWithGlobalThis, chain];
}
