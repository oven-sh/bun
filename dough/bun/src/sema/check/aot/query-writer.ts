"use on demand";
"use among threads";
import { Buf, concat, stripPrefixBytes } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, cut, isAsciiBlank, startsWith } from "../../../../rust/bytes.ts";
import { unreachable } from "../../../../rust/core.ts";
import { formatted } from "../../../../rust/formatting.ts";
import { Vec, mappedList, partitionPoint, pinned, roomy, vecOf } from "../../../../rust/vec.ts";
import { ch, floatOf, letters, subarray } from "dough";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import { ATOM_NONE, type SemaAtom, atomIsNone, atomIsSome, numberToString, writtenName } from "../../atom.ts";
import {
  type BoundInInArena,
  ClassOwnerKind,
  type Decl,
  FnOwnerKind,
  PatParentKind,
  SCOPE_ID_NONE,
  SYMBOL_ID_NONE,
} from "../../bind/index.ts";
import {
  type CallTarget,
  type ClassDeclaration,
  ClassDeclarationKind,
  type ClassMember,
  ClassMemberSourceKind,
  type ClassParent,
  ClassParentKind,
  ClassRef,
  type ClassShape,
  type EnumConstant,
  FunctionRef,
  type IndexSignature,
  type MemberLookup,
  MemberLookupKind,
  type MemberName,
  MemberNameKind,
  type ObjectMember,
  ObjectMemberKind,
  type PositionTypes,
  type SignatureShape,
  ThrownGaveUp,
  type TypeArgument,
  type WrittenType,
  WrittenTypeKind,
  classDeclarationFile,
  indexKeyFmt,
  objectMemberKindFmt,
} from "./answers.ts";
import { type BuiltinTypeClass, denotationFmt } from "./builtin-types.ts";
import { moduleOptions } from "./compiled-file.ts";
import { constructorFunctionParent } from "./constructor-function-parents.ts";
import type { Queries } from "./inferred-from-use.ts";
import {
  acceptedPrimitives,
  atomBytes,
  awaitedType,
  bindingType,
  canonicalSymbol,
  classOfBinding,
  classShape,
  constantEnumAccess,
  constructorFunctionShape,
  contextualType,
  enumMemberValue,
  expressionType,
  files as aotQueriesFiles,
  functionResult,
  functionSignature,
  indexSignatures,
  memberAccess,
  objectMembers,
  objectOrigin,
  parameterType,
  predictedExpressionType,
  queriesBound,
  queriesHir,
  queriesRole,
  queriesSignature,
  resolvedCall,
  returnType,
  typeIdentity,
  typeShape,
  typeText,
  writtenType,
  writtenVariableType,
} from "./queries.ts";
import { boolText, gaveUpText, identityText, primitivesText, stringLiteralText, wrapped } from "./query-writer/notation.ts";
import { Trust } from "./trust.ts";
import { callTypeArguments, classTypeArguments } from "./type-arguments.ts";
import { ObjectOriginKind, type TypeIdentity } from "./type-identity.ts";
import { describeUntypedMembers } from "./type-identity/description.ts";
import { firstOverload, overloadImplementation } from "./type-relations.ts";
import { type ShapeKind, ShapeKindTag, type TupleElement, type TypeShape, anythingReasonFmt, tupleElementKindFmt } from "./type-shape.ts";
import { computeEcmaLineStarts, skipTrivia } from "../spans.ts";
import {
  type ClassId,
  ENUM_ID_NONE,
  type ExprId,
  type ExprKind,
  ExprKindTag,
  FN_ID_NONE,
  type FnId,
  PatKindTag,
  type PropId,
  PropKeyKind,
  PropKind,
  type Span,
  type TypeNodeId,
  endOfExpr,
  propIdFrom,
  propKeyName,
  startOf,
} from "../../hir.ts";
import { type FileInInArena, declToNode } from "../../node.ts";
import { type FileId, OfFileId, type Sym } from "../../program.ts";
import { FileRole, fileRoleFmt } from "../../program/code-graph.ts";
import { type EnumValue, EnumValueKind, type SigId, type TypeId } from "../../types.ts";
import { listDeref } from "../../util.ts";

const MAX_SUBJECT_BYTES: usize = 40;

export function writeQueries(queries: Pinned<Queries>, root: Bytes, out: Pinned<Buf>): void {
  "use inline";
  const writer = pinned(new Writer(queries, root, out, /* lineStarts */ HashMap.default2(OfFileId)));
  writer.writeFile();
}

class Site implements Value {
  constructor(
    readonly line: u32,
    readonly subject: Pinned<Buf>,
  ) {}
}

class Writer implements Value {
  constructor(
    readonly queries: Pinned<Queries>,
    readonly root: Bytes,
    readonly out: Pinned<Buf>,
    readonly lineStarts: Inline<Pinned<HashMap<FileId, Pinned<Vec<u32>>, typeof OfFileId>>>,
  ) {}

  optionalTypeText(this: Pinned<Writer>, ty: TypeId | null): Buf {
    "use inline";
    if (ty !== null) return typeText(this.queries, ty);
    return Buf.ofText("none");
  }

  writtenText(this: Pinned<Writer>, written: WrittenType): Buf {
    switch (written.kind) {
      case WrittenTypeKind.Written: {
        const ty = written.value;
        return typeText(this.queries, ty);
      }
      case WrittenTypeKind.Unwritten:
        return Buf.ofText("unwritten");
      case WrittenTypeKind.GaveUp: {
        const reason = written.value;
        return gaveUpText(reason);
      }
    }
  }

  checkedText(this: Pinned<Writer>, checked: TypeId | ThrownGaveUp): Buf {
    "use inline";
    if (!(checked instanceof ThrownGaveUp)) return typeText(this.queries, checked);
    const reason = checked.error;
    return gaveUpText(reason);
  }

  positionText(this: Pinned<Writer>, types: PositionTypes): Buf {
    const text = pinned(this.writtenText(types.written));
    text.addText(" checked ");
    text.add(this.checkedText(types.checked).bytes());
    return text.moved();
  }

  memberNameText(this: Pinned<Writer>, name: MemberName): Buf {
    switch (name.kind) {
      case MemberNameKind.String: {
        const name2 = name.value;
        return Buf.of(atomBytes(this.queries, name2));
      }
      case MemberNameKind.Symbol:
        return Buf.ofText("[symbol]");
      case MemberNameKind.Private: {
        const name2 = name.value;
        return Buf.of(writtenName(atomBytes(this.queries, name2)));
      }
    }
  }

  hir(this: Pinned<Writer>): Pinned<FileInInArena> {
    return queriesHir(this.queries);
  }

  bound(this: Pinned<Writer>): Pinned<BoundInInArena> {
    return queriesBound(this.queries);
  }

  enumValueText(this: Pinned<Writer>, value: EnumValue): Buf {
    if (value.kind === EnumValueKind.String) {
      const text = value.value;
      return stringLiteralText(atomBytes(this.queries, text));
    }
    const bits = value.value;
    return numberToString(floatOf(bits));
  }

  writeFile(this: Pinned<Writer>): void {
    this.writeRoleAndOptions(this.queries.file);
    this.writeDeclarationFileOptions();
    if (this.bound().ranOutOfStack) return;
    const hir = this.hir();
    const bound = this.bound();
    const end = hir.exprs.length;
    for (let expression = 0; expression < end; expression++) this.writeExpression(expression);
    const end2 = hir.types.length;
    for (let node = 0; node < end2; node++) if (bound.typeScope[node] !== SCOPE_ID_NONE) this.writeTypeNode(node);
    this.writeParameters();
    this.writeBindings();
    this.writeFunctions();
    this.writeClasses();
    this.writeEnumMembers();
  }

  enumConstantText(this: Pinned<Writer>, constant: EnumConstant): Buf {
    "use inline";
    const text = pinned(this.enumValueText(constant.value));
    if (constant.readsOtherFileOrVariable) text.addText(" reads other file or variable");
    if (constant.restsOnInexactPower) text.addText(" rests on inexact power");
    return text.moved();
  }

  objectMemberText(this: Pinned<Writer>, member: ObjectMember): Buf {
    const text = pinned(this.memberNameText(member.name));
    text.addText(` ${formatted(f => objectMemberKindFmt(member.kind, f))} `);
    text.add(this.positionText(member.types).bytes());
    if (member.isOptional) text.addText(" optional");
    if (member.isReadonly) text.addText(" readonly");
    return text.moved();
  }

  emit(this: Pinned<Writer>, site: Site, query: Bytes, answer: Pinned<Buf> | ThrownGaveUp): void {
    this.emitForFile(this.queries.file, site, query, answer);
  }

  emitType(this: Pinned<Writer>, site: Site, query: Bytes, ty: TypeId | ThrownGaveUp): void {
    let e: ThrownGaveUp;
    let answer: Pinned<Buf> | ThrownGaveUp;
    if (ty instanceof ThrownGaveUp) {
      e = ty;
      answer = e;
    } else {
      answer = typeText(this.queries, ty);
    }
    this.emit(site, query, answer);
  }

  indexSignatureText(this: Pinned<Writer>, signature: IndexSignature): Buf {
    const key = pinned(Buf.ofText(`${formatted(f => indexKeyFmt(signature.key, f))} `));
    const all = pinned(new Buf());
    const bufs: Lasting<Pinned<Buf>[]> = [key, this.positionText(signature.types)];
    for (const buf of bufs) all.add(buf.bytes());
    return all.moved();
  }

  emitForFile(this: Pinned<Writer>, file: FileId, site: Site, query: Bytes, answer: Pinned<Buf> | ThrownGaveUp): void {
    const path = this.relativePath(file);
    let e: ThrownGaveUp;
    let answer2: Pinned<Buf>;
    if (answer instanceof ThrownGaveUp) {
      e = answer;
      answer2 = gaveUpText(e.error);
    } else {
      answer2 = answer;
    }
    const position = `:${site.line} `;
    const all = pinned(new Buf());
    const bytess: Lasting<Bytes[]> = [
      path,
      bytesNear(position),
      query,
      letters(" "),
      site.subject.bytes(),
      letters(" = "),
      answer2.bytes(),
      letters("\n"),
    ];
    for (const item of bytess) all.add(item);
    this.out.add(all.bytes());
  }

  signatureText(this: Pinned<Writer>, signature: SignatureShape): Buf {
    const parameters = pinned(roomy<Pinned<Buf>>(signature.parameters.length));
    for (const parameter of signature.parameters) {
      const text = pinned(new Buf());
      if (parameter.isRest) text.addShort(0x2e2e2en, 3);
      text.add(this.positionText(parameter.types).bytes());
      if (parameter.isOptional) text.push(ch("?"));
      parameters.push(text);
    }
    const name = "";
    const buf = pinned(new Buf());
    let isFirst = true;
    for (const parameter of parameters.all()) {
      if (!isFirst) buf.addShort(0x202cn, 2);
      isFirst = false;
      buf.add(parameter.bytes());
    }
    const text = pinned(wrapped(name, buf.bytes()));
    text.addShort(0x207369687420n, 6);
    text.add(this.positionText(signature.thisType).bytes());
    text.addText(" returns ");
    text.add(this.positionText(signature.result).bytes());
    if (signature.hasTypeParameters) text.addShort(0x636972656e656720n, 8);
    return text.moved();
  }

  relativePath(this: Pinned<Writer>, file: FileId): Bytes {
    "use inline";
    const name = aotQueriesFiles(this.queries).module(file).path.pretty;
    return stripPrefixBytes(name, this.root) ?? name;
  }

  lineOf(this: Pinned<Writer>, file: FileId, position: u32): u32 {
    const text = cowDeref_U8s(aotQueriesFiles(this.queries).hir(file).text);
    const x = this.lineStarts.getOrInsertWith(file, () => computeEcmaLineStarts(text));
    return lineNumber(x.all(), position);
  }

  typeListText(this: Pinned<Writer>, types: Lasting<TypeId[]>, separator: Bytes): Buf {
    const texts = mappedList<TypeId, Pinned<Buf>>(types, item => typeText(this.queries, item));
    const buf = pinned(new Buf());
    let isFirst = true;
    for (const text of texts.all()) {
      if (!isFirst) buf.add(separator);
      isFirst = false;
      buf.add(text.bytes());
    }
    return buf.moved();
  }

  isUnderRoot(this: Pinned<Writer>, file: FileId): boolean {
    "use inline";
    const name = aotQueriesFiles(this.queries).module(file).path.pretty;
    return startsWith(name, this.root);
  }

  templateLiteralText(this: Pinned<Writer>, texts: Lasting<SemaAtom[]>, types: Lasting<TypeId[]>): Buf {
    const parts = pinned(roomy<Pinned<Buf>>(texts.length + types.length));
    for (let index = 0; index < texts.length; index++) {
      const text = texts[index];
      parts.push(stringLiteralText(atomBytes(this.queries, text)));
      if (index < types.length) {
        const ty = types[index];
        parts.push(typeText(this.queries, ty));
      }
    }
    const all = pinned(new Buf());
    let isFirst = true;
    for (const part of parts.all()) {
      if (!isFirst) all.addShort(0x202cn, 2);
      isFirst = false;
      all.add(part.bytes());
    }
    return all.moved();
  }

  location(this: Pinned<Writer>, file: FileId, position: (a: Pinned<FileInInArena>) => u32): Buf {
    const files = aotQueriesFiles(this.queries);
    if (!this.isUnderRoot(file)) return Buf.ofText("outside");
    const line = this.lineOf(file, position(files.hir(file)));
    return concat(this.relativePath(file), bytesNear(`:${line}`));
  }

  tupleText(this: Pinned<Writer>, elements: Lasting<TupleElement[]>, isReadonly: boolean): Buf {
    const parts = pinned(roomy<Pinned<Buf>>(elements.length));
    for (const element of elements) {
      const kind = pinned(Buf.ofText(`${formatted(f => tupleElementKindFmt(element.kind, f))} `));
      const all = pinned(new Buf());
      const bufs: Lasting<Pinned<Buf>[]> = [kind, typeText(this.queries, element.ty)];
      for (const buf of bufs) all.add(buf.bytes());
      parts.push(all);
    }
    const prefix = isReadonly ? letters("readonly ") : NOTHING;
    const all = pinned(new Buf());
    let isFirst = true;
    for (const part of parts.all()) {
      if (!isFirst) all.addShort(0x202cn, 2);
      isFirst = false;
      all.add(part.bytes());
    }
    return concat(prefix, all.bytes());
  }

  classLocation(this: Pinned<Writer>, class_: ClassRef): Buf {
    "use inline";
    return this.location(class_.file, hir => hir.classes[class_.class_].start);
  }

  functionLocation(this: Pinned<Writer>, function_: FunctionRef): Buf {
    "use inline";
    return this.location(function_.file, hir => hir.fns[function_.function_].start);
  }

  builtinText(this: Pinned<Writer>, class_: BuiltinTypeClass, arguments_: Lasting<TypeId[]>): Buf {
    const classIndex = class_.class_;
    const name = `${classIndex}.${class_.typeName} ${formatted(f => denotationFmt(class_.denotation, f))}`;
    if (arguments_.length === 0) return Buf.ofText(name);
    const buffer = pinned(this.typeListText(arguments_, letters(", ")));
    return concat(bytesNear(name), letters("; "), buffer.bytes());
  }

  declarationLocation(this: Pinned<Writer>, declaration: ClassDeclaration): Buf {
    if (declaration.kind === ClassDeclarationKind.Class) {
      const class_ = declaration.value;
      return this.classLocation(class_);
    }
    const function_ = declaration.value;
    return this.functionLocation(function_);
  }

  parentLocation(this: Pinned<Writer>, parent: ClassParent): Buf {
    "use inline";
    if (parent.kind === ClassParentKind.Declared) {
      const declaration = parent.value;
      return this.declarationLocation(declaration);
    }
    return Buf.ofText("in the library");
  }

  site(this: Pinned<Writer>, start: u32, end: u32, name: Bytes | null): Site {
    const text = cowDeref_U8s(this.hir().text);
    const start2 = skipTrivia(text, Math.min(start, text.length));
    const subject =
      name !== null
        ? pinned(quoted(name))
        : pinned(quoted(excerpt(start2 <= end && end <= text.length ? cut(text, start2, end) : NOTHING).bytes()));
    const line = this.lineOf(this.queries.file, start2 >>> 0);
    return new Site(line, subject);
  }

  typeArgumentText(this: Pinned<Writer>, typeArgument: TypeArgument): Buf {
    const parameter = pinned(typeText(this.queries, typeArgument.parameter));
    const argument = pinned(typeText(this.queries, typeArgument.argument));
    return concat(parameter.bytes(), letters(" = "), argument.bytes());
  }

  shapeText(this: Pinned<Writer>, shape: TypeShape): Buf {
    "use inline";
    const text = pinned(this.shapeKindText(shape.kind));
    if (shape.trust !== Trust.Trusted) text.addText(" untrusted");
    return text.moved();
  }

  functionName(this: Pinned<Writer>, function_: FnId): Bytes | null {
    const hir = this.hir();
    let name: SemaAtom = hir.fns[function_].name;
    const owner = this.bound().fns[function_].owner;
    if (owner.kind === FnOwnerKind.Member) {
      const member = owner.value;
      if (atomIsNone(name)) name = propKeyName(hir.members[member].key) ?? ATOM_NONE;
    }
    return atomIsSome(name) ? writtenName(atomBytes(this.queries, name)) : null;
  }

  shapeKindText(this: Pinned<Writer>, kind: ShapeKind): Buf {
    switch (kind.kind) {
      case ShapeKindTag.Anything: {
        const reason = kind.value;
        return Buf.ofText(`Anything(${formatted(f => anythingReasonFmt(reason, f))})`);
      }
      case ShapeKindTag.TypeVariable:
        return wrapped("TypeVariable", this.optionalTypeText(kind.constraint).bytes());
      case ShapeKindTag.Never:
        return Buf.ofText("Never");
      case ShapeKindTag.Undefined:
        return Buf.ofText("Undefined");
      case ShapeKindTag.Null:
        return Buf.ofText("Null");
      case ShapeKindTag.Boolean:
        return Buf.ofText("Boolean");
      case ShapeKindTag.BooleanLiteral:
        return wrapped("BooleanLiteral", boolText(kind.value).bytes());
      case ShapeKindTag.Number:
        return Buf.ofText("Number");
      case ShapeKindTag.NumberLiteral:
        return wrapped("NumberLiteral", numberToString(kind.value).bytes());
      case ShapeKindTag.NumericEnumMember:
        return wrapped("NumericEnumMember", numberToString(kind.value).bytes());
      case ShapeKindTag.BigInt:
        return Buf.ofText("BigInt");
      case ShapeKindTag.BigIntLiteral: {
        const digits = kind.digits;
        const sign = kind.isNegative ? letters("-") : NOTHING;
        return wrapped("BigIntLiteral", concat(sign, atomBytes(this.queries, digits)).bytes());
      }
      case ShapeKindTag.String:
        return Buf.ofText("String");
      case ShapeKindTag.StringLiteral: {
        const text = kind.value;
        return wrapped("StringLiteral", stringLiteralText(atomBytes(this.queries, text)).bytes());
      }
      case ShapeKindTag.TemplateLiteral: {
        const texts = kind.texts;
        const types = kind.types;
        return wrapped("TemplateLiteral", this.templateLiteralText(texts, types).bytes());
      }
      case ShapeKindTag.Symbol:
        return Buf.ofText("Symbol");
      case ShapeKindTag.AnyObject:
        return Buf.ofText("AnyObject");
      case ShapeKindTag.Function: {
        const signatures = kind.value;
        return Buf.ofText(`Function(${signatures.declared.length})`);
      }
      case ShapeKindTag.ClassConstructor: {
        const class_ = kind.value;
        return wrapped("ClassConstructor", this.classLocation(class_).bytes());
      }
      case ShapeKindTag.Array: {
        const element = kind.element;
        const prefix = kind.isReadonly ? letters("readonly ") : NOTHING;
        const name = "Array";
        const buffer = pinned(typeText(this.queries, element));
        return wrapped(name, concat(prefix, buffer.bytes()).bytes());
      }
      case ShapeKindTag.Tuple: {
        const elements = kind.elements;
        return wrapped("Tuple", this.tupleText(elements, kind.isReadonly).bytes());
      }
      case ShapeKindTag.Builtin: {
        const class_ = kind.class_;
        const arguments_ = kind.arguments_;
        return wrapped("Builtin", this.builtinText(class_, arguments_).bytes());
      }
      case ShapeKindTag.Class: {
        const class_ = kind.value;
        return wrapped("Class", this.classLocation(class_).bytes());
      }
      case ShapeKindTag.ConstructorFunctionInstance: {
        const function_ = kind.value;
        return wrapped("ConstructorFunctionInstance", this.functionLocation(function_).bytes());
      }
      case ShapeKindTag.Object:
        return Buf.ofText("Object");
      case ShapeKindTag.Union: {
        const types = kind.value;
        return wrapped("Union", this.typeListText(types, letters(" | ")).bytes());
      }
      case ShapeKindTag.Int32: {
        const base = kind.base;
        return wrapped("Int32", typeText(this.queries, base).bytes());
      }
    }
  }

  className(this: Pinned<Writer>, class_: ClassId): Bytes | null {
    "use inline";
    const name = this.hir().classes[class_].name;
    return atomIsSome(name) ? atomBytes(this.queries, name) : null;
  }

  expressionSite(this: Pinned<Writer>, expression: ExprId): Site {
    const hir = this.hir();
    const kind = hir.exprs[expression].kind;
    let name: Bytes | null;
    if (kind.kind === ExprKindTag.Fn) {
      const function_ = kind.value;
      name = this.functionName(function_);
    } else {
      const exprKind = kind as ExprKind;
      if (exprKind.kind === ExprKindTag.Class) {
        const class_ = exprKind.value;
        name = this.className(class_);
      } else {
        name = null;
      }
    }
    return this.site(startOf(hir, expression), endOfExpr(hir, expression), name);
  }

  typeNodeSite(this: Pinned<Writer>, node: TypeNodeId): Site {
    "use inline";
    const typeNode = this.hir().types[node];
    return this.site(typeNode.pos, typeNode.end, null);
  }

  functionSite(this: Pinned<Writer>, function_: FnId): Site {
    const hir = this.hir();
    const owner = this.bound().fns[function_].owner;
    let end: u32;
    switch (owner.kind) {
      case FnOwnerKind.None:
        end = hir.fns[function_].start;
        break;
      case FnOwnerKind.Expr: {
        const expression = owner.value;
        end = endOfExpr(hir, expression);
        break;
      }
      case FnOwnerKind.Stmt: {
        const statement = owner.value;
        end = hir.stmts[statement].loc.end;
        break;
      }
      case FnOwnerKind.Member: {
        const member = owner.value;
        end = hir.members[member].loc.end;
        break;
      }
      case FnOwnerKind.Type: {
        const node = owner.value;
        end = hir.types[node].end;
        break;
      }
    }
    const name = this.functionName(function_);
    return this.site(hir.fns[function_].start, end, name);
  }

  classSite(this: Pinned<Writer>, class_: ClassId): Site {
    const hir = this.hir();
    const x = this.bound().classOwner[class_];
    const end = x.kind === ClassOwnerKind.Expr ? endOfExpr(hir, x.value) : hir.stmts[x.value].loc.end;
    const name = this.className(class_);
    return this.site(hir.classes[class_].start, end, name);
  }

  writeRoleAndOptions(this: Pinned<Writer>, file: FileId): void {
    const site = new Site(0, quoted(NOTHING));
    const role = pinned(Buf.ofText(formatted(f => fileRoleFmt(queriesRole(this.queries, file), f))));
    this.emitForFile(file, site, letters("role"), role);
    const options = moduleOptions(this.queries.c, file);
    const lines: Lasting<[Bytes, boolean][]> = [
      [letters("option verbatimModuleSyntax"), options.verbatimModuleSyntax],
      [letters("option isolatedModules"), options.isolatedModules],
      [letters("option allowSyntheticDefaultImports"), !options.forbidsSyntheticDefaultImports],
      [letters("option erasableSyntaxOnly"), options.erasableSyntaxOnly],
      [letters("option noImplicitAny"), options.noImplicitAny],
      [letters("option useUnknownInCatchVariables"), options.useUnknownInCatchVariables],
      [letters("option strictPropertyInitialization"), options.strictPropertyInitialization],
    ];
    for (const line of lines) {
      const query = line[0];
      this.emitForFile(file, site, query, boolText(line[1]));
    }
  }

  memberLookupText(this: Pinned<Writer>, lookup: MemberLookup): Buf {
    switch (lookup.kind) {
      case MemberLookupKind.Absent:
        return Buf.ofText("absent");
      case MemberLookupKind.Member: {
        const member = lookup.value;
        const all = pinned(new Buf());
        const bufs: Lasting<Pinned<Buf>[]> = [Buf.ofText("member "), this.objectMemberText(member)];
        for (const buf of bufs) all.add(buf.bytes());
        return all.moved();
      }
      case MemberLookupKind.Index: {
        const signature = lookup.value;
        const all = pinned(new Buf());
        const bufs: Lasting<Pinned<Buf>[]> = [Buf.ofText("index "), this.indexSignatureText(signature)];
        for (const buf of bufs) all.add(buf.bytes());
        return all.moved();
      }
    }
  }

  classMemberText(this: Pinned<Writer>, file: FileId, member: ClassMember): Buf {
    const hir = aotQueriesFiles(this.queries).hir(file);
    const memberSource = member.source;
    let source: string;
    let position: u32;
    switch (memberSource.kind) {
      case ClassMemberSourceKind.Member: {
        const id = memberSource.value;
        source = "Member";
        position = hir.members[id].start;
        break;
      }
      case ClassMemberSourceKind.ParameterProperty: {
        const id = memberSource.value;
        source = "ParameterProperty";
        position = hir.params[id].pos;
        break;
      }
      case ClassMemberSourceKind.ThisStore: {
        const store = memberSource.value;
        source = "ThisStore";
        position = startOf(hir, store);
        break;
      }
      case ClassMemberSourceKind.PrototypeStore: {
        const store = memberSource.value;
        source = "PrototypeStore";
        position = startOf(hir, store);
        break;
      }
      case ClassMemberSourceKind.StaticStore: {
        const store = memberSource.value;
        source = "StaticStore";
        position = startOf(hir, store);
        break;
      }
    }
    const line = this.lineOf(file, position);
    const text = pinned(this.memberNameText(member.name));
    text.addText(` ${formatted(f => objectMemberKindFmt(member.kind, f))} ${source} ${line} `);
    text.add(this.positionText(member.types).bytes());
    if (member.isStatic) text.addShort(0x63697461747320n, 7);
    if (member.isOptional) text.addText(" optional");
    return text.moved();
  }

  isFirstCompiledImporter(this: Pinned<Writer>, target: FileId): boolean {
    const files = aotQueriesFiles(this.queries);
    const first = files.codeGraph.compiledFiles.find(item => files.module(item).edges.includes(target)) ?? null;
    return first === this.queries.file;
  }

  writeDeclarationFileOptions(this: Pinned<Writer>): void {
    const files = aotQueriesFiles(this.queries);
    const edges = files.module(this.queries.file).edges;
    for (let index = 0; index < edges.length; index++) {
      const target = edges[index];
      const isDeclarationFile = queriesRole(this.queries, target) === FileRole.TypesOnly;
      if (
        isDeclarationFile &&
        !subarray(edges, 0, index).includes(target) &&
        this.isUnderRoot(target) &&
        this.isFirstCompiledImporter(target)
      )
        this.writeRoleAndOptions(target);
    }
  }

  writeContextualType(this: Pinned<Writer>, site: Site, expression: ExprId): void {
    const ty = contextualType(this.queries, expression);
    let e: ThrownGaveUp;
    let answer: Pinned<Buf> | ThrownGaveUp;
    if (ty instanceof ThrownGaveUp) {
      e = ty;
      answer = e;
    } else {
      answer = this.optionalTypeText(ty);
    }
    this.emit(site, letters("contextual"), answer);
  }

  writeMemberAccess(this: Pinned<Writer>, site: Site, access: ExprId): void {
    const lookup = memberAccess(this.queries, access);
    let e: ThrownGaveUp;
    let answer2: Pinned<Buf> | ThrownGaveUp;
    if (lookup instanceof ThrownGaveUp) {
      e = lookup;
      answer2 = e;
    } else {
      answer2 = this.memberLookupText(lookup);
    }
    this.emit(site, letters("member"), answer2);
    const enumAccess = constantEnumAccess(this.queries, access);
    if (!(enumAccess instanceof ThrownGaveUp) && enumAccess === null) return;
    let answer: Pinned<Buf> | ThrownGaveUp;
    if (!(enumAccess instanceof ThrownGaveUp) && enumAccess !== null) {
      answer = this.enumValueText(enumAccess);
    } else {
      if (!(enumAccess instanceof ThrownGaveUp)) unreachable();
      const reason = enumAccess.error;
      answer = new ThrownGaveUp(reason);
    }
    this.emit(site, letters("enum"), answer);
  }

  writeCallTarget(this: Pinned<Writer>, site: Site, target: CallTarget): void {
    const function_ = target.declaration;
    const declaration = function_ !== null ? pinned(this.functionLocation(function_)) : pinned(Buf.ofText("none"));
    this.emit(site, letters("call"), concat(letters("declaration "), declaration.bytes()));
    const result = pinned(this.positionText(target.result));
    this.emit(site, letters("call result"), result);
    const signature = queriesSignature(this.queries, target.signature);
    const answer = pinned(this.signatureText(signature));
    this.emit(site, letters("call signature"), answer);
  }

  writeTypeArguments(this: Pinned<Writer>, site: Site, query: Bytes, arguments_: Lasting<TypeArgument[]> | ThrownGaveUp): void {
    if (!(arguments_ instanceof ThrownGaveUp)) {
      for (const pair of arguments_) {
        const text = pinned(this.typeArgumentText(pair));
        this.emit(site, query, text);
      }
      return;
    }
    const reason = arguments_.error;
    this.emit(site, query, new ThrownGaveUp(reason));
  }

  writeCall(this: Pinned<Writer>, site: Site, call: ExprId): void {
    const target = resolvedCall(this.queries, call);
    if (!(target instanceof ThrownGaveUp) && target !== null) {
      this.writeCallTarget(site, target);
    } else if (!(target instanceof ThrownGaveUp) && target === null) {
      this.emit(site, letters("call"), Buf.ofText("none"));
    } else {
      if (!(target instanceof ThrownGaveUp)) unreachable();
      const reason = target.error;
      this.emit(site, letters("call"), new ThrownGaveUp(reason));
    }
    const arguments_ = callTypeArguments(this.queries, call);
    this.writeTypeArguments(site, letters("call type argument"), arguments_);
  }

  untypedMember(this: Pinned<Writer>, property: PropId): [Bytes, ObjectMemberKind] | null {
    const hir = this.hir();
    const key = hir.props[property].key;
    if (key.kind !== PropKeyKind.Name) return null;
    const name = key.value;
    const kind2 = hir.props[property].kind;
    let kind: ObjectMemberKind;
    switch (kind2) {
      case PropKind.Init:
      case PropKind.Shorthand:
        kind = ObjectMemberKind.Field;
        break;
      case PropKind.Method:
        kind = ObjectMemberKind.Method;
        break;
      case PropKind.Getter:
        kind = ObjectMemberKind.Getter;
        break;
      case PropKind.Setter:
        kind = ObjectMemberKind.Setter;
        break;
      default:
        return null;
    }
    return [atomBytes(this.queries, name), kind];
  }

  untypedIdentity(this: Pinned<Writer>, properties: Span<PropId>): TypeIdentity | null {
    const from = properties.start;
    const end = (properties.start + properties.len) >>> 0;
    const members = pinned(new Vec<[Bytes, ObjectMemberKind]>());
    let found: boolean = true;
    for (let i = from; i < end; i++) {
      const untypedMember = this.untypedMember(propIdFrom(i));
      if (untypedMember !== null) members.push(untypedMember);
      if (untypedMember === null) {
        found = false;
        break;
      }
    }
    if (!found) return null;
    const bytess = members.all();
    return describeUntypedMembers(vecOf(bytess).all());
  }

  writeLiteralIdentities(this: Pinned<Writer>, site: Site, literal: ExprId, properties: Span<PropId>): void {
    const ty = expressionType(this.queries, literal);
    let e: ThrownGaveUp;
    let identity2: TypeIdentity | ThrownGaveUp;
    tried2: {
      if (ty instanceof ThrownGaveUp) {
        e = ty;
      } else {
        const identity = typeIdentity(this.queries, ty);
        if (identity instanceof ThrownGaveUp) {
          e = identity;
        } else {
          identity2 = identity;
          break tried2;
        }
      }
      identity2 = e;
    }
    let e2: ThrownGaveUp;
    let buf: Pinned<Buf> | ThrownGaveUp;
    if (identity2 instanceof ThrownGaveUp) {
      e2 = identity2;
      buf = e2;
    } else {
      buf = identityText(identity2);
    }
    this.emit(site, letters("identity"), buf);
    const identity = this.untypedIdentity(properties);
    if (identity !== null) this.emit(site, letters("untyped identity"), identityText(identity));
  }

  writeResultIdentity(this: Pinned<Writer>, site: Site, ty: TypeId | ThrownGaveUp): void {
    if (!!(ty instanceof ThrownGaveUp)) return;
    const shape = typeShape(this.queries, ty);
    if (!(shape instanceof ThrownGaveUp) && shape.kind.kind === ShapeKindTag.Object) {
      const origin = pinned(this.originText(ty));
      this.emit(site, letters("origin"), origin);
    }
    const identity = typeIdentity(this.queries, ty);
    let e: ThrownGaveUp;
    let buf: Pinned<Buf> | ThrownGaveUp;
    if (identity instanceof ThrownGaveUp) {
      e = identity;
      buf = e;
    } else {
      buf = identityText(identity);
    }
    this.emit(site, letters("identity"), buf);
  }

  writeExpression(this: Pinned<Writer>, expression: ExprId): void {
    const site = this.expressionSite(expression);
    const ty = expressionType(this.queries, expression);
    this.emitType(site, letters("type"), ty);
    const predicted = predictedExpressionType(this.queries, expression);
    if (
      !(predicted instanceof ThrownGaveUp
        ? ty instanceof ThrownGaveUp && predicted.error === ty.error
        : !(ty instanceof ThrownGaveUp) && predicted === ty)
    )
      this.emitType(site, letters("predicted"), predicted);
    const kind = this.hir().exprs[expression].kind;
    switch (kind.kind) {
      case ExprKindTag.Object: {
        const properties = kind.value;
        this.writeContextualType(site, expression);
        this.writeLiteralIdentities(site, expression, properties);
        return;
      }
      case ExprKindTag.Array:
      case ExprKindTag.Fn:
      case ExprKindTag.Number:
      case ExprKindTag.String:
        this.writeContextualType(site, expression);
        return;
      case ExprKindTag.Dot:
      case ExprKindTag.Index:
        this.writeMemberAccess(site, expression);
        return;
      case ExprKindTag.Call:
      case ExprKindTag.New:
      case ExprKindTag.TaggedTemplate:
        this.writeCall(site, expression);
        this.writeResultIdentity(site, ty);
        return;
      case ExprKindTag.Missing:
      case ExprKindTag.Ident:
      case ExprKindTag.PrivateIdentifier:
      case ExprKindTag.This:
      case ExprKindTag.Super:
      case ExprKindTag.Null:
      case ExprKindTag.True:
      case ExprKindTag.False:
      case ExprKindTag.BigInt:
      case ExprKindTag.Regex:
      case ExprKindTag.Template:
      case ExprKindTag.Class:
      case ExprKindTag.Unary:
      case ExprKindTag.Binary:
      case ExprKindTag.Assign:
      case ExprKindTag.Cond:
      case ExprKindTag.Spread:
      case ExprKindTag.Await:
      case ExprKindTag.Yield:
      case ExprKindTag.As:
      case ExprKindTag.Satisfies:
      case ExprKindTag.AsConst:
      case ExprKindTag.NonNull:
      case ExprKindTag.Instantiation:
      case ExprKindTag.Jsx:
      case ExprKindTag.ImportCall:
      case ExprKindTag.ImportMeta:
      case ExprKindTag.NewTarget:
      case ExprKindTag.JsxText:
        return;
    }
  }

  symbolOriginText(this: Pinned<Writer>, symbol: Sym): Buf {
    const files = aotQueriesFiles(this.queries);
    const name = atomBytes(this.queries, files.symbol(symbol).name);
    const all = listDeref<[FileId, Decl]>(files.declsOf(symbol));
    const firstDeclaration = all.length > 0 ? all[0] : null;
    let location: Pinned<Buf>;
    if (firstDeclaration !== null) {
      const [file, declaration] = firstDeclaration;
      location = this.location(file, hir => hir.start(hir.node(declaration, declToNode)));
    } else {
      location = Buf.ofText("outside");
    }
    return concat(letters("symbol "), name, letters(" "), location.bytes());
  }

  originText(this: Pinned<Writer>, objectType: TypeId): Buf {
    const origin = objectOrigin(this.queries, objectType);
    switch (origin.kind) {
      case ObjectOriginKind.Symbol: {
        const symbol = origin.value;
        return this.symbolOriginText(symbol);
      }
      case ObjectOriginKind.TypeLiteral: {
        const { file, node } = origin;
        const location = pinned(this.location(file, hir => hir.types[node].pos));
        return concat(letters("type literal "), location.bytes());
      }
      case ObjectOriginKind.MappedType: {
        const { file, node } = origin;
        const location = pinned(this.location(file, hir => hir.types[node].pos));
        return concat(letters("mapped type "), location.bytes());
      }
      case ObjectOriginKind.ObjectLiteral: {
        const { file, expression } = origin;
        const location = pinned(this.location(file, hir => startOf(hir, expression)));
        return concat(letters("object literal "), location.bytes());
      }
      case ObjectOriginKind.Computed:
        return Buf.ofText("computed");
    }
  }

  writeDeclaredClass(this: Pinned<Writer>, site: Site, found: ClassRef): void {
    const shape = classShape(this.queries, found);
    for (const member of shape.members) {
      const text = pinned(this.classMemberText(found.file, member));
      this.emit(site, letters("declares"), text);
    }
  }

  writeAcceptedPrimitives(this: Pinned<Writer>, site: Site, objectType: TypeId): void {
    const primitives = acceptedPrimitives(this.queries, objectType);
    let e: ThrownGaveUp;
    let buf: Pinned<Buf> | ThrownGaveUp;
    if (primitives instanceof ThrownGaveUp) {
      e = primitives;
      buf = e;
    } else {
      buf = primitivesText(primitives);
    }
    this.emit(site, letters("primitives"), buf);
  }

  writeAwaitedType(this: Pinned<Writer>, site: Site, ty: TypeId): void {
    "use inline";
    const awaited = awaitedType(this.queries, ty);
    this.emitType(site, letters("awaited"), awaited);
  }

  writeFirstOverload(this: Pinned<Writer>, site: Site, signatures: Lasting<SigId[]>): void {
    const function_ = firstOverload(this.queries, signatures);
    const answer = function_ !== null ? pinned(this.functionLocation(function_)) : pinned(Buf.ofText("none"));
    this.emit(site, letters("first overload"), answer);
  }

  writeQueriesByShape(this: Pinned<Writer>, site: Site, ty: TypeId, kind: ShapeKind): void {
    switch (kind.kind) {
      case ShapeKindTag.Object: {
        const origin = pinned(this.originText(ty));
        this.emit(site, letters("origin"), origin);
        this.writeTypeMembers(site, ty);
        this.writeAcceptedPrimitives(site, ty);
        return;
      }
      case ShapeKindTag.Class: {
        const class_ = kind.value;
        this.writeTypeMembers(site, ty);
        this.writeDeclaredClass(site, class_);
        this.writeAcceptedPrimitives(site, ty);
        const arguments_ = classTypeArguments(this.queries, class_, ty);
        this.writeTypeArguments(site, letters("class type argument"), arguments_);
        return;
      }
      case ShapeKindTag.ConstructorFunctionInstance:
        this.writeTypeMembers(site, ty);
        return;
      case ShapeKindTag.Builtin:
        this.writeAcceptedPrimitives(site, ty);
        this.writeAwaitedType(site, ty);
        return;
      case ShapeKindTag.Union:
        this.writeAwaitedType(site, ty);
        return;
      case ShapeKindTag.Function: {
        const signatures = kind.value;
        this.writeFirstOverload(site, signatures.declared);
        return;
      }
      case ShapeKindTag.Anything:
      case ShapeKindTag.TypeVariable:
      case ShapeKindTag.Never:
      case ShapeKindTag.Undefined:
      case ShapeKindTag.Null:
      case ShapeKindTag.Boolean:
      case ShapeKindTag.BooleanLiteral:
      case ShapeKindTag.Number:
      case ShapeKindTag.NumberLiteral:
      case ShapeKindTag.NumericEnumMember:
      case ShapeKindTag.BigInt:
      case ShapeKindTag.BigIntLiteral:
      case ShapeKindTag.String:
      case ShapeKindTag.StringLiteral:
      case ShapeKindTag.TemplateLiteral:
      case ShapeKindTag.Symbol:
      case ShapeKindTag.AnyObject:
      case ShapeKindTag.ClassConstructor:
      case ShapeKindTag.Array:
      case ShapeKindTag.Tuple:
      case ShapeKindTag.Int32:
        return;
    }
  }

  writeTypeNode(this: Pinned<Writer>, node: TypeNodeId): void {
    const site = this.typeNodeSite(node);
    const written = writtenType(this.queries, node);
    const answer = pinned(this.writtenText(written));
    this.emit(site, letters("written"), answer);
    if (written.kind !== WrittenTypeKind.Written) return;
    const ty = written.value;
    const shape = typeShape(this.queries, ty);
    let e: ThrownGaveUp;
    let answer2: Pinned<Buf> | ThrownGaveUp;
    if (shape instanceof ThrownGaveUp) {
      e = shape;
      answer2 = e;
    } else {
      answer2 = this.shapeText(shape);
    }
    this.emit(site, letters("shape"), answer2);
    const identity = typeIdentity(this.queries, ty);
    let e2: ThrownGaveUp;
    let buf: Pinned<Buf> | ThrownGaveUp;
    if (identity instanceof ThrownGaveUp) {
      e2 = identity;
      buf = e2;
    } else {
      buf = identityText(identity);
    }
    this.emit(site, letters("identity"), buf);
    if (!(shape instanceof ThrownGaveUp)) this.writeQueriesByShape(site, ty, shape.kind);
  }

  writeTypeMembers(this: Pinned<Writer>, site: Site, ty: TypeId): void {
    const members = objectMembers(this.queries, ty);
    if (!(members instanceof ThrownGaveUp)) {
      for (const member of members) {
        const text = pinned(this.objectMemberText(member));
        this.emit(site, letters("has"), text);
      }
    } else {
      const reason = members.error;
      this.emit(site, letters("has"), new ThrownGaveUp(reason));
    }
    const signatures = indexSignatures(this.queries, ty);
    if (!(signatures instanceof ThrownGaveUp)) {
      for (const signature of signatures) {
        const text = pinned(this.indexSignatureText(signature));
        this.emit(site, letters("index"), text);
      }
      return;
    }
    const reason = signatures.error;
    this.emit(site, letters("index"), new ThrownGaveUp(reason));
  }

  writeParameters(this: Pinned<Writer>): void {
    const hir = this.hir();
    const bound = this.bound();
    const end = hir.params.length;
    for (let parameter = 0; parameter < end; parameter++) {
      if (bound.paramFn[parameter] === FN_ID_NONE) continue;
      const node = hir.params[parameter];
      let end2: u32;
      if (node.loc.end === 0) {
        end2 = hir.pats[node.pat].end;
      } else {
        const end = node.loc.end;
        end2 = end;
      }
      const site = this.site(node.pos, end2, null);
      const ty = parameterType(this.queries, parameter);
      this.emitType(site, letters("parameter"), ty);
    }
  }

  writeBindings(this: Pinned<Writer>): void {
    const hir = this.hir();
    const bound = this.bound();
    const end = hir.pats.length;
    for (let pattern = 0; pattern < end; pattern++) {
      const isBound = bound.patParent[pattern].kind !== PatParentKind.None && bound.patSymbol[pattern] !== SYMBOL_ID_NONE;
      if (!isBound || hir.pats[pattern].kind.kind !== PatKindTag.Ident) continue;
      const site = this.site(hir.pats[pattern].pos, hir.pats[pattern].end, null);
      const ty = bindingType(this.queries, pattern);
      this.emitType(site, letters("binding"), ty);
      const symbol = canonicalSymbol(this.queries, this.queries.file, bound.patSymbol[pattern]);
      const written = writtenVariableType(this.queries, symbol);
      const answer = pinned(this.writtenText(written));
      this.emit(site, letters("variable"), answer);
    }
  }

  writeClassShape(this: Pinned<Writer>, site: Site, query: Bytes, shape: ClassShape): void {
    const header = `computed instance ${shape.hasComputedInstanceName}`;
    this.emit(site, query, Buf.ofText(header));
    const memberQuery = pinned(concat(query, letters(" member")));
    const file = classDeclarationFile(shape.declaration);
    for (const member of shape.members) {
      const text = pinned(this.classMemberText(file, member));
      this.emit(site, memberQuery.bytes(), text);
    }
  }

  writeFunctions(this: Pinned<Writer>): void {
    const hir = this.hir();
    const bound = this.bound();
    const file = this.queries.file;
    const end = hir.fns.length;
    for (let function_ = 0; function_ < end; function_++) {
      if (bound.fns[function_].owner.kind === FnOwnerKind.None) continue;
      const site = this.functionSite(function_);
      const ty = returnType(this.queries, function_);
      this.emitType(site, letters("returns"), ty);
      const function2: FunctionRef = new FunctionRef(file, function_);
      let signature = functionSignature(this.queries, function2);
      const result = functionResult(this.queries, function2);
      signature = signature.withResult(signature.result.withChecked(result));
      const answer = pinned(this.signatureText(signature));
      this.emit(site, letters("signature"), answer);
      const implementation = overloadImplementation(this.queries, function2);
      if (implementation !== null) {
        const location = pinned(this.functionLocation(implementation));
        this.emit(site, letters("overload implementation"), location);
      }
      const shape = constructorFunctionShape(this.queries, function2);
      if (shape !== null) this.writeClassShape(site, letters("constructor function"), shape);
      const parent = constructorFunctionParent(this.queries, function2);
      if (parent !== null) {
        const location = pinned(this.parentLocation(parent));
        this.emit(site, letters("constructor function parent"), location);
      }
    }
  }

  hasClassBinding(this: Pinned<Writer>, class_: ClassId): boolean {
    const symbol = this.bound().classSymbol[class_];
    if (symbol === SYMBOL_ID_NONE) return false;
    const symbol2 = canonicalSymbol(this.queries, this.queries.file, symbol);
    return classOfBinding(this.queries, symbol2) !== null;
  }

  writeClasses(this: Pinned<Writer>): void {
    const hir = this.hir();
    const bound = this.bound();
    const file = this.queries.file;
    const end = hir.classes.length;
    for (let class_ = 0; class_ < end; class_++) {
      if (bound.classScope[class_] === SCOPE_ID_NONE) continue;
      const site = this.classSite(class_);
      const shape = classShape(this.queries, new ClassRef(file, class_));
      this.writeClassShape(site, letters("class"), shape);
      const binding = this.hasClassBinding(class_) ? letters("yes") : letters("no");
      this.emit(site, letters("class binding"), Buf.of(binding));
    }
  }

  writeEnumMembers(this: Pinned<Writer>): void {
    const hir = this.hir();
    const bound = this.bound();
    const list = hir.enumMembers;
    const end = (list !== null ? list.all() : []).length;
    for (let member = 0; member < end; member++) {
      const list = bound.enumMemberOwner;
      if ((list !== null ? list.all() : [])[member] === ENUM_ID_NONE) continue;
      const enumMembers = hir.enumMembers;
      const x = (enumMembers !== null ? enumMembers.all() : [])[member].pos;
      const list2 = hir.enumMembers;
      const site = this.site(x, (list2 !== null ? list2.all() : [])[member].loc.end, null);
      const value = enumMemberValue(this.queries, member);
      let e: ThrownGaveUp;
      let answer: Pinned<Buf> | ThrownGaveUp;
      if (value instanceof ThrownGaveUp) {
        e = value;
        answer = e;
      } else {
        const enumConstant = value;
        answer = enumConstant !== null ? this.enumConstantText(enumConstant) : Buf.ofText("none");
      }
      this.emit(site, letters("enum member"), answer);
    }
  }
}

function quoted(text: Bytes): Buf {
  "use inline";
  return concat(letters("`"), text, letters("`"));
}

function excerpt(text: Bytes): Buf {
  const collapsed = pinned(new Buf(Math.min(text.length, 2 * MAX_SUBJECT_BYTES)));
  let isAfterSpace: boolean = false;
  for (const byte of text) {
    const isSpace = isAsciiBlank(byte);
    if (!isSpace) collapsed.push(byte);
    else if (!isAfterSpace) collapsed.push(ch(" "));
    isAfterSpace = isSpace;
    if (collapsed.length > MAX_SUBJECT_BYTES + 4) break;
  }
  if (collapsed.length <= MAX_SUBJECT_BYTES) return collapsed.moved();
  let end: usize = MAX_SUBJECT_BYTES;
  while (end > 0 && (collapsed.room[end] & 192) === 128) end--;
  collapsed.truncate(end);
  collapsed.addShort(0x2e2e2en, 3);
  return collapsed.moved();
}

function lineNumber(lineStarts: Lasting<u32[]>, position: u32): u32 {
  "use inline";
  return partitionPoint(lineStarts, 0, lineStarts.length, given => given <= position) >>> 0;
}
