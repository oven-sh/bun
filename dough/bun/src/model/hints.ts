"use on demand";
"use among threads";
import { Buf, concat, indexOfChar, stripPrefix, trimAsciiStart, twoBytes } from "../../rust/buf.ts";
import {
  type Bytes,
  NOTHING,
  endsWithText,
  isAsciiAlphanumeric,
  isAsciiDigit,
  isSame,
  isText,
  startsWith,
  startsWithText,
} from "../../rust/bytes.ts";
import { holdsFor, orderOf } from "../../rust/core.ts";
import { anyFrom, positionFrom } from "../../rust/lists.ts";
import { Vec, only, pinned, vecOf } from "../../rust/vec.ts";
import { bitOf, ch, letters, subarray } from "dough";
import { CheckCommandOptions as Options, PathsKind, checkCommandRequest, reject, withPages, workingDirectory } from "../ahead.ts";
import { ThrownErrorError } from "../bun-core/error.ts";
import { parseDecimal } from "../bun-core/fmt.ts";
import { usizeTryFromTryFrom, usizeTryFromWide } from "../common/answers.ts";
import { OfBuf } from "../common/manuals.ts";
import { cowDeref_U8s } from "./alloc/borrow.ts";
import { BTreeMap, Values, mapAfter } from "./alloc/collections/btree/map.ts";
import { exit } from "./core.ts";
import { flush, writer } from "./core/output.ts";
import { HashMap } from "./std/collections/hash/map.ts";
import type { Checker } from "../sema/check/flow.ts";
import { checkerHir, checkerTypes } from "../sema/check/index.ts";
import {
  servicesContextualType,
  servicesFileInfo,
  servicesNode,
  servicesNodeChild,
  servicesNodeChildren,
  servicesNodeKind,
  servicesNodeModifierFlags,
  servicesNodeParent,
  servicesNodeSourceText,
  servicesNodeSpan,
  servicesResolvedSignature,
  servicesSignatureFromDeclaration,
  servicesTypeFromTypeNode,
  withServices,
  withServices_UnitFn,
} from "../sema/check/services.ts";
import { servicesSymbolAtLocation, servicesSymbolOfType } from "../sema/check/services/symbol-at-location.ts";
import type { Services } from "../sema/check/services/symbols.ts";
import { servicesTypeAtLocation } from "../sema/check/services/type-at-location.ts";
import {
  servicesAliasSymbol,
  servicesAliasTypeArguments,
  servicesBaseTypes,
  servicesConstituents,
  servicesIndexInfosOfType,
  servicesIsRelated,
  servicesObjectFlags,
  servicesSignaturesOfType,
  servicesStructure,
  servicesTupleInfo,
  servicesTypeArguments,
  servicesTypeFlags,
  servicesTypeOp,
  servicesTypeTest,
  servicesTypeToString,
} from "../sema/check/services/types.ts";
import {
  CHECK_FLAGS_MAPPED,
  CHECK_FLAGS_READONLY,
  Child,
  ELEMENT_FLAGS_OPTIONAL,
  ELEMENT_FLAGS_REQUIRED,
  ELEMENT_FLAGS_REST,
  ELEMENT_FLAGS_VARIABLE,
  Location,
  MODIFIER_FLAGS_READONLY,
  NodeRef,
  OBJECT_FLAGS_CLASS,
  OBJECT_FLAGS_INTERFACE,
  OBJECT_FLAGS_REFERENCE,
  Relation,
  RowKind,
  SYMBOL_FLAGS_ACCESSOR,
  SYMBOL_FLAGS_CLASS,
  SYMBOL_FLAGS_ENUM,
  SYMBOL_FLAGS_INTERFACE,
  SYMBOL_FLAGS_MODULE,
  SYMBOL_FLAGS_OPTIONAL,
  SYMBOL_FLAGS_VARIABLE,
  SignatureKind,
  StructureKind,
  type SymbolRef,
  TYPE_FLAGS_ANY,
  TYPE_FLAGS_BOOLEAN,
  TYPE_FLAGS_CONDITIONAL,
  TYPE_FLAGS_ENUM_LITERAL,
  TYPE_FLAGS_INDEX,
  TYPE_FLAGS_INDEXED_ACCESS,
  TYPE_FLAGS_INSTANTIABLE_NON_PRIMITIVE,
  TYPE_FLAGS_INTERSECTION,
  TYPE_FLAGS_LITERAL,
  TYPE_FLAGS_NEVER,
  TYPE_FLAGS_NUMBER_LITERAL,
  TYPE_FLAGS_OBJECT,
  TYPE_FLAGS_PRIMITIVE,
  TYPE_FLAGS_STRING_MAPPING,
  TYPE_FLAGS_SUBSTITUTION,
  TYPE_FLAGS_TEMPLATE_LITERAL,
  TYPE_FLAGS_UNION,
  TYPE_FLAGS_UNION_OR_INTERSECTION,
  TYPE_FLAGS_UNKNOWN,
  TYPE_FORMAT_FLAGS_DEFAULT,
  TYPE_FORMAT_FLAGS_NO_TRUNCATION,
  TypeOp,
  TypeTest,
} from "../sema/check/services/vocabulary.ts";
import { Provided } from "../sema/driver/host.ts";
import { PlanOptions, Request, TaskSize, checkProvidedThen_UnitFn, parseCommandLine } from "../sema/driver/index.ts";
import { Kind, type Node, nodeIsNone, nodeIsSome } from "../sema/node.ts";
import type { FileId } from "../sema/program.ts";
import { SigDataKind, type SigId, type TypeId } from "../sema/types.ts";
import { GuardedBy } from "../threading/guarded.ts";

class Evolving implements Value {
  constructor(
    readonly symbol: SymbolRef,
    readonly name: NodeRef,
    readonly isList: boolean,
    readonly seen: Pinned<Vec<TypeId>>,
  ) {}
}

class Writer implements Value {
  constructor(
    readonly file: FileId,
    public at: NodeRef,
    readonly open: Inline<Pinned<Vec<TypeId>>>,
    /** They contain themselves, and have no name */
    readonly endless: Inline<Pinned<Vec<TypeId>>>,
    public steps: u32,
    /** The type parameters of the signatures that are being written */
    readonly erased: Inline<Pinned<Vec<TypeId>>>,
    /** To compare types by what they hold: no names, and nothing is readonly */
    public isBare: boolean,
    /** What depends on type parameters is replaced by the most that it can be */
    public isRough: boolean,
    readonly evolving: Inline<Pinned<Vec<Evolving>>>,
    /** With the signature that has been chosen, and its type parameters */
    readonly generic: Inline<Pinned<Vec<[NodeRef, SigId, Pinned<Vec<TypeId>>]>>>,
    /** By byte, unless all is ASCII */
    readonly units: Inline<Pinned<Vec<u32>>>,
    readonly out: Inline<Pinned<Buf>>,
  ) {}

  printed(this: Pinned<Writer>, s: Pinned<Services>, ty: TypeId, out: Pinned<Buf>): boolean {
    "use inline";
    const text = pinned(servicesTypeToString(s, ty, this.at, TYPE_FORMAT_FLAGS_DEFAULT | TYPE_FORMAT_FLAGS_NO_TRUNCATION));
    out.add(text.bytes());
    return indexOfChar(text.bytes(), 10) === null;
  }

  list(this: Pinned<Writer>, s: Pinned<Services>, types: Lasting<TypeId[]>, between: Bytes, out: Pinned<Buf>): boolean {
    for (let i = 0; i < types.length; i++) {
      const each = types[i];
      if (i > 0) out.add(between);
      const needsNone = types.length === 1 && isText(between, "|");
      if (!needsNone) out.push(ch("("));
      if (!this.write(s, each, false, out)) return false;
      if (!needsNone) out.push(ch(")"));
    }
    return true;
  }

  named(this: Pinned<Writer>, s: Pinned<Services>, symbol: SymbolRef, arguments_: Lasting<TypeId[]>, out: Pinned<Buf>): boolean {
    const name = s.symbolInfo(symbol).name;
    const all = s.declarations(symbol);
    if (all.length === 0) return false;
    const declaration = all[0];
    const info = servicesFileInfo(s, declaration.file);
    const isFar = declaration.file !== this.file && !info.isDeclarationFile;
    if (!isName(name)) return false;
    if (isFar) {
      out.addShort(0x3c6d6f726624n, 6);
      if (!quote(info.fileName, out)) return false;
      out.push(ch(","));
    }
    const block = new NodeRef(declaration.file, servicesNodeParent(s, declaration));
    if (servicesNodeKind(s, block) === Kind.ModuleBlock && !info.isDeclarationFile) {
      const namespace = new NodeRef(block.file, servicesNodeParent(s, block));
      const around = new NodeRef(block.file, servicesNodeChild(s, namespace, Child.Name));
      out.add(servicesNodeSourceText(s, around));
      out.push(ch("."));
    }
    out.add(name);
    if (arguments_.length !== 0) {
      out.push(ch("<"));
      if (!this.list(s, arguments_, letters(","), out)) return false;
      out.push(ch(">"));
    }
    if (isFar) out.push(ch(">"));
    return true;
  }

  isOpen(this: Pinned<Writer>, s: Pinned<Services>, ty: TypeId, depth: u32): boolean {
    const flags = servicesTypeFlags(s, ty);
    if ((flags & (TYPE_FLAGS_INSTANTIABLE_NON_PRIMITIVE | TYPE_FLAGS_INDEX)) !== 0) return true;
    return depth < 4 && servicesConstituents(s, ty).some(x => this.isOpen(s, x, (depth + 1) >>> 0));
  }

  /** The alias says it in words that the compiler knows. */
  isPlainAlias(this: Pinned<Writer>, s: Pinned<Services>, alias: SymbolRef, isGeneric: boolean): boolean {
    const all = s.declarations(alias);
    if (all.length === 0) return false;
    const declaration = all[0];
    if (servicesFileInfo(s, declaration.file).isDefaultLibrary) return false;
    const around = new NodeRef(declaration.file, servicesNodeParent(s, declaration));
    if (servicesNodeKind(s, around) === Kind.Block) {
      const span = servicesNodeSpan(s, around);
      const nodeSpan2 = servicesNodeSpan(s, this.at);
      const [begins, ends] = span;
      const at = nodeSpan2[0];
      if (isGeneric || around.file !== this.at.file || at < begins || at >= ends) return false;
    }
    const node = servicesNodeChild(s, declaration, Child.Type);
    const kind = servicesNodeKind(s, new NodeRef(declaration.file, node));
    let holds = !isGeneric;
    if (!holds) {
      switch (kind) {
        case Kind.UnionType:
        case Kind.TypeLiteral:
        case Kind.FunctionType:
        case Kind.ArrayType:
        case Kind.TupleType:
          holds = true;
          break;
        default:
          holds = false;
      }
    }
    return holds;
  }

  signature(this: Pinned<Writer>, s: Pinned<Services>, signature: SigId, out: Pinned<Buf>): boolean {
    const info = s.signatureInfo(signature);
    if (info.typeParameters.length !== 0) {
      const x = info.typeParameters[0];
      if (!this.erased.all().includes(x)) {
        const depth = this.erased.length;
        const wasRough = this.isRough;
        this.isRough = true;
        this.erased.add(info.typeParameters);
        const fits = this.signature(s, signature, out);
        this.erased.truncate(depth);
        this.isRough = wasRough;
        return fits;
      }
    }
    out.push(ch("("));
    const all = info.parameters;
    for (let i = 0; i < all.length; i++) {
      const parameter = all[i];
      const isOptional = (s.symbolInfo(parameter).flags & SYMBOL_FLAGS_OPTIONAL) !== 0;
      let isRest: boolean = false;
      let isOptional2 = isOptional;
      const declaration = s.valueDeclaration(parameter);
      if (declaration !== null) {
        for (const node of servicesNodeChildren(s, declaration)) {
          const kind = servicesNodeKind(s, new NodeRef(declaration.file, node));
          isRest ||= kind === Kind.DotDotDotToken;
          isOptional2 ||= kind === Kind.QuestionToken;
        }
        const more = startsWithText(servicesNodeSourceText(s, declaration), "...");
        isRest ||= more;
        const more2 = nodeIsSome(servicesNodeChild(s, declaration, Child.Initializer));
        isOptional2 ||= more2;
      }
      const holds = i + 1 === info.parameters.length && isText(s.symbolInfo(parameter).name, "args");
      if (holds && info.declaration !== null && servicesFileInfo(s, info.declaration.file).isDefaultLibrary) isRest = true;
      if (i > 0) out.push(ch(","));
      if (isRest) out.addShort(0x2e2e2en, 3);
      out.push(ch("p"));
      out.addText(String(i));
      out.add(isOptional2 && !isRest ? letters("?:") : letters(":"));
      const ty = s.typeOfSymbol(parameter);
      if (!this.write(s, ty, false, out)) return false;
    }
    out.addShort(0x3e3d29n, 3);
    return this.write(s, s.returnTypeOfSignature(signature), false, out);
  }

  /** The compiler makes one function type of a union of them. */
  signatures(this: Pinned<Writer>, s: Pinned<Services>, calls: Lasting<SigId[]>, out: Pinned<Buf>): boolean {
    if (calls.length === 1) {
      const call = calls[0];
      return this.signature(s, call, out);
    }
    for (let i = 0; i < calls.length; i++) {
      const call = calls[i];
      out.add(i > 0 ? letters("|(") : letters("("));
      if (calls.length > 8 || !this.signature(s, call, out)) return false;
      out.push(ch(")"));
    }
    return true;
  }

  members(this: Pinned<Writer>, s: Pinned<Services>, ty: TypeId, out: Pinned<Buf>): boolean {
    const calls = servicesSignaturesOfType(s, ty, SignatureKind.Call);
    const properties = s.propertiesOfType(ty);
    const indexes = servicesIndexInfosOfType(s, ty);
    const all = servicesSignaturesOfType(s, ty, SignatureKind.Construct);
    if (all.length > 0) {
      const makes = all[0];
      out.addShort(0x3e3d292877656en, 7);
      return this.write(s, s.returnTypeOfSignature(makes), false, out);
    }
    if (calls.length !== 0 && properties.length === 0) return this.signatures(s, calls, out);
    out.push(ch("{"));
    if (calls.length !== 0) {
      out.addShort(0x3a22292822n, 5);
      if (!this.signatures(s, calls, out)) return false;
      out.push(ch(";"));
    }
    for (const property of properties) {
      const info = s.symbolInfo(property);
      if ((info.flags & SYMBOL_FLAGS_ACCESSOR) !== 0 && this.isInLiteral(s, property)) {
        if (!this.accessors(s, property, out)) return false;
        continue;
      }
      let isReadonly: boolean = (info.checkFlags & CHECK_FLAGS_READONLY) !== 0;
      if ((info.checkFlags & CHECK_FLAGS_MAPPED) === 0) {
        const declaration = s.valueDeclaration(property);
        if (declaration !== null) {
          const more = (servicesNodeModifierFlags(s, declaration) & MODIFIER_FLAGS_READONLY) !== 0;
          isReadonly ||= more;
        }
      }
      const isNested = isReadonly && this.isInNestedLiteral(s, property);
      if (isReadonly && !this.isBare && !isNested) out.addText("readonly ");
      if (startsWithText(info.name, "__@")) {
        const it = s.valueDeclaration(property);
        const text = it !== null ? servicesNodeSourceText(s, it) : NOTHING;
        const bytess: Lasting<Bytes[]> = [letters("iterator"), letters("asyncIterator"), letters("dispose"), letters("asyncDispose")];
        let known: Bytes | null = null;
        for (const item of bytess) {
          const key = pinned(concat(letters("[Symbol."), item, letters("]")));
          if (text.length >= key.length) {
            const end = Math.min(text.length - key.length, 8) + 1;
            if (anyFrom(0, end, i => startsWith(text.subarray(i), key.bytes()))) {
              known = item;
              break;
            }
          }
        }
        if (known === null) return false;
        quote(concat(letters("@@"), known).bytes(), out);
      } else if (!quote(info.name, out)) {
        return false;
      }
      out.add((info.flags & SYMBOL_FLAGS_OPTIONAL) !== 0 ? letters("?:") : letters(":"));
      const ofProperty = s.typeOfSymbol(property);
      const isTag =
        (servicesTypeFlags(s, ofProperty) & (TYPE_FLAGS_NUMBER_LITERAL | TYPE_FLAGS_ENUM_LITERAL)) !== 0 &&
        (servicesTypeFlags(s, ofProperty) & TYPE_FLAGS_UNION) === 0;
      if (
        !(isNested
          ? this.widened(s, ofProperty, true, out)
          : isTag
            ? this.printed(s, ofProperty, out)
            : this.write(s, ofProperty, false, out))
      )
        return false;
      out.push(ch(";"));
    }
    for (const index of indexes) {
      out.addShort(0x3a79656b5bn, 5);
      if (!this.write(s, index.keyType, false, out)) return false;
      out.addShort(0x3a5dn, 2);
      if (!this.write(s, index.ty, false, out)) return false;
      out.push(ch(";"));
    }
    out.push(ch("}"));
    return true;
  }

  tuple(this: Pinned<Writer>, s: Pinned<Services>, ty: TypeId, out: Pinned<Buf>): boolean {
    const info = servicesTupleInfo(s, ty);
    if (info === null) return false;
    const flags = info.elementFlags;
    const parts = servicesTypeArguments(s, ty);
    const rows = subarray(parts, 0, flags.length);
    if (info.readonly && rows.length !== 0 && flags.every(x => (x & ELEMENT_FLAGS_REQUIRED) !== 0) && rows.every(x => this.isRow(s, x)))
      return this.unionOfWidened(s, rows, false, out);
    out.push(ch("["));
    for (let i = 0; i < flags.length; i++) {
      const flag = flags[i];
      if (i > 0) out.push(ch(","));
      if ((flag & ELEMENT_FLAGS_VARIABLE) !== 0) out.addShort(0x2e2e2en, 3);
      if (!this.list(s, subarray(parts, i, i + 1), NOTHING, out)) return false;
      if ((flag & ELEMENT_FLAGS_REST) === ELEMENT_FLAGS_REST) out.addShort(0x5d5bn, 2);
      else if ((flag & ELEMENT_FLAGS_OPTIONAL) === ELEMENT_FLAGS_OPTIONAL) out.push(ch("?"));
    }
    out.push(ch("]"));
    return true;
  }

  object(this: Pinned<Writer>, s: Pinned<Services>, ty: TypeId, out: Pinned<Buf>): boolean {
    const flags = servicesObjectFlags(s, ty);
    if (servicesTypeTest(s, TypeTest.Tuple, ty)) return this.tuple(s, ty, out);
    const symbol = servicesSymbolOfType(s, ty);
    if (servicesTypeTest(s, TypeTest.Array, ty)) {
      const arguments_ = servicesTypeArguments(s, ty);
      const fits = this.list(s, subarray(arguments_, 0, 1), NOTHING, out);
      out.addShort(0x5d5bn, 2);
      return fits;
    }
    if ((flags & (OBJECT_FLAGS_CLASS | OBJECT_FLAGS_INTERFACE | OBJECT_FLAGS_REFERENCE)) !== 0) {
      if (symbol === null) return false;
      if (this.isBare && (s.symbolInfo(symbol).flags & SYMBOL_FLAGS_INTERFACE) !== 0) {
        const all = s.declarations(symbol);
        if (all.length > 0 && !servicesFileInfo(s, all[0].file).isDeclarationFile) return this.members(s, ty, out);
      }
      const arguments_ = servicesTypeArguments(s, ty);
      let count: usize = arguments_.length;
      const declaration =
        s.declarations(symbol).find(item => {
          const kind = servicesNodeKind(s, item);
          return kind === Kind.ClassDeclaration || kind === Kind.InterfaceDeclaration;
        }) ?? null;
      if (declaration !== null) {
        let declared: usize = 0;
        for (const node of servicesNodeChildren(s, declaration)) {
          const more = bitOf(servicesNodeKind(s, new NodeRef(declaration.file, node)) === Kind.TypeParameter);
          declared += more;
        }
        count = Math.min(count, declared);
      }
      const name = s.symbolInfo(symbol).name;
      if ((endsWithText(name, "Array") && name.some(x => isAsciiDigit(x))) || isText(name, "DataView") || isText(name, "Buffer")) count = 0;
      return this.named(s, symbol, subarray(arguments_, arguments_.length - Math.min(arguments_.length, count)), out);
    }
    const structure2 = servicesStructure(s, ty);
    if (structure2.kind === StructureKind.Mapped) {
      const { constraint, template } = structure2;
      if (this.isOpen(s, constraint, 0)) {
        if (!this.isRough) return this.printed(s, ty, out);
        out.addText("{[key:string]:");
        const isPlain2 = !this.isOpen(s, template, 0) && this.write(s, template, false, out);
        out.add(isPlain2 ? letters("}") : letters("unknown}"));
        return true;
      }
    }
    if (symbol !== null && (s.symbolInfo(symbol).flags & SYMBOL_FLAGS_CLASS) !== 0) {
      const all = s.declarations(symbol);
      if (all.length > 0 && all[0].file === this.file) {
        out.addShort(0x20666f65707974n, 7);
        out.add(s.symbolInfo(symbol).name);
        return true;
      }
    }
    if (symbol !== null && (s.symbolInfo(symbol).flags & (SYMBOL_FLAGS_ENUM | SYMBOL_FLAGS_MODULE)) !== 0) return false;
    const meant = symbol !== null ? this.satisfied(s, symbol, ty) : null;
    if (meant !== null) return this.write(s, meant, false, out);
    return this.members(s, ty, out);
  }

  write(this: Pinned<Writer>, s: Pinned<Services>, ty: TypeId, expands: boolean, out: Pinned<Buf>): boolean {
    const flags = servicesTypeFlags(s, ty);
    this.steps = this.open.length === 0 ? 0 : (this.steps + 1) >>> 0;
    if (servicesTypeTest(s, TypeTest.Error, ty) || this.open.length > 24 || this.steps > 4000 || this.endless.length > 200) return false;
    if ((flags & (TYPE_FLAGS_TEMPLATE_LITERAL | TYPE_FLAGS_STRING_MAPPING)) !== 0) {
      out.addShort(0x676e69727473n, 6);
      return true;
    }
    if ((flags & TYPE_FLAGS_NUMBER_LITERAL) !== 0 && (flags & TYPE_FLAGS_ENUM_LITERAL) === 0) {
      out.addShort(0x7265626d756en, 6);
      return true;
    }
    if ((flags & TYPE_FLAGS_ENUM_LITERAL) !== 0 && (flags & TYPE_FLAGS_UNION) === 0) {
      const whole = servicesTypeOp(s, TypeOp.BaseTypeOfLiteral, ty) ?? ty;
      if (whole === ty) return this.printed(s, ty, out);
      return this.write(s, whole, false, out);
    }
    if (this.erased.all().includes(ty)) {
      const most = servicesTypeOp(s, TypeOp.BaseConstraint, ty);
      if (most !== null && most !== ty && !this.open.all().includes(ty)) {
        this.open.push(ty);
        const fits = this.write(s, most, false, out);
        if (this.open.length > 0) this.open.pop();
        return fits;
      }
      out.addShort(0x796e61n, 3);
      return true;
    }
    if (this.isRough && (flags & TYPE_FLAGS_INDEX) !== 0) {
      out.addShort(0x676e69727473n, 6);
      return true;
    }
    if (this.isRough && (flags & (TYPE_FLAGS_CONDITIONAL | TYPE_FLAGS_INDEXED_ACCESS | TYPE_FLAGS_SUBSTITUTION)) !== 0) {
      const most = servicesTypeOp(s, TypeOp.BaseConstraint, ty);
      if (most !== null && most !== ty && !this.isOpen(s, most, 0)) return this.write(s, most, false, out);
      out.addShort(0x6e776f6e6b6e75n, 7);
      return true;
    }
    if ((flags & (TYPE_FLAGS_OBJECT | TYPE_FLAGS_UNION_OR_INTERSECTION)) === 0 || (flags & TYPE_FLAGS_BOOLEAN) !== 0)
      return this.printed(s, ty, out);
    const isMetAgain = this.open.all().includes(ty);
    if (this.isBare && (isMetAgain || out.length > 3000)) {
      out.push(ch("@"));
      return out.length <= 3000;
    }
    const alias = servicesAliasSymbol(s, ty);
    if (alias !== null) {
      const arguments_ = servicesAliasTypeArguments(s, ty);
      const isOpen = arguments_.some(x => this.isOpen(s, x, 0));
      const isPlain2 = !this.isBare && (isMetAgain || !expands) && this.isPlainAlias(s, alias, arguments_.length !== 0);
      if ((flags & TYPE_FLAGS_ENUM_LITERAL) !== 0 || isPlain2 || (isMetAgain && isOpen)) return this.named(s, alias, arguments_, out);
    }
    if (isMetAgain && !this.endless.all().includes(ty)) this.endless.push(ty);
    if (!expands && !this.isBare && this.nameOfEndless(ty, out)) return true;
    const begun = out.length;
    this.open.push(ty);
    const parts = servicesConstituents(s, ty);
    let fits: boolean;
    if ((flags & TYPE_FLAGS_UNION) !== 0) {
      const parts2 = pinned(this.distinct(s, parts));
      fits = this.list(s, parts2.all(), letters("|"), out);
    } else if ((flags & TYPE_FLAGS_INTERSECTION) === 0) {
      fits = this.object(s, ty, out);
    } else {
      const plain = parts.find(item => (servicesTypeFlags(s, item) & TYPE_FLAGS_PRIMITIVE) !== 0) ?? null;
      if (plain !== null) fits = this.write(s, plain, false, out);
      else if (this.isOpen(s, ty, 0)) fits = this.list(s, parts, letters("&"), out);
      else fits = this.members(s, ty, out);
    }
    if (this.open.length > 0) this.open.pop();
    if (fits && !expands && !this.isBare && this.endless.all().includes(ty)) {
      out.truncate(begun);
      this.nameOfEndless(ty, out);
    }
    return fits;
  }

  /** One of those that hold the same */
  distinct(this: Pinned<Writer>, s: Pinned<Services>, parts: Lasting<TypeId[]>): Vec<TypeId> {
    let count = 0;
    for (const part of parts) {
      if ((servicesTypeFlags(s, part) & (TYPE_FLAGS_OBJECT | TYPE_FLAGS_INTERSECTION)) === 0) continue;
      count++;
    }
    if (count < 2 || parts.length > 16) return vecOf<u32>(parts.slice());
    const wasBare = this.isBare;
    this.isBare = true;
    const kept = pinned(new Vec<u32>());
    const seen = pinned(new Vec<Pinned<Buf>>());
    for (const part of parts) {
      const text = pinned(new Buf());
      const depth = this.open.length;
      if (!this.write(s, part, true, text)) text.length = 0;
      this.open.truncate(depth);
      if (text.length === 0 || !seen.all().some(other => isSame(other.bytes(), text.bytes()))) {
        kept.push(part);
        seen.push(text);
      }
    }
    this.isBare = wasBare;
    return kept.moved();
  }

  nameOfEndless(this: Pinned<Writer>, ty: TypeId, out: Pinned<Buf>): boolean {
    const all = this.endless.all();
    const number = positionFrom(0, all.length, i => all[i] === ty);
    if (number === null) return false;
    out.addShort(0x7224n, 2);
    out.addText(String(number));
    return true;
  }

  isInLiteral(this: Pinned<Writer>, s: Pinned<Services>, property: SymbolRef): boolean {
    const it = s.valueDeclaration(property);
    if (it === null) return false;
    const node = servicesNodeParent(s, it);
    return servicesNodeKind(s, new NodeRef(it.file, node)) === Kind.ObjectLiteralExpression;
  }

  /** In an object that is an element of an array, or the value of a property */
  isInNestedLiteral(this: Pinned<Writer>, s: Pinned<Services>, property: SymbolRef): boolean {
    const it = s.valueDeclaration(property);
    if (it === null) return false;
    const literal = new NodeRef(it.file, servicesNodeParent(s, it));
    const around = new NodeRef(it.file, servicesNodeParent(s, literal));
    const holds =
      servicesNodeKind(s, literal) === Kind.ObjectLiteralExpression &&
      holdsFor(
        servicesNodeKind(s, around),
        nodeKind2 => nodeKind2 === Kind.ArrayLiteralExpression || nodeKind2 === Kind.PropertyAssignment,
      );
    return holds;
  }

  /** The declared type of an object inside of what `satisfies` is said of */
  satisfied(this: Pinned<Writer>, s: Pinned<Services>, symbol: SymbolRef, ty: TypeId): TypeId | null {
    const all = s.declarations(symbol);
    if (all.length === 0) return null;
    const literal = all[0];
    if (servicesNodeKind(s, literal) !== Kind.ObjectLiteralExpression) return null;
    let at = literal;
    let isInside: boolean = false;
    outer: for (;;) {
      at = new NodeRef(at.file, servicesNodeParent(s, at));
      const kind = servicesNodeKind(s, at);
      switch (kind) {
        case Kind.SatisfiesExpression:
          if (isInside) break outer;
          break;
        case Kind.ArrayLiteralExpression:
        case Kind.PropertyAssignment:
          isInside = true;
          continue;
        case Kind.ObjectLiteralExpression:
        case Kind.AsExpression:
        case Kind.ParenthesizedExpression:
          continue;
      }
      return null;
    }
    const meant = servicesContextualType(s, literal);
    if (meant === null) return null;
    const parts =
      (servicesTypeFlags(s, meant) & TYPE_FLAGS_UNION) !== 0
        ? pinned(vecOf(servicesConstituents(s, meant).slice()))
        : pinned(vecOf<u32>([meant]));
    for (const part of parts.all()) {
      if (
        (servicesTypeFlags(s, part) & TYPE_FLAGS_OBJECT) === 0 ||
        servicesIndexInfosOfType(s, part).length !== 0 ||
        s.propertiesOfType(part).length === 0 ||
        servicesTypeTest(s, TypeTest.Array, part) ||
        servicesTypeTest(s, TypeTest.Tuple, part)
      )
        return null;
      for (const property of s.propertiesOfType(part)) {
        const ofProperty = s.typeOfSymbol(property);
        if (
          (servicesTypeFlags(s, ofProperty) & (TYPE_FLAGS_ANY | TYPE_FLAGS_UNKNOWN)) !== 0 ||
          servicesSignaturesOfType(s, ofProperty, SignatureKind.Call).length !== 0
        )
          return null;
      }
    }
    return meant !== ty && !this.isOpen(s, meant, 0) && servicesIsRelated(s, Relation.Assignable, ty, meant) ? meant : null;
  }

  /** An object or an array in an array below `as const` */
  isRow(this: Pinned<Writer>, s: Pinned<Services>, ty: TypeId): boolean {
    const info = servicesTupleInfo(s, ty);
    if (info !== null) {
      const parts = subarray(servicesTypeArguments(s, ty), 0, info.elementFlags.length);
      return (
        info.readonly &&
        parts.some(x => (servicesTypeFlags(s, x) & TYPE_FLAGS_LITERAL) !== 0 && (servicesTypeFlags(s, x) & TYPE_FLAGS_UNION) === 0)
      );
    }
    if ((servicesTypeFlags(s, ty) & TYPE_FLAGS_OBJECT) === 0) return false;
    const all = s.propertiesOfType(ty);
    return (
      all.length > 0 && holdsFor(all[0], it => (s.symbolInfo(it).checkFlags & CHECK_FLAGS_READONLY) !== 0 && this.isInNestedLiteral(s, it))
    );
  }

  unionOfWidened(this: Pinned<Writer>, s: Pinned<Services>, types: Lasting<TypeId[]>, lists: boolean, out: Pinned<Buf>): boolean {
    const all = pinned(new Vec<Pinned<Buf>>());
    for (const each of types) {
      const text = pinned(new Buf());
      if (!this.widened(s, each, lists, text)) return false;
      if (!all.all().some(other => isSame(other.bytes(), text.bytes()))) all.push(text);
    }
    out.add(all.length === 0 ? letters("(never") : letters("("));
    const bufs = all.all();
    for (let i = 0; i < bufs.length; i++) {
      const text = bufs[i];
      out.add(i > 0 ? letters("|(") : letters("("));
      out.add(text.bytes());
      out.push(ch(")"));
    }
    out.addShort(0x5d5b29n, 3);
    return true;
  }

  /** As if it were not constant. `lists`: a tuple is an array. */
  widened(this: Pinned<Writer>, s: Pinned<Services>, ty: TypeId, lists: boolean, out: Pinned<Buf>): boolean {
    const info = servicesTupleInfo(s, ty);
    if (info !== null && info.readonly && info.elementFlags.every(x => (x & ELEMENT_FLAGS_REQUIRED) !== 0)) {
      const parts = subarray(servicesTypeArguments(s, ty), 0, info.elementFlags.length);
      if (lists) return this.unionOfWidened(s, parts, true, out);
      out.push(ch("["));
      for (let i = 0; i < parts.length; i++) {
        const part = parts[i];
        out.add(i > 0 ? letters(",(") : letters("("));
        if (!this.widened(s, part, true, out)) return false;
        out.push(ch(")"));
      }
      out.push(ch("]"));
      return true;
    }
    const isLiteral = (servicesTypeFlags(s, ty) & TYPE_FLAGS_LITERAL) !== 0 && (servicesTypeFlags(s, ty) & TYPE_FLAGS_UNION) === 0;
    const whole = isLiteral ? (servicesTypeOp(s, TypeOp.BaseTypeOfLiteral, ty) ?? ty) : ty;
    return this.write(s, whole, false, out);
  }

  accessors(this: Pinned<Writer>, s: Pinned<Services>, property: SymbolRef, out: Pinned<Buf>): boolean {
    const info = s.symbolInfo(property);
    const ty = s.typeOfSymbol(property);
    const declaration = s.valueDeclaration(property);
    if (declaration === null) return false;
    const literal = new NodeRef(declaration.file, servicesNodeParent(s, declaration));
    const all: Lasting<[Kind, Bytes, Bytes, Bytes][]> = [
      [Kind.GetAccessor, letters('"get '), letters('":()=>'), letters(";")],
      [Kind.SetAccessor, letters('"set '), letters('":(p0:'), letters(")=>void;")],
    ];
    for (const [kind, before, between, after] of all) {
      let isThere: boolean = false;
      for (const node of servicesNodeChildren(s, literal)) {
        const member: NodeRef = new NodeRef(literal.file, node);
        const name: NodeRef = new NodeRef(literal.file, servicesNodeChild(s, member, Child.Name));
        const holds = servicesNodeKind(s, member) === kind && isSame(servicesNodeSourceText(s, name), info.name);
        isThere ||= holds;
      }
      if (isThere) {
        out.add(before);
        out.add(info.name);
        out.add(between);
        if (!this.write(s, ty, false, out)) return false;
        out.add(after);
      }
    }
    return isName(info.name);
  }

  head(this: Pinned<Writer>, s: Pinned<Services>, kind: u8, node: NodeRef): Buf {
    const [start, end]: [u32, u32] = servicesNodeSpan(s, node);
    let start2: u32;
    let end2: u32;
    if (this.units.length === 0) {
      start2 = start;
      end2 = end;
    } else {
      start2 = this.units.room[start];
      end2 = this.units.room[end];
    }
    this.at = node;
    this.open.length = 0;
    const line = pinned(Buf.of(twoBytes(kind, ch(" "))));
    line.addText(String(start2));
    line.push(ch(" "));
    line.addText(String(end2));
    line.push(ch(" "));
    return line.moved();
  }

  line(this: Pinned<Writer>, s: Pinned<Services>, kind: u8, node: NodeRef, ty: TypeId): void {
    const line = pinned(this.head(s, kind, node));
    const expands = (kind === ch("t") || kind === ch("T")) && servicesAliasSymbol(s, ty) !== null;
    if (this.write(s, ty, expands, line) && line.length < 4000) {
      this.out.add(line.bytes());
      this.out.push(10);
    }
  }

  note(this: Pinned<Writer>, s: Pinned<Services>, name: NodeRef, ty: TypeId): void {
    const symbol = servicesSymbolAtLocation(s, name);
    if (symbol === null) return;
    const all = this.evolving.all();
    const at = positionFrom(0, all.length, i => all[i].symbol === symbol);
    if (at === null) return;
    let whole: TypeId = ty;
    if (this.evolving.room[at].isList) {
      if (!servicesTypeTest(s, TypeTest.Array, whole)) return;
      whole = servicesTypeArguments(s, whole)[0];
    }
    const isUnion = (servicesTypeFlags(s, whole) & TYPE_FLAGS_UNION) !== 0 && servicesAliasSymbol(s, whole) === null;
    const typeIds: Lasting<TypeId[]> = isUnion ? servicesConstituents(s, whole) : [whole];
    for (const part of typeIds) {
      if ((servicesTypeFlags(s, part) & (TYPE_FLAGS_ANY | TYPE_FLAGS_NEVER)) === 0 && !this.evolving.room[at].seen.all().includes(part))
        this.evolving.room[at].seen.push(part);
    }
  }

  declaration(this: Pinned<Writer>, s: Pinned<Services>, node: NodeRef, kind: Kind): void {
    const name = new NodeRef(this.file, servicesNodeChild(s, node, Child.Name));
    const value = new NodeRef(this.file, servicesNodeChild(s, node, Child.Initializer));
    if (nodeIsNone(name.node) || nodeIsSome(servicesNodeChild(s, node, Child.Type))) return;
    const ty = servicesTypeAtLocation(s, name);
    const element = servicesTypeTest(s, TypeTest.Array, ty) ? servicesTypeArguments(s, ty)[0] : null;
    const isList = element !== null && (servicesTypeFlags(s, element) & (TYPE_FLAGS_ANY | TYPE_FLAGS_NEVER)) !== 0;
    let isBlank2 = nodeIsNone(value.node);
    if (!isBlank2) {
      const sourceText = servicesNodeSourceText(s, value);
      isBlank2 = isText(sourceText, "null") || isText(sourceText, "undefined") || isText(sourceText, "[]");
    }
    if (kind === Kind.VariableDeclaration && isBlank2 && (isList || (servicesTypeFlags(s, ty) & TYPE_FLAGS_ANY) !== 0)) {
      const symbol = servicesSymbolAtLocation(s, name);
      if (symbol !== null) {
        this.evolving.push(new Evolving(symbol, name, isList, /* seen */ new Vec<u32>()));
        if (!isList && nodeIsSome(value.node)) {
          const first = servicesTypeAtLocation(s, value);
          this.note(s, name, first);
        }
        return;
      }
    }
    this.line(s, ch("d"), name, ty);
  }

  visit(this: Pinned<Writer>, s: Pinned<Services>, node: Node): void {
    const node2 = new NodeRef(this.file, node);
    const kind = servicesNodeKind(s, node2);
    switch (kind) {
      case Kind.VariableDeclaration:
      case Kind.Parameter:
      case Kind.PropertyDeclaration:
      case Kind.BindingElement:
        this.declaration(s, node2, kind);
        break;
      case Kind.FunctionDeclaration:
      case Kind.FunctionExpression:
      case Kind.ArrowFunction:
      case Kind.MethodDeclaration:
      case Kind.GetAccessor:
        if (nodeIsNone(servicesNodeChild(s, node2, Child.Type))) {
          const signature = servicesSignatureFromDeclaration(s, node2);
          if (signature !== null) {
            const result = s.returnTypeOfSignature(signature);
            this.line(s, ch("r"), node2, result);
          }
        }
        break;
      case Kind.CallExpression:
      case Kind.NewExpression: {
        const ty = servicesTypeAtLocation(s, node2);
        this.line(s, ch("e"), node2, ty);
        if ((kind as Kind) === Kind.CallExpression) {
          const chosen = servicesResolvedSignature(s, node2);
          if (chosen !== null) {
            const declaration = s.signatureInfo(chosen).declaration;
            if (declaration !== null && !servicesFileInfo(s, declaration.file).isDeclarationFile) {
              const declared = servicesSignatureFromDeclaration(s, declaration);
              if (declared !== null && s.signatureInfo(declared).typeParameters.length !== 0)
                this.generic.push([node2, chosen, vecOf(s.signatureInfo(declared).typeParameters.slice())]);
            }
          }
        }
        break;
      }
      case Kind.ArrayLiteralExpression:
      case Kind.ObjectLiteralExpression: {
        const own = servicesTypeAtLocation(s, node2);
        const expected = servicesContextualType(s, node2) ?? own;
        const isUnion = (servicesTypeFlags(s, expected) & TYPE_FLAGS_UNION) !== 0;
        const part =
          servicesConstituents(s, expected).find(item => isUnion && servicesIsRelated(s, Relation.Assignable, own, item)) ?? null;
        const ty = part ?? expected;
        this.line(s, ch("c"), node2, ty);
        break;
      }
      case Kind.TypeReference:
      case Kind.MappedType:
      case Kind.ConditionalType:
      case Kind.IndexedAccessType:
      case Kind.TypeOperator:
      case Kind.TypeQuery:
      case Kind.IntersectionType:
      case Kind.ImportType: {
        const ty = servicesTypeFromTypeNode(s, node2);
        if ((servicesObjectFlags(s, ty) & (OBJECT_FLAGS_CLASS | OBJECT_FLAGS_INTERFACE)) === 0) {
          const begun = this.out.length;
          this.line(s, ch("t"), node2, ty);
          const middle = this.out.length;
          const endless = this.endless.length;
          this.isRough = true;
          this.line(s, ch("T"), node2, ty);
          this.isRough = false;
          if (
            this.endless.length > endless ||
            (middle > begun &&
              isSame(
                this.out.room.subarray(begun + 1, middle),
                this.out.room.subarray(Math.min(middle + 1, this.out.length), this.out.length),
              ))
          )
            this.out.truncate(middle);
        }
        break;
      }
      case Kind.InterfaceDeclaration: {
        const name = new NodeRef(this.file, servicesNodeChild(s, node2, Child.Name));
        const symbol = servicesSymbolAtLocation(s, name);
        if (symbol !== null) {
          const ty = s.declaredTypeOfSymbol(symbol);
          const line = pinned(this.head(s, ch("i"), name));
          if (servicesBaseTypes(s, ty).length !== 0 && this.members(s, ty, line) && line.length < 8000) {
            line.push(10);
            this.out.add(line.bytes());
          }
        }
        break;
      }
      case Kind.PropertyAccessExpression:
      case Kind.ElementAccessExpression:
      case Kind.ThisKeyword: {
        const ty = servicesTypeAtLocation(s, node2);
        this.line(s, ch("x"), node2, ty);
        break;
      }
      case Kind.Identifier: {
        const parent = new NodeRef(this.file, servicesNodeParent(s, node2));
        const isShorthand = servicesNodeKind(s, parent) === Kind.ShorthandPropertyAssignment;
        if (servicesNodeChild(s, parent, Child.Name) !== node2.node && !isShorthand) {
          const symbol = servicesSymbolAtLocation(s, node2);
          if (symbol !== null && (s.symbolInfo(symbol).flags & SYMBOL_FLAGS_VARIABLE) !== 0) {
            const it = s.valueDeclaration(symbol);
            if (it !== null && !servicesFileInfo(s, it.file).isDeclarationFile) {
              const ty = servicesTypeAtLocation(s, node2);
              this.note(s, node2, ty);
              this.line(s, ch("x"), node2, ty);
            }
          }
        }
        break;
      }
      case Kind.BinaryExpression:
        if (this.evolving.length !== 0) {
          const children = servicesNodeChildren(s, node2);
          if (children.length >= 2) {
            const left = children[0];
            const right = children[children.length - 1];
            const left2 = new NodeRef(this.file, left);
            const right2 = new NodeRef(this.file, right);
            const whole = servicesNodeSourceText(s, node2);
            const after = whole.subarray(Math.min(servicesNodeSourceText(s, left2).length, whole.length));
            const after2 = trimAsciiStart(after);
            if (servicesNodeKind(s, left2) === Kind.Identifier && startsWithText(after2, "=") && !startsWithText(after2, "==")) {
              const ty = servicesTypeAtLocation(s, right2);
              const ty2 = servicesTypeOp(s, TypeOp.BaseTypeOfLiteral, ty) ?? ty;
              const ty3 = servicesTypeOp(s, TypeOp.Widened, ty2) ?? ty2;
              this.note(s, left2, ty3);
            }
          }
          break;
        }
        break;
    }
    for (const child of servicesNodeChildren(s, node2)) this.visit(s, child);
  }
}

function isName(text: Bytes): boolean {
  "use inline";
  return text.length !== 0 && !isAsciiDigit(text[0]) && text.every(x => isAsciiAlphanumeric(x) || x === ch("_") || x === ch("$"));
}

function quote(text: Bytes, out: Pinned<Buf>): boolean {
  "use inline";
  out.push(ch('"'));
  out.add(text);
  out.push(ch('"'));
  return !text.some(x => x < ch(" ") || x === ch('"') || x === ch("\\"));
}

function hintsOf(checker: Checker, file: FileId): Buf {
  const units = pinned(new Vec<u32>());
  let count: u32 = 0;
  let sum: u32 = 0;
  for (const byte of cowDeref_U8s(checkerHir(checker, file).text)) {
    units.push(count);
    count = (count + (bitOf((byte & 192) !== 128) + bitOf(byte >= 240))) >>> 0;
    if (byte < 128) sum = ((Math.imul(sum, 31) >>> 0) + byte) >>> 0;
  }
  if (units.length === count) units.length = 0;
  else units.push(count);
  const w = withServices(checker, file, null, (s): Pinned<Writer> | null => {
    const info = servicesFileInfo(s, file);
    if (info.isDeclarationFile || info.isJavascript) return null;
    const root = servicesNode(s, Location.from({ kind: RowKind.File }));
    const w2 = pinned(
      new Writer(
        file,
        /* at */ new NodeRef(file, root),
        /* open */ new Vec<u32>(),
        /* endless */ new Vec<u32>(),
        /* steps */ 0,
        /* erased */ new Vec<u32>(),
        /* isBare */ false,
        /* isRough */ false,
        new Vec<Evolving>(),
        /* generic */ new Vec<[NodeRef, u32, Pinned<Vec<u32>>]>(),
        units.moved(),
        /* out */ new Buf(),
      ),
    );
    w2.out.addShort(0x20656c6966n, 5);
    const all: Lasting<u32[]> = [count, sum];
    for (const number of all) {
      w2.out.addText(String(number));
      w2.out.push(ch(" "));
    }
    w2.out.add(info.fileName);
    w2.out.push(10);
    w2.visit(s, root);
    for (const it of w2.evolving.taken().all()) {
      const line = pinned(w2.head(s, ch("d"), it.name));
      line.push(ch("("));
      if (it.seen.length !== 0 && w2.list(s, it.seen.all(), letters("|"), line)) {
        line.add(it.isList ? letters(")[]\n") : letters(")\n"));
        w2.out.add(line.bytes());
      }
    }
    return w2;
  });
  if (w === null) return new Buf();
  const calls = pinned(new Vec<[NodeRef, Pinned<Vec<u32>>]>());
  const nodeRefs = w.generic.taken().all();
  for (const [node, chosen, parameters] of nodeRefs) {
    const sig = checkerTypes(checker).sig(chosen);
    if (sig.kind === SigDataKind.Decl) {
      const mapper = sig.mapper;
      const all = parameters.all();
      const found = pinned(new Vec<u32>());
      for (const item of all) {
        const typeId = checkerTypes(checker).map(mapper, item);
        if (typeId === null) continue;
        found.push(typeId);
      }
      if (found.length === parameters.length) calls.push([node, found]);
    }
  }
  withServices_UnitFn(checker, file, null, s => {
    const nodeRefs = calls.all();
    for (const [node, found] of nodeRefs) {
      const line = pinned(w.head(s, ch("a"), node));
      line.push(ch("["));
      if (w.list(s, found.all(), letters(","), line)) {
        line.addShort(0xa5dn, 2);
        w.out.add(line.bytes());
      }
    }
    let number: usize = 0;
    for (;;) {
      if (number >= w.endless.length) break;
      const ty = w.endless.room[number];
      const line = pinned(Buf.ofText("y 0 0 "));
      w.open.length = 0;
      w.nameOfEndless(ty, line);
      line.push(ch("="));
      if (w.write(s, ty, true, line)) {
        line.push(10);
        w.out.add(line.bytes());
      }
      number++;
    }
  });
  return w.out.moved();
}

/** Nobody is going to ask for the comments in TypeScript's libraries. */
export const ARE_ALL_THAT_IS_WANTED: Lasting<boolean[]> = only<boolean>(false);

/** `bun check --hints <files and options of the compiler>` */
export function printIfAsked(args: Lasting<Bytes[]>): void {
  if (!args.some(x => isText(x, "--hints"))) return;
  ARE_ALL_THAT_IS_WANTED[0] = true;
  const flags = pinned(vecOf([letters("--skipLibCheck")]));
  let threads: usize = 0;
  for (const arg of args) {
    const count = stripPrefix(arg, "--threads=");
    if (count !== null) threads = parseDecimal(count, usizeTryFromTryFrom, usizeTryFromWide) ?? 0;
    else if (count === null && !isText(arg, "--hints") && !isText(arg, "--no-script")) flags.push(arg);
  }
  const cwd = pinned(workingDirectory());
  const commandLine = pinned(parseCommandLine(flags.all(), cwd.bytes()));
  const options = pinned(
    new Options(
      commandLine.moved(),
      /* threads */ 0,
      /* pretty */ null,
      /* all */ false,
      /* timing */ false,
      /* onlyNamedFiles */ false,
      /* aot */ false,
      /* explain */ new Vec<Bytes>(),
      /* codeGenerationFlag */ null,
      /* defines */ new Vec<Bytes>(),
      /* trim */ false,
    ),
  );
  const line = options.commandLine;
  if (line.rejected.length > 0) {
    const rejected = line.rejected.room[0];
    reject(rejected);
  }
  // A file can be checked again: the last time counts.
  const found = GuardedBy.new<Pinned<BTreeMap<Pinned<Buf>, Pinned<Buf>>>, never>(
    new BTreeMap<Pinned<Buf>, Pinned<Buf>>(new Vec<Pinned<Vec<Pinned<Buf>>>>(), new Vec<Pinned<Vec<Pinned<Buf>>>>(), 0),
  );
  const note = (checker: Checker, file: FileId): void => {
    const hints = pinned(hintsOf(checker, file));
    using made = found.lock();
    made.unsynchronizedValue.insertBuf(Buf.of(checker.p.files.module(file).path.pretty), hints);
  };
  const project = line.project;
  const base = checkCommandRequest(
    cwd.bytes(),
    project !== null ? project.bytes() : null,
    { kind: PathsKind.Arguments, value: options },
    line.compilerOptions.all(),
    threads,
    null,
  );
  const request = pinned(
    new Request(
      base.cwd,
      base.project,
      base.listedProjects,
      base.build,
      base.errors,
      base.paths,
      base.areEntryPoints,
      base.scriptKinds,
      base.scriptKindsByExtension,
      base.conditions,
      base.compilerOptions,
      base.threads,
      base.libs,
      base.progress,
      base.order,
      new PlanOptions(
        TaskSize.ByCost,
        /* discardsFirstVisits */ false,
        /* afterFileOnlyForCheckedFiles */ true,
        /* checksOnlyRequestedPaths */ false,
        /* reportsOnlyRequestedPaths */ false,
        /* timesFiles */ false,
        /* takesDefaultsOfTsc */ false,
        /* typeRootOfLastResort */ null,
        /* declarationsOfLastResort */ null,
        /* takesAotSourcesLast */ false,
        /* readsSourcesOfReferences */ false,
        /* usesProjectDirectoryAsCwd */ false,
        /* skipsFileDiagnostics */ false,
        /* staysInsidePackage */ false,
        /* requiresIncludingProject */ false,
        /* projectIsFallback */ false,
        /* rejectsBrokenConfigurations */ false,
        /* prefersProjectTypescriptLibs */ false,
        /* sharesEveryFile */ false,
        /* onlyGlobals */ false,
        /* memory */ 0,
      ),
      /* stopsLikeTsc */ false,
      base.usesTypescriptWording,
      /* afterFile */ note,
    ),
  );
  checkProvidedThen_UnitFn(
    request,
    withPages(
      cwd.bytes(),
      new Provided(
        /* alreadyRead */ HashMap.default2(OfBuf),
        /* beforeRead */ null,
        /* scriptsOfPage */ null,
        /* keepsByteOrderMarks */ false,
        /* endsTheProcess */ true,
      ),
    ),
    given => {},
  );
  {
    using made = found.lock();
    const iterator: Pinned<Values<Pinned<Buf>, Pinned<Buf>>> = new Values<Pinned<Buf>, Pinned<Buf>>(made.unsynchronizedValue.iter());
    for (;;) {
      const x = iterator.inner.range.from[0];
      const iteratorX = iterator.inner.range.to[0];
      const x2 = iterator.inner.range.from[1];
      const x3 = iterator.inner.range.to[1];
      if (!((orderOf(x, iteratorX) || orderOf(x2, x3)) < 0)) break;
      const [part, at] = iterator.inner.range.from;
      iterator.inner.range.from = mapAfter(iterator.inner.range.keys, iterator.inner.range.from);
      const buf: [Pinned<Buf>, Pinned<Buf>] | null = [iterator.inner.range.keys[part].room[at], iterator.inner.range.values[part].room[at]];
      if (buf === null) break;
      const hints = buf[1];
      let result: true | ThrownErrorError;
      try {
        writer().writeAll(hints.bytes());
        result = true;
      } catch (e) {
        if (!(e instanceof ThrownErrorError)) throw e;
        result = e;
      }
    }
  }
  flush();
  exit(0);
}
