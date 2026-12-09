"use on demand";
"use among threads";
import { Buf, stripPrefix } from "../../../../rust/buf.ts";
import { type Bytes, kept } from "../../../../rust/bytes.ts";
import { unreachable } from "../../../../rust/core.ts";
import { numberAbs, numberIsSignNegative } from "../../../../rust/formatting.ts";
import { anyFrom, lastPositionFrom } from "../../../../rust/lists.ts";
import { Vec, partitionPoint, pinned, roomy, vecOf } from "../../../../rust/vec.ts";
import { ch, letters, rawEquals } from "dough";
import { ModuleItems, finishFile } from "./module-items.ts";
import { PRESERVED_PARAMETER_FLAGS } from "./write-bindings.ts";
import { TypeAnnotation } from "./write-statements.ts";
import {
  FunctionContext,
  type ListHolder,
  ListHolderKind,
  NodeShape,
  OfListHolder,
  type Place,
  type PlaceInFile,
  PlaceKind,
  findWrittenTypeArguments,
  newPlaces,
  newSourceRanges,
  placesFindInnermostAround,
  sourceRangesFirstStartingAt,
  sourceRangesStartingAt,
  topLevelStatementsByPosition,
  unsupportedNodeStatement,
  writerListOf,
} from "./writer.ts";
import { ThrownUnsupportedNode } from "../records.ts";
import { type BArray, BKind, type BObject, type Identifier, type Property as AstBProperty } from "../../../ast/b.ts";
import type { Binding } from "../../../ast/binding.ts";
import {
  type Arrow,
  type Await,
  type BigInt,
  type Binary,
  type Call as ECall,
  CallUnwrap,
  type Dot,
  type EArray,
  type EFunction,
  type EObject,
  type ERegExp,
  type EString,
  type If as AstEIf,
  type Import,
  type Index,
  type New,
  SpecialKind,
  type Spread,
  type Template,
  type TemplateContents,
  TemplateContentsKind,
  UNARY_FLAGS_WAS_ORIGINALLY_DELETE_OF_IDENTIFIER_OR_PROPERTY_ACCESS,
  UNARY_FLAGS_WAS_ORIGINALLY_TYPEOF_IDENTIFIER,
  type Unary,
  type Yield,
} from "../../../ast/e.ts";
import { DataKind as AstExprDataKind, type Expr, FromFrom as ExprFromFrom, Tag, dataTag as astExprDataTag } from "../../../ast/expr.ts";
import {
  type Arg,
  type Decl,
  type Fn,
  type FnBody as GFnBody,
  FromFrom as GFromFrom,
  type Property as AstGProperty,
  PropertyKind,
} from "../../../ast/g.ts";
import type { ImportRecord } from "../../../ast/import-record.ts";
import {
  type AstRef,
  FUNCTION_NONE,
  FlagsFunction,
  type Loc,
  Property as AstProperty,
  locIsEmpty,
  refInnerIndex,
} from "../../../ast/index.ts";
import { type LocRef, OptionalChain, storeRefAsPtr } from "../../../ast/nodes.ts";
import {
  Code,
  Level,
  TABLE,
  codeIsLeftAssociative,
  codeIsRightAssociative,
  levelEql,
  levelGte,
  levelSub,
  tableGetPtrConst,
} from "../../../ast/op.ts";
import {
  type Block,
  type Break,
  type Continue,
  type DoWhile,
  type For,
  type ForIn,
  type ForOf,
  type If as AstSIf,
  Kind,
  type Label,
  type Local,
  type Return,
  type SExpr,
  type SFunction,
  type Switch,
  type Throw,
  type Try,
  type While,
} from "../../../ast/s.ts";
import { DataKind as AstStmtDataKind, type Stmt as StmtStmt, dataTag as astStmtDataTag } from "../../../ast/stmt.ts";
import { isIdentifier as identifierIsIdentifier } from "../../../bun-core/string/identifier.ts";
import { containsChar, indexOfCharUsize, isValidUtf8 } from "../../../bun-core/string/immutable.ts";
import { wtf16ToWtf8, wtf8ToUtf16 } from "../../../bun-core/string/immutable/wtf8-text.ts";
import type { StackCheck } from "../../../bun-core/util.ts";
import { OfBytes4, OfListHolderAndU32, OfU32, type OfU32AndU323, OfU32AndWriterNodeShape } from "../../../common/manuals.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { len, slice16 } from "../../../model/ast/e.ts";
import { init, isSafeToRecurse } from "../../../model/core/util.ts";
import "../../../model/rustc-hash.ts";
import { sortByU32 } from "../../../model/sort-by-number.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import {
  type AddedImport,
  type CompiledFunction,
  type ObservedSymbol,
  type SymbolOrigin,
  SymbolOriginKind,
} from "../../../react-compiler/observer.ts";
import {
  ATOM_NONE,
  type Interner,
  KNOWN_this,
  type SemaAtom,
  atomIsSome,
  globalThis,
  module,
  numberToString,
  require,
} from "../../../sema/atom.ts";
import {
  BinOp,
  Branches,
  Call as SemaHirCall,
  type CallId,
  Case,
  Chain,
  DECLARATION_AS_BODY,
  DELETES_A_NAME,
  EMPTY_SPAN,
  EXPR_ID_NONE,
  type ExprId,
  type ExprKind,
  ExprKindTag,
  FLAGS_ASYNC,
  FLAGS_GENERATOR,
  FLAGS_OPTIONAL,
  FLAGS_REPLACED_BODY,
  FLAGS_REST,
  FOR_AWAIT,
  type Flags,
  type FnBody as SemaHirFnBody,
  FnBodyKind,
  type FnId,
  FnKind,
  Func,
  IMPORT_META,
  type IdList,
  Keyword,
  NEW_TARGET,
  NameKind,
  ODD_JUMP,
  ODD_TARGET,
  PARAM_ID_NONE,
  Param,
  type ParamId,
  PatElem,
  type PatElemId,
  type PatId,
  type PatKind,
  PatKindTag,
  PatProp,
  type PatPropId,
  Prop,
  type PropKey,
  PropKeyKind,
  PropKind,
  STMT_ID_NONE,
  type Span,
  Stmt as SemaHirStmt,
  type StmtId,
  type StmtKind,
  StmtKindTag,
  TYPE_NODE_ID_NONE,
  TextRange,
  type TypeNodeId,
  type TypeNodeKind,
  TypeNodeKindTag,
  UnOp,
  VAR_DECL_ID_NONE,
  VarDecl,
  VarKind,
  exprIdIsNone,
  exprIdIsSome,
  exprIdSome,
  fileInAddCall,
  fileInAddCases,
  fileInAddFn,
  fileInAddParam,
  fileInAddParams,
  fileInAddPatElems,
  fileInAddPatProps,
  fileInAddProps,
  fileInAddStmtNode,
  fileInAddVarDecl,
  fileInAddVarDecls,
  fileInDot,
  fileInExpr,
  fileInList,
  fileInNumber,
  fileInPat,
  fileInStoreBranches,
  fileInTy,
  paramIdFrom,
  paramIdIsSome,
  propKeyName,
  stmtIdFrom,
  typeNodeIdIsSome,
  typeNodeIdSome,
  withBodyOfStmtKind,
} from "../../../sema/hir.ts";
import {
  EXPR_FLAGS_OPTIONAL_CHAIN_LINK,
  EXPR_FLAGS_PARENTHESIZED,
  EXPR_FLAGS_TEMPLATE_LITERAL,
  TemplatePart,
  fileInAddFlags,
} from "../../../sema/hir/expr-flags.ts";
import type { ModuleFormat } from "../../../sema/module-format.ts";
import type { FileInGrowable, FileInInArena } from "../../../sema/node.ts";
import type { JsxSettings } from "../../../sema/resolve/code/config.ts";

const enum OperatorKind {
  Unary,
  Binary,
  Assignment,
}
type Operator =
  | { readonly kind: OperatorKind.Unary; readonly value: UnOp }
  | { readonly kind: OperatorKind.Binary; readonly value: BinOp }
  | { readonly kind: OperatorKind.Assignment; readonly value: BinOp | null };

export class TreeWriter implements Value {
  constructor(
    public file: FileInGrowable,
    readonly atoms: Pinned<Interner>,
    readonly jsx: JsxSettings,
    readonly items: Inline<Pinned<ModuleItems>>,
    readonly function_: Inline<Pinned<FunctionContext>>,
    readonly stack: StackCheck,
    readonly writtenTypeArguments: Inline<Pinned<HashMap<[u32, u32], u32, typeof OfU32AndU323>>>,
    readonly sourceRanges: Inline<Pinned<Vec<[u32, NodeShape, u32]>>>,
    readonly itemNames: Inline<Pinned<HashMap<u32, SemaAtom, typeof OfU32>>>,
    readonly topLevelStatements: Inline<Pinned<Vec<TextRange>>>,
    public places: Pinned<Vec<Pinned<PlaceInFile>>> | null,
    readonly outlinedIntoLists: Inline<Pinned<Vec<[ListHolder, StmtId, StmtId]>>>,
    readonly newBodyStarts: Inline<Pinned<Vec<[FnId, u32]>>>,
  ) {}

  writeStatementList(this: Pinned<TreeWriter>, statements: Lasting<StmtStmt[]>): IdList<StmtId> {
    const isDirective = (statement: StmtStmt): boolean => {
      if (statement.data.kind === AstStmtDataKind.SDirective) return true;
      return false;
    };
    const ids = pinned(roomy<u32>(statements.length));
    for (const statement of statements) {
      if (!isDirective(statement)) continue;
      ids.push(this.writeStatement(statement));
    }
    for (const statement of statements) {
      if (isDirective(statement)) continue;
      ids.push(this.writeStatement(statement));
    }
    return fileInList<StmtId>(this.file, ids.all());
  }

  writeParameters(this: Pinned<TreeWriter>, parameters: Lasting<Pinned<Arg>[]>, functionFlags: u8, original: Span<ParamId>): Span<ParamId> {
    const hasRest = (functionFlags & (1 << FlagsFunction.HasRestArg)) !== 0;
    const from = original.start;
    const end = (original.start + original.len) >>> 0;
    const lastRequired = lastPositionFrom(from, end, i => {
      const id = paramIdFrom(i);
      const omittable = FLAGS_OPTIONAL | FLAGS_REST;
      return exprIdIsNone(this.file.params.room[id].default_) && (this.file.params.room[id].flags & omittable) === 0;
    });
    const written = pinned(roomy<Param>(parameters.length));
    for (let index = 0; index < parameters.length; index++) {
      const parameter = parameters[index];
      const isBeforeRequired = lastRequired !== null && index < lastRequired;
      const replaced: [Param, boolean] | null = index < original.len ? [this.file.params.room[original.at(index)], isBeforeRequired] : null;
      const isRest = hasRest && index + 1 === parameters.length;
      written.push(this.writeParameter(parameter, isRest, replaced));
    }
    return fileInAddParams(this.file, written.all());
  }

  writeExpression(this: Pinned<TreeWriter>, expression: Expr): ExprId {
    if (!isSafeToRecurse(this.stack)) throw new ThrownUnsupportedNode("nesting");
    const loc = expression.loc;
    const range = this.rangeOf(loc);
    const data = expression.data;
    let kind: ExprKind;
    matched: {
      let ref_: AstRef;
      arm: {
        switch (data.kind) {
          case AstExprDataKind.EIdentifier:
            ref_ = data.value;
            break arm;
          case AstExprDataKind.EImportIdentifier:
            ref_ = data.value;
            break arm;
          case AstExprDataKind.ECommonjsExportIdentifier:
            ref_ = data.value;
            break arm;
          case AstExprDataKind.EUndefined: {
            const operand = this.writeNumberLiteral(0, range);
            kind = { kind: ExprKindTag.Unary, op: UnOp.Void, operand };
            break matched;
          }
          case AstExprDataKind.ENull:
            kind = { kind: ExprKindTag.Null };
            break matched;
          case AstExprDataKind.EBoolean: {
            const boolean_ = data.value;
            if (boolean_) kind = { kind: ExprKindTag.True };
            else kind = { kind: ExprKindTag.False };
            break matched;
          }
          case AstExprDataKind.EBranchBoolean: {
            const boolean_ = data.value;
            if (boolean_) kind = { kind: ExprKindTag.True };
            else kind = { kind: ExprKindTag.False };
            break matched;
          }
          case AstExprDataKind.EThis:
            kind = { kind: ExprKindTag.This };
            break matched;
          case AstExprDataKind.ESuper:
            kind = { kind: ExprKindTag.Super };
            break matched;
          case AstExprDataKind.EMissing:
            kind = { kind: ExprKindTag.Missing };
            break matched;
          case AstExprDataKind.ENumber: {
            const number = data.value;
            return this.writeNumberLiteral(number, range);
          }
          case AstExprDataKind.EBigInt: {
            const bigInt = data.value;
            kind = { kind: ExprKindTag.BigInt, value: this.atoms.intern(storeRefAsPtr<Pinned<BigInt>>(bigInt)!.value) };
            break matched;
          }
          case AstExprDataKind.EString: {
            const text = data.value;
            kind = { kind: ExprKindTag.String, value: this.atoms.intern(cowDeref_U8s(stringText(storeRefAsPtr<Pinned<EString>>(text)!))) };
            break matched;
          }
          case AstExprDataKind.ERegExp: {
            const regexp = data.value;
            const pattern = this.atoms.intern(storeRefAsPtr<Pinned<ERegExp>>(regexp)!.pattern());
            const flags = this.atoms.intern(storeRefAsPtr<Pinned<ERegExp>>(regexp)!.flags());
            kind = { kind: ExprKindTag.Regex, pattern, flags };
            break matched;
          }
          case AstExprDataKind.ETemplate: {
            const template = data.value;
            return this.writeTemplate(storeRefAsPtr<Pinned<Template>>(template)!, loc);
          }
          case AstExprDataKind.EArray: {
            const array = data.value;
            kind = { kind: ExprKindTag.Array, value: this.writeExpressionList(storeRefAsPtr<EArray>(array)!.items.all()) };
            break matched;
          }
          case AstExprDataKind.EObject: {
            const object = data.value;
            const properties = pinned(roomy<Prop>(storeRefAsPtr<EObject>(object)!.properties.length));
            for (const property of storeRefAsPtr<EObject>(object)!.properties.all()) {
              properties.push(this.writeObjectLiteralProperty(property));
            }
            kind = { kind: ExprKindTag.Object, value: fileInAddProps(this.file, properties.all()) };
            break matched;
          }
          case AstExprDataKind.ESpread: {
            const spread = data.value;
            kind = { kind: ExprKindTag.Spread, value: this.writeOperand(storeRefAsPtr<Pinned<Spread>>(spread)!.value, Level.Comma) };
            break matched;
          }
          case AstExprDataKind.EDot: {
            const dot = data.value;
            return this.writeDot(storeRefAsPtr<Pinned<Dot>>(dot)!, loc);
          }
          case AstExprDataKind.EIndex: {
            const access = data.value;
            const [obj, chain]: [ExprId, Chain] = this.writeChainBase(
              storeRefAsPtr<Pinned<Index>>(access)!.target,
              storeRefAsPtr<Pinned<Index>>(access)!.optionalChain,
            );
            const index = this.writeExpression(storeRefAsPtr<Pinned<Index>>(access)!.index);
            const range = this.rangeOfShape(loc, NodeShape.Member);
            return this.addExpressionAt({ kind: ExprKindTag.Index, obj, index, chain }, range);
          }
          case AstExprDataKind.ECall: {
            if (this.isCallOfRawTemplate(expression)) return this.writeMemberOfGlobal(globalThis, letters("Object"), range);
            const call = data.value;
            const base = this.writeChainBase(storeRefAsPtr<Pinned<ECall>>(call)!.target, storeRefAsPtr<Pinned<ECall>>(call)!.optionalChain);
            const close = storeRefAsPtr<Pinned<ECall>>(call)!.closeParenLoc;
            const close2 = storeRefAsPtr<Pinned<ECall>>(call)!.canBeUnwrappedIfUnused;
            const shape = storeRefAsPtr<Pinned<ECall>>(call)!.wasJsxElement ? NodeShape.Other : NodeShape.Call;
            const writeCallRecord = this.writeCallRecord(
              base,
              storeRefAsPtr<Pinned<ECall>>(call)!.args.all(),
              [close, close2],
              [loc, shape],
            );
            const [record, writeCallRecordRange] = writeCallRecord;
            const written = this.addExpressionAt({ kind: ExprKindTag.Call, value: record }, writeCallRecordRange);
            if (base[1] === Chain.Start) fileInAddFlags(this.file, written, EXPR_FLAGS_OPTIONAL_CHAIN_LINK);
            return written;
          }
          case AstExprDataKind.ENew: {
            const new_ = data.value;
            const base = this.writeOperand(storeRefAsPtr<Pinned<New>>(new_)!.target, Level.New);
            const close = storeRefAsPtr<Pinned<New>>(new_)!.closeParensLoc;
            const close2 = storeRefAsPtr<Pinned<New>>(new_)!.canBeUnwrappedIfUnused;
            const writeCallRecord = this.writeCallRecord(
              [base, Chain.No],
              storeRefAsPtr<Pinned<New>>(new_)!.args.all(),
              [close, close2],
              [loc, NodeShape.New],
            );
            const [record, range] = writeCallRecord;
            return this.addExpressionAt({ kind: ExprKindTag.New, value: record }, range);
          }
          case AstExprDataKind.EUnary: {
            const unary = data.value;
            kind = this.writeUnary(storeRefAsPtr<Pinned<Unary>>(unary)!);
            break matched;
          }
          case AstExprDataKind.EBinary: {
            const binary = data.value;
            kind = this.writeBinary(storeRefAsPtr<Pinned<Binary>>(binary)!);
            break matched;
          }
          case AstExprDataKind.EIf: {
            const conditional = data.value;
            const test = this.writeOperand(storeRefAsPtr<Pinned<AstEIf>>(conditional)!.test, Level.Conditional);
            const yes = this.writeOperand(storeRefAsPtr<Pinned<AstEIf>>(conditional)!.yes, Level.Yield);
            const no = this.writeOperand(storeRefAsPtr<Pinned<AstEIf>>(conditional)!.no, Level.Yield);
            const branches = fileInStoreBranches(this.file, new Branches(yes, no));
            kind = { kind: ExprKindTag.Cond, test, branches };
            break matched;
          }
          case AstExprDataKind.EAwait: {
            const awaited = data.value;
            kind = {
              kind: ExprKindTag.Await,
              value: this.writeOperand(storeRefAsPtr<Pinned<Await>>(awaited)!.value, levelSub(Level.Prefix, 1)),
            };
            break matched;
          }
          case AstExprDataKind.EYield: {
            const yielded = data.value;
            const value = storeRefAsPtr<Pinned<Yield>>(yielded)!.value;
            const value2 = value !== null ? this.writeOperand(value, Level.Yield) : EXPR_ID_NONE;
            const star = storeRefAsPtr<Pinned<Yield>>(yielded)!.isStar;
            kind = { kind: ExprKindTag.Yield, value: value2, star };
            break matched;
          }
          case AstExprDataKind.EFunction: {
            const function_ = data.value;
            const id = this.writeFunctionExpression(storeRefAsPtr<Pinned<EFunction>>(function_)!.func, FnKind.Expr, loc);
            const range = this.rangeOfShape(loc, NodeShape.Function);
            return this.addExpressionAt({ kind: ExprKindTag.Fn, value: id }, range);
          }
          case AstExprDataKind.EArrow: {
            const arrow = data.value;
            let set: u8 = FUNCTION_NONE;
            if (storeRefAsPtr<Pinned<Arrow>>(arrow)!.hasRestArg) set = (set | (1 << FlagsFunction.HasRestArg)) & 255;
            if (storeRefAsPtr<Pinned<Arrow>>(arrow)!.isAsync) set = (set | (1 << FlagsFunction.IsAsync)) & 255;
            const parameters = storeRefAsPtr<Pinned<Arrow>>(arrow)!.args;
            const id = this.addFunction(FnKind.Arrow, null, [parameters, set], storeRefAsPtr<Pinned<Arrow>>(arrow)!.body, loc);
            const range = this.rangeOfShape(loc, NodeShape.Function);
            return this.addExpressionAt({ kind: ExprKindTag.Fn, value: id }, range);
          }
          case AstExprDataKind.EImport: {
            const import_ = data.value;
            const isImportRecordNull = storeRefAsPtr<Pinned<Import>>(import_)!.isImportRecordNull();
            const specifier = isImportRecordNull
              ? this.writeOperand(storeRefAsPtr<Pinned<Import>>(import_)!.expr, Level.Comma)
              : this.writeImportPath(storeRefAsPtr<Pinned<Import>>(import_)!.importRecordIndex, range);
            const ptr = storeRefAsPtr<Pinned<Import>>(import_)!.options.data.kind === AstExprDataKind.EMissing;
            let args: IdList<ExprId>;
            if (ptr) {
              args = fileInList(this.file, [specifier]);
            } else {
              const options = this.writeOperand(storeRefAsPtr<Pinned<Import>>(import_)!.options, Level.Comma);
              args = fileInList(this.file, [specifier, options]);
            }
            kind = { kind: ExprKindTag.ImportCall, args };
            break matched;
          }
          case AstExprDataKind.EImportMeta:
            this.file.rareSyntax = (this.file.rareSyntax | IMPORT_META) >>> 0;
            kind = { kind: ExprKindTag.ImportMeta };
            break matched;
          case AstExprDataKind.ENewTarget:
            this.file.rareSyntax = (this.file.rareSyntax | NEW_TARGET) >>> 0;
            kind = { kind: ExprKindTag.NewTarget, value: this.atoms.intern(letters("target")) };
            break matched;
          case AstExprDataKind.EImportMetaMain: {
            const main = data.value;
            this.file.rareSyntax = (this.file.rareSyntax | IMPORT_META) >>> 0;
            const meta = this.addExpressionAt({ kind: ExprKindTag.ImportMeta }, range);
            const operand = this.writeMember(meta, letters("main"), range);
            if (main) kind = { kind: ExprKindTag.Unary, op: UnOp.Not, operand };
            else return operand;
            break matched;
          }
          case AstExprDataKind.ERequireCallTarget:
            kind = { kind: ExprKindTag.Ident, value: require };
            break matched;
          case AstExprDataKind.ERequireResolveCallTarget:
            return this.writeMemberOfGlobal(require, letters("resolve"), range);
          case AstExprDataKind.ERequireMain:
            return this.writeMemberOfGlobal(require, letters("main"), range);
          case AstExprDataKind.ESpecial:
            if (data.value.kind === SpecialKind.ModuleExports) return this.writeMemberOfGlobal(module, letters("exports"), range);
            break;
          case AstExprDataKind.ERequireString: {
            const required = data.value;
            const callee = this.addExpressionAt({ kind: ExprKindTag.Ident, value: require }, range);
            return this.writeCallWithImportPath(callee, required.importRecordIndex, range);
          }
          case AstExprDataKind.ERequireResolveString: {
            const resolved = data.value;
            const callee = this.writeMemberOfGlobal(require, letters("resolve"), range);
            return this.writeCallWithImportPath(callee, resolved, range);
          }
        }
        throw new ThrownUnsupportedNode(unsupported(astExprDataTag(expression.data)));
      }
      return this.writeIdentifier(ref_, loc);
    }
    return this.addExpressionAt(kind, range);
  }

  writeStatement(this: Pinned<TreeWriter>, statement: StmtStmt): StmtId {
    if (!isSafeToRecurse(this.stack)) throw new ThrownUnsupportedNode("nesting");
    const { loc, data: x } = statement;
    let kind: StmtKind;
    switch (x.kind) {
      case AstStmtDataKind.SEmpty:
        kind = { kind: StmtKindTag.Empty };
        break;
      case AstStmtDataKind.SDebugger:
        kind = { kind: StmtKindTag.Debugger };
        break;
      case AstStmtDataKind.SDirective: {
        const directive = x.value;
        const raw = this.atoms.intern(directive.value.value);
        const [start, end]: [u32, u32] = this.rangeOf(loc);
        const expr = fileInExpr(this.file, { kind: ExprKindTag.String, value: raw }, start, end);
        kind = { kind: StmtKindTag.Directive, expr, raw };
        break;
      }
      case AstStmtDataKind.SExpr: {
        const expression = x.value;
        kind = { kind: StmtKindTag.Expr, value: this.writeExpression(storeRefAsPtr<Pinned<SExpr>>(expression)!.value) };
        break;
      }
      case AstStmtDataKind.SLocal: {
        const local = x.value;
        return this.writeLocal(storeRefAsPtr<Pinned<Local>>(local)!, loc, TypeAnnotation.Allowed);
      }
      case AstStmtDataKind.SReturn: {
        const returned = x.value;
        kind = { kind: StmtKindTag.Return, value: this.writeExpressionOrNone(storeRefAsPtr<Pinned<Return>>(returned)!.value) };
        break;
      }
      case AstStmtDataKind.SThrow: {
        const thrown = x.value;
        kind = { kind: StmtKindTag.Throw, value: this.writeExpression(storeRefAsPtr<Pinned<Throw>>(thrown)!.value) };
        break;
      }
      case AstStmtDataKind.SIf: {
        const ifStatement = x.value;
        const test = this.writeExpression(storeRefAsPtr<Pinned<AstSIf>>(ifStatement)!.test);
        const yes = this.writeBlockOrStatement(storeRefAsPtr<Pinned<AstSIf>>(ifStatement)!.yes);
        const no2 = storeRefAsPtr<Pinned<AstSIf>>(ifStatement)!.no;
        const no = no2 !== null ? this.writeBlockOrStatement(no2) : STMT_ID_NONE;
        kind = { kind: StmtKindTag.If, test, yes, no };
        break;
      }
      case AstStmtDataKind.SBlock: {
        const block = x.value;
        kind = { kind: StmtKindTag.Block, value: this.writeStatementList(storeRefAsPtr<Pinned<Block>>(block)!.stmts) };
        break;
      }
      case AstStmtDataKind.SFor: {
        const forLoop = x.value;
        const head = storeRefAsPtr<Pinned<For>>(forLoop)!.init;
        const init = head !== null ? this.writeForHead(head, TypeAnnotation.Allowed) : STMT_ID_NONE;
        const test = this.writeExpressionOrNone(storeRefAsPtr<Pinned<For>>(forLoop)!.test);
        const update = this.writeExpressionOrNone(storeRefAsPtr<Pinned<For>>(forLoop)!.update);
        const body = this.writeBlockOrStatement(storeRefAsPtr<Pinned<For>>(forLoop)!.body);
        kind = { kind: StmtKindTag.For, init, test, update, body };
        break;
      }
      case AstStmtDataKind.SForIn: {
        const forLoop = x.value;
        const left = this.writeForHead(storeRefAsPtr<Pinned<ForIn>>(forLoop)!.init, TypeAnnotation.Forbidden);
        const expr = this.writeExpression(storeRefAsPtr<Pinned<ForIn>>(forLoop)!.value);
        const body = this.writeBlockOrStatement(storeRefAsPtr<Pinned<ForIn>>(forLoop)!.body);
        kind = { kind: StmtKindTag.ForIn, left, expr, body };
        break;
      }
      case AstStmtDataKind.SForOf: {
        const forLoop = x.value;
        const isAwait = storeRefAsPtr<Pinned<ForOf>>(forLoop)!.isAwait;
        if (isAwait) this.file.rareSyntax = (this.file.rareSyntax | FOR_AWAIT) >>> 0;
        const left = this.writeForHead(storeRefAsPtr<Pinned<ForOf>>(forLoop)!.init, TypeAnnotation.Forbidden);
        const expr = this.writeExpression(storeRefAsPtr<Pinned<ForOf>>(forLoop)!.value);
        const body = this.writeBlockOrStatement(storeRefAsPtr<Pinned<ForOf>>(forLoop)!.body);
        kind = { kind: StmtKindTag.ForOf, left, expr, body, isAwait };
        break;
      }
      case AstStmtDataKind.SWhile: {
        const whileLoop = x.value;
        const test = this.writeExpression(storeRefAsPtr<Pinned<While>>(whileLoop)!.test);
        const body = this.writeBlockOrStatement(storeRefAsPtr<Pinned<While>>(whileLoop)!.body);
        kind = { kind: StmtKindTag.While, test, body };
        break;
      }
      case AstStmtDataKind.SDoWhile: {
        const whileLoop = x.value;
        const body = this.writeBlockOrStatement(storeRefAsPtr<Pinned<DoWhile>>(whileLoop)!.body);
        const test = this.writeExpression(storeRefAsPtr<Pinned<DoWhile>>(whileLoop)!.test);
        kind = { kind: StmtKindTag.DoWhile, body, test };
        break;
      }
      case AstStmtDataKind.SSwitch: {
        const switch_ = x.value;
        const expr = this.writeExpression(storeRefAsPtr<Pinned<Switch>>(switch_)!.test);
        const cases = pinned(roomy<Case>(storeRefAsPtr<Pinned<Switch>>(switch_)!.cases.length));
        for (const case_ of storeRefAsPtr<Pinned<Switch>>(switch_)!.cases) {
          const test = this.writeExpressionOrNone(case_.value);
          const body = this.writeStatementList(case_.body);
          const [pos, end]: [u32, u32] = this.rangeOf(case_.loc);
          cases.push(new Case(test, body, pos, end));
        }
        const cases2 = fileInAddCases(this.file, cases.all());
        kind = { kind: StmtKindTag.Switch, expr, cases: cases2 };
        break;
      }
      case AstStmtDataKind.STry: {
        const tryStatement = x.value;
        kind = this.writeTry(storeRefAsPtr<Pinned<Try>>(tryStatement)!);
        break;
      }
      case AstStmtDataKind.SLabel: {
        const labeled = x.value;
        const body = this.writeBlockOrStatement(storeRefAsPtr<Pinned<Label>>(labeled)!.stmt);
        const label = this.resolveLabel(storeRefAsPtr<Pinned<Label>>(labeled)!.name);
        kind = { kind: StmtKindTag.Labeled, label, body };
        break;
      }
      case AstStmtDataKind.SBreak: {
        const jump = x.value;
        kind = { kind: StmtKindTag.Break, value: this.resolveOptionalLabel(storeRefAsPtr<Pinned<Break>>(jump)!.label) };
        break;
      }
      case AstStmtDataKind.SContinue: {
        const jump = x.value;
        kind = { kind: StmtKindTag.Continue, value: this.resolveOptionalLabel(storeRefAsPtr<Pinned<Continue>>(jump)!.label) };
        break;
      }
      case AstStmtDataKind.SFunction: {
        const function_ = x.value;
        return this.writeFunctionDeclaration(storeRefAsPtr<Pinned<SFunction>>(function_)!.func, loc);
      }
      default:
        throw new ThrownUnsupportedNode(unsupportedNodeStatement(astStmtDataTag(statement.data)));
    }
    return this.addStatement(kind, loc);
  }

  writeBinding(this: Pinned<TreeWriter>, binding: Binding): PatId {
    if (!isSafeToRecurse(this.stack)) throw new ThrownUnsupportedNode("nesting");
    const data = binding.data;
    let kind: PatKind;
    switch (data.kind) {
      case BKind.BIdentifier: {
        const identifier = data.value;
        kind = { kind: PatKindTag.Ident, value: this.nameOf(storeRefAsPtr<Pinned<Identifier>>(identifier)!.ref) };
        break;
      }
      case BKind.BArray: {
        const array = data.value;
        kind = { kind: PatKindTag.Array, value: this.writeBindingElements(storeRefAsPtr<Pinned<BArray>>(array)!) };
        break;
      }
      case BKind.BObject: {
        const object = data.value;
        kind = { kind: PatKindTag.Object, value: this.writeBindingProperties(storeRefAsPtr<Pinned<BObject>>(object)!) };
        break;
      }
      case BKind.BMissing:
        kind = { kind: PatKindTag.Missing };
        break;
    }
    const [start, end]: [u32, u32] = this.rangeOf(binding.loc);
    return fileInPat(this.file, kind, start, end);
  }

  writeParameter(this: Pinned<TreeWriter>, parameter: Pinned<Arg>, isRest: boolean, replaced: [Param, boolean] | null): Param {
    if (parameter.tsDecorators.length !== 0 || parameter.isTypescriptCtorField) throw new ThrownUnsupportedNode("TypeScript parameter");
    const pat = this.writeBinding(parameter.binding);
    const default_ = this.writeExpressionOrNone(parameter.default_);
    const [start, bindingEnd]: [u32, u32] = this.rangeOf(parameter.binding.loc);
    const isIdentifier = parameter.binding.data.kind === BKind.BIdentifier;
    const canBeOptional = isIdentifier && !isRest && exprIdIsNone(default_);
    const annotateParameter = this.annotateParameter(replaced, default_, canBeOptional, bindingEnd);
    const ty = annotateParameter[0];
    let flags: Flags = annotateParameter[1];
    if (isRest) flags = (flags | FLAGS_REST) >>> 0;
    else flags = (flags & ~FLAGS_REST) >>> 0;
    const typeNodeId = typeNodeIdSome(ty);
    const typeEnd = typeNodeId !== null ? this.file.types.room[typeNodeId].end : bindingEnd;
    return new Param(
      pat,
      ty,
      default_,
      flags,
      /* pos */ start,
      /* loc */ new TextRange(start, this.endWithDefault(Math.max(bindingEnd, typeEnd), default_)),
    );
  }

  annotateParameter(
    this: Pinned<TreeWriter>,
    replaced: [Param, boolean] | null,
    default_: ExprId,
    canBeOptional: boolean,
    position: u32,
  ): [TypeNodeId, Flags] {
    const isTypescript = !this.file.isJs;
    if (replaced === null) {
      if (isTypescript && canBeOptional) return [this.anyType(position), FLAGS_OPTIONAL];
      if (isTypescript && !canBeOptional) return [this.anyType(position), 0];
      return [TYPE_NODE_ID_NONE, 0];
    }
    const [parameter, isBeforeRequired] = replaced;
    const flags = (parameter.flags & PRESERVED_PARAMETER_FLAGS) >>> 0;
    const hasDefaultInBody = exprIdIsSome(parameter.default_) && exprIdIsNone(default_);
    if (!hasDefaultInBody) return [parameter.ty, flags];
    const isOptional = canBeOptional && !isBeforeRequired;
    const reusesAnnotation = !isTypescript || (isOptional && typeNodeIdIsSome(parameter.ty));
    const ty = reusesAnnotation ? parameter.ty : this.anyType(position);
    if (isOptional) return [ty, (flags | FLAGS_OPTIONAL) >>> 0];
    return [ty, flags];
  }

  writeBindingElements(this: Pinned<TreeWriter>, array: Pinned<BArray>): Span<PatElemId> {
    const items = array.getItems();
    const written = pinned(roomy<PatElem>(items.length));
    for (let index = 0; index < items.length; index++) {
      const item = items[index];
      const pat = this.writeBinding(item.binding);
      const default_ = this.writeExpressionOrNone(item.defaultValue);
      const [start, end]: [u32, u32] = this.rangeOf(item.binding.loc);
      written.push(
        new PatElem(pat, default_, /* isRest */ array.hasSpread && index + 1 === items.length, start, this.endWithDefault(end, default_)),
      );
    }
    return fileInAddPatElems(this.file, written.all());
  }

  writeBindingProperties(this: Pinned<TreeWriter>, object: Pinned<BObject>): Span<PatPropId> {
    const properties = object.getProperties();
    const written = pinned(roomy<PatProp>(properties.length));
    for (const property of properties) written.push(this.writeBindingProperty(property));
    return fileInAddPatProps(this.file, written.all());
  }

  writeBindingProperty(this: Pinned<TreeWriter>, property: Pinned<AstBProperty>): PatProp {
    const isRest = (property.flags & (1 << AstProperty.IsSpread)) !== 0;
    let key: PropKey;
    let nameKind: NameKind;
    if (isRest) {
      key = { kind: PropKeyKind.None };
      nameKind = NameKind.Identifier;
    } else {
      const writePropertyKey = this.writePropertyKey(property.key, property.flags);
      key = writePropertyKey[0];
      nameKind = writePropertyKey[1];
    }
    const value = this.writeBinding(property.value);
    const default_ = this.writeExpressionOrNone(property.defaultValue);
    const [valueStart, valueEnd]: [u32, u32] = this.rangeOf(property.value.loc);
    const keyPos = isRest ? valueStart : this.rangeOf(property.key.loc)[0];
    return new PatProp(key, nameKind, value, default_, isRest, keyPos, keyPos, this.endWithDefault(valueEnd, default_));
  }

  writeFunctionDeclaration(this: Pinned<TreeWriter>, function_: Pinned<Fn>, loc: Loc): StmtId {
    "use inline";
    const id = this.writeFunctionExpression(function_, FnKind.Decl, loc);
    return this.addStatement({ kind: StmtKindTag.Fn, value: id }, loc);
  }

  addStatement(this: Pinned<TreeWriter>, kind: StmtKind, loc: Loc): StmtId {
    const [start, end]: [u32, u32] = this.rangeOf(loc);
    return fileInAddStmtNode(this.file, new SemaHirStmt(kind, start, new TextRange(start, end)));
  }

  writeExpressionOrNone(this: Pinned<TreeWriter>, expression: Expr | null): ExprId {
    "use inline";
    if (expression !== null) return this.writeExpression(expression);
    return EXPR_ID_NONE;
  }

  endWithDefault(this: Pinned<TreeWriter>, end: u32, default_: ExprId): u32 {
    "use inline";
    const exprId = exprIdSome(default_);
    return exprId !== null ? Math.max(end, this.file.exprs.room[exprId].end) : end;
  }

  writeLocal(this: Pinned<TreeWriter>, local: Pinned<Local>, loc: Loc, annotation: TypeAnnotation): StmtId {
    const localKind = local.kind;
    let kind: VarKind;
    switch (localKind) {
      case Kind.KVar:
        kind = VarKind.Var;
        break;
      case Kind.KLet:
        kind = VarKind.Let;
        break;
      case Kind.KConst:
        kind = VarKind.Const;
        break;
      default:
        throw new ThrownUnsupportedNode("using");
    }
    const declarations = pinned(roomy<VarDecl>(local.decls.length));
    for (const declaration of local.decls.all()) {
      const pat = this.writeBinding(declaration.binding);
      const init = this.writeExpressionOrNone(declaration.value);
      const [pos, bindingEnd]: [u32, u32] = this.rangeOf(declaration.binding.loc);
      const ty =
        annotation === TypeAnnotation.Allowed && this.needsAnyAnnotation(declaration) ? this.anyType(bindingEnd) : TYPE_NODE_ID_NONE;
      declarations.push(new VarDecl(pat, ty, init, kind, /* flags */ 0, /* loc */ new TextRange(pos, pos)));
    }
    const declarations2 = fileInAddVarDecls(this.file, declarations.all());
    return this.addStatement({ kind: StmtKindTag.Var, value: declarations2 }, loc);
  }

  writeFunctionExpression(this: Pinned<TreeWriter>, function_: Pinned<Fn>, kind: FnKind, loc: Loc): FnId {
    "use inline";
    const parameters = function_.args;
    const parameters2 = function_.flags;
    return this.addFunction(kind, function_.name, [parameters, parameters2], function_.body, loc);
  }

  needsAnyAnnotation(this: Pinned<TreeWriter>, declaration: Pinned<Decl>): boolean {
    const data = declaration.binding.data;
    const declaresLocal =
      data.kind === BKind.BIdentifier && this.originOf(storeRefAsPtr<Pinned<Identifier>>(data.value)!.ref).kind === SymbolOriginKind.Local;
    return !this.file.isJs && declaration.value === null && declaresLocal;
  }

  addExpressionAt(this: Pinned<TreeWriter>, kind: ExprKind, given: [u32, u32]): ExprId {
    "use inline";
    const [pos, end] = given;
    return fileInExpr(this.file, kind, pos, end);
  }

  writeBlockOrStatement(this: Pinned<TreeWriter>, statement: StmtStmt): StmtId {
    "use inline";
    const data = statement.data;
    if (data.kind === AstStmtDataKind.SLocal || data.kind === AstStmtDataKind.SFunction)
      this.file.rareSyntax = (this.file.rareSyntax | DECLARATION_AS_BODY) >>> 0;
    return this.writeStatement(statement);
  }

  writeOperand(this: Pinned<TreeWriter>, operand: Expr, outer: Level): ExprId {
    const written = this.writeExpression(operand);
    if (levelGte(outer, precedence(operand))) this.parenthesize(written);
    return written;
  }

  writeBlockStatement(this: Pinned<TreeWriter>, statements: Lasting<StmtStmt[]>, loc: Loc): StmtId {
    "use inline";
    return this.addStatement({ kind: StmtKindTag.Block, value: this.writeStatementList(statements) }, loc);
  }

  parenthesize(this: Pinned<TreeWriter>, expression: ExprId): void {
    "use inline";
    const written = this.file.exprs.room[expression];
    this.file.parens.push([expression, written.pos, written.end]);
    fileInAddFlags(this.file, expression, EXPR_FLAGS_PARENTHESIZED);
  }

  writeForHead(this: Pinned<TreeWriter>, head: StmtStmt, annotation: TypeAnnotation): StmtId {
    const data = head.data;
    if (data.kind === AstStmtDataKind.SLocal) {
      const local = data.value;
      return this.writeLocal(storeRefAsPtr<Pinned<Local>>(local)!, head.loc, annotation);
    }
    const headData = head.data;
    if (headData.kind !== AstStmtDataKind.SExpr) throw new ThrownUnsupportedNode(unsupportedNodeStatement(astStmtDataTag(head.data)));
    const expression = headData.value;
    const expression2 = this.writeExpression(storeRefAsPtr<Pinned<SExpr>>(expression)!.value);
    return this.addStatement({ kind: StmtKindTag.Expr, value: expression2 }, head.loc);
  }

  writeExpressionList(this: Pinned<TreeWriter>, items: Lasting<Expr[]>): IdList<ExprId> {
    const written = pinned(roomy<u32>(items.length));
    for (const item of items) written.push(this.writeOperand(item, Level.Comma));
    return fileInList<ExprId>(this.file, written.all());
  }

  writeTry(this: Pinned<TreeWriter>, tryStatement: Pinned<Try>): StmtKind {
    const body = tryStatement.body;
    const block = this.writeBlockStatement(body, tryStatement.bodyLoc);
    const catch_ = tryStatement.catch_;
    let param: u32;
    let handler: u32;
    if (catch_ !== null) {
      const binding = catch_.binding;
      if (binding !== null) {
        const pat = this.writeBinding(binding);
        const [pos, end]: [u32, u32] = this.rangeOf(binding.loc);
        param = fileInAddVarDecl(
          this.file,
          new VarDecl(pat, TYPE_NODE_ID_NONE, /* init */ EXPR_ID_NONE, VarKind.Let, /* flags */ 0, /* loc */ new TextRange(pos, end)),
        );
      } else {
        param = VAR_DECL_ID_NONE;
      }
      handler = this.writeBlockStatement(catch_.body, catch_.bodyLoc);
    } else {
      param = VAR_DECL_ID_NONE;
      handler = STMT_ID_NONE;
    }
    const finally_ = tryStatement.finally_;
    const finalizer = finally_ !== null ? this.writeBlockStatement(finally_.stmts, finally_.loc) : STMT_ID_NONE;
    return { kind: StmtKindTag.Try, block, param, handler, finalizer };
  }

  writeIdentifier(this: Pinned<TreeWriter>, reference: AstRef, loc: Loc): ExprId {
    const origin = this.originOf(reference);
    const key = ModuleItems.keyOfSentinel(this.atoms, origin);
    if (key !== null) return this.writeSentinel(reference, loc, key);
    if (origin.kind !== SymbolOriginKind.NamespaceMember) return this.identifier(reference, loc);
    const namespace = origin.value;
    const object = this.identifier(namespace, loc);
    const name = this.nameOf(reference);
    const [pos, end]: [u32, u32] = this.rangeOfShape(loc, NodeShape.Member);
    const kind = fileInDot(this.file, [object, Chain.No], [name, pos], end);
    return fileInExpr(this.file, kind, pos, end);
  }

  writeSentinel(this: Pinned<TreeWriter>, reference: AstRef, loc: Loc, key: SemaAtom): ExprId {
    const target = this.identifier(reference, loc);
    const range = this.file.exprs.room[target].pos;
    const range2 = this.file.exprs.room[target].end;
    const constructor_ = this.writeMemberOfGlobal(globalThis, letters("Symbol"), [range, range2]);
    const callee = this.writeMember(constructor_, letters("for"), [range, range2]);
    const key2 = this.addExpressionAt({ kind: ExprKindTag.String, value: key }, [range, range2]);
    const args = fileInList<ExprId>(this.file, [key2]);
    const call = fileInAddCall(
      this.file,
      new SemaHirCall(callee, args, /* typeArgs */ 0xffffffff, /* closePos */ range2, Chain.No, /* isPure */ false),
    );
    const value = this.addExpressionAt({ kind: ExprKindTag.Call, value: call }, [range, range2]);
    const op = BinOp.Nullish as BinOp | null;
    const filled = this.addExpressionAt({ kind: ExprKindTag.Assign, op: op ?? 255, target, value }, [range, range2]);
    this.parenthesize(filled);
    return filled;
  }

  resolveLabel(this: Pinned<TreeWriter>, label: LocRef): SemaAtom {
    "use inline";
    this.file.rareSyntax = (this.file.rareSyntax | ODD_JUMP) >>> 0;
    return this.nameOf(label.ref_);
  }

  writeMember(this: Pinned<TreeWriter>, object: ExprId, name: Bytes, given: [u32, u32]): ExprId {
    const [pos, end] = given;
    const name2 = this.atoms.intern(name);
    const kind = fileInDot(this.file, [object, Chain.No], [name2, pos], end);
    return fileInExpr(this.file, kind, pos, end);
  }

  static new(file: FileInGrowable, atoms: Pinned<Interner>, jsx: JsxSettings): Pinned<TreeWriter> {
    const writtenTypeArguments = findWrittenTypeArguments(file);
    const sourceRanges = pinned(newSourceRanges(file));
    const topLevelStatements = pinned(topLevelStatementsByPosition(file));
    const items = ModuleItems.default();
    const function_ = FunctionContext.default();
    const stack = init();
    return new TreeWriter(
      file,
      atoms,
      jsx,
      items.moved(),
      function_.moved(),
      stack,
      writtenTypeArguments.moved(),
      sourceRanges.moved(),
      /* itemNames */ HashMap.default2(OfU32),
      topLevelStatements.moved(),
      /* places */ null,
      /* outlinedIntoLists */ new Vec<[ListHolder, u32, u32]>(),
      /* newBodyStarts */ new Vec<[u32, u32]>(),
    );
  }

  resolveOptionalLabel(this: Pinned<TreeWriter>, label: LocRef | null): SemaAtom {
    return label !== null ? this.resolveLabel(label) : ATOM_NONE;
  }

  writeMemberOfGlobal(this: Pinned<TreeWriter>, global: SemaAtom, name: Bytes, range: [u32, u32]): ExprId {
    "use inline";
    const object = this.addExpressionAt({ kind: ExprKindTag.Ident, value: global }, range);
    return this.writeMember(object, name, range);
  }

  writeImportPath(this: Pinned<TreeWriter>, importRecordIndex: u32, range: [u32, u32]): ExprId {
    if (importRecordIndex >= this.function_.importPaths.length) throw new ThrownUnsupportedNode("import record");
    const path = this.function_.importPaths.room[importRecordIndex];
    const path2 = this.atoms.intern(path);
    return this.addExpressionAt({ kind: ExprKindTag.String, value: path2 }, range);
  }

  writeCallWithImportPath(this: Pinned<TreeWriter>, callee: ExprId, importRecordIndex: u32, range: [u32, u32]): ExprId {
    const path = this.writeImportPath(importRecordIndex, range);
    const args = fileInList<ExprId>(this.file, [path]);
    const call = fileInAddCall(
      this.file,
      new SemaHirCall(
        callee,
        args,
        /* typeArgs */ 0xffffffff,
        /* closePos */ Math.max(Math.max(range[1] - 1, 0), range[0]),
        Chain.No,
        /* isPure */ false,
      ),
    );
    return this.addExpressionAt({ kind: ExprKindTag.Call, value: call }, range);
  }

  replaceFunction(this: Pinned<TreeWriter>, function_: FnId, compiled: Pinned<CompiledFunction>): void {
    this.function_.become(this.createFunctionContext(function_, compiled));
    const original = this.file.fns.room[function_];
    const firstExpression = this.file.exprs.length;
    const params = this.writeParameters(compiled.parameters, compiled.flags, original.params);
    let body = this.writeStatementList(compiled.body);
    const thisParam = this.writeThisParameter(original.kind, firstExpression, original.start);
    const [from, to]: [usize, usize] = body.range();
    const statements = pinned(new Vec<u32>());
    statements.reserve(Math.max(to - from, 0));
    for (let i = from; i < to; i++) statements.push(stmtIdFrom(this.file.ids.room[i]));
    for (const statement of compiled.outlined) {
      const writeOutlinedFunction = this.writeOutlinedFunction(statement, function_);
      if (writeOutlinedFunction !== null) statements.push(writeOutlinedFunction);
    }
    if (statements.length > body.len) body = fileInList(this.file, statements.all());
    if (this.function_.hasUnknownSymbol) throw new ThrownUnsupportedNode("symbol without a name");
    this.addBodyStart(function_);
    const isAsync = (compiled.flags & (1 << FlagsFunction.IsAsync)) !== 0;
    const isGenerator = (compiled.flags & (1 << FlagsFunction.IsGenerator)) !== 0;
    if (isAsync) {
      this.file.fns.room[function_] = this.file.fns.room[function_].withFlags((this.file.fns.room[function_].flags | FLAGS_ASYNC) >>> 0);
    } else {
      this.file.fns.room[function_] = this.file.fns.room[function_].withFlags((this.file.fns.room[function_].flags & ~FLAGS_ASYNC) >>> 0);
    }
    if (isGenerator) {
      this.file.fns.room[function_] = this.file.fns.room[function_].withFlags(
        (this.file.fns.room[function_].flags | FLAGS_GENERATOR) >>> 0,
      );
    } else {
      this.file.fns.room[function_] = this.file.fns.room[function_].withFlags(
        (this.file.fns.room[function_].flags & ~FLAGS_GENERATOR) >>> 0,
      );
    }
    this.file.fns.room[function_] = this.file.fns.room[function_].withFlags(
      (this.file.fns.room[function_].flags | FLAGS_REPLACED_BODY) >>> 0,
    );
    this.file.fns.room[function_] = this.file.fns.room[function_].withParams(params);
    if (paramIdIsSome(thisParam)) this.file.fns.room[function_] = this.file.fns.room[function_].withThisParam(thisParam);
    this.file.fns.room[function_] = this.file.fns.room[function_].withBody({ kind: FnBodyKind.Block, value: body });
  }

  writeNumberLiteral(this: Pinned<TreeWriter>, value: number, range: [u32, u32]): ExprId {
    const magnitude = fileInNumber(this.file, numberAbs(+value));
    const operand = this.addExpressionAt({ kind: ExprKindTag.Number, value: magnitude }, range);
    if (!isNegative(value)) return operand;
    return this.addExpressionAt({ kind: ExprKindTag.Unary, op: UnOp.Minus, operand }, range);
  }

  isCallOfRawTemplate(this: Pinned<TreeWriter>, expression: Expr): boolean {
    const data = expression.data;
    if (data.kind !== AstExprDataKind.ECall) return false;
    const call = data.value;
    const data2 = storeRefAsPtr<Pinned<ECall>>(call)!.target.data;
    if (data2.kind === AstExprDataKind.EIdentifier || data2.kind === AstExprDataKind.EImportIdentifier) {
      const ref_ = data2.value;
      return this.originOf(ref_).kind === SymbolOriginKind.RawTemplate;
    }
    return false;
  }

  writeTemplate(this: Pinned<TreeWriter>, template: Pinned<Template>, loc: Loc): ExprId {
    const templateTag = template.tag;
    const tag = templateTag !== null ? this.writeChainBase(templateTag.expr, null)[0] : null;
    const tag2 = template.tag;
    const isRaw = tag2 !== null && this.isCallOfRawTemplate(tag2.expr);
    const range = tag !== null && !isRaw ? this.rangeOfShape(loc, NodeShape.Call) : this.rangeOf(loc);
    const head = this.writeTemplateText(template.head, tag !== null);
    const texts = pinned(vecOf<u32>([head]));
    const substitutions = pinned(roomy<u32>(template.getParts().length));
    for (const part of template.getParts()) {
      substitutions.push(this.writeExpression(part.value));
      texts.push(this.writeTemplateText(part.tail, tag !== null));
    }
    if (tag === null && substitutions.length === 0) {
      const literal = this.addExpressionAt({ kind: ExprKindTag.String, value: head }, range);
      fileInAddFlags(this.file, literal, EXPR_FLAGS_TEMPLATE_LITERAL);
      return literal;
    }
    const args = fileInList<ExprId>(this.file, substitutions.all());
    fileInList<SemaAtom>(this.file, texts.all());
    const firstPart = this.file.templateParts.length;
    for (const text of texts.all()) this.file.templateParts.push(new TemplatePart(text, text));
    const kind: ExprKind =
      texts.length === 1 ? { kind: ExprKindTag.String, value: texts.room[0] } : { kind: ExprKindTag.Template, exprs: args };
    const literal = this.addExpressionAt(kind, range);
    if (substitutions.length === 0) fileInAddFlags(this.file, literal, EXPR_FLAGS_TEMPLATE_LITERAL);
    this.file.templatePartStarts.push([literal, firstPart]);
    if (tag === null) return literal;
    const call = fileInAddCall(
      this.file,
      new SemaHirCall(
        /* callee */ tag,
        args,
        /* typeArgs */ this.typeArgumentsOfCall(range),
        /* closePos */ 0xffffffff,
        Chain.No,
        /* isPure */ false,
      ),
    );
    this.file.taggedTemplates.push([call, literal]);
    return this.addExpressionAt({ kind: ExprKindTag.TaggedTemplate, value: call }, range);
  }

  addImports(this: Pinned<TreeWriter>, imports: Lasting<AddedImport[]>): void {
    for (const import_ of imports) {
      const result = refInnerIndex(import_.local);
      const local = this.itemNames.lookUp(result);
      if (local !== undefined) {
        this.items.addImport(import_.path, import_.imported, local);
      }
    }
  }

  intoFile(this: Pinned<TreeWriter>, format: ModuleFormat): Pinned<FileInInArena> {
    this.layOutlinedFunctionsIntoLists();
    this.file.bodyStarts.add(this.newBodyStarts.all());
    this.newBodyStarts.length = 0;
    sortByU32(this.file.bodyStarts.all(), entry => entry[0]);
    this.items.write(this.file, this.atoms, format);
    return finishFile(this.file, this.atoms);
  }

  typeArgumentsOfCall(this: Pinned<TreeWriter>, range: [u32, u32]): u32 {
    const written = this.writtenTypeArguments.get(range);
    return written ?? 0xffffffff;
  }

  nameOf(this: Pinned<TreeWriter>, reference: AstRef): SemaAtom {
    const result = refInnerIndex(reference);
    const finish = this.function_.names.lookUp(result);
    if (finish !== undefined) {
      const name = finish[0];
      if (atomIsSome(name)) return name;
    }
    this.function_.hasUnknownSymbol = true;
    return ATOM_NONE;
  }

  originOf(this: Pinned<TreeWriter>, reference: AstRef): SymbolOrigin {
    const result = refInnerIndex(reference);
    const known = this.function_.names.get(result);
    return known !== null ? known[1] : { kind: SymbolOriginKind.Source };
  }

  rangeOf(this: Pinned<TreeWriter>, loc: Loc): [u32, u32] {
    "use inline";
    return this.rangeOfShape(loc, NodeShape.Other);
  }

  rangeOfShape(this: Pinned<TreeWriter>, loc: Loc, shape: NodeShape): [u32, u32] {
    "use inline";
    const fallback = this.function_.fallbackPosition;
    return this.sourceRangeOf(loc, shape) ?? [fallback, fallback];
  }

  identifier(this: Pinned<TreeWriter>, reference: AstRef, loc: Loc): ExprId {
    const last = this.function_.lastPosition;
    const [start, end]: [u32, u32] = this.sourceRangeOf(loc, NodeShape.Other) ?? [last, last];
    const name = this.nameOf(reference);
    return fileInExpr(this.file, { kind: ExprKindTag.Ident, value: name }, start, end);
  }

  writeTemplateText(this: Pinned<TreeWriter>, contents: TemplateContents, isTagged: boolean): SemaAtom {
    switch (contents.kind) {
      case TemplateContentsKind.Cooked: {
        const text = contents.value;
        if (!isTagged) return this.atoms.intern(cowDeref_U8s(stringText(text)));
        throw new ThrownUnsupportedNode(unsupported(Tag.ETemplate));
      }
      case TemplateContentsKind.Raw: {
        const raw = contents.value;
        if (!containsChar(raw, ch("\\"))) return this.atoms.intern(cowDeref_U8s(normalizeLineTerminators(raw)));
        throw new ThrownUnsupportedNode(unsupported(Tag.ETemplate));
      }
    }
  }

  anyType(this: Pinned<TreeWriter>, position: u32): TypeNodeId {
    const kind: TypeNodeKind = { kind: TypeNodeKindTag.Keyword, value: Keyword.Any };
    return fileInTy(this.file, kind, position, position);
  }

  sourceRangeOf(this: Pinned<TreeWriter>, loc: Loc, shape: NodeShape): [u32, u32] | null {
    if (loc < 0) return null;
    let range: [u32, NodeShape, u32] | null;
    if (shape === NodeShape.Call || shape === NodeShape.New || shape === NodeShape.Member) {
      const ranges = sourceRangesStartingAt(this.sourceRanges, loc, shape);
      const x = this.function_.usedRanges.findOrInsert([loc, shape], 0);
      this.function_.usedRanges.rows.values.room[x] = this.function_.usedRanges.rows.values.room[x] + 1;
      const at = Math.min(this.function_.usedRanges.rows.values.room[x] - 1, Math.max(ranges.length - 1, 0));
      range = at < ranges.length ? ranges[at] : null;
    } else {
      range = sourceRangesFirstStartingAt(this.sourceRanges, loc, shape);
    }
    return [loc, range !== null ? range[2] : loc];
  }

  writeObjectLiteralProperty(this: Pinned<TreeWriter>, property: Pinned<AstGProperty>): Prop {
    const propertyKind = property.kind;
    let methodKinds: [PropKind, FnKind] | null;
    switch (propertyKind) {
      case PropertyKind.Spread:
        return this.writeSpreadProperty(property);
      case PropertyKind.Normal:
        if ((property.flags & (1 << AstProperty.IsMethod)) !== 0) {
          methodKinds = [PropKind.Method, FnKind.Method];
          break;
        }
        methodKinds = null;
        break;
      case PropertyKind.Get:
        methodKinds = [PropKind.Getter, FnKind.Getter];
        break;
      case PropertyKind.Set:
        methodKinds = [PropKind.Setter, FnKind.Setter];
        break;
      default:
        throw new ThrownUnsupportedNode(GFromFrom(property.kind));
    }
    const { key, value } = property;
    if (!(key !== null && value !== null)) throw new ThrownUnsupportedNode(unsupported(Tag.EObject));
    const keyRange = this.rangeOf(key.loc);
    const pos = keyRange[0];
    const [writePropertyKeyKey, nameKind] = this.writePropertyKey(key, property.flags);
    let kind: PropKind;
    let value2: u32;
    if (methodKinds !== null) {
      const [methodKindsKind, functionKind] = methodKinds;
      kind = methodKindsKind;
      value2 = this.writeMethod(value, functionKind, [writePropertyKeyKey, keyRange]);
    } else {
      const writePropertyValue = this.writePropertyValue(value, property.initializer);
      kind = PropKind.Init;
      value2 = writePropertyValue;
    }
    return new Prop(
      kind,
      writePropertyKeyKey,
      nameKind,
      value2,
      pos,
      /* start */ pos,
      this.file.exprs.room[value2].end,
      /* postfixToken */ 0,
    );
  }

  createFunctionContext(this: Pinned<TreeWriter>, function_: FnId, compiled: Pinned<CompiledFunction>): Pinned<FunctionContext> {
    const record = this.file.fns.room[function_];
    const all = compiled.symbols;
    const set = pinned(HashSet.default2<Bytes, typeof OfBytes4>(OfBytes4));
    for (const value of all) {
      if (value.origin.kind !== SymbolOriginKind.Source) continue;
      set.insert(value.name);
    }
    const names = pinned(HashMap.default2<u32, [SemaAtom, SymbolOrigin], typeof OfU32>(OfU32));
    for (const symbol of compiled.symbols) {
      const name = this.resolveSymbolName(symbol, set);
      names.insert(refInnerIndex(symbol.reference), [name, symbol.origin]);
    }
    const pathOf2 = (record: Pinned<ImportRecord>): Bytes => kept(record.path.text);
    const importRecords = compiled.importRecords;
    const vec = pinned(new Vec<Bytes>());
    vec.reserve(importRecords.length);
    for (const importRecord of importRecords) vec.push(pathOf2(importRecord));
    const lastPosition = this.lastPositionOfTopLevelStatementAt(record.start);
    const { start: fallbackPosition, isStrict, isStrictBySyntax } = record;
    return new FunctionContext(
      names.moved(),
      /* importPaths */ vec.moved(),
      /* usedRanges */ HashMap.default2(OfU32AndWriterNodeShape),
      /* hasUnknownSymbol */ false,
      fallbackPosition,
      lastPosition,
      isStrict,
      isStrictBySyntax,
    );
  }

  lastPositionOfTopLevelStatementAt(this: Pinned<TreeWriter>, position: u32): u32 {
    const statements = this.topLevelStatements;
    const at = partitionPoint(statements.room, 0, statements.length, range => range.end <= position);
    const around = at < statements.length ? statements.room[at] : null;
    const around2 = around !== null && around.pos <= position ? around : null;
    return around2 !== null ? (around2.end - 1) >>> 0 : position;
  }

  resolveSymbolName(this: Pinned<TreeWriter>, symbol: ObservedSymbol, outsideNames: Pinned<HashSet<Bytes, typeof OfBytes4>>): SemaAtom {
    const origin = symbol.origin;
    if (origin.kind === SymbolOriginKind.Local) {
      if (outsideNames.has(symbol.name)) return ModuleItems.nameShadowingLocal(this.atoms, symbol.name);
    }
    if (
      origin.kind === SymbolOriginKind.Source ||
      origin.kind === SymbolOriginKind.Local ||
      origin.kind === SymbolOriginKind.NamespaceMember
    )
      return this.atoms.intern(symbol.name);
    const index = refInnerIndex(symbol.reference);
    const finish = this.itemNames.lookUp(index);
    if (finish !== undefined) {
      const name = finish;
      return name;
    }
    const name = this.items.nameOf(this.atoms, this.jsx, symbol);
    this.itemNames.insert(index, name);
    return name;
  }

  writeSpreadProperty(this: Pinned<TreeWriter>, property: Pinned<AstGProperty>): Prop {
    const value = property.value;
    if (value === null) throw new ThrownUnsupportedNode(unsupported(Tag.EObject));
    const writeOperand = this.writeOperand(value, Level.Comma);
    const written = this.file.exprs.room[writeOperand];
    return new Prop(
      PropKind.Spread,
      { kind: PropKeyKind.None },
      NameKind.Identifier,
      /* value */ writeOperand,
      written.pos,
      /* start */ written.pos,
      written.end,
      /* postfixToken */ 0,
    );
  }

  writePropertyKey(this: Pinned<TreeWriter>, key: Expr, propertyFlags: u8): [PropKey, NameKind] {
    const isComputed = (propertyFlags & (1 << AstProperty.IsComputed)) !== 0;
    const wasShorthand = (propertyFlags & (1 << AstProperty.WasShorthand)) !== 0;
    const data = key.data;
    if (data.kind === AstExprDataKind.EString) {
      const text = data.value;
      const nameKind = isComputed || wasShorthand ? NameKind.ComputedString : NameKind.StringLiteral;
      return [
        { kind: PropKeyKind.Name, value: this.atoms.intern(cowDeref_U8s(stringText(storeRefAsPtr<Pinned<EString>>(text)!))) },
        nameKind,
      ];
    }
    const keyData = key.data;
    if (keyData.kind === AstExprDataKind.ENumber) {
      const number = keyData.value;
      if (!isNegative(number)) {
        const nameKind = isComputed ? NameKind.ComputedNumber : NameKind.NumericLiteral;
        const name = this.atoms.intern(numberToString(number).bytes());
        return [{ kind: PropKeyKind.Name, value: name }, nameKind];
      }
    }
    if (!isComputed) throw new ThrownUnsupportedNode(unsupported(astExprDataTag(key.data)));
    const key2 = this.writeOperand(key, Level.Comma);
    return [{ kind: PropKeyKind.Computed, value: key2 }, NameKind.Identifier];
  }

  writeOutlinedFunction(this: Pinned<TreeWriter>, statement: StmtStmt, outlinedFrom: FnId): StmtId | null {
    const data = statement.data;
    if (data.kind !== AstStmtDataKind.SFunction) throw new ThrownUnsupportedNode(unsupportedNodeStatement(astStmtDataTag(statement.data)));
    const outlined = data.value;
    const declaration = this.writeFunctionDeclaration(storeRefAsPtr<Pinned<SFunction>>(outlined)!.func, statement.loc);
    const placeAround = this.findPlaceAround(outlinedFrom);
    if (placeAround === null) {
      this.items.outlined.push(declaration);
    } else {
      if (placeAround !== null && placeAround.kind === PlaceKind.Head) return declaration;
      if (placeAround !== null && placeAround.kind === PlaceKind.TestOfCase) {
        const case_ = placeAround.value;
        const inFront: ListHolder = { kind: ListHolderKind.Case, value: case_ };
        this.outlinedIntoLists.push([inFront, STMT_ID_NONE, declaration]);
      } else if (placeAround !== null && placeAround.kind === PlaceKind.BehindStatement) {
        const holder = placeAround.first;
        const placeAroundStatement = placeAround.second;
        this.outlinedIntoLists.push([holder, placeAroundStatement, declaration]);
      } else {
        unreachable();
      }
    }
    return null;
  }

  findPlaceAround(this: Pinned<TreeWriter>, function_: FnId): Place | null {
    const old = this.places;
    this.places = null as Pinned<Vec<Pinned<PlaceInFile>>> | null;
    const places = old !== null ? old : pinned(newPlaces(this.file));
    const at = placesFindInnermostAround(places, function_, this.file.fns.room[function_].start);
    if (at !== null) {
      const place = places.room[at].place;
      let place2: Place;
      if (place.kind === PlaceKind.ExpressionOfFunction) {
        const { first: arrow, second: body } = place;
        this.addBodyStart(arrow);
        const pos = this.file.exprs.room[body].pos;
        const end = this.file.exprs.room[body].end;
        const returned = fileInAddStmtNode(
          this.file,
          new SemaHirStmt({ kind: StmtKindTag.Return, value: body }, pos, new TextRange(pos, end)),
        );
        const next: SemaHirFnBody = { kind: FnBodyKind.Block, value: fileInList<StmtId>(this.file, [returned]) };
        this.file.fns.room[arrow] = this.file.fns.room[arrow].withBody(next);
        place2 = { kind: PlaceKind.BehindStatement, first: { kind: ListHolderKind.Function, value: arrow }, second: returned };
      } else if (place.kind === PlaceKind.OnlyStatementOfLoop) {
        const { first: holder, second: body } = place;
        const kind: StmtKind = { kind: StmtKindTag.Block, value: fileInList<StmtId>(this.file, [body]) };
        const written = this.file.stmts.room[body];
        const block = fileInAddStmtNode(this.file, new SemaHirStmt(kind, written.start, written.loc));
        const kind2 = this.file.stmts.room[holder].kind;
        if (kind2.kind === StmtKindTag.For || kind2.kind === StmtKindTag.ForIn || kind2.kind === StmtKindTag.ForOf) {
          this.file.stmts.room[holder] = this.file.stmts.room[holder].withKind(
            withBodyOfStmtKind(this.file.stmts.room[holder].kind, block),
          );
        } else {
          unreachable();
        }
        place2 = { kind: PlaceKind.BehindStatement, first: { kind: ListHolderKind.Block, value: block }, second: body };
      } else {
        place2 = place;
      }
      places.room[at].place = place2 as Place;
    }
    const place = at !== null ? places.room[at].place : null;
    this.places = places;
    return place;
  }

  writePropertyValue(this: Pinned<TreeWriter>, value: Expr, initializer: Expr | null): ExprId {
    const target = this.writeOperand(value, Level.Comma);
    if (initializer === null) return target;
    const writeOperand = this.writeOperand(initializer, Level.Comma);
    const range = this.file.exprs.room[target].pos;
    const range2 = this.file.exprs.room[writeOperand].end;
    const op: BinOp | null = null as BinOp | null;
    return this.addExpressionAt({ kind: ExprKindTag.Assign, op: op ?? 255, target, value: writeOperand }, [range, range2]);
  }

  writeMethod(this: Pinned<TreeWriter>, value: Expr, kind: FnKind, given: [PropKey, [u32, u32]]): ExprId {
    const [key, keyRange] = given;
    const data = value.data;
    if (data.kind !== AstExprDataKind.EFunction) throw new ThrownUnsupportedNode(unsupported(astExprDataTag(value.data)));
    const function_ = data.value;
    const id = this.writeFunctionExpression(storeRefAsPtr<Pinned<EFunction>>(function_)!.func, kind, value.loc);
    this.file.fns.room[id] = this.file.fns.room[id].withAnchor(keyRange[1]);
    const name = propKeyName(key);
    if (name !== null) {
      this.file.fns.room[id] = this.file.fns.room[id].withName(name);
      this.file.fns.room[id] = this.file.fns.room[id].withNamePos(keyRange[0]);
    }
    const range = this.rangeOfShape(value.loc, NodeShape.Function);
    return this.addExpressionAt({ kind: ExprKindTag.Fn, value: id }, range);
  }

  layOutlinedFunctionsIntoLists(this: Pinned<TreeWriter>): void {
    const holders = pinned(new Vec<ListHolder>());
    const outlined = pinned(HashMap.default2<[ListHolder, StmtId], Pinned<Vec<StmtId>>, typeof OfListHolderAndU32>(OfListHolderAndU32));
    const seen = pinned(HashSet.default2<ListHolder, typeof OfListHolder>(OfListHolder));
    const all = this.outlinedIntoLists.taken().all();
    for (const [holder, statement, declaration] of all) {
      if (seen.insert(holder)) holders.push(holder);
      const behind = outlined.getOrInsertWith([holder, statement], () => new Vec<u32>());
      behind.push(declaration);
    }
    for (const holder of holders.all()) {
      const x = outlined.find([holder, STMT_ID_NONE]);
      const inFront = x !== null ? pinned(outlined.rows.remove_2(x)) : null;
      const statements = inFront ?? pinned(new Vec<u32>());
      const [from, to]: [usize, usize] = writerListOf(this.file, holder).range();
      for (let i = from; i < to; i++) {
        const statement = stmtIdFrom(this.file.ids.room[i]);
        statements.push(statement);
        const behind = outlined.get([holder, statement]);
        const all: Lasting<Pinned<Vec<u32>>[]> = behind !== null ? [behind] : [];
        for (const part of all) {
          for (const item of part.all()) statements.push(item);
        }
      }
      const list2 = fileInList(this.file, statements.all());
      switch (holder.kind) {
        case ListHolderKind.Block: {
          const block = holder.value;
          this.file.stmts.room[block] = this.file.stmts.room[block].withKind({ kind: StmtKindTag.Block, value: list2 });
          break;
        }
        case ListHolderKind.Case: {
          const case_ = holder.value;
          this.file.cases.room[case_] = this.file.cases.room[case_].withBody(list2);
          break;
        }
        case ListHolderKind.Function: {
          const function_ = holder.value;
          this.file.fns.room[function_] = this.file.fns.room[function_].withBody({ kind: FnBodyKind.Block, value: list2 });
          break;
        }
        case ListHolderKind.Namespace: {
          const namespace = holder.value;
          this.file.modules.room[namespace] = this.file.modules.room[namespace].withBody(list2);
          break;
        }
      }
    }
  }

  writeChainBase(this: Pinned<TreeWriter>, base: Expr, link: OptionalChain | null): [ExprId, Chain] {
    const written = this.writeOperand(base, Level.Postfix);
    const kind = this.file.exprs.room[written].kind;
    const baseChain =
      kind.kind === ExprKindTag.Dot || kind.kind === ExprKindTag.Index
        ? kind.chain
        : kind.kind === ExprKindTag.Call
          ? this.file.calls.room[kind.value].chain
          : Chain.No;
    const isBaseInChain = baseChain === Chain.Start || baseChain === Chain.Continue;
    let chain: Chain;
    if (link !== null && link === OptionalChain.Start) {
      chain = Chain.Start;
    } else if (link !== null && link === OptionalChain.Continuation && isBaseInChain) {
      chain = Chain.Continue;
    } else if ((link !== null && link === OptionalChain.Continuation && !isBaseInChain) || (link === null && !isBaseInChain)) {
      chain = Chain.No;
    } else {
      this.parenthesize(written);
      chain = Chain.No;
    }
    return [written, chain];
  }

  addBodyStart(this: Pinned<TreeWriter>, function_: FnId): void {
    const body = this.file.fns.room[function_].body;
    if (body.kind === FnBodyKind.None || body.kind === FnBodyKind.Block) return;
    const expression = body.value;
    const start = this.file.exprs.room[expression].pos;
    this.newBodyStarts.push([function_, start]);
  }

  writeDot(this: Pinned<TreeWriter>, dot: Pinned<Dot>, loc: Loc): ExprId {
    const [obj, chain]: [ExprId, Chain] = this.writeChainBase(dot.target, dot.optionalChain);
    const [pos, end]: [u32, u32] = this.rangeOfShape(loc, NodeShape.Member);
    const name = this.atoms.intern(dot.name);
    const nameStart = Math.max(Math.max(end - (dot.name.length >>> 0), 0), pos);
    if (!identifierIsIdentifier(dot.name)) {
      const index = this.addExpressionAt({ kind: ExprKindTag.String, value: name }, [nameStart, end]);
      return fileInExpr(this.file, { kind: ExprKindTag.Index, obj, index, chain }, pos, end);
    }
    const kind = fileInDot(this.file, [obj, chain], [name, nameStart], end);
    return fileInExpr(this.file, kind, pos, end);
  }

  writeCallRecord(
    this: Pinned<TreeWriter>,
    given: [ExprId, Chain],
    arguments_: Lasting<Expr[]>,
    given2: [Loc, CallUnwrap],
    given3: [Loc, NodeShape],
  ): [CallId, [u32, u32]] {
    const [callee, chain] = given;
    const [close, unwrap] = given2;
    const [loc, shape] = given3;
    const args = this.writeExpressionList(arguments_);
    const [pos, end]: [u32, u32] = this.rangeOfShape(loc, shape);
    const closePos = locIsEmpty(close) ? Math.max(Math.max(end - 1, 0), pos) : this.rangeOf(close)[0];
    const call = fileInAddCall(
      this.file,
      new SemaHirCall(
        callee,
        args,
        /* typeArgs */ this.typeArgumentsOfCall([pos, end]),
        closePos,
        chain,
        /* isPure */ unwrap !== CallUnwrap.Never,
      ),
    );
    return [call, [pos, end]];
  }

  writeUnary(this: Pinned<TreeWriter>, unary: Pinned<Unary>): ExprKind {
    const operator = operatorOf(unary.op);
    if (operator.kind !== OperatorKind.Unary) throw new ThrownUnsupportedNode(unsupported(Tag.EUnary));
    const op = operator.value;
    const deleteFlag = UNARY_FLAGS_WAS_ORIGINALLY_DELETE_OF_IDENTIFIER_OR_PROPERTY_ACCESS;
    if (op === UnOp.Delete && (unary.flags & deleteFlag) !== deleteFlag) throw new ThrownUnsupportedNode(unsupported(Tag.EUnary));
    const level = tableGetPtrConst(TABLE, unary.op).level;
    let operand: ExprId = this.writeOperand(unary.value, levelSub(level, 1));
    const typeofFlag = UNARY_FLAGS_WAS_ORIGINALLY_TYPEOF_IDENTIFIER;
    const data = unary.value.data;
    if (data.kind === AstExprDataKind.EIdentifier) {
      const name = data.value;
      if (unary.op === Code.UnTypeof && (unary.flags & typeofFlag) !== typeofFlag && this.originOf(name).kind === SymbolOriginKind.Source) {
        const range = this.file.exprs.room[operand].pos;
        const range2 = this.file.exprs.room[operand].end;
        const left = this.writeNumberLiteral(0, [range, range2]);
        operand = this.addExpressionAt({ kind: ExprKindTag.Binary, op: BinOp.Comma, left, right: operand }, [range, range2]);
        this.parenthesize(operand);
      }
    }
    switch (op) {
      case UnOp.PreInc:
      case UnOp.PreDec:
      case UnOp.PostInc:
      case UnOp.PostDec:
        this.recordAssignmentTarget(operand);
        break;
      case UnOp.Delete:
        if (this.file.exprs.room[operand].kind.kind === ExprKindTag.Ident) {
          this.file.rareSyntax = (this.file.rareSyntax | DELETES_A_NAME) >>> 0;
          break;
        }
        break;
      default:
        break;
    }
    return { kind: ExprKindTag.Unary, op, operand };
  }

  writeBinary(this: Pinned<TreeWriter>, binary: Pinned<Binary>): ExprKind {
    const [leftLevel, rightLevel]: [Level, Level] = operandLevels(binary);
    const left = this.writeOperand(binary.left, leftLevel);
    const right = this.writeOperand(binary.right, rightLevel);
    const operator = operatorOf(binary.op);
    switch (operator.kind) {
      case OperatorKind.Binary:
        return { kind: ExprKindTag.Binary, op: operator.value, left, right };
      case OperatorKind.Assignment: {
        const op = operator.value;
        this.recordAssignmentTarget(left);
        return { kind: ExprKindTag.Assign, op: op ?? 255, target: left, value: right };
      }
      case OperatorKind.Unary:
        throw new ThrownUnsupportedNode(unsupported(Tag.EBinary));
    }
  }

  recordAssignmentTarget(this: Pinned<TreeWriter>, target: ExprId): void {
    const kind = this.file.exprs.room[target].kind;
    const isPlainTarget =
      kind.kind === ExprKindTag.Ident ||
      (kind.kind === ExprKindTag.Dot && kind.chain === Chain.No) ||
      (kind.kind === ExprKindTag.Index && kind.chain === Chain.No);
    if (!isPlainTarget) this.file.rareSyntax = (this.file.rareSyntax | ODD_TARGET) >>> 0;
  }

  writeThisParameter(this: Pinned<TreeWriter>, kind: FnKind, firstExpression: usize, position: u32): ParamId {
    if (this.file.isJs || !(kind === FnKind.Decl || kind === FnKind.Expr)) return PARAM_ID_NONE;
    if (
      !anyFrom(firstExpression, this.file.exprs.length, i => {
        return this.file.exprs.room[i].kind.kind === ExprKindTag.This;
      })
    ) {
      return PARAM_ID_NONE;
    }
    const pat = fileInPat(this.file, { kind: PatKindTag.Ident, value: KNOWN_this }, position, position);
    const ty = this.anyType(position);
    return fileInAddParam(
      this.file,
      new Param(pat, ty, /* default_ */ EXPR_ID_NONE, /* flags */ 0, position, /* loc */ new TextRange(position, position)),
    );
  }

  addFunction(
    this: Pinned<TreeWriter>,
    kind: FnKind,
    name: LocRef | null,
    given: [Lasting<Pinned<Arg>[]>, u8],
    body: GFnBody,
    loc: Loc,
  ): FnId {
    const [parameters, set] = given;
    const firstExpression = this.file.exprs.length;
    const params = this.writeParameters(parameters, set, EMPTY_SPAN);
    const block = this.writeStatementList(body.stmts);
    const start = this.rangeOf(loc)[0];
    let name2: u32;
    let namePos: u32;
    if (name !== null) {
      name2 = this.nameOf(name.ref_);
      namePos = this.rangeOf(name.loc)[0];
    } else {
      name2 = ATOM_NONE;
      namePos = start;
    }
    const thisParam = this.writeThisParameter(kind, firstExpression, start);
    const id = fileInAddFn(
      this.file,
      new Func(
        kind,
        functionFlags(set),
        name2,
        namePos,
        /* typeParams */ EMPTY_SPAN,
        params,
        thisParam,
        /* ret */ TYPE_NODE_ID_NONE,
        { kind: FnBodyKind.Block, value: block },
        /* anchor */ start,
        start,
        start,
        this.function_.isStrict,
        this.function_.isStrictBySyntax,
      ),
    );
    const bodyStart = this.rangeOf(body.loc)[0];
    this.file.bodyStarts.push([id, bodyStart]);
    return id;
  }
}

function unsupported(tag: Tag): string {
  return ExprFromFrom(tag);
}

function isNegative(value: number): boolean {
  "use inline";
  return numberIsSignNegative(+value) && rawEquals(value, value);
}

function functionFlags(set: u8): Flags {
  let written: Flags = 0;
  if ((set & (1 << FlagsFunction.IsAsync)) !== 0) written = (written | FLAGS_ASYNC) >>> 0;
  else written = (written & ~FLAGS_ASYNC) >>> 0;
  if ((set & (1 << FlagsFunction.IsGenerator)) !== 0) written = (written | FLAGS_GENERATOR) >>> 0;
  else written = (written & ~FLAGS_GENERATOR) >>> 0;
  return written;
}

function precedence(expression: Expr): Level {
  const data = expression.data;
  switch (data.kind) {
    case AstExprDataKind.EBinary: {
      const binary = data.value;
      return tableGetPtrConst(TABLE, storeRefAsPtr<Pinned<Binary>>(binary)!.op).level;
    }
    case AstExprDataKind.EUnary: {
      const unary = data.value;
      return tableGetPtrConst(TABLE, storeRefAsPtr<Pinned<Unary>>(unary)!.op).level;
    }
    case AstExprDataKind.EIf:
      return Level.Conditional;
    case AstExprDataKind.EArrow:
    case AstExprDataKind.EYield:
      return Level.Assign;
    case AstExprDataKind.EAwait:
    case AstExprDataKind.EUndefined:
      return Level.Prefix;
    case AstExprDataKind.ENumber: {
      const number = data.value;
      if (isNegative(number)) return Level.Prefix;
      break;
    }
    case AstExprDataKind.ECall:
    case AstExprDataKind.EImport:
      return Level.New;
    case AstExprDataKind.ENew:
      return Level.Call;
  }
  return Level.Member;
}

function operandLevels(binary: Pinned<Binary>): [Level, Level] {
  const level = tableGetPtrConst(TABLE, binary.op).level;
  let left: Level = codeIsRightAssociative(binary.op) ? level : levelSub(level, 1);
  let right: Level = codeIsLeftAssociative(binary.op) ? level : levelSub(level, 1);
  if (binary.op === Code.BinNullishCoalescing) {
    if (isLogicalAndOrOr(binary.left)) left = Level.Prefix as Level;
    if (isLogicalAndOrOr(binary.right)) right = Level.Prefix as Level;
  }
  if (binary.op === Code.BinPow && levelEql(precedence(binary.left), Level.Prefix)) left = Level.Call as Level;
  return [left, right];
}

function isLogicalAndOrOr(expression: Expr): boolean {
  "use inline";
  const data = expression.data;
  if (data.kind === AstExprDataKind.EBinary) {
    const binary = data.value;
    const op = storeRefAsPtr<Pinned<Binary>>(binary)!.op;
    if (op === Code.BinLogicalAnd || op === Code.BinLogicalOr) return true;
  }
  return false;
}

function operatorOf(code: Code): Operator {
  switch (code) {
    case Code.UnPos:
      return { kind: OperatorKind.Unary, value: UnOp.Plus };
    case Code.UnNeg:
      return { kind: OperatorKind.Unary, value: UnOp.Minus };
    case Code.UnCpl:
      return { kind: OperatorKind.Unary, value: UnOp.BitNot };
    case Code.UnNot:
      return { kind: OperatorKind.Unary, value: UnOp.Not };
    case Code.UnVoid:
      return { kind: OperatorKind.Unary, value: UnOp.Void };
    case Code.UnTypeof:
      return { kind: OperatorKind.Unary, value: UnOp.Typeof };
    case Code.UnDelete:
      return { kind: OperatorKind.Unary, value: UnOp.Delete };
    case Code.UnPreDec:
      return { kind: OperatorKind.Unary, value: UnOp.PreDec };
    case Code.UnPreInc:
      return { kind: OperatorKind.Unary, value: UnOp.PreInc };
    case Code.UnPostDec:
      return { kind: OperatorKind.Unary, value: UnOp.PostDec };
    case Code.UnPostInc:
      return { kind: OperatorKind.Unary, value: UnOp.PostInc };
    case Code.BinAdd:
      return { kind: OperatorKind.Binary, value: BinOp.Add };
    case Code.BinSub:
      return { kind: OperatorKind.Binary, value: BinOp.Sub };
    case Code.BinMul:
      return { kind: OperatorKind.Binary, value: BinOp.Mul };
    case Code.BinDiv:
      return { kind: OperatorKind.Binary, value: BinOp.Div };
    case Code.BinRem:
      return { kind: OperatorKind.Binary, value: BinOp.Rem };
    case Code.BinPow:
      return { kind: OperatorKind.Binary, value: BinOp.Pow };
    case Code.BinLt:
      return { kind: OperatorKind.Binary, value: BinOp.Lt };
    case Code.BinLe:
      return { kind: OperatorKind.Binary, value: BinOp.Le };
    case Code.BinGt:
      return { kind: OperatorKind.Binary, value: BinOp.Gt };
    case Code.BinGe:
      return { kind: OperatorKind.Binary, value: BinOp.Ge };
    case Code.BinIn:
      return { kind: OperatorKind.Binary, value: BinOp.In };
    case Code.BinInstanceof:
      return { kind: OperatorKind.Binary, value: BinOp.Instanceof };
    case Code.BinShl:
      return { kind: OperatorKind.Binary, value: BinOp.Shl };
    case Code.BinShr:
      return { kind: OperatorKind.Binary, value: BinOp.Shr };
    case Code.BinUShr:
      return { kind: OperatorKind.Binary, value: BinOp.UShr };
    case Code.BinLooseEq:
      return { kind: OperatorKind.Binary, value: BinOp.EqEq };
    case Code.BinLooseNe:
      return { kind: OperatorKind.Binary, value: BinOp.NotEq };
    case Code.BinStrictEq:
      return { kind: OperatorKind.Binary, value: BinOp.EqEqEq };
    case Code.BinStrictNe:
      return { kind: OperatorKind.Binary, value: BinOp.NotEqEq };
    case Code.BinNullishCoalescing:
      return { kind: OperatorKind.Binary, value: BinOp.Nullish };
    case Code.BinLogicalOr:
      return { kind: OperatorKind.Binary, value: BinOp.Or };
    case Code.BinLogicalAnd:
      return { kind: OperatorKind.Binary, value: BinOp.And };
    case Code.BinBitwiseOr:
      return { kind: OperatorKind.Binary, value: BinOp.BitOr };
    case Code.BinBitwiseAnd:
      return { kind: OperatorKind.Binary, value: BinOp.BitAnd };
    case Code.BinBitwiseXor:
      return { kind: OperatorKind.Binary, value: BinOp.BitXor };
    case Code.BinComma:
      return { kind: OperatorKind.Binary, value: BinOp.Comma };
    case Code.BinAssign:
      return { kind: OperatorKind.Assignment, value: null };
    case Code.BinAddAssign:
      return { kind: OperatorKind.Assignment, value: BinOp.Add };
    case Code.BinSubAssign:
      return { kind: OperatorKind.Assignment, value: BinOp.Sub };
    case Code.BinMulAssign:
      return { kind: OperatorKind.Assignment, value: BinOp.Mul };
    case Code.BinDivAssign:
      return { kind: OperatorKind.Assignment, value: BinOp.Div };
    case Code.BinRemAssign:
      return { kind: OperatorKind.Assignment, value: BinOp.Rem };
    case Code.BinPowAssign:
      return { kind: OperatorKind.Assignment, value: BinOp.Pow };
    case Code.BinShlAssign:
      return { kind: OperatorKind.Assignment, value: BinOp.Shl };
    case Code.BinShrAssign:
      return { kind: OperatorKind.Assignment, value: BinOp.Shr };
    case Code.BinUShrAssign:
      return { kind: OperatorKind.Assignment, value: BinOp.UShr };
    case Code.BinBitwiseOrAssign:
      return { kind: OperatorKind.Assignment, value: BinOp.BitOr };
    case Code.BinBitwiseAndAssign:
      return { kind: OperatorKind.Assignment, value: BinOp.BitAnd };
    case Code.BinBitwiseXorAssign:
      return { kind: OperatorKind.Assignment, value: BinOp.BitXor };
    case Code.BinNullishCoalescingAssign:
      return { kind: OperatorKind.Assignment, value: BinOp.Nullish };
    case Code.BinLogicalOrAssign:
      return { kind: OperatorKind.Assignment, value: BinOp.Or };
    default:
      return { kind: OperatorKind.Assignment, value: BinOp.And };
  }
}

function stringText(text: Pinned<EString>): Cow<Bytes, Pinned<Buf>> {
  if (text.isUtf16) return { kind: CowKind.Owned, value: wtf16ToWtf8(slice16(text)) };
  const x = text.next;
  const bytes: Cow<Bytes, Pinned<Buf>> = x === null
    ? { kind: CowKind.Borrowed, value: text.slice8() }
    : { kind: CowKind.Owned, value: joinRope(text) };
  if (isValidUtf8(cowDeref_U8s(bytes))) return bytes;
  return { kind: CowKind.Owned, value: wtf16ToWtf8(wtf8ToUtf16(cowDeref_U8s(bytes)).all()) };
}

function joinRope(text: Pinned<EString>): Buf {
  const joined = pinned(new Buf(len(text)));
  let part: Pinned<EString> | null = text;
  for (;;) {
    if (part === null) break;
    joined.add(part.slice8());
    const x: Pinned<EString> | null = part.next;
    part = x !== null ? storeRefAsPtr<Pinned<EString>>(x)! : null;
  }
  return joined.moved();
}

function normalizeLineTerminators(raw: Bytes): Cow<Bytes, Pinned<Buf>> {
  if (!containsChar(raw, 13)) return { kind: CowKind.Borrowed, value: raw };
  const text = pinned(new Buf(raw.length));
  let rest = raw;
  for (;;) {
    const at = indexOfCharUsize(rest, 13);
    if (at === null) break;
    text.add(rest.subarray(0, at));
    text.push(10);
    rest = rest.subarray(at + 1);
    rest = stripPrefix(rest, "\n") ?? rest;
  }
  text.add(rest);
  return { kind: CowKind.Owned, value: text };
}
