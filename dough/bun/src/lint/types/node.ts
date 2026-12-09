"use on demand";
"use among threads";
import type { Bytes } from "../../../rust/bytes.ts";
import { u64 } from "dough";
import { query } from "../../ahead.ts";
import { EnumMember, ExportSpec, ImportSpec, Member, Param, Prop, TypeParam } from "../ast/decl.ts";
import { Expr } from "../ast/expr.ts";
import { Pat, PatElem, PatProp } from "../ast/pat.ts";
import { Case, Stmt, VarDecl } from "../ast/stmt.ts";
import { TupleElem, TypeNode } from "../ast/ty.ts";
import { type Node as WalkNode, NodeKind } from "../ast/walk.ts";
import type { File } from "../runner.ts";
import { Span } from "../span.ts";
import { idInProgram } from "./index.ts";
import { Signature } from "./signature.ts";
import { TsSymbol } from "./symbol.ts";
import { Type } from "./ty.ts";
import { Successors } from "../../model/core/iter/sources/successors.ts";
import { type FxHasher, fxBuildHasherBuildHasher } from "../../model/rustc-hash.ts";
import { Child, type FileInfo, type ModifierFlags, type NodeFlags, NodeRef, type SymbolRef } from "../../sema/check/services/vocabulary.ts";
import { FLAGS_DEFINITE, FLAGS_OPTIONAL, FLAGS_REST, type Flags } from "../../sema/hir.ts";
import { Kind, NODE_FILE, type Node as SemaNodeNode, NodeDataKind, Part, nodeIsSome } from "../../sema/node.ts";
import type { FileId } from "../../sema/program.ts";
import type { SigId, TypeId } from "../../sema/types.ts";

/**
 * `ts.Node`: a node in any file of the program, shaped like TypeScript's syntax tree.
 *
 * `TsSymbol.declarations` yields these, and they can be anywhere: in another file, in `node_modules`, in
 * `lib.d.ts`. Rules look at such a node's kind, modifiers, name, parent and file. In the linted file,
 * `TsNode.toAst` maps back to the `ast` handles, which expose much more.
 *
 * `ts.isParameter(node)` is `node.kind() == SyntaxKind::Parameter`.
 */
export class TsNode implements Value {
  constructor(
    readonly file: File,
    readonly raw: NodeRef,
  ) {}

  hash(other: Pinned<FxHasher>): void {
    this.hash2(other);
  }

  hashOne(): u64 {
    "use inline";
    const state = fxBuildHasherBuildHasher();
    this.hash2(state);
    return state.finish();
  }

  toTsNode(): TsNode {
    return this;
  }

  eq(other: TsNode): boolean {
    return this.raw.equals(other.raw);
  }

  hash2(state: Pinned<FxHasher>): void {
    this.raw.hash2(state);
  }

  locate(given: File): TsNode {
    return this;
  }

  static new(file: File, inFile: FileId, node: SemaNodeNode): TsNode {
    return new TsNode(file, new NodeRef(inFile, node));
  }

  static of(file: File, raw: NodeRef): TsNode {
    return new TsNode(file, raw);
  }

  some(node: SemaNodeNode): TsNode | null {
    "use inline";
    return nodeIsSome(node) ? TsNode.new(this.file, this.raw.file, node) : null;
  }

  /** `node.kind` */
  kind(): Kind {
    "use inline";
    return query<Kind>(this.file, q => q.nodeKind(this.raw));
  }

  /** `node.parent`. `null` for a `SourceFile`. */
  parent(): TsNode | null {
    return this.some(query(this.file, q => q.nodeParent(this.raw)));
  }

  /** Its parent, grandparent and so on. The last one is the `SourceFile`. */
  ancestors(): Successors<TsNode> {
    "use inline";
    return new Successors<TsNode>(this.parent(), node => node.parent());
  }

  child(child: Child): TsNode | null {
    return this.some(query(this.file, q => q.nodeChild(this.raw, child)));
  }

  /** `node.name`, `ts.getNameOfDeclaration(node)` */
  getName(): TsNode | null {
    return this.child(Child.Name);
  }

  /** `node.propertyName` of a specifier or a binding element. */
  propertyName(): TsNode | null {
    return this.child(Child.PropertyName);
  }

  /** `node.expression` */
  expression(): TsNode | null {
    return this.child(Child.Expression);
  }

  /** `node.initializer` */
  initializer(): TsNode | null {
    return this.child(Child.Initializer);
  }

  /** `node.type` */
  typeNode(): TsNode | null {
    return this.child(Child.Type);
  }

  /** `node.constraint` of a type parameter. */
  constraint(): TsNode | null {
    return this.child(Child.Constraint);
  }

  /** `node.default` of a type parameter. */
  defaultType(): TsNode | null {
    return this.child(Child.Default);
  }

  /** `node.text` of an identifier, a private identifier, a string or a numeric literal. Empty for any other node. */
  text(): Bytes {
    "use inline";
    return query<Bytes>(this.file, q => q.nodeText(this.raw));
  }

  /** `node.getText()`. Empty in a default library file, whose text isn't retained. */
  getSourceText(): Bytes {
    "use inline";
    return query<Bytes>(this.file, q => q.nodeSourceText(this.raw));
  }

  /** The HIR's flags for the node. Besides the modifiers, they record tokens like `?`, `...` and `!`. */
  hirFlags(): Flags {
    "use inline";
    return query<Flags>(this.file, q => q.nodeHirFlags(this.raw));
  }

  /**
   * `ts.isTypeOnlyImportOrExportDeclaration(node)`: a specifier, a clause or a namespace import or export that's
   * marked `type` itself or is part of an `import type` or `export type`.
   */
  isTypeOnlyImportOrExportDeclaration(): boolean {
    "use inline";
    return query<boolean>(this.file, q => q.isTypeOnly(this.raw, true));
  }

  /** `node.questionToken !== undefined` on a parameter, a property or a method. */
  hasQuestionToken(): boolean {
    "use inline";
    return (this.hirFlags() & FLAGS_OPTIONAL) !== 0;
  }

  /** `node.dotDotDotToken !== undefined` on a parameter or a binding element. */
  hasDotDotDotToken(): boolean {
    "use inline";
    return (this.hirFlags() & FLAGS_REST) !== 0;
  }

  /** `node.exclamationToken !== undefined` on a variable or a property. */
  hasExclamationToken(): boolean {
    "use inline";
    return (this.hirFlags() & FLAGS_DEFINITE) !== 0;
  }

  /** `ts.getCombinedModifierFlags(node)` */
  modifierFlags(): ModifierFlags {
    "use inline";
    return query<ModifierFlags>(this.file, q => q.nodeModifierFlags(this.raw));
  }

  /** `tsutils.isModifierFlagSet(node, flags)` */
  hasModifier(flags: ModifierFlags): boolean {
    "use inline";
    return (this.modifierFlags() & flags) !== 0;
  }

  /** `ts.getCombinedNodeFlags(node)` */
  flags(): NodeFlags {
    "use inline";
    return query<NodeFlags>(this.file, q => q.nodeFlags(this.raw));
  }

  /** `node.getSourceFile()` */
  getSourceFile(): SourceFile {
    return SourceFile.new(this.file, this.raw.file);
  }

  /** True if it's in the linted file. */
  isInLintedFile(): boolean {
    return this.raw.file === idInProgram(this.file);
  }

  /**
   * `[node.getStart(), node.getEnd()]`, a range in the text of **its own** file. `0..0` in a default library file,
   * whose text isn't retained, and for some nodes that have no handle in [`ast`]: a `TemplateSpan`, a `CaseBlock`,
   * `NamedExports`.
   */
  span(): Span {
    "use inline";
    const [start, end]: [u32, u32] = query(this.file, q => q.nodeSpan(this.raw));
    return Span.new(start, end);
  }

  /**
   * `services.tsNodeToESTreeNodeMap.get(node)`. `null` if it's in another file, or if the node has no handle: a
   * name, a `Block` that's a function body, a heritage clause.
   */
  toAst(): WalkNode | null {
    if (!this.isInLintedFile()) return null;
    const file = this.file;
    const nodeData = query(file, q => q.nodeData(this.raw));
    let node: WalkNode;
    switch (nodeData.kind) {
      case NodeDataKind.File:
        node = { kind: NodeKind.File, value: file };
        break;
      case NodeDataKind.Expr: {
        const some = Expr.some(file, nodeData.value);
        if (some === null) return null;
        node = { kind: NodeKind.Expr, value: some };
        break;
      }
      case NodeDataKind.Stmt: {
        const some = Stmt.some(file, nodeData.value);
        if (some === null) return null;
        node = { kind: NodeKind.Stmt, value: some };
        break;
      }
      case NodeDataKind.Type: {
        const some = TypeNode.some(file, nodeData.value);
        if (some === null) return null;
        node = { kind: NodeKind.Type, value: some };
        break;
      }
      case NodeDataKind.Pat: {
        const some = Pat.some(file, nodeData.value);
        if (some === null) return null;
        node = { kind: NodeKind.Pat, value: some };
        break;
      }
      case NodeDataKind.PatProp: {
        const some = PatProp.some(file, nodeData.value);
        if (some === null) return null;
        node = { kind: NodeKind.PatProp, value: some };
        break;
      }
      case NodeDataKind.PatElem: {
        const some = PatElem.some(file, nodeData.value);
        if (some === null) return null;
        node = { kind: NodeKind.PatElem, value: some };
        break;
      }
      case NodeDataKind.Param: {
        const some = Param.some(file, nodeData.value);
        if (some === null) return null;
        node = { kind: NodeKind.Param, value: some };
        break;
      }
      case NodeDataKind.TypeParam: {
        const some = TypeParam.some(file, nodeData.value);
        if (some === null) return null;
        node = { kind: NodeKind.TypeParam, value: some };
        break;
      }
      case NodeDataKind.Member: {
        const some = Member.some(file, nodeData.value);
        if (some === null) return null;
        node = { kind: NodeKind.Member, value: some };
        break;
      }
      case NodeDataKind.Prop: {
        const some = Prop.some(file, nodeData.value);
        if (some === null) return null;
        node = { kind: NodeKind.Prop, value: some };
        break;
      }
      case NodeDataKind.VarDecl: {
        const some = VarDecl.some(file, nodeData.value);
        if (some === null) return null;
        node = { kind: NodeKind.VarDecl, value: some };
        break;
      }
      case NodeDataKind.Case: {
        const some = Case.some(file, nodeData.value);
        if (some === null) return null;
        node = { kind: NodeKind.Case, value: some };
        break;
      }
      case NodeDataKind.EnumMember: {
        const some = EnumMember.some(file, nodeData.value);
        if (some === null) return null;
        node = { kind: NodeKind.EnumMember, value: some };
        break;
      }
      case NodeDataKind.ImportSpec: {
        const some = ImportSpec.some(file, nodeData.value);
        if (some === null) return null;
        node = { kind: NodeKind.ImportSpec, value: some };
        break;
      }
      case NodeDataKind.ExportSpec: {
        const some = ExportSpec.some(file, nodeData.value);
        if (some === null) return null;
        node = { kind: NodeKind.ExportSpec, value: some };
        break;
      }
      case NodeDataKind.TupleElem: {
        const some = TupleElem.some(file, nodeData.value);
        if (some === null) return null;
        node = { kind: NodeKind.TupleElem, value: some };
        break;
      }
      case NodeDataKind.Paren: {
        const expression = this.expression();
        if (expression === null) return null;
        return expression.toAst();
      }
      case NodeDataKind.None:
      case NodeDataKind.Modifier:
      case NodeDataKind.Name:
      case NodeDataKind.Part:
        return null;
    }
    return node;
  }

  /** `checker.getTypeAtLocation(node)` */
  getTypeAtLocation(): Type {
    "use inline";
    return Type.new(
      this.file,
      query(this.file, q => q.typeAtLocation(this.raw)),
    );
  }

  /** `checker.getSymbolAtLocation(node)` */
  getSymbolAtLocation(): TsSymbol | null {
    "use inline";
    const id: SymbolRef | null = query(this.file, q => q.symbolAtLocation(this.raw));
    if (id === null) return null;
    return TsSymbol.new(this.file, id);
  }

  /** `checker.getTypeFromTypeNode(node)` */
  getTypeFromTypeNode(): Type {
    "use inline";
    return Type.new(
      this.file,
      query(this.file, q => q.typeFromTypeNode(this.raw)),
    );
  }

  /**
   * `checker.getContextFreeTypeOfExpression(node)` as a caller would get it before anything has resolved the call
   * `node`: the call's type without a contextual type. Nothing is cached, so call it once.
   */
  getContextFreeTypeOfFreshlyResolvedCall(): Type {
    "use inline";
    const id = query<TypeId>(this.file, q => q.contextFreeTypeOfFreshlyResolvedCall(this.raw));
    return Type.new(this.file, id);
  }

  /**
   * The text of the `@deprecated` tag among `getJSDocTags(node)`. Only the node's own tags count, nothing is
   * inherited.
   */
  deprecation(): Bytes | null {
    "use inline";
    return query<Bytes | null>(this.file, q => q.deprecationOfNode(this.raw));
  }

  /** `checker.getApparentTypeOfContextualType(node)` */
  getApparentTypeOfContextualType(): Type | null {
    "use inline";
    const id: TypeId | null = query(this.file, q => q.apparentTypeOfContextualType(this.raw));
    if (id === null) return null;
    return Type.new(this.file, id);
  }

  /** `checker.getContextualType(node)` */
  getContextualType(): Type | null {
    "use inline";
    const id: TypeId | null = query(this.file, q => q.contextualType(this.raw));
    if (id === null) return null;
    return Type.new(this.file, id);
  }

  /** `checker.getContextualTypeForArgumentAtIndex(node, index)` */
  getContextualTypeForArgumentAtIndex(index: usize): Type | null {
    const index2 = index >>> 0;
    const id: TypeId | null = query(this.file, q => q.contextualTypeForArgumentAtIndex(this.raw, index2));
    if (id === null) return null;
    return Type.new(this.file, id);
  }

  /** `checker.getResolvedSignature(node)` */
  getResolvedSignature(): Signature | null {
    "use inline";
    const id: SigId | null = query(this.file, q => q.resolvedSignature(this.raw));
    if (id === null) return null;
    return Signature.new(this.file, id);
  }

  /** `checker.getSignatureFromDeclaration(node)` */
  getSignatureFromDeclaration(): Signature | null {
    "use inline";
    const id: SigId | null = query(this.file, q => q.signatureFromDeclaration(this.raw));
    if (id === null) return null;
    return Signature.new(this.file, id);
  }

  /** `checker.getShorthandAssignmentValueSymbol(node)` */
  getShorthandAssignmentValueSymbol(): TsSymbol | null {
    "use inline";
    const id: SymbolRef | null = query(this.file, q => q.shorthandAssignmentValueSymbol(this.raw));
    if (id === null) return null;
    return TsSymbol.new(this.file, id);
  }

  /** `clause.token` of a `HeritageClause`: `ExtendsKeyword` or `ImplementsKeyword`. `Unknown` for any other node. */
  token(): Kind {
    const nodeData = query(this.file, q => q.nodeData(this.raw));
    if (nodeData.kind === NodeDataKind.Part && nodeData.first === Part.Extends) return Kind.ExtendsKeyword;
    if (nodeData.kind === NodeDataKind.Part && nodeData.first === Part.Implements) return Kind.ImplementsKeyword;
    return Kind.Unknown;
  }
}

/** `ts.SourceFile`, and what `ts.Program` knows about it. */
export class SourceFile implements Value {
  constructor(
    readonly file: File,
    readonly id: FileId,
  ) {}

  static new(file: File, id: FileId): SourceFile {
    return new SourceFile(file, id);
  }

  info(): Pinned<FileInfo> {
    "use inline";
    return query<Pinned<FileInfo>>(this.file, q => q.fileInfo(this.id));
  }

  /** The `SourceFile` as a node. */
  node(): TsNode {
    return TsNode.new(this.file, this.id, NODE_FILE);
  }

  /** `checker.getSymbolAtLocation(sourceFile)`: the module. `null` for a script. */
  symbol(): TsSymbol | null {
    return this.node().getSymbolAtLocation();
  }

  /** `sourceFile.fileName`: absolute, with `/` as the separator. */
  fileName(): Bytes {
    return this.info().fileName;
  }

  /** `program.isSourceFileDefaultLibrary(sourceFile)`: one of TypeScript's `lib.*.d.ts` files. */
  isDefaultLibrary(): boolean {
    return this.info().isDefaultLibrary;
  }

  /** `sourceFile.isDeclarationFile` */
  isDeclarationFile(): boolean {
    return this.info().isDeclarationFile;
  }

  /** `program.isSourceFileFromExternalLibrary(sourceFile)`: the file was found in `node_modules`. */
  isFromExternalLibrary(): boolean {
    return this.info().isFromExternalLibrary;
  }

  /**
   * `program.sourceFileToPackageName.get(sourceFile.path)`: `foo` or `@scope/foo` for a file in `node_modules/foo`.
   * For `@types/foo` it's `@types/foo`.
   */
  packageName(): Bytes | null {
    "use inline";
    return this.info().packageName;
  }

  /** True if it's the linted file. */
  isLintedFile(): boolean {
    return this.id === idInProgram(this.file);
  }
}

export class OfTsNode {
  static hashOne(self: TsNode): u64 {
    "use inline";
    return self.hashOne();
  }

  static eq(tsNode: TsNode, other: TsNode): boolean {
    "use inline";
    return tsNode.eq(other);
  }
}
