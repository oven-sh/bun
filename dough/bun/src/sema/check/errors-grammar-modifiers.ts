"use on demand";
"use among threads";
import { holdsFor } from "../../../rust/core.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { ch } from "dough";
import { cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { KNOWN_this, atomIsSome } from "../atom.ts";
import { type Decl, DeclKind, type MemberOwner, MemberOwnerKind, type Parent, ParentKind, getValueOfDecl } from "../bind/index.ts";
import { moduleOptions } from "./aot/compiled-file.ts";
import { DiagnosticClass } from "./aot/diagnostic-class.ts";
import { earlyGrammarErrorAt } from "./aot/early-errors/sink.ts";
import { modulesEmitsCommonjs } from "./errors-modules.ts";
import { hasParseDiagnostics } from "./errors-type-nodes.ts";
import type { Checker } from "./flow.ts";
import { checkerBound, checkerHir } from "./index.ts";
import { declarationsOfSymbolOfDeclaration } from "./late-bound.ts";
import { type Arg, ArgKind, Reported, errorAt } from "./sink.ts";
import { endOfExpr, endOfJsdocTag, endOfNode, getErrorRangeForNode, skipTrivia, spansWordAt } from "./spans.ts";
import {
  type ClassId,
  ExprKindTag,
  FLAGS_ABSTRACT,
  FLAGS_ACCESSOR,
  FLAGS_AMBIENT,
  FLAGS_ASYNC,
  FLAGS_CONST,
  FLAGS_DEFAULT,
  FLAGS_EXPORT,
  FLAGS_IN,
  FLAGS_OUT,
  FLAGS_OVERRIDE,
  FLAGS_PRIVATE,
  FLAGS_PROTECTED,
  FLAGS_PUBLIC,
  FLAGS_READONLY,
  FLAGS_REPARSED,
  FLAGS_REST,
  FLAGS_STATIC,
  type Flags,
  type Member,
  type MemberId,
  MemberKind,
  Modifier,
  type ModifierId,
  ModifierKindTag,
  ModuleNameKind,
  type PatKind,
  PatKindTag,
  type StmtId,
  StmtKindTag,
  VarKind,
  classIdIsNone,
  equalsModifierKind,
  fileInModifierList,
  fileInParamModifiers,
  fileInPropModifiers,
  fileInStmtModifiers,
  hasBody,
  isPrivateNameAt,
  memberIdFrom,
  modifierIdFrom,
  modifierText,
  varDeclIdFrom,
} from "../hir.ts";
import {
  type FileInInArena,
  Kind,
  type Node,
  NodeDataKind,
  Part,
  classIdToNode,
  kindIsClassLike,
  kindIsFunctionLikeDeclaration,
  kindOfMember,
  memberIdToNode,
  modifierIdToNode,
  nodePart_205,
  stmtIdToNode,
} from "../node.ts";
import type { FileId } from "../program.ts";
import { listDeref } from "../util.ts";

const FIND_GRAMMAR_ERROR_IN_MODIFIERS_TABLE: Lasting<u32[]> = [FLAGS_READONLY, FLAGS_ACCESSOR, FLAGS_ASYNC];
const FIND_GRAMMAR_ERROR_IN_MODIFIERS_TABLE_2: Lasting<u32[]> = [FLAGS_OVERRIDE, FLAGS_STATIC, FLAGS_ACCESSOR, FLAGS_READONLY, FLAGS_ASYNC];
const FIND_GRAMMAR_ERROR_IN_MODIFIERS_TABLE_3: Lasting<u32[]> = [FLAGS_READONLY, FLAGS_ASYNC, FLAGS_ACCESSOR];
const FIND_GRAMMAR_ERROR_IN_MODIFIERS_TABLE_4: Lasting<u32[]> = [FLAGS_AMBIENT, FLAGS_ABSTRACT, FLAGS_ASYNC];
const FIND_GRAMMAR_ERROR_IN_MODIFIERS_TABLE_5: Lasting<u32[]> = [FLAGS_OVERRIDE, FLAGS_ACCESSOR];

/**
 * The arguments of `grammarErrorOnNode`: the node's span, the message code, and the message arguments, where `""`
 * means no argument. An `end` of 0 means the end of the token at `start`.
 */
class GrammarError implements Value {
  constructor(
    readonly start: u32,
    readonly end: u32,
    readonly code: u32,
    readonly args: [string, string],
    /**
     * `AddRelatedInfo(createDiagnosticForNode(firstDecorator, ..))`: that decorator's span, or `(0, 0)` if there's no
     * related information.
     */
    readonly firstDecorator: [u32, u32],
    readonly class_: DiagnosticClass,
  ) {}

  static some(start: u32, end: u32, code: u32, args: [string, string]): GrammarError | null {
    "use inline";
    return new GrammarError(start, end, code, args, /* firstDecorator */ [0, 0], DiagnosticClass.TypeScriptGrammar);
  }

  /** `some`, for text that ECMAScript rejects too. */
  static early(start: u32, end: u32, code: u32, args: [string, string]): GrammarError | null {
    const some = GrammarError.some(start, end, code, args);
    return some !== null
      ? new GrammarError(some.start, some.end, some.code, some.args, some.firstDecorator, DiagnosticClass.EarlyError)
      : null;
  }
}

const ACCESSIBILITY: Flags = FLAGS_PUBLIC | FLAGS_PRIVATE | FLAGS_PROTECTED;

/** `ModifierFlagsJavaScript` */
const JAVASCRIPT_MODIFIERS: Flags = FLAGS_EXPORT | FLAGS_DEFAULT | FLAGS_STATIC | FLAGS_ASYNC | FLAGS_ACCESSOR;

/** `CanHaveIllegalDecorators` */
function canHaveIllegalDecorators(kind: Kind): boolean {
  switch (kind) {
    case Kind.PropertyAssignment:
    case Kind.ShorthandPropertyAssignment:
    case Kind.FunctionDeclaration:
    case Kind.Constructor:
    case Kind.IndexSignature:
    case Kind.ClassStaticBlockDeclaration:
    case Kind.MissingDeclaration:
    case Kind.VariableStatement:
    case Kind.InterfaceDeclaration:
    case Kind.TypeAliasDeclaration:
    case Kind.EnumDeclaration:
    case Kind.ModuleDeclaration:
    case Kind.ImportEqualsDeclaration:
    case Kind.ImportDeclaration:
    case Kind.JSImportDeclaration:
    case Kind.NamespaceExportDeclaration:
    case Kind.ExportDeclaration:
    case Kind.ExportAssignment:
      return true;
    default:
      return false;
  }
}

/** Whether `bun run` stops at the modifier or decorator of `location` that TypeScript reports `code` for. */
function isSyntaxErrorInBunRun(hir: Pinned<FileInInArena>, location: Node, code: u32): boolean {
  const isDecoratorError = code === 1206 || code === 1433 || code === 8038;
  // `verbatimModuleSyntax` refuses the `export`. `bun run` takes the file for an ES module by that word.
  if (code === 1287) return false;
  const data = hir.data(location);
  switch (data.kind) {
    case NodeDataKind.Stmt:
      return !hir.isAmbient(location) || isDecoratorError || code === 1044;
    case NodeDataKind.Param:
      if (isDecoratorError) return classIdIsNone(hir.classOf(hir.parent(hir.parent(location))));
      if (code === 1090 || code === 1187 || code === 1317) return true;
      return false;
    case NodeDataKind.Member: {
      const m = data.value;
      const withKind = hir.withKind(location);
      if (withKind === Kind.ClassStaticBlockDeclaration) return isDecoratorError || hir.isJs;
      if (withKind === Kind.Constructor && isDecoratorError) {
        const at = hir.members[m].func;
        return at < hir.fns.length && hasBody(hir.fns[at]);
      }
      if (code === 1248 || code === 1274) return true;
      return false;
    }
    default:
      return false;
  }
}

function isDecorator(modifier: Modifier): boolean {
  "use inline";
  if (modifier.kind.kind === ModifierKindTag.Decorator) return true;
  return false;
}

/** `checkGrammarModifiers` */
export function checkGrammarModifiers<U>(
  self: Checker,
  file: FileId,
  node: U,
  toNode: (classId: U, file: Pinned<FileInInArena>) => Node,
): boolean {
  // `grammarErrorOnNode`
  if (hasParseDiagnostics(checkerHir(self, file))) return false;
  const error = grammarErrorInModifiers<U>(self, file, node, toNode);
  return error !== null && reportGrammarError(self, file, error);
}

function reportGrammarError(self: Checker, file: FileId, error: GrammarError): boolean {
  const all: Lasting<string[]> = [error.args[0], error.args[1]];
  const args = pinned(new Vec<Arg>(64));
  for (const item of all) {
    if (item === "") continue;
    args.push({ kind: ArgKind.Text, value: item });
  }
  const reported = errorAt(self, [file, error.start, error.end], error.code, args.all());
  reported.class_ = error.class_;
  const firstDecorator = error.firstDecorator;
  if (firstDecorator[1] >= 1) {
    const [start, end] = firstDecorator;
    reported.addRelatedInfo(Reported.bare([file, start, end], 1486));
  }
  return true;
}

/**
 * Same as `checkGrammarModifiers`, for a statement that has modifiers, plus the checks that depend on the
 * result.
 */
export function checkGrammarModifiersOfStatement(self: Checker, file: FileId, s: StmtId): void {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  if (hasParseDiagnostics(hir)) return;
  const statement = hir.stmts[s];
  const kind = statement.kind;
  if (kind.kind === StmtKindTag.Class) {
    const class_ = kind.value;
    checkGrammarClassLikeDeclaration(self, file, class_);
    return;
  }
  const error = grammarErrorInModifiers<StmtId>(self, file, s, stmtIdToNode);
  // `checkInterfaceDeclaration`: `if !c.checkGrammarModifiers(node) { .. }`
  if (error !== null && statement.kind.kind === StmtKindTag.Interface)
    removeHeritageClauseGrammarErrors(self, file, hir.node<StmtId>(s, stmtIdToNode));
  // `checkImportDeclaration`, `checkExportDeclaration`, `checkExportAssignment`: these don't accept modifiers.
  const statementKind = statement.kind;
  const parentOfStmt = bound.parentOfStmt(s);
  let modifiersNotAllowed: u32;
  switch (statementKind.kind) {
    case StmtKindTag.Import:
      if (parentOfStmt.kind === ParentKind.File || parentOfStmt.kind === ParentKind.Module) {
        modifiersNotAllowed = 1191;
        break;
      }
      modifiersNotAllowed = 0;
      break;
    case StmtKindTag.ExportNamed:
    case StmtKindTag.ExportStar:
      if (parentOfStmt.kind === ParentKind.File || parentOfStmt.kind === ParentKind.Module) {
        modifiersNotAllowed = 1193;
        break;
      }
      modifiersNotAllowed = 0;
      break;
    case StmtKindTag.ExportDefault:
    case StmtKindTag.ExportAssign:
      if (parentOfStmt.kind === ParentKind.File) {
        modifiersNotAllowed = 1120;
        break;
      }
      if (parentOfStmt.kind === ParentKind.Module) {
        const m = parentOfStmt.value;
        const list = hir.modules;
        const moduleName = (list !== null ? list.all() : [])[m].name;
        if (moduleName.kind !== ModuleNameKind.Ident) {
          modifiersNotAllowed = 1120;
          break;
        }
      }
      modifiersNotAllowed = 0;
      break;
    default:
      modifiersNotAllowed = 0;
  }
  const kind2 = statement.kind;
  const modifiersNotAllowed2 =
    kind2.kind === StmtKindTag.ExportAssign
      ? GrammarError.some(statement.start, 0, modifiersNotAllowed, ["", ""])
      : GrammarError.early(statement.start, 0, modifiersNotAllowed, ["", ""]);
  const error2 = error ?? (modifiersNotAllowed2 !== null && modifiersNotAllowed2.code !== 0 ? modifiersNotAllowed2 : null);
  if (error2 !== null) reportGrammarError(self, file, error2);
}

/**
 * `checkGrammarClassLikeDeclaration`, for a class that has modifiers. The front end reports the heritage clauses
 * and the type parameter list. It removes diagnostics, so no query may be in progress.
 */
export function checkGrammarClassLikeDeclaration(self: Checker, file: FileId, class_: ClassId): void {
  // `checkGrammarClassDeclarationHeritageClauses`: `!c.checkGrammarModifiers(node) && ..`
  if (!checkGrammarModifiers<ClassId>(self, file, class_, classIdToNode)) return;
  const node = checkerHir(self, file).node<ClassId>(class_, classIdToNode);
  removeHeritageClauseGrammarErrors(self, file, node);
  // `.. || c.checkGrammarTypeParameterList(..)`: the front end doesn't report the list after an error in the
  // clauses that ends their check.
  checkGrammarTypeParameterListOfClass(self, file, class_);
}

/**
 * Removes what the front end reported for `node`, a class or an interface, in place of
 * `checkGrammarClassDeclarationHeritageClauses` or `checkGrammarInterfaceDeclaration`. Those errors are between
 * the elements of the clauses, at the first token of an element, and on the base class's type arguments.
 */
function removeHeritageClauseGrammarErrors(self: Checker, file: FileId, node: Node): void {
  const hir = checkerHir(self, file);
  // The spans of the children that are checked separately.
  const others = pinned(new Vec<[u32, u32]>(128));
  const open = pinned(new Vec<u32>(64));
  open.push(node);
  while (open.length > 0) {
    const parent = open.pop();
    hir.forEachChild(parent, child => {
      const childPart = nodePart_205(child);
      if (childPart !== null && (childPart === Part.Extends || childPart === Part.Implements || childPart === Part.Base)) open.push(child);
      else others.push([hir.start(child), endOfNode(self, file, child)]);
      return false;
    });
  }
  const from = hir.start(node);
  const to = endOfNode(self, file, node);
  self.reported.retain(d => {
    let holds = d.file !== file;
    if (!holds) {
      let holds2: boolean;
      switch (d.code) {
        case 1009:
        case 1097:
        case 1099:
        case 1172:
        case 1173:
        case 1174:
        case 1175:
        case 1176:
        case 1326:
          holds2 = true;
          break;
        default:
          holds2 = false;
      }
      holds = !holds2;
    }
    return holds || !(d.start >= from && d.start < to) || others.all().some(x => x[0] < d.start && d.start < x[1]);
  });
}

/**
 * `checkGrammarClassDeclarationHeritageClauses` returns at its first error. The front end reports a class's
 * `@augments` tags (8023) separately from its clauses, so this removes the errors that tsgo never gets to. No
 * query may be in progress.
 */
export function checkGrammarAugmentsTags(self: Checker, file: FileId): void {
  const hir = checkerHir(self, file);
  const list = hir.unmatchedAugmentsTags;
  const all: Lasting<[u32, u32][]> = list !== null ? list.all() : [];
  for (const [class_, tag] of all) {
    const node = hir.node<ClassId>(class_, classIdToNode);
    const self2 = hir.classes[class_].members;
    const fromStart = self2.start;
    const end = (self2.start + self2.len) >>> 0;
    let body: u32;
    if (fromStart < end) {
      const first = memberIdFrom(fromStart);
      body = hir.members[first].loc.pos;
    } else {
      body = endOfNode(self, file, node);
    }
    const body2 = body;
    const from2 = hir.start(node);
    const extends_ = hir.exprs[hir.classes[class_].extends_].pos;
    // tsgo reads the tags once the first `extends` clause has passed 1172, 1173 and 1174.
    const reporteds = self.reported.all();
    const returnsBefore = reporteds.some(
      x =>
        x.file === file &&
        x.start >= from2 &&
        x.start < body2 &&
        (x.code === 1173 || x.code === 1174 || (x.code === 1175 && x.start < extends_)),
    );
    if (returnsBefore || grammarErrorInModifiers<ClassId>(self, file, class_, classIdToNode) !== null) {
      self.reported.retain(d => d.file !== file || d.code !== 8023 || d.start !== tag);
      continue;
    }
    removeHeritageClauseGrammarErrors(self, file, node);
    // `.. || c.checkGrammarTypeParameterList(..)`
    self.reported.retain(d => d.file !== file || d.code !== 1098 || !(d.start >= from2 && d.start < body2));
  }
}

/** `checkGrammarTypeParameterList`: `<>` after the name of a class, or after `class`. */
function checkGrammarTypeParameterListOfClass(self: Checker, file: FileId, class_: ClassId): boolean {
  const hir = checkerHir(self, file);
  const text = cowDeref_U8s(hir.text);
  const self2 = hir.classes[class_].modifiers;
  const fromStart = self2.start;
  const end = (self2.start + self2.len) >>> 0;
  let name: usize;
  if (atomIsSome(hir.classes[class_].name)) {
    name = hir.classes[class_].namePos;
  } else if (fromStart < end) {
    const last = modifierIdFrom(end - 1 - 0);
    name = skipTrivia(text, endOfNode(self, file, hir.node<ModifierId>(last, modifierIdToNode)));
  } else {
    name = hir.classes[class_].start;
  }
  const open = skipTrivia(text, name + spansWordAt(text, name).length);
  const close = skipTrivia(text, open + 1);
  return (
    open < text.length &&
    text[open] === ch("<") &&
    close < text.length &&
    text[close] === ch(">") &&
    earlyGrammarErrorAt(self, [file, open >>> 0, ((close >>> 0) + 1) >>> 0], 1098, [])
  );
}

/** Same as `checkGrammarModifiers`, for a member that has modifiers. */
export function checkGrammarModifiersOfMember(self: Checker, file: FileId, m: MemberId): void {
  const member = checkerHir(self, file).members[m];
  // `checkGrammarIndexSignature`: `c.checkGrammarModifiers(node) ||
  // c.checkGrammarIndexSignatureParameters(node)`. The front end reports the parameters.
  if (checkGrammarModifiers<MemberId>(self, file, m, memberIdToNode) && member.kind === MemberKind.IndexSignature) {
    const from = member.start;
    const to = member.loc.end;
    self.reported.retain(d => {
      let holds: boolean;
      switch (d.code) {
        case 1017:
        case 1018:
        case 1019:
        case 1020:
        case 1022:
        case 0x401:
        case 1096:
          holds = true;
          break;
        default:
          holds = false;
      }
      return !holds || !(d.start >= from && d.start < to);
    });
  }
}

/**
 * `HasDecorators(accessors.FirstAccessor) && node == accessors.SecondAccessor`, for the accessor `m`:
 * `GetAllAccessorDeclarationsForDeclaration`, among the declarations of `getSymbolOfDeclaration(node)`.
 */
function isSecondAccessorAfterDecoratedOne(self: Checker, file: FileId, m: MemberId): boolean {
  const hir = checkerHir(self, file);
  const otherKind = hir.members[m].kind === MemberKind.Setter ? MemberKind.Getter : MemberKind.Setter;
  const declarations = declarationsOfSymbolOfDeclaration(self, file, { kind: DeclKind.Member, value: m });
  const all = listDeref<[FileId, Decl]>(declarations);
  let otherAccessor: Member | null = null;
  for (const item of all) {
    let member: Member | null = null;
    if (item[1].kind === DeclKind.Member) {
      const of = item[0];
      const other = getValueOfDecl(item[1]);
      if (of === file && hir.members[other].kind === otherKind) member = hir.members[other];
    }
    if (member !== null) {
      otherAccessor = member;
      break;
    }
  }
  return (
    otherAccessor !== null &&
    otherAccessor.start < hir.members[m].start &&
    fileInModifierList(hir, otherAccessor.modifiers).some(x => isDecorator(x))
  );
}

/** `grammarErrorOnNode(node, ..)` */
function grammarErrorOn(self: Checker, file: FileId, node: Node, code: u32, args: [string, string]): GrammarError | null {
  "use cold";
  const data = checkerHir(self, file).data(node);
  let start: u32;
  let end: u32;
  if (data.kind === NodeDataKind.Stmt) {
    const s = data.value;
    start = checkerHir(self, file).stmts[s].start;
    end = 0;
  } else {
    const errorRangeForNode = getErrorRangeForNode(self, file, node);
    start = errorRangeForNode[0];
    end = errorRangeForNode[1];
  }
  return GrammarError.some(start, end, code, args);
}

/** The error `checkGrammarModifiers(node)` reports. */
export function grammarErrorInModifiers<U>(
  self: Checker,
  file: FileId,
  node: U,
  toNode: (classId: U, file: Pinned<FileInInArena>) => Node,
): GrammarError | null {
  const location = checkerHir(self, file).node<U>(node, toNode);
  return grammarErrorInModifiersOfNode(self, file, location);
}

/** `grammarErrorInModifiers` for the node `location`. */
function grammarErrorInModifiersOfNode(self: Checker, file: FileId, location: Node): GrammarError | null {
  const error = findGrammarErrorInModifiers(self, file, location);
  if (error === null) return null;
  const class_ = isSyntaxErrorInBunRun(checkerHir(self, file), location, error.code) ? DiagnosticClass.EarlyError : error.class_;
  return new GrammarError(error.start, error.end, error.code, error.args, error.firstDecorator, class_);
}

/** The error of `grammarErrorInModifiersOfNode` with the class TypeScript gives it. */
function findGrammarErrorInModifiers(self: Checker, file: FileId, location: Node): GrammarError | null {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const node = hir.data(location);
  let onlyAsync: [Modifier];
  // `node.ModifierNodes()`
  let modifiers: Lasting<Modifier[]>;
  switch (node.kind) {
    case NodeDataKind.Stmt:
      modifiers = fileInModifierList(hir, fileInStmtModifiers(hir, node.value));
      break;
    case NodeDataKind.Member: {
      const m = node.value;
      modifiers = fileInModifierList(hir, hir.members[m].modifiers);
      break;
    }
    case NodeDataKind.Prop:
      modifiers = fileInModifierList(hir, fileInPropModifiers(hir, node.value));
      break;
    case NodeDataKind.Param:
      modifiers = fileInModifierList(hir, fileInParamModifiers(hir, node.value));
      break;
    case NodeDataKind.TypeParam: {
      const p = node.value;
      modifiers = fileInModifierList(hir, hir.typeParams[p].modifiers);
      break;
    }
    case NodeDataKind.Expr: {
      const e = node.value;
      const kind = hir.exprs[e].kind;
      if (kind.kind === ExprKindTag.Class) {
        const class_ = kind.value;
        modifiers = fileInModifierList(hir, hir.classes[class_].modifiers);
      } else {
        if (kind.kind === ExprKindTag.Fn && (hir.fns[kind.value].flags & FLAGS_ASYNC) !== 0) {
          const function_ = kind.value;
          // `parseFunctionExpression`, `parseModifiersForArrowFunction`: the only possible modifier is `async`,
          // which is the first token.
          onlyAsync = [new Modifier({ kind: ModifierKindTag.Keyword, value: FLAGS_ASYNC }, hir.fns[function_].start)];
          modifiers = [onlyAsync[0]];
        } else {
          return null;
        }
      }
      break;
    }
    default:
      return null;
  }
  if (modifiers.length === 0) return null;
  let kind: Kind;
  if (node.kind === NodeDataKind.Member) {
    const m = node.value;
    const owner = bound.memberOwner[m];
    if (owner.kind === MemberOwnerKind.None) {
      kind = hir.withKind(location);
    } else {
      kind = kindOfMember(hir.members[m].kind, () => {
        if ((owner as MemberOwner).kind === MemberOwnerKind.Class) return true;
        return false;
      });
    }
  } else {
    kind = hir.withKind(location);
  }
  // The binder reports the modifiers of `export as namespace N`. `parseTypeMember` doesn't parse any before a
  // signature without a name.
  const kind2 = kind;
  if (kind2 === Kind.NamespaceExportDeclaration || kind2 === Kind.CallSignature || kind2 === Kind.ConstructSignature) return null;
  // `node.Parent` of a type parameter
  const isTypeParameter = kind === Kind.TypeParameter;
  const parentKind = isTypeParameter ? hir.withKind(hir.parent(location)) : Kind.Unknown;
  const parent: Parent = node.kind === NodeDataKind.Stmt ? bound.parentOfStmt(node.value) : { kind: ParentKind.None };
  // `IsClassLike(node.Parent)`
  let class_: ClassId | null;
  if (node.kind === NodeDataKind.Member) {
    const m = node.value;
    const x = bound.memberOwner[m];
    if (x.kind === MemberOwnerKind.Class) class_ = x.value;
    else class_ = null;
  } else {
    class_ = null;
  }
  // `IsPrivateIdentifier(node.Name())`. Outside a class the key of `#a` is `PropKey.None`.
  const hasPrivateName =
    node.kind === NodeDataKind.Member
      ? isPrivateNameAt(hir, hir.members[node.value].namePos)
      : node.kind === NodeDataKind.Prop
        ? isPrivateNameAt(hir, hir.props[node.value].pos)
        : false;
  const isModuleElement = parent.kind === ParentKind.File || parent.kind === ParentKind.Module;
  let isInNamespace: boolean = false;
  if (parent.kind === ParentKind.Module) {
    const m = parent.value;
    const list = hir.modules;
    const moduleName = (list !== null ? list.all() : [])[m].name;
    if (moduleName.kind === ModuleNameKind.Ident) isInNamespace = true;
  }
  // `grammarErrorOnFirstToken(node, ..)`
  // `node.Parent.Kind == KindModuleBlock || node.Parent.Kind == KindSourceFile`
  // `container.Kind == KindModuleDeclaration && !IsAmbientModule(container)`
  // `reportObviousModifierErrors`, `findFirstIllegalModifier`: the only modifier that may come first.
  const kind3 = kind;
  let allowedFirst: Flags | null;
  matched: {
    switch (kind3) {
      case Kind.ModuleDeclaration:
      case Kind.ImportDeclaration:
      case Kind.ImportEqualsDeclaration:
      case Kind.ExportDeclaration:
        // `checkGrammarModuleElementContext`: elsewhere the check of these bails out before their modifiers are
        // checked.
        if (isModuleElement) allowedFirst = null;
        else return null;
        break matched;
      case Kind.ExportAssignment:
        // `checkExportAssignment`: the same applies to one in a namespace.
        if (isModuleElement && !isInNamespace) allowedFirst = null;
        else return null;
        break matched;
      case Kind.ClassStaticBlockDeclaration:
      case Kind.PropertyAssignment:
      case Kind.ShorthandPropertyAssignment:
        allowedFirst = 0;
        break matched;
    }
    if (isModuleElement) {
      allowedFirst = null;
      break matched;
    }
    switch (kind3) {
      case Kind.FunctionDeclaration:
        allowedFirst = FLAGS_ASYNC;
        break matched;
      case Kind.ClassDeclaration:
        allowedFirst = FLAGS_ABSTRACT;
        break matched;
      case Kind.EnumDeclaration:
        allowedFirst = FLAGS_CONST;
        break matched;
      case Kind.ClassExpression:
      case Kind.InterfaceDeclaration:
      case Kind.TypeAliasDeclaration:
      case Kind.VariableStatement:
        allowedFirst = 0;
        break matched;
    }
    allowedFirst = null;
  }
  // `reportObviousDecoratorErrors`
  if (canHaveIllegalDecorators(kind)) {
    const decorator = modifiers.find(item => isDecorator(item)) ?? null;
    if (decorator !== null) return GrammarError.some(decorator.pos, 0, 1206, ["", ""]);
  }
  if (allowedFirst !== null) {
    const decorator = modifiers.find(item => !isDecorator(item)) ?? null;
    if (decorator !== null && !equalsModifierKind(decorator.kind, { kind: ModifierKindTag.Keyword, value: allowedFirst })) {
      const kind = decorator.kind;
      const isJavascriptModifier = kind.kind === ModifierKindTag.Keyword && (JAVASCRIPT_MODIFIERS & kind.value) >>> 0 === kind.value;
      if (isJavascriptModifier) return GrammarError.early(decorator.pos, 0, 1184, ["", ""]);
      return GrammarError.some(decorator.pos, 0, 1184, ["", ""]);
    }
  }
  // `node.Name()` of a parameter
  let parameterName: PatKind | null;
  if (node.kind === NodeDataKind.Param) {
    const p = node.value;
    const at = hir.params[p].pat;
    parameterName = at < hir.pats.length ? hir.pats[at].kind : null;
  } else {
    parameterName = null;
  }
  // `IsThisParameter(node)`
  if (parameterName !== null && parameterName.kind === PatKindTag.Ident && parameterName.value === KNOWN_this)
    return GrammarError.some(hir.start(location), 0, 1433, ["", ""]);
  // `node.Parent.Flags&NodeFlagsAmbient`
  // `blockScopeKind`: the code for a modifier that a `using` or an `await using` declaration can't have.
  let onUsing: u32;
  if (node.kind === NodeDataKind.Stmt) {
    const s = node.value;
    const kind = hir.stmts[s].kind;
    if (kind.kind === StmtKindTag.Var) {
      const decls = kind.value;
      const end = (decls.start + decls.len) >>> 0;
      const fromStart = decls.start;
      const end2 = (decls.start + decls.len) >>> 0;
      let later: u32 | null = null;
      for (let i = fromStart; i < end2; i++) {
        later = varDeclIdFrom(i);
        break;
      }
      if (later !== null && hir.varDecls[later].kind === VarKind.Using) onUsing = 1491;
      else if (later !== null && hir.varDecls[later].kind === VarKind.AwaitUsing) onUsing = 1495;
      else onUsing = 0;
    } else {
      onUsing = 0;
    }
  } else {
    onUsing = 0;
  }
  let seen: Flags = 0;
  let lastStatic: u32 = 0;
  let lastDeclare: u32 = 0;
  let lastAsync: u32 = 0;
  let lastOverride: u32 = 0;
  // The span of `firstDecorator`.
  let firstDecorator: [u32, u32] | null = null;
  let sawExportBeforeDecorators: boolean = false;
  let hasLeadingDecorators: boolean = false;
  for (const modifier of modifiers) {
    const { kind: modifierKind, pos: start } = modifier;
    if (modifierKind.kind !== ModifierKindTag.Keyword) {
      const e = modifierKind.value;
      // `!NodeCanBeDecorated(..)`
      const list = bound.rejectedDecorators;
      if ((list !== null ? list.all() : []).includes(e)) {
        const at = hir.functionOf(location);
        const function_ = at < hir.fns.length ? hir.fns[at] : null;
        const isOverload = kind === Kind.MethodDeclaration && !(function_ !== null && hasBody(function_));
        return GrammarError.some(hir.start(location), 0, isOverload ? 1249 : 1206, ["", ""]);
      }
      if (node.kind === NodeDataKind.Member) {
        const m = node.value;
        if (hir.legacyDecorators) {
          if ((kind === Kind.GetAccessor || kind === Kind.SetAccessor) && isSecondAccessorAfterDecoratedOne(self, file, m))
            return GrammarError.some(hir.start(location), 0, 1207, ["", ""]);
        }
      }
      const end = endOfExpr(self, file, e);
      if (((FLAGS_EXPORT | FLAGS_DEFAULT) & seen) >>> 0 !== seen) return GrammarError.some(start, end, 1206, ["", ""]);
      if (hasLeadingDecorators && seen !== 0) {
        return new GrammarError(
          start,
          end,
          /* code */ 8038,
          /* args */ ["", ""],
          /* firstDecorator */ firstDecorator ?? [0, 0],
          DiagnosticClass.TypeScriptGrammar,
        );
      }
      if (seen === 0) hasLeadingDecorators = true;
      else if ((seen & FLAGS_EXPORT) !== 0) sawExportBeforeDecorators = true;
      if (firstDecorator === null) firstDecorator = [start, end];
      continue;
    }
    const modifierKindModifier = modifierKind.value;
    // `modifier.Flags&NodeFlagsReparsed == 0`. A modifier synthesized from a JSDoc tag has the tag's length.
    const isWritten = (modifierKindModifier & FLAGS_REPARSED) === 0;
    const end = isWritten ? 0 : endOfJsdocTag(self, file, start);
    const modifier2 = (modifierKindModifier & ~FLAGS_REPARSED) >>> 0;
    const text = modifierText(modifier2);
    if (modifier2 !== FLAGS_READONLY) {
      if (kind === Kind.PropertySignature || kind === Kind.MethodSignature) {
        const args = "";
        return GrammarError.some(start, end, 1070, [text, args]);
      }
      if (kind === Kind.IndexSignature && (modifier2 !== FLAGS_STATIC || class_ === null)) {
        const args = "";
        return GrammarError.some(start, end, 1071, [text, args]);
      }
    }
    if (isTypeParameter && ((FLAGS_IN | FLAGS_OUT | FLAGS_CONST) & modifier2) >>> 0 !== modifier2) {
      const args = "";
      return GrammarError.some(start, end, 1273, [text, args]);
    }
    if (modifier2 === FLAGS_CONST) {
      if (kind !== Kind.EnumDeclaration && !isTypeParameter) return grammarErrorOn(self, file, location, 1248, [text, ""]);
      if (isTypeParameter && !kindIsFunctionLikeDeclaration(parentKind) && !kindIsClassLike(parentKind)) {
        switch (parentKind) {
          case Kind.FunctionType:
          case Kind.ConstructorType:
          case Kind.CallSignature:
          case Kind.ConstructSignature:
          case Kind.MethodSignature:
            break;
          default: {
            const args = "";
            return GrammarError.some(start, end, 1277, [text, args]);
          }
        }
      }
    } else if (modifier2 === FLAGS_OVERRIDE) {
      if ((seen & FLAGS_OVERRIDE) !== 0) {
        const args = "";
        return GrammarError.some(start, end, 1030, [text, args]);
      }
      if ((seen & FLAGS_AMBIENT) !== 0) {
        const args = "declare";
        return GrammarError.some(start, end, 1243, [text, args]);
      }
      const later = FIND_GRAMMAR_ERROR_IN_MODIFIERS_TABLE;
      let later2: u32 | null = null;
      for (const item of later) {
        if (isWritten && (seen & item) >>> 0 === item) {
          later2 = item;
          break;
        }
      }
      if (later2 !== null) {
        // The first of `later` that has been seen: `modifier` must precede it.
        const args = modifierText(later2);
        const other = (modifier2 | later2) >>> 0;
        return (JAVASCRIPT_MODIFIERS & other) >>> 0 === other
          ? GrammarError.early(start, end, 1029, [text, args])
          : GrammarError.some(start, end, 1029, [text, args]);
      }
      lastOverride = start;
    } else if ((ACCESSIBILITY & modifier2) >>> 0 === modifier2) {
      if ((seen & ACCESSIBILITY) !== 0) {
        const args = "";
        const args2 = "";
        return GrammarError.some(start, end, 0x404, [args, args2]);
      }
      const later = FIND_GRAMMAR_ERROR_IN_MODIFIERS_TABLE_2;
      let later2: u32 | null = null;
      for (const item of later) {
        if (isWritten && (seen & item) >>> 0 === item) {
          later2 = item;
          break;
        }
      }
      if (later2 !== null) {
        const args = modifierText(later2);
        const other = (modifier2 | later2) >>> 0;
        return (JAVASCRIPT_MODIFIERS & other) >>> 0 === other
          ? GrammarError.early(start, end, 1029, [text, args])
          : GrammarError.some(start, end, 1029, [text, args]);
      }
      if (isModuleElement) {
        const args = "";
        return GrammarError.some(start, end, 1044, [text, args]);
      }
      if ((seen & FLAGS_ABSTRACT) !== 0) {
        if (modifier2 === FLAGS_PRIVATE) {
          const args = "abstract";
          return GrammarError.some(start, end, 1243, [text, args]);
        }
        if (isWritten) {
          const args = "abstract";
          return GrammarError.some(start, end, 1029, [text, args]);
        }
      } else if (hasPrivateName) {
        const args = "";
        const args2 = "";
        return GrammarError.some(start, end, 18010, [args, args2]);
      }
    } else if (modifier2 === FLAGS_STATIC) {
      if ((seen & FLAGS_STATIC) !== 0) {
        const args = "";
        return GrammarError.early(start, end, 1030, [text, args]);
      }
      const later = FIND_GRAMMAR_ERROR_IN_MODIFIERS_TABLE_3;
      let later2: u32 | null = null;
      for (const item of later) {
        if (isWritten && (seen & item) >>> 0 === item) {
          later2 = item;
          break;
        }
      }
      if (later2 !== null) {
        const args = modifierText(later2);
        const other = (modifier2 | later2) >>> 0;
        return (JAVASCRIPT_MODIFIERS & other) >>> 0 === other
          ? GrammarError.early(start, end, 1029, [text, args])
          : GrammarError.some(start, end, 1029, [text, args]);
      }
      if (isModuleElement) {
        const args = "";
        return GrammarError.early(start, end, 1044, [text, args]);
      }
      if (kind === Kind.Parameter) {
        const args = "";
        return GrammarError.early(start, end, 1090, [text, args]);
      }
      if ((seen & FLAGS_ABSTRACT) !== 0) {
        const args = "abstract";
        return GrammarError.some(start, end, 1243, [text, args]);
      }
      const all: Lasting<u32[]> = [FLAGS_OVERRIDE];
      let later4: u32 | null = null;
      for (const item of all) {
        if (isWritten && (seen & item) >>> 0 === item) {
          later4 = item;
          break;
        }
      }
      if (later4 !== null) {
        const args = modifierText(later4);
        const other = (modifier2 | later4) >>> 0;
        return (JAVASCRIPT_MODIFIERS & other) >>> 0 === other
          ? GrammarError.early(start, end, 1029, [text, args])
          : GrammarError.some(start, end, 1029, [text, args]);
      }
      lastStatic = start;
    } else if (modifier2 === FLAGS_ACCESSOR) {
      if ((seen & FLAGS_ACCESSOR) !== 0) {
        const args = "";
        return GrammarError.early(start, end, 1030, [text, args]);
      }
      if ((seen & FLAGS_READONLY) !== 0) {
        const args = "readonly";
        return GrammarError.some(start, end, 1243, [text, args]);
      }
      if ((seen & FLAGS_AMBIENT) !== 0) {
        const args = "declare";
        return GrammarError.some(start, end, 1243, [text, args]);
      }
      if (kind !== Kind.PropertyDeclaration) {
        const args = "";
        const args2 = "";
        return GrammarError.early(start, end, 1275, [args, args2]);
      }
    } else if (modifier2 === FLAGS_READONLY) {
      if ((seen & FLAGS_READONLY) !== 0) {
        const args = "";
        return GrammarError.some(start, end, 1030, [text, args]);
      }
      if (!(
        kind === Kind.PropertyDeclaration ||
        kind === Kind.PropertySignature ||
        kind === Kind.IndexSignature ||
        kind === Kind.Parameter
      )) {
        const args = "";
        const args2 = "";
        return GrammarError.some(start, end, 0x400, [args, args2]);
      }
      if ((seen & FLAGS_ACCESSOR) !== 0) {
        const args = "accessor";
        return GrammarError.some(start, end, 1243, [text, args]);
      }
    } else if (modifier2 === FLAGS_EXPORT) {
      const holds =
        moduleOptions(self, file).verbatimModuleSyntax &&
        !hir.isAmbient(location) &&
        holdsFor(
          kind,
          kind2 => !(kind2 === Kind.TypeAliasDeclaration || kind2 === Kind.InterfaceDeclaration || kind2 === Kind.ModuleDeclaration),
        );
      if (holds && parent.kind === ParentKind.File && modulesEmitsCommonjs(self, file)) {
        const args = "";
        const args2 = "";
        return GrammarError.some(start, end, 1287, [args, args2]);
      }
      if ((seen & FLAGS_EXPORT) !== 0) {
        const args = "";
        return GrammarError.early(start, end, 1030, [text, args]);
      }
      const later = FIND_GRAMMAR_ERROR_IN_MODIFIERS_TABLE_4;
      let later2: u32 | null = null;
      for (const item of later) {
        if (isWritten && (seen & item) >>> 0 === item) {
          later2 = item;
          break;
        }
      }
      if (later2 !== null) {
        const args = modifierText(later2);
        const other = (modifier2 | later2) >>> 0;
        return (JAVASCRIPT_MODIFIERS & other) >>> 0 === other
          ? GrammarError.early(start, end, 1029, [text, args])
          : GrammarError.some(start, end, 1029, [text, args]);
      }
      if (class_ !== null) {
        const args = "";
        return GrammarError.early(start, end, 1031, [text, args]);
      }
      if (kind === Kind.Parameter) {
        const args = "";
        return GrammarError.early(start, end, 1090, [text, args]);
      }
      if (onUsing !== 0) {
        const args = "";
        return GrammarError.early(start, end, onUsing, [text, args]);
      }
    } else if (modifier2 === FLAGS_DEFAULT) {
      if (isInNamespace) {
        const args = "";
        const args2 = "";
        return GrammarError.some(start, end, 1319, [args, args2]);
      }
      if (onUsing !== 0) {
        const args = "";
        return GrammarError.early(start, end, onUsing, [text, args]);
      }
      if ((seen & FLAGS_EXPORT) === 0 && isWritten) {
        const args = "export";
        return GrammarError.early(start, end, 1029, [args, text]);
      }
      if (sawExportBeforeDecorators) {
        if (firstDecorator !== null) {
          const [start, end] = firstDecorator;
          return GrammarError.some(start, end, 1206, ["", ""]);
        }
      }
    } else if (modifier2 === FLAGS_AMBIENT) {
      if ((seen & FLAGS_AMBIENT) !== 0) {
        const args = "";
        return GrammarError.some(start, end, 1030, [text, args]);
      }
      if ((seen & FLAGS_ASYNC) !== 0) {
        const args = "async";
        const args2 = "";
        return GrammarError.some(start, end, 0x410, [args, args2]);
      }
      if ((seen & FLAGS_OVERRIDE) !== 0) {
        const args = "override";
        const args2 = "";
        return GrammarError.some(start, end, 0x410, [args, args2]);
      }
      if (class_ !== null && kind !== Kind.PropertyDeclaration) {
        const args = "";
        return GrammarError.some(start, end, 1031, [text, args]);
      }
      if (kind === Kind.Parameter) {
        const args = "";
        return GrammarError.some(start, end, 1090, [text, args]);
      }
      if (onUsing !== 0) {
        const args = "";
        return GrammarError.some(start, end, onUsing, [text, args]);
      }
      if (parent.kind === ParentKind.Module && hir.isParentAmbient(location)) {
        const args = "";
        const args2 = "";
        return GrammarError.some(start, end, 1038, [args, args2]);
      }
      if (hasPrivateName) {
        const args = "";
        return GrammarError.some(start, end, 18019, [text, args]);
      }
      if ((seen & FLAGS_ACCESSOR) !== 0) {
        const args = "accessor";
        return GrammarError.some(start, end, 1243, [text, args]);
      }
      lastDeclare = start;
    } else if (modifier2 === FLAGS_ABSTRACT) {
      if ((seen & FLAGS_ABSTRACT) !== 0) {
        const args = "";
        return GrammarError.some(start, end, 1030, [text, args]);
      }
      if (!(kind === Kind.ClassDeclaration || kind === Kind.ConstructorType)) {
        if (!(
          kind === Kind.MethodDeclaration ||
          kind === Kind.PropertyDeclaration ||
          kind === Kind.GetAccessor ||
          kind === Kind.SetAccessor
        )) {
          const args = "";
          const args2 = "";
          return GrammarError.some(start, end, 1242, [args, args2]);
        }
        if (
          !(class_ !== null && (hir.classes[class_].flags & FLAGS_ABSTRACT) !== 0) ||
          hir.withKind(hir.parent(location)) !== Kind.ClassDeclaration
        ) {
          const isProperty = kind === Kind.PropertyDeclaration;
          const args = "";
          const args2 = "";
          return GrammarError.some(start, end, isProperty ? 1253 : 1244, [args, args2]);
        }
        if ((seen & FLAGS_STATIC) !== 0) {
          const args = "static";
          return GrammarError.some(start, end, 1243, [args, text]);
        }
        if ((seen & FLAGS_PRIVATE) !== 0) {
          const args = "private";
          return GrammarError.some(start, end, 1243, [args, text]);
        }
        if ((seen & FLAGS_ASYNC) !== 0) return GrammarError.some(lastAsync, 0, 1243, ["async", text]);
        const later = FIND_GRAMMAR_ERROR_IN_MODIFIERS_TABLE_5;
        let later2: u32 | null = null;
        for (const item of later) {
          if (isWritten && (seen & item) >>> 0 === item) {
            later2 = item;
            break;
          }
        }
        if (later2 !== null) {
          const args = modifierText(later2);
          const other = (modifier2 | later2) >>> 0;
          return (JAVASCRIPT_MODIFIERS & other) >>> 0 === other
            ? GrammarError.early(start, end, 1029, [text, args])
            : GrammarError.some(start, end, 1029, [text, args]);
        }
      }
      if (hasPrivateName) {
        const args = "";
        return GrammarError.some(start, end, 18019, [text, args]);
      }
    } else if (modifier2 === FLAGS_ASYNC) {
      if ((seen & FLAGS_ASYNC) !== 0) {
        const args = "";
        return GrammarError.early(start, end, 1030, [text, args]);
      }
      if ((seen & FLAGS_AMBIENT) !== 0 || hir.isParentAmbient(location)) {
        const args = "";
        return GrammarError.some(start, end, 0x410, [text, args]);
      }
      if (kind === Kind.Parameter) {
        const args = "";
        return GrammarError.early(start, end, 1090, [text, args]);
      }
      if ((seen & FLAGS_ABSTRACT) !== 0) {
        const args = "abstract";
        return GrammarError.some(start, end, 1243, [text, args]);
      }
      lastAsync = start;
    } else if (modifier2 === FLAGS_IN || modifier2 === FLAGS_OUT) {
      if (!kindIsClassLike(parentKind)) {
        if (!(
          parentKind === Kind.InterfaceDeclaration ||
          parentKind === Kind.TypeAliasDeclaration ||
          parentKind === Kind.JSTypeAliasDeclaration
        )) {
          const args = "";
          return GrammarError.some(start, end, 1274, [text, args]);
        }
      }
      if ((seen & modifier2) >>> 0 === modifier2) {
        const args = "";
        return GrammarError.some(start, end, 1030, [text, args]);
      }
      if (modifier2 === FLAGS_IN && (seen & FLAGS_OUT) !== 0) {
        const args = "out";
        return GrammarError.some(start, end, 1029, [text, args]);
      }
    }
    seen = (seen | modifier2) >>> 0;
  }
  if (kind === Kind.Constructor) {
    if ((seen & FLAGS_STATIC) !== 0) return GrammarError.some(lastStatic, 0, 1089, ["static", ""]);
    if ((seen & FLAGS_OVERRIDE) !== 0) return GrammarError.some(lastOverride, 0, 1089, ["override", ""]);
    if ((seen & FLAGS_ASYNC) !== 0) return GrammarError.early(lastAsync, 0, 1089, ["async", ""]);
    return null;
  }
  if (
    (kind === Kind.ImportDeclaration || kind === Kind.JSImportDeclaration || kind === Kind.ImportEqualsDeclaration) &&
    (seen & FLAGS_AMBIENT) !== 0
  )
    return GrammarError.some(lastDeclare, 0, 1079, ["declare", ""]);
  // `ModifierFlagsParameterPropertyModifier`
  if (node.kind === NodeDataKind.Param) {
    const p = node.value;
    if ((seen & (ACCESSIBILITY | FLAGS_READONLY | FLAGS_OVERRIDE)) !== 0) {
      if (parameterName !== null && (parameterName.kind === PatKindTag.Object || parameterName.kind === PatKindTag.Array))
        return grammarErrorOn(self, file, location, 1187, ["", ""]);
      if ((hir.params[p].flags & FLAGS_REST) !== 0) return grammarErrorOn(self, file, location, 1317, ["", ""]);
    }
  }
  const takesAsync =
    kind === Kind.MethodDeclaration || kind === Kind.FunctionDeclaration || kind === Kind.FunctionExpression || kind === Kind.ArrowFunction;
  // `checkGrammarAsyncModifier`
  if ((seen & FLAGS_ASYNC) !== 0 && !takesAsync) return GrammarError.early(lastAsync, 0, 1042, ["async", ""]);
  return null;
}
