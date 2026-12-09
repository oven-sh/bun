"use on demand";
"use among threads";
import { orderOf, unreachable } from "../../../../rust/core.ts";
import { Vec, partitionPoint, pinned, sortPart, vecOf } from "../../../../rust/vec.ts";
import { subarray } from "dough";
import type { BuiltinNames } from "../names.ts";
import { SourceDialect, passesEveryAssertion } from "../resolve.ts";
import { constantText } from "./evaluated-text.ts";
import { MentionUseKind, classifyUse, lookupPassesHolderLinkedAnew } from "./mention-use.ts";
import {
  findQuietCall,
  foldsToPrimitive,
  handsOnNoObject as mentionsHandsOnNoObject,
  isFunctionThatQuietCallWants,
  isTakenAsValue,
  mayBeGlobalObject,
  mention,
  mentionedId,
  resolverExpose,
} from "./mentions.ts";
import { ExprStateKind, state, symbolThatKeyIs, valueOf } from "./resolver.ts";
import type { Resolver } from "./written-members.ts";
import {
  ROADS_TO_NAMESPACES_CLIMBS_PROTOTYPES,
  ROADS_TO_NAMESPACES_HANDS_ON_BUILTIN,
  SYNTAX_WITH_HELPERS_ASYNC_DISPOSAL,
  SYNTAX_WITH_HELPERS_DECORATOR,
  SYNTAX_WITH_HELPERS_DISPOSAL,
  SYNTAX_WITH_HELPERS_GENERATOR,
  SYNTAX_WITH_HELPERS_IMPORT_CALL,
  SYNTAX_WITH_HELPERS_ITERATION,
  SYNTAX_WITH_HELPERS_PROMISE,
  type SyntaxWithHelpers,
  isNameOfLanguageMemberWithCode,
  isNameOfNamespaceMemberWithCode,
  isNameOfPrototypeProperty,
  isNameUnderWhichEvaluatorHangs,
} from "../runtime-uses.ts";
import { Mutability, type Platforms } from "../table/entries.ts";
import { IntrinsicKind } from "../table/syntax.ts";
import { contains } from "../../../bun-core/string/immutable.ts";
import { BuiltinId, type BuiltinName } from "../../../codegen/aot-builtin-ids.ts";
import { MEMBERS_CREATED_IN_SOME_RUNS, canonicalId, lookupEntry, nameOfSymbol, textOfName } from "../../../codegen/aot-builtin-table.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import "../../../model/rustc-hash.ts";
import { type SemaAtom, __proto__, constructor } from "../../../sema/atom.ts";
import { type Decl, DeclKind, ParentKind, PatParentKind, type SymbolId } from "../../../sema/bind/index.ts";
import { BindingInitializerKind, BindingKind, BindingStability, BindingTag, StoreKindTag } from "../../../sema/bind/runtime.ts";
import {
  ConstantKind,
  DecisionKind,
  type Decisions,
  type FoldedValue,
  FoldedValueKind,
  getValueOfConstant,
  getValueOfFoldedValue,
} from "../../../sema/fold.ts";
import {
  BinOp,
  Chain,
  type DecoratorOwner,
  type EnumMember,
  type ExprId,
  type ExprKind,
  ExprKindTag,
  FLAGS_ASYNC,
  FLAGS_GENERATOR,
  FnKind,
  MemberKind,
  type PatId,
  PatKindTag,
  type PropKey,
  PropKeyKind,
  type StmtId,
  StmtKindTag,
  UnOp,
  type VarDeclId,
  VarKind,
  equalsPropKey,
  exprIdFrom,
  exprIdSome,
  memberIdFrom,
  patPropIdFrom,
  propIdFrom,
} from "../../../sema/hir.ts";
import { type DataValue, DataValueKind } from "../../../sema/hir-from-data.ts";
import {
  MemberKeyKind,
  type TemplatePart,
  fileInIsWrittenInBrackets,
  fileInMemberKey,
  fileInSkipTypeAssertions,
  fileInTemplateParts,
  fileInWrittenKind,
  getValueOfMemberKey,
} from "../../../sema/hir/expr-flags.ts";
import { fileInRuntimeMemberKind } from "../../../sema/hir/runtime-syntax.ts";
import { readsWhatWrapperHandsIn } from "../../../sema/import-sites/wrapper-variables.ts";
import type { FileInInArena } from "../../../sema/node.ts";

export const MOST_VARIABLES_FOLLOWED: u32 = 4;

const enum Head {
  OfNoWalk,
  OfWalkOverNames,
  OfWalkOverValues,
}

export class SyntaxOutsideExpressions implements Value {
  constructor(
    readonly marks: Pinned<Vec<[u32, SyntaxWithHelpers]>>,
    readonly dynamicScopes: Pinned<Vec<u32>>,
    readonly objectPatterns: Pinned<Vec<[u32, PatId]>>,
    readonly writtenTargets: Pinned<Vec<[u32, ExprId]>>,
    readonly namesThatSpellConstructor: Pinned<Vec<u32>>,
  ) {}

  static default(): SyntaxOutsideExpressions {
    "use inline";
    return new SyntaxOutsideExpressions(
      /* marks */ new Vec<[u32, u8]>(),
      /* dynamicScopes */ new Vec<u32>(),
      /* objectPatterns */ new Vec<[u32, u32]>(),
      /* writtenTargets */ new Vec<[u32, u32]>(),
      /* namesThatSpellConstructor */ new Vec<u32>(),
    );
  }

  static of(hir: Pinned<FileInInArena>): SyntaxOutsideExpressions {
    const syntax = SyntaxOutsideExpressions.default();
    const list = hir.decorators;
    const all: Lasting<[DecoratorOwner, u32][]> = list !== null ? list.all() : [];
    for (const item of all) syntax.marks.push([hir.exprs[item[1]].pos, SYNTAX_WITH_HELPERS_DECORATOR]);
    for (const declaration of hir.varDecls) {
      const kind = declaration.kind;
      let asked: SyntaxWithHelpers;
      if (kind === VarKind.Using) {
        asked = SYNTAX_WITH_HELPERS_DISPOSAL;
      } else if (kind === VarKind.AwaitUsing) {
        asked = SYNTAX_WITH_HELPERS_DISPOSAL | SYNTAX_WITH_HELPERS_ASYNC_DISPOSAL | SYNTAX_WITH_HELPERS_PROMISE;
      } else {
        continue;
      }
      syntax.marks.push([hir.pats[declaration.pat].pos, asked]);
    }
    const spellsConstructor: PropKey = { kind: PropKeyKind.Name, value: constructor };
    for (const prop of hir.props) {
      if (!equalsPropKey(prop.key, spellsConstructor)) continue;
      syntax.namesThatSpellConstructor.push(prop.start);
    }
    const enumMembers = hir.enumMembers;
    const enumMembers2: Lasting<EnumMember[]> = enumMembers !== null ? enumMembers.all() : [];
    for (const item of enumMembers2) {
      if (item.name !== constructor) continue;
      syntax.namesThatSpellConstructor.push(item.pos);
    }
    for (const classe of hir.classes) {
      if (classe.name === constructor) syntax.namesThatSpellConstructor.push(classe.start);
      const from = classe.members.start;
      const end = (classe.members.start + classe.members.len) >>> 0;
      for (let i = from; i < end; i++) {
        const member = memberIdFrom(i);
        if (!(fileInRuntimeMemberKind(hir, member) !== MemberKind.Constructor && equalsPropKey(hir.members[member].key, spellsConstructor)))
          continue;
        syntax.namesThatSpellConstructor.push(hir.members[member].start);
      }
    }
    for (const function_ of hir.fns) {
      if (function_.name === constructor && (function_.kind === FnKind.Decl || function_.kind === FnKind.Expr))
        syntax.namesThatSpellConstructor.push(function_.start);
      let asked: SyntaxWithHelpers = 0;
      if ((function_.flags & FLAGS_ASYNC) !== 0) asked |= SYNTAX_WITH_HELPERS_PROMISE;
      if ((function_.flags & FLAGS_GENERATOR) !== 0) asked |= SYNTAX_WITH_HELPERS_GENERATOR;
      if (asked !== 0) syntax.marks.push([function_.start, asked]);
    }
    for (const statement of hir.stmts) {
      const kind = statement.kind;
      let left: StmtId;
      switch (kind.kind) {
        case StmtKindTag.ForOf: {
          const left2 = kind.left;
          const awaits = kind.isAwait ? SYNTAX_WITH_HELPERS_PROMISE : 0;
          const asked = SYNTAX_WITH_HELPERS_ITERATION | awaits;
          syntax.marks.push([statement.start, asked]);
          left = left2;
          break;
        }
        case StmtKindTag.ForIn:
          left = kind.left;
          break;
        case StmtKindTag.With:
          syntax.dynamicScopes.push(statement.start);
          continue;
        default:
          continue;
      }
      const kind2 = hir.stmts[left].kind;
      if (kind2.kind === StmtKindTag.Expr) {
        const target = kind2.value;
        syntax.writtenTargets.push([statement.start, target]);
      }
    }
    const pats = hir.pats;
    const count = pats.length;
    for (let i = 0; i < count; i++) {
      const pattern = pats[i];
      const kind = pattern.kind;
      switch (kind.kind) {
        case PatKindTag.Array:
          syntax.marks.push([pattern.pos, SYNTAX_WITH_HELPERS_ITERATION]);
          continue;
        case PatKindTag.Object:
          syntax.objectPatterns.push([pattern.pos, i]);
          continue;
        case PatKindTag.Ident: {
          const name = kind.value;
          if (name === constructor) {
            syntax.namesThatSpellConstructor.push(pattern.pos);
            continue;
          }
          break;
        }
      }
    }
    sortPart(syntax.marks.room, 0, syntax.marks.length, (x, y) => {
      return orderOf(x[0], y[0]);
    });
    sortPart(syntax.dynamicScopes.room, 0, syntax.dynamicScopes.length, (x, y) => orderOf(x, y));
    sortPart(syntax.namesThatSpellConstructor.room, 0, syntax.namesThatSpellConstructor.length, (x, y) => orderOf(x, y));
    sortPart(syntax.objectPatterns.room, 0, syntax.objectPatterns.length, (x, y) => {
      return orderOf(x[0], y[0]);
    });
    sortPart(syntax.writtenTargets.room, 0, syntax.writtenTargets.length, (x, y) => {
      return orderOf(x[0], y[0]);
    });
    return syntax;
  }
}

function within<T>(list: Lasting<[u32, T][]>, range: [u32, u32]): Lasting<[u32, T][]> {
  const start = partitionPoint(list, 0, list.length, entry => entry[0] < range[0]);
  const end = partitionPoint(list, 0, list.length, entry => entry[0] < range[1]);
  return subarray(list, start, Math.max(end, start));
}

export function canLayKeyThatNativeCodeAsksOfProcess(
  hir: Pinned<FileInInArena>,
  decisions: Pinned<Decisions>,
  names: Pinned<BuiltinNames>,
  platform: Platforms,
): boolean {
  const text = cowDeref_U8s(hir.text);
  const asked = pinned(new Vec<u32>());
  for (const item of MEMBERS_CREATED_IN_SOME_RUNS) {
    const f = (given: BuiltinId): BuiltinName | null => {
      const entry = lookupEntry(given);
      const holder = entry.holder;
      if (holder === null) return null;
      return lookupPassesHolderLinkedAnew(holder, entry.name, SourceDialect.Program, platform) ? entry.name : null;
    };
    const builtinName = f(item);
    if (builtinName === null) continue;
    asked.push(builtinName);
  }
  const all = asked.all();
  const cooked = pinned(new Vec<u32>());
  for (const item of all) {
    const atomOf = names.atomOf(item);
    if (atomOf === null) continue;
    cooked.push(atomOf);
  }
  const isKey = (key: PropKey): boolean => {
    if (key.kind === PropKeyKind.Name) {
      const name = key.value;
      if (cooked.all().includes(name)) return true;
    }
    return false;
  };
  const isSpelled = (): boolean => {
    return asked.all().some(x => contains(text, textOfName(x)));
  };
  const isPutTogether = (): boolean => {
    const decided = decisions.decided;
    const constants = decisions.constants;
    let found: boolean = false;
    outer: {
      for (const [, x] of decided) {
        const atom = x.kind === DecisionKind.Constant && x.value.kind === ConstantKind.String ? x.value.value : null;
        if (atom === null) continue;
        if (cooked.all().includes(atom)) {
          found = true;
          break outer;
        }
      }
      for (const constant of constants) {
        const constant2 = constant.constant;
        const atom = constant2.kind === ConstantKind.String ? constant2.value : null;
        if (atom === null) continue;
        if (cooked.all().includes(atom)) {
          found = true;
          break outer;
        }
      }
    }
    return found;
  };
  const isCooked = (): boolean => {
    const isPart = (part: TemplatePart): boolean => {
      const partCooked = part.cooked;
      return partCooked !== null && cooked.all().includes(partCooked);
    };
    if (hir.props.some(x => isKey(x.key)) || hir.members.some(x => isKey(x.key)) || hir.templateParts.some(x => isPart(x))) return true;
    const found = hir.exprs.some(item => {
      const kind = item.kind;
      if (kind.kind === ExprKindTag.String || kind.kind === ExprKindTag.JsxText) {
        const text = kind.value;
        return cooked.all().includes(text);
      }
      if (kind.kind === ExprKindTag.Ident || kind.kind === ExprKindTag.Dot) {
        const name = kind.kind === ExprKindTag.Ident ? kind.value : kind.kind === ExprKindTag.Dot ? kind.name : unreachable();
        return cooked.all().includes(name);
      }
      return false;
    });
    return found;
  };
  return isSpelled() || isPutTogether() || isCooked();
}

function makesNumber(op: BinOp): boolean {
  switch (op) {
    case BinOp.Sub:
    case BinOp.Mul:
    case BinOp.Div:
    case BinOp.Rem:
    case BinOp.Pow:
    case BinOp.Shl:
    case BinOp.Shr:
    case BinOp.UShr:
    case BinOp.BitAnd:
    case BinOp.BitOr:
    case BinOp.BitXor:
      return true;
    default:
      return false;
  }
}

function collectSyntaxInsideExpressions(self: Resolver): void {
  const from = self.evaluated[0];
  const end = self.evaluated[1];
  for (let expr = from; expr < end; expr++) {
    noteTextsThatMayComeToBeKeys(self, expr);
    self.output.mayHandValuesToNatives = self.output.mayHandValuesToNatives || !handsNativesNothingToAsk(self, expr);
    const exprState = state(self, expr);
    if (exprState.kind !== ExprStateKind.NotEvaluated) {
      if (
        exprState.kind === ExprStateKind.Intrinsic &&
        (exprState.value.kind === IntrinsicKind.IteratorGenericNext ||
          exprState.value.kind === IntrinsicKind.IteratorGenericClose ||
          exprState.value.kind === IntrinsicKind.IfAbruptCloseIterator)
      ) {
        self.output.syntax = self.output.syntax | SYNTAX_WITH_HELPERS_ITERATION;
      } else if (self.input.hir.exprs[expr].kind.kind === ExprKindTag.This) {
        const more = mayBeGlobalObject(self, expr);
        self.output.globalObjectMayBeLookedThrough ||= more;
      } else {
        noteSyntaxOfExpression(self, self.input.hir.exprs[expr].kind);
      }
    }
  }
}

function handsNativesNothingToAsk(self: Resolver, expr: ExprId): boolean {
  const isBoundToBuiltin = (expr: ExprId): boolean => {
    const exprState = state(self, expr);
    if (exprState.kind === ExprStateKind.Builtin || exprState.kind === ExprStateKind.Held) return true;
    return false;
  };
  const kind = self.input.hir.exprs[expr].kind;
  if (state(self, expr).kind === ExprStateKind.NotEvaluated) return true;
  if (foldsToPrimitive(self, expr)) return true;
  switch (kind.kind) {
    case ExprKindTag.Fn:
      return isFunctionThatQuietCallWants(self, expr);
    case ExprKindTag.Ident:
    case ExprKindTag.Dot: {
      if (!isBoundToBuiltin(expr)) return false;
      const use = classifyUse(self, expr);
      return use.kind === MentionUseKind.Holder || use.kind === MentionUseKind.Called || use.kind === MentionUseKind.Inspected;
    }
    case ExprKindTag.Call: {
      const call = kind.value;
      const handsOnNoObject = (): boolean => {
        const quiet = findQuietCall(self, expr);
        return quiet !== null && mentionsHandsOnNoObject(self, expr, quiet);
      };
      return (
        isBoundToBuiltin(self.input.hir.calls[call].callee) &&
        (classifyUse(self, expr).kind === MentionUseKind.Inspected || handsOnNoObject())
      );
    }
  }
  return false;
}

function noteTextsThatMayComeToBeKeys(self: Resolver, expr: ExprId): void {
  const input = self.input;
  if (input.dialect !== SourceDialect.Program) return;
  const kind = input.hir.exprs[expr].kind;
  switch (kind.kind) {
    case ExprKindTag.JsxText: {
      const text = kind.value;
      noteTextThatMayComeToBeKey(self, text, expr);
      break;
    }
    case ExprKindTag.Ident: {
      const name = kind.value;
      if (name === constructor) {
        noteTextThatMayComeToBeKey(self, name, expr);
        break;
      }
      break;
    }
    case ExprKindTag.Template:
      for (const part of fileInTemplateParts(input.hir, expr)) {
        const cooked = part.cooked;
        if (cooked !== null) noteTextThatMayComeToBeKey(self, cooked, expr);
      }
      break;
  }
  const constant = input.decisions.constant(input.hir, expr);
  if (
    (constant.kind === FoldedValueKind.Constant && constant.value.kind === ConstantKind.String) ||
    (constant.kind === FoldedValueKind.ConstantOutsideDeadZone && constant.value.kind === ConstantKind.String)
  ) {
    const text = getValueOfConstant(getValueOfFoldedValue(constant));
    noteTextThatMayComeToBeKey(self, text, expr);
  }
  const decision = input.decisions.decision(expr);
  switch (decision.kind) {
    case DecisionKind.Constant:
      if (decision.value.kind === ConstantKind.String) {
        const text = decision.value.value;
        noteTextThatMayComeToBeKey(self, text, expr);
        return;
      }
      break;
    case DecisionKind.Data: {
      const data = decision.value;
      noteTextsOfDataThatMayComeToBeKeys(self, data, expr);
      return;
    }
    case DecisionKind.DeferredData:
      noteTextThatMayComeToBeKey(self, constructor, expr);
      return;
  }
}

function noteTextsOfDataThatMayComeToBeKeys(self: Resolver, data: DataValue, at: ExprId): void {
  const waiting = pinned(vecOf([data]));
  while (waiting.length > 0) {
    const value = waiting.pop();
    switch (value.kind) {
      case DataValueKind.String: {
        const text = value.value;
        noteTextThatMayComeToBeKey(self, text, at);
        break;
      }
      case DataValueKind.Array:
        waiting.add(value.value);
        break;
      case DataValueKind.Object: {
        const entries = value.value;
        for (const [key, value] of entries) {
          if (key === constructor) noteTextThatMayComeToBeKey(self, key, at);
          waiting.push(value);
        }
        break;
      }
    }
  }
}

function isWrittenAsKey(self: Resolver, text: ExprId): boolean {
  const { hir, bound } = self.input;
  const read = (text + 1) >>> 0;
  if (read < hir.exprs.length && fileInIsWrittenInBrackets(hir, read)) return true;
  const parentOfExpr = bound.parentOfExpr(self.outermostAssertionOf(text));
  if (parentOfExpr.kind !== ParentKind.Expr) return false;
  const user = parentOfExpr.value;
  const text2 = fileInSkipTypeAssertions(hir, text);
  const kind = fileInWrittenKind(hir, user);
  if (kind.kind === ExprKindTag.Binary && kind.op === BinOp.In) return fileInSkipTypeAssertions(hir, kind.left) === text2;
  if (kind.kind === ExprKindTag.Index) return fileInSkipTypeAssertions(hir, kind.index) === text2;
  return false;
}

function noteTextThatMayComeToBeKey(self: Resolver, text: SemaAtom, at: ExprId): void {
  "use inline";
  if (self.input.names.isNameOfMethodThatHandsOutGlobalObject(text) && !isWrittenAsKey(self, at))
    noteMethodTakenOffValueNobodyKnows(self, text);
  noteTextUnderWhichEvaluatorHangs(self, text);
}

function noteTextUnderWhichEvaluatorHangs(self: Resolver, text: SemaAtom): void {
  self.output.readsNameLeadingToHookOfInstanceof ||= self.input.names.leadsToHookOfInstanceof(text);
  const name = self.input.names.findNameOfLanguageMember(text);
  if (name !== null && isNameUnderWhichEvaluatorHangs(name)) self.output.membersRead.push(name);
}

function noteSyntaxOfExpression(self: Resolver, kind: ExprKind): void {
  switch (kind.kind) {
    case ExprKindTag.Spread:
      break;
    case ExprKindTag.Yield:
      if (kind.star) break;
      return;
    case ExprKindTag.Await:
      self.output.syntax = self.output.syntax | SYNTAX_WITH_HELPERS_PROMISE;
      return;
    case ExprKindTag.ImportCall:
      self.output.syntax = self.output.syntax | (SYNTAX_WITH_HELPERS_PROMISE | SYNTAX_WITH_HELPERS_IMPORT_CALL);
      return;
    case ExprKindTag.Assign:
      if (kind.op === 255) {
        const target = kind.target;
        const kind2 = self.input.hir.exprs[target].kind;
        if (kind2.kind === ExprKindTag.Array || kind2.kind === ExprKindTag.Object) {
          self.writtenPatterns.push(target);
          return;
        }
      }
      return;
    default:
      return;
  }
  self.output.syntax = self.output.syntax | SYNTAX_WITH_HELPERS_ITERATION;
}

function noteNameRead(self: Resolver, name: BuiltinName): void {
  "use inline";
  if (isNameOfLanguageMemberWithCode(name)) self.output.membersRead.push(name);
}

function noteMethodTakenOffValueNobodyKnows(self: Resolver, name: SemaAtom): void {
  const names = self.input.names;
  if (self.input.dialect === SourceDialect.Program && names.isNameOfMethodThatHandsOutGlobalObject(name)) {
    self.output.methodThatHandsOutGlobalObjectMayComeOut = true;
    mention(self, BuiltinId.GlobalThis);
    resolverExpose(self, BuiltinId.GlobalThis);
  }
}

export function spellsNameThatEveryFileIsAskedFor(self: Resolver): boolean {
  const { hir, names } = self.input;
  const isSuch = (name: SemaAtom): boolean => names.isNameOfMethodThatHandsOutGlobalObject(name) || names.leadsToHookOfInstanceof(name);
  const isKey = (key: PropKey): boolean => {
    switch (key.kind) {
      case PropKeyKind.Name: {
        const name = key.value;
        return isSuch(name);
      }
      case PropKeyKind.Computed: {
        const key2 = key.value;
        const text = constantText(self, key2);
        return text !== null && isSuch(text);
      }
      case PropKeyKind.None:
      case PropKeyKind.Private:
        return false;
    }
    unreachable();
  };
  const isReadUnderSuchKey = (given: ExprId): boolean => {
    const key = fileInMemberKey(hir, given);
    if (key !== null && key[1].kind === MemberKeyKind.Computed) {
      const key2 = getValueOfMemberKey(key[1]);
      const text = constantText(self, key2);
      return text !== null && isSuch(text);
    }
    return false;
  };
  const decisions = self.input.decisions;
  const all = decisions.decided;
  if (self.input.dialect !== SourceDialect.Program) return false;
  const constants = decisions.constants;
  let found: boolean = false;
  outer: {
    for (const [, x] of all) {
      const atom = x.kind === DecisionKind.Constant && x.value.kind === ConstantKind.String ? x.value.value : null;
      if (atom === null) continue;
      if (isSuch(atom)) {
        found = true;
        break outer;
      }
    }
    for (const constant of constants) {
      const constant2 = constant.constant;
      const atom = constant2.kind === ConstantKind.String ? constant2.value : null;
      if (atom === null) continue;
      if (isSuch(atom)) {
        found = true;
        break outer;
      }
    }
  }
  let holds: boolean =
    found ||
    self.computed.all().some(x => isReadUnderSuchKey(x)) ||
    hir.props.some(x => isKey(x.key)) ||
    hir.patProps.some(x => isKey(x.key));
  if (!holds) {
    holds = hir.templateParts.some(x => {
      const cooked = x.cooked;
      return cooked !== null && isSuch(cooked);
    });
  }
  if (holds) return true;
  const exprs = hir.exprs;
  let holds2: boolean = false;
  for (const expr of exprs) {
    const kind = expr.kind;
    if (kind.kind === ExprKindTag.Dot || kind.kind === ExprKindTag.String || kind.kind === ExprKindTag.JsxText) {
      const name =
        kind.kind === ExprKindTag.Dot
          ? kind.name
          : kind.kind === ExprKindTag.String
            ? kind.value
            : kind.kind === ExprKindTag.JsxText
              ? kind.value
              : unreachable();
      if (isSuch(name)) {
        holds2 = true;
        break;
      }
    }
  }
  return holds2;
}

export function mayReadFunctionConstructor(self: Resolver): boolean {
  const hir = self.input.hir;
  const isTaken = (given: ExprId): boolean => {
    const exprId = fileInMemberKey(hir, given);
    const key = exprId !== null ? exprId[1] : null;
    if (!(key !== null && key.kind === MemberKeyKind.Name && key.value === constructor)) return false;
    const use = classifyUse(self, given);
    return !(use.kind === MentionUseKind.Holder || use.kind === MentionUseKind.Inspected);
  };
  let left = hir.patProps;
  if (self.output.mayCallEvaluator || self.constructorReads.all().some(x => isTaken(x))) return true;
  let found: boolean = false;
  for (;;) {
    const left2 = left;
    if (left2.length === 0) break;
    left = subarray(left2, 1);
    if (equalsPropKey(left2[0].key, { kind: PropKeyKind.Name, value: constructor })) {
      found = true;
      break;
    }
  }
  return found;
}

function noteTextTakenByPattern(self: Resolver, name: SemaAtom): void {
  "use inline";
  self.output.mayCallEvaluator ||= name === constructor;
  noteMethodTakenOffValueNobodyKnows(self, name);
  noteTextRead(self, name);
}

export function noteNamesOfPath(self: Resolver, path: Lasting<SemaAtom[]>): void {
  "use inline";
  if (!self.input.isTextAsked) return;
  for (let i = 1; i < path.length; i++) {
    const name = path[i];
    noteTextTakenByPattern(self, name);
  }
}

function noteTextRead(self: Resolver, name: SemaAtom): void {
  self.output.readsNameLeadingToHookOfInstanceof ||= self.input.names.leadsToHookOfInstanceof(name);
  const name2 = self.input.names.findNameOfLanguageMember(name);
  if (name2 !== null) self.output.membersRead.push(name2);
  if (self.input.dialect !== SourceDialect.Program) return;
  const name3 = self.input.names.get(name);
  if (name3 !== null) {
    if (isNameOfPrototypeProperty(name3))
      self.output.roadsToNamespaces = self.output.roadsToNamespaces | ROADS_TO_NAMESPACES_CLIMBS_PROTOTYPES;
    if (isNameOfNamespaceMemberWithCode(name3)) self.output.namespaceNamesRead.push(name3);
  }
}

function headOf(self: Resolver, declaration: VarDeclId): Head {
  const { hir, bound } = self.input;
  const head = bound.varStmt[declaration];
  const parentOfStmt = bound.parentOfStmt(head);
  if (parentOfStmt.kind !== ParentKind.Stmt) return Head.OfNoWalk;
  const walk = parentOfStmt.value;
  const kind = hir.stmts[walk].kind;
  if (kind.kind === StmtKindTag.ForIn && kind.left === head) return Head.OfWalkOverNames;
  if (kind.kind === StmtKindTag.ForOf && kind.left === head) return Head.OfWalkOverValues;
  return Head.OfNoWalk;
}

function holdsNumbersAlone(self: Resolver, variable: SymbolId, followed: u32): boolean {
  if (followed === MOST_VARIABLES_FOLLOWED) return false;
  const x = self.variablesAskedForNumbers.lookUp([variable, followed]);
  if (x !== undefined) {
    const answer = x;
    return answer;
  }
  const answer = isGivenNumbersAlone(self, variable, followed);
  self.variablesAskedForNumbers.insert([variable, followed], answer);
  return answer;
}

function isGivenNumbersAlone(self: Resolver, variable: SymbolId, followed: u32): boolean {
  const { hir, bound, bound: bound2 } = self.input;
  const bindingKind = bound2.bindingKind(variable);
  const isVariable = bindingKind === BindingKind.Var || bindingKind === BindingKind.Let || bindingKind === BindingKind.Const;
  const declarationOf2 = (declaration: Decl): VarDeclId | null => {
    if (declaration.kind === DeclKind.Var) {
      const name = declaration.value;
      const item = bound2.patParent[name];
      if (item.kind === PatParentKind.Var) return item.value;
      return null;
    }
    return null;
  };
  const declarations = bound2.symbol(variable).decls;
  const bindingStability = bound2.bindingStability(variable);
  const isStoredUnderItsNameAlone =
    bindingStability === BindingStability.Stable ||
    bindingStability === BindingStability.Stored ||
    bindingStability === BindingStability.NotInitializedOnce;
  const all = bound2.runtime.redeclaredCommonjsVariables();
  const isPlain2 =
    isVariable &&
    isStoredUnderItsNameAlone &&
    !bound2.runtime.isStoredByFunctionOfBlock(variable) &&
    !bound2.isAppendedSymbol(variable) &&
    !all.some(x => x[0] === variable && readsWhatWrapperHandsIn(self.input.hir, bound2, variable)) &&
    declarations.every(x => declarationOf2(x) !== null);
  if (!isPlain2) return false;
  const vec: Pinned<Vec<VarDeclId>> = new Vec<u32>();
  for (const declaration of declarations) {
    const varDeclId = declarationOf2(declaration);
    if (varDeclId === null) continue;
    vec.push(varDeclId);
  }
  let vecDeclarations = vec.all();
  const storesTo = bound.storesTo(variable);
  let found: boolean = true;
  for (;;) {
    const left = vecDeclarations;
    if (left.length === 0) break;
    vecDeclarations = subarray(left, 1);
    const declaration = left[0];
    const first = exprIdSome(hir.varDecls[declaration].init);
    if (!(headOf(self, declaration) === Head.OfNoWalk && (first === null || isNumberBySyntax(self, first, (followed + 1) >>> 0)))) {
      found = false;
      break;
    }
  }
  if (!found) return false;
  let holds: boolean = true;
  for (const item of storesTo) {
    const kind = item.kind;
    let holds2: boolean;
    matched: {
      switch (kind.kind) {
        case StoreKindTag.Update:
          holds2 = true;
          break matched;
        case StoreKindTag.CompoundAssign:
          if (makesNumber(kind.value)) {
            holds2 = true;
            break matched;
          }
          if (kind.value === BinOp.Add) break;
          holds2 = false;
          break matched;
        case StoreKindTag.Assign:
          break;
        case StoreKindTag.Destructure:
        case StoreKindTag.ForIn:
        case StoreKindTag.ForOf:
          holds2 = false;
          break matched;
      }
      const parentOfExpr = bound.parentOfExpr(self.outermostAssertionOf(item.target));
      if (parentOfExpr.kind === ParentKind.Expr) {
        const assignment = parentOfExpr.value;
        const kind = hir.exprs[assignment].kind;
        if (kind.kind === ExprKindTag.Assign) holds2 = isNumberBySyntax(self, kind.value, (followed + 1) >>> 0);
        else holds2 = false;
      } else {
        holds2 = false;
      }
    }
    if (!holds2) {
      holds = false;
      break;
    }
  }
  return holds;
}

function isNumberBySyntax(self: Resolver, value: ExprId, followed: u32): boolean {
  const hir = self.input.hir;
  const isOfProgram = self.input.dialect === SourceDialect.Program;
  for (;;) {
    value = fileInSkipTypeAssertions(hir, value);
    const kind = hir.exprs[value].kind;
    if (kind.kind !== ExprKindTag.Binary) return isNumberOperandBySyntax(self, value, followed);
    const { op, left, right } = kind;
    if (op === BinOp.UShr) return true;
    if (op === BinOp.Add) {
      if (!isNumberBySyntax(self, right, followed)) return false;
      value = left;
    } else {
      if (!makesNumber(op)) return false;
      if (!isOfProgram || isNumberBySyntax(self, right, followed)) return true;
      value = left;
    }
  }
}

function isNumberOperandBySyntax(self: Resolver, value: ExprId, followed: u32): boolean {
  const { hir, bound } = self.input;
  const isOfProgram = self.input.dialect === SourceDialect.Program;
  const kind = hir.exprs[value].kind;
  switch (kind.kind) {
    case ExprKindTag.Number:
      return true;
    case ExprKindTag.BigInt:
      return !isOfProgram;
    case ExprKindTag.Unary: {
      if (kind.op === UnOp.Plus) return true;
      const op = kind.op;
      const operand = kind.operand;
      let keepsKind: boolean;
      switch (op) {
        case UnOp.Minus:
        case UnOp.BitNot:
        case UnOp.PreInc:
        case UnOp.PreDec:
        case UnOp.PostInc:
        case UnOp.PostDec:
          keepsKind = true;
          break;
        default:
          keepsKind = false;
      }
      return keepsKind && (!isOfProgram || isNumberBySyntax(self, operand, followed));
    }
    case ExprKindTag.Ident: {
      const binding = bound.binding(value);
      if (binding.kind === BindingTag.Symbol) {
        const variable = binding.value;
        return holdsNumbersAlone(self, variable, followed);
      }
      return false;
    }
    default:
      return false;
  }
}

function noteKeyReadByPattern(self: Resolver, key: ExprId): void {
  "use inline";
  const folded = findConstantThatKeyIs(self, key);
  const isName = symbolThatKeyIs(self, key) !== null || folded.kind !== FoldedValueKind.Unknown;
  self.output.readsByUnknownKey ||= !isName;
  noteKeyRead(self, key, false);
}

export function findConstantThatKeyIs(self: Resolver, key: ExprId): FoldedValue {
  const hir = self.input.hir;
  const folded = self.input.decisions.constant(hir, fileInSkipTypeAssertions(hir, key));
  if (folded.kind === FoldedValueKind.Constant && !passesEveryAssertion(hir, key, folded.value)) return { kind: FoldedValueKind.Unknown };
  if (folded.kind === FoldedValueKind.ConstantOutsideDeadZone && !passesEveryAssertion(hir, key, folded.value))
    return { kind: FoldedValueKind.Unknown };
  return folded;
}

function noteKeyRead(self: Resolver, key: ExprId, isOnlyLookedAt: boolean): void {
  const input = self.input;
  const thatKeyIs = symbolThatKeyIs(self, key);
  if (thatKeyIs !== null) {
    const symbol = thatKeyIs[1];
    noteNameRead(self, nameOfSymbol(symbol));
    return;
  }
  const folded = findConstantThatKeyIs(self, key);
  const key2 = fileInSkipTypeAssertions(input.hir, key);
  let name: SemaAtom;
  arm2: {
    switch (folded.kind) {
      case FoldedValueKind.Constant:
        if (folded.value.kind === ConstantKind.String) {
          name = folded.value.value;
          break;
        }
        if (folded.value.kind === ConstantKind.BigInt) break arm2;
        return;
      case FoldedValueKind.ConstantOutsideDeadZone:
        if (folded.value.kind === ConstantKind.String) {
          name = folded.value.value;
          break;
        }
        if (folded.value.kind === ConstantKind.BigInt) break arm2;
        return;
      case FoldedValueKind.Unknown: {
        const more = !isNumberBySyntax(self, key2, 0);
        self.output.readsByUnknownKey ||= more;
        return;
      }
    }
    self.output.mayCallEvaluator ||= name === constructor && !isOnlyLookedAt;
    noteTextRead(self, name);
    return;
  }
  self.output.readsByUnknownKey ||= input.dialect === SourceDialect.Program;
}

function noteNamesOfWrittenPattern(self: Resolver, pattern: ExprId): void {
  const hir = self.input.hir;
  const waiting = pinned(vecOf<u32>([pattern]));
  while (waiting.length > 0) {
    const pattern = waiting.pop();
    const kind = hir.exprs[fileInSkipTypeAssertions(hir, pattern)].kind;
    switch (kind.kind) {
      case ExprKindTag.Array: {
        const items = kind.value;
        self.output.syntax = self.output.syntax | SYNTAX_WITH_HELPERS_ITERATION;
        const range = items.range();
        const all = hir.ids;
        const [from, to] = range;
        for (let i = from; i < to; i++) waiting.push(exprIdFrom(all[i]));
        break;
      }
      case ExprKindTag.Object: {
        const properties = kind.value;
        const from = properties.start;
        const end = (properties.start + properties.len) >>> 0;
        for (let i = from; i < end; i++) {
          const property = propIdFrom(i);
          const property2 = hir.props[property];
          const key = property2.key;
          switch (key.kind) {
            case PropKeyKind.Name: {
              const name = key.value;
              noteTextTakenByPattern(self, name);
              break;
            }
            case PropKeyKind.Computed: {
              const key2 = key.value;
              noteKeyReadByPattern(self, key2);
              break;
            }
            case PropKeyKind.None:
            case PropKeyKind.Private:
              break;
          }
          const exprId = exprIdSome(property2.value);
          if (exprId !== null) waiting.push(exprId);
        }
        break;
      }
      case ExprKindTag.Assign:
        waiting.push(kind.target);
        break;
      case ExprKindTag.Spread: {
        const target = kind.value;
        waiting.push(target);
        break;
      }
    }
  }
}

function noteSyntaxOutsideExpressions(self: Resolver, syntax: SyntaxOutsideExpressions, range: [u32, u32]): void {
  const hir = self.input.hir;
  const all = within(syntax.marks.all(), range);
  for (const [, asked] of all) self.output.syntax = self.output.syntax | asked;
  const first = partitionPoint(syntax.dynamicScopes.room, 0, syntax.dynamicScopes.length, given => given < range[0]);
  const hasDynamicScope = first < syntax.dynamicScopes.length && syntax.dynamicScopes.room[first] < range[1];
  self.output.readsByUnknownKey ||= hasDynamicScope;
  const names = syntax.namesThatSpellConstructor;
  const first2 = partitionPoint(names.room, 0, names.length, given => given < range[0]);
  if (self.input.dialect === SourceDialect.Program && first2 < names.length && names.room[first2] < range[1])
    noteTextUnderWhichEvaluatorHangs(self, constructor);
  const exprIds = within(syntax.writtenTargets.all(), range);
  for (const [, target] of exprIds) self.writtenPatterns.push(target);
  const patIds = within(syntax.objectPatterns.all(), range);
  for (const [, pattern] of patIds) {
    const kind = hir.pats[pattern].kind;
    if (kind.kind !== PatKindTag.Object) continue;
    const properties = kind.value;
    const from = properties.start;
    const end = (properties.start + properties.len) >>> 0;
    for (let i = from; i < end; i++) {
      const property = patPropIdFrom(i);
      const key = hir.patProps[property].key;
      switch (key.kind) {
        case PropKeyKind.Name: {
          const name = key.value;
          noteTextTakenByPattern(self, name);
          break;
        }
        case PropKeyKind.Computed: {
          const key2 = key.value;
          noteKeyReadByPattern(self, key2);
          break;
        }
        case PropKeyKind.None:
        case PropKeyKind.Private:
          break;
      }
    }
  }
}

function collectSyntaxOutsideExpressions(self: Resolver): void {
  const facts = self.facts;
  let ofFile: SyntaxOutsideExpressions;
  let syntax: SyntaxOutsideExpressions;
  if (facts !== null) {
    syntax = facts.withSyntaxOutsideExpressions(self.input.hir);
  } else {
    ofFile = SyntaxOutsideExpressions.of(self.input.hir);
    syntax = ofFile;
  }
  const ranges = self.within;
  if (ranges !== null) {
    for (const range of ranges) noteSyntaxOutsideExpressions(self, syntax, range);
  } else {
    noteSyntaxOutsideExpressions(self, syntax, [0, 0xffffffff]);
  }
  for (const pattern of self.writtenPatterns.taken().all()) noteNamesOfWrittenPattern(self, pattern);
}

function isReadOffVariableThatMayBeUndefined(self: Resolver, read: ExprId): boolean {
  if (self.input.dialect !== SourceDialect.Program) return false;
  const { hir, bound } = self.input;
  const answers = self.variablesThatMayBeUndefined;
  const followed = pinned(new Vec<u32>(64));
  let current: ExprId = read;
  let answer: boolean;
  outer: for (;;) {
    current = fileInSkipTypeAssertions(hir, current);
    const kind = hir.exprs[current].kind;
    let exprId: ExprId;
    matched: {
      let chain: Chain;
      arm: {
        switch (kind.kind) {
          case ExprKindTag.Dot:
            chain = kind.chain;
            break arm;
          case ExprKindTag.Index:
            chain = kind.chain;
            break arm;
          case ExprKindTag.Binary:
            if (kind.op === BinOp.Comma) {
              exprId = kind.right;
              break matched;
            }
            break;
          case ExprKindTag.Ident: {
            const binding = bound.binding(current);
            if (binding.kind !== BindingTag.Symbol) {
              answer = false;
              break outer;
            }
            const variable = binding.value;
            const known = answers.lookUp(variable);
            if (known !== undefined) {
              answer = known;
              break outer;
            }
            answers.insert(variable, false);
            followed.push(variable);
            const bindingInitializer = bound.bindingInitializer(hir, variable);
            if (bindingInitializer.kind === BindingInitializerKind.Expression) {
              exprId = bindingInitializer.value;
            } else if (bindingInitializer.kind === BindingInitializerKind.PatternProperty) {
              exprId = bindingInitializer.source;
            } else {
              answer = false;
              break outer;
            }
            break matched;
          }
        }
        answer = false;
        break;
      }
      const isConstant = (): boolean => {
        const value = valueOf(self, current);
        return value !== null && value.path.mutability === Mutability.AlwaysLocked;
      };
      if (followed.length !== 0 && chain !== Chain.No && !isConstant()) {
        answer = true;
        break;
      }
      const key = fileInMemberKey(hir, current);
      if (key !== null) {
        const object = key[0];
        exprId = object;
      } else {
        answer = false;
        break;
      }
    }
    current = exprId;
  }
  if (answer) {
    for (const item of followed.all()) answers.insert(item, true);
  }
  return answer;
}

function collectMembersRead(self: Resolver): void {
  const end = self.computed.length;
  for (let index = 0; index < end; index++) {
    const expr = self.computed.room[index];
    const exprState = state(self, expr);
    switch (exprState.kind) {
      case ExprStateKind.Intrinsic:
        if (exprState.value.kind === IntrinsicKind.Apply) {
          const apply = lookupEntry(BuiltinId.FunctionPrototypeApply).name;
          self.output.membersRead.push(apply);
          continue;
        }
        if (exprState.value.kind === IntrinsicKind.SymbolKey) {
          const symbol = exprState.value.value;
          noteNameRead(self, nameOfSymbol(symbol));
          continue;
        }
        continue;
      case ExprStateKind.Builtin:
      case ExprStateKind.Held:
        if (isReadOffVariableThatMayBeUndefined(self, expr)) break;
        continue;
    }
    const isOnlyLookedAt = (resolver: Resolver): boolean => {
      const use = classifyUse(resolver, expr);
      if (use.kind === MentionUseKind.Holder || use.kind === MentionUseKind.Inspected) return true;
      return false;
    };
    const key = fileInMemberKey(self.input.hir, expr);
    if (key !== null && key[1].kind === MemberKeyKind.Name) {
      const name = getValueOfMemberKey(key[1]);
      if (name === constructor) {
        const more = !isOnlyLookedAt(self);
        self.output.mayCallEvaluator ||= more;
        noteTextRead(self, name);
        continue;
      }
    }
    if (key !== null && key[1].kind === MemberKeyKind.Name) {
      const object = key[0];
      const name = getValueOfMemberKey(key[1]);
      const names = self.input.names;
      const object2 = fileInSkipTypeAssertions(self.input.hir, object);
      if (name === __proto__ && mentionedId(state(self, object2)) !== null)
        self.output.roadsToNamespaces = self.output.roadsToNamespaces | ROADS_TO_NAMESPACES_HANDS_ON_BUILTIN;
      if (names.isNameOfMethodThatHandsOutGlobalObject(name) && isTakenAsValue(self, expr)) noteMethodTakenOffValueNobodyKnows(self, name);
      noteTextRead(self, name);
    } else if (key !== null && key[1].kind === MemberKeyKind.Computed) {
      const key2 = getValueOfMemberKey(key[1]);
      const isOnlyLooked = isOnlyLookedAt(self);
      const text = constantText(self, fileInSkipTypeAssertions(self.input.hir, key2));
      if (text !== null && isTakenAsValue(self, expr)) noteMethodTakenOffValueNobodyKnows(self, text);
      noteKeyRead(self, key2, isOnlyLooked);
    }
  }
}

export function asksForSymbolThatHostIgnores(self: Resolver, call: ExprId, id: BuiltinId): boolean {
  const input = self.input;
  if (canonicalId(id) !== BuiltinId.SymbolFor) return false;
  const kind = input.hir.exprs[call].kind;
  if (kind.kind !== ExprKindTag.Call) return false;
  const call2 = kind.value;
  const range = input.hir.calls[call2].args.range();
  const ids = input.hir.ids;
  const [rangeFrom, to] = range;
  if (rangeFrom >= to) return false;
  const operand = exprIdFrom(ids[rangeFrom]);
  const operand2 = fileInSkipTypeAssertions(input.hir, operand);
  const constant = input.decisions.constant(input.hir, operand2);
  if (
    (constant.kind === FoldedValueKind.Constant && constant.value.kind === ConstantKind.String) ||
    (constant.kind === FoldedValueKind.ConstantOutsideDeadZone && constant.value.kind === ConstantKind.String)
  ) {
    const text = getValueOfConstant(getValueOfFoldedValue(constant));
    return !input.names.isTextOfSymbolThatHostLooksFor(text);
  }
  return false;
}

export function collectWhatIsReachedWithoutAName(self: Resolver): void {
  "use inline";
  collectSyntaxInsideExpressions(self);
  collectSyntaxOutsideExpressions(self);
  collectMembersRead(self);
}
