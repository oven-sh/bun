"use on demand";
"use among threads";
import type { Bytes } from "../../../rust/bytes.ts";
import { holdsFor, unreachable } from "../../../rust/core.ts";
import { allFrom, anyFrom, positionFrom } from "../../../rust/lists.ts";
import { Vec, pinned, reversePart, vecOf } from "../../../rust/vec.ts";
import { ch, subarray } from "dough";
import { cowDeref_U8s } from "../../model/alloc/borrow.ts";
import "../../model/rustc-hash.ts";
import { empty as atomEmpty, main } from "../atom.ts";
import { BindingKind, BindingTag, CommonJsVariable } from "../bind/runtime.ts";
import { skipTrivia } from "../check/spans.ts";
import { ConstantKind } from "../fold.ts";
import { type TreeNode, TreeNodeTag } from "./children.ts";
import type { DeadRoots } from "./dead-code.ts";
import { ValueKind } from "./evaluate.ts";
import { folderFolded } from "./folder.ts";
import { DefineValueKind } from "./inputs.ts";
import { KnownConstructionKind, findKnownConstruction } from "./known-constructors.ts";
import type { Folder } from "./known-to-bun-run.ts";
import {
  BinOp,
  Chain,
  type ExprId,
  ExprKindTag,
  FLAGS_ASYNC,
  FLAGS_GENERATOR,
  NameKind,
  type PatId,
  PatKindTag,
  PropKeyKind,
  PropKind,
  type StmtId,
  StmtKindTag,
  UnOp,
  VarKind,
  exprIdFrom,
  exprIdSome,
  fileInBranches,
  patElemIdFrom,
  patPropIdFrom,
  propIdFrom,
  stmtIdFrom,
  stmtIdIsNone,
  stmtIdIsSome,
  varDeclIdFrom,
} from "../hir.ts";
import { MemberKeyKind, fileInMemberKey, fileInSkipTypeAssertions, getValueOfMemberKey } from "../hir/expr-flags.ts";
import { isInWithScope } from "../import-sites/call-sites.ts";
import type { FileInInArena } from "../node.ts";

const enum Rule {
  UnusedValue,
  UndecidedTest,
}

class Removal implements Value {
  constructor(
    readonly parts: Inline<Pinned<Vec<[TreeNode, Rule]>>>,
    public dependsOnModuleFormat: boolean,
    readonly isOfBuild: boolean,
  ) {}

  static default(): Removal {
    return new Removal(new Vec<[TreeNode, Rule]>(), false, false);
  }
}

export function pushStatementsRemovedByBunRun(self: Pinned<Folder>, roots: Pinned<DeadRoots>): void {
  const removal = pinned(Removal.default());
  const range = self.hir.body.range();
  const all = self.hir.ids;
  const [from, to] = range;
  let rest = subarray(all, from, to);
  while (rest.length > 0) {
    const first = rest[0];
    const kind = self.hir.stmts[first].kind;
    const written = kind.kind === StmtKindTag.Expr ? statementsWrittenAsOne(self, rest) : 1;
    const written2 = subarray(rest, 0, written);
    const behind = subarray(rest, written);
    rest = behind;
    if (!(kind.kind === StmtKindTag.Expr || kind.kind === StmtKindTag.Block || kind.kind === StmtKindTag.If)) continue;
    removal.parts.length = 0;
    for (const item of written2) removal.parts.push([{ kind: TreeNodeTag.Stmt, value: item }, Rule.UnusedValue]);
    removal.dependsOnModuleFormat = false;
    if (!removesAll(self, removal)) continue;
    for (const item of written2) roots.inBunRun.push({ kind: TreeNodeTag.Stmt, value: item });
    if (removal.dependsOnModuleFormat) {
      for (const item of written2) roots.all.push({ kind: TreeNodeTag.Stmt, value: item });
    }
  }
}

/** In compiled JavaScript the parser makes `a, b;` two statements. `bun run` removes both or none. */
function statementsWrittenAsOne(self: Pinned<Folder>, statements: Lasting<StmtId[]>): usize {
  "use inline";
  const last = positionFrom(0, statements.length, i => !isFollowedByComma(self, statements[i]));
  return last !== null ? last + 1 : statements.length;
}

function isFollowedByComma(self: Pinned<Folder>, statement: StmtId): boolean {
  const text = cowDeref_U8s(self.hir.text);
  let at: usize = self.hir.stmts[statement].loc.end;
  if (at > text.length || at < 1 || text[at - 1] === ch(";")) return false;
  for (;;) {
    at = skipTrivia(text, at);
    const at2 = at;
    if (at2 < text.length && text[at2] === ch(")")) {
      at++;
    } else {
      const found = at2 < text.length ? text[at2] : null;
      return found === ch(",");
    }
  }
}

export function isRemovedIfUnusedByBunRun(self: Pinned<Folder>, e: ExprId): boolean {
  if (self.hir.exprs[e].kind.kind === ExprKindTag.Number) return true;
  const removal = pinned(Removal.default());
  removal.parts.push([{ kind: TreeNodeTag.Expr, value: e }, Rule.UndecidedTest]);
  return removesAll(self, removal);
}

export function removesUnusedValue(self: Pinned<Folder>, e: ExprId): boolean {
  const asked = self.assumesMinifySyntax;
  const x = self.unusedValuesAskedOfBuild.lookUp([e, asked]);
  if (x !== undefined) {
    const answer = x;
    return answer;
  }
  const removal = pinned(new Removal(new Vec<[TreeNode, Rule]>(), false, true));
  removal.parts.push([{ kind: TreeNodeTag.Expr, value: e }, Rule.UnusedValue]);
  const answer = removesAll(self, removal);
  self.unusedValuesAskedOfBuild.insert([e, asked], answer);
  return answer;
}

function removesAll(self: Pinned<Folder>, removal: Pinned<Removal>): boolean {
  while (removal.parts.length > 0) {
    const [part, rule] = removal.parts.pop();
    let canBeRemoved: boolean;
    switch (part.kind) {
      case TreeNodeTag.Stmt: {
        const statement = part.value;
        canBeRemoved = pushPartsOfStatement(self, statement, removal.parts);
        break;
      }
      case TreeNodeTag.Expr:
        canBeRemoved = pushPartsOfUnusedValue(self, part.value, rule, removal);
        break;
      case TreeNodeTag.Function:
      case TreeNodeTag.Class:
      case TreeNodeTag.Pattern:
        canBeRemoved = false;
        break;
    }
    if (!canBeRemoved) return false;
  }
  return true;
}

function pushPartsOfStatement(self: Pinned<Folder>, statement: StmtId, parts: Pinned<Vec<[TreeNode, Rule]>>): boolean {
  const kind = self.hir.stmts[statement].kind;
  switch (kind.kind) {
    case StmtKindTag.Empty:
    case StmtKindTag.Interface:
    case StmtKindTag.TypeAlias:
      return true;
    case StmtKindTag.Expr:
      parts.push([{ kind: TreeNodeTag.Expr, value: kind.value }, Rule.UnusedValue]);
      return true;
    case StmtKindTag.Block: {
      const range = kind.value.range();
      const all = self.hir.ids;
      const [from, to] = range;
      for (let i = from; i < to; i++) parts.push([{ kind: TreeNodeTag.Stmt, value: stmtIdFrom(all[i]) }, Rule.UnusedValue]);
      return true;
    }
    case StmtKindTag.Var: {
      const declarations = kind.value;
      const from = declarations.start;
      const end = (declarations.start + declarations.len) >>> 0;
      let found: boolean = true;
      for (let i = from; i < end; i++) {
        const declaration = varDeclIdFrom(i);
        const declaration2 = self.hir.varDecls[declaration];
        const holds = declaration2.kind === VarKind.Const && self.hir.pats[declaration2.pat].kind.kind === PatKindTag.Ident;
        if (!(
          holds &&
          self.canBeConstValue(declaration2.init) &&
          self.isFoldedByBunRun(declaration2.init) &&
          self.isInConstantPrefix(declaration2.init)
        )) {
          found = false;
          break;
        }
      }
      return found;
    }
    case StmtKindTag.If: {
      const { test, yes, no } = kind;
      const condition = self.isTestTruthyInBunRun(test);
      const rule = condition !== null ? Rule.UnusedValue : Rule.UndecidedTest;
      parts.push([{ kind: TreeNodeTag.Expr, value: test }, rule]);
      const branches: [[StmtId, boolean], [StmtId, boolean]] = [
        [yes, true],
        [no, false],
      ];
      const all: Lasting<[u32, boolean][]> = [branches[0], branches[1]];
      let left = vecOf(all).all();
      let found: boolean = true;
      for (;;) {
        const left2 = left;
        if (left2.length === 0) break;
        left = subarray(left2, 1);
        const item = left2[0];
        if (!stmtIdIsSome(item[0])) continue;
        const [branch, runsWhen] = item;
        if (condition === !runsWhen) {
          if (!isRemovedWhereNeverRun(self.hir, branch)) {
            found = false;
            break;
          }
        } else {
          parts.push([{ kind: TreeNodeTag.Stmt, value: branch }, Rule.UnusedValue]);
        }
      }
      return found;
    }
    default:
      return false;
  }
}

function pushPartsOfUnusedValue(self: Pinned<Folder>, e: ExprId, rule: Rule, removal: Pinned<Removal>): boolean {
  if (removal.isOfBuild && rule === Rule.UnusedValue) {
    const asked = self.assumesMinifySyntax;
    const answer = self.unusedValuesAskedOfBuild.lookUp([e, asked]);
    if (answer !== undefined) {
      return answer;
    }
  }
  const hir = self.hir;
  const e2 = fileInSkipTypeAssertions(hir, e);
  const parts = removal.parts;
  const userDefinedValue = self.findUserDefinedValue(e2);
  if (userDefinedValue !== null && (userDefinedValue.kind === DefineValueKind.Constant || userDefinedValue.kind === DefineValueKind.Data))
    return true;
  if (self.isLiteralToBunRun(e2)) return true;
  const kind = hir.exprs[e2].kind;
  switch (kind.kind) {
    case ExprKindTag.Missing:
    case ExprKindTag.Null:
    case ExprKindTag.True:
    case ExprKindTag.False:
    case ExprKindTag.Number:
    case ExprKindTag.String:
    case ExprKindTag.BigInt:
    case ExprKindTag.Regex:
    case ExprKindTag.Fn:
    case ExprKindTag.ImportMeta:
      return true;
    case ExprKindTag.This:
      removal.dependsOnModuleFormat = true;
      return true;
    case ExprKindTag.Ident: {
      if (isInWithScope(self.bound, e2)) return false;
      const binding = self.bound.binding(e2);
      switch (binding.kind) {
        case BindingTag.Symbol: {
          const symbol = binding.value;
          return self.bound.bindingKind(symbol) !== BindingKind.Import;
        }
        case BindingTag.Free:
          return (folderFolded(self, e2).value.kind === ValueKind.Known && self.isFoldedByBunRun(e2)) || isListedRead(self, e2);
        case BindingTag.CommonJs:
          if (binding.value === CommonJsVariable.Module || binding.value === CommonJsVariable.Exports) {
            removal.dependsOnModuleFormat = true;
            return true;
          }
          return false;
        case BindingTag.Arguments:
          return false;
      }
      unreachable();
    }
    case ExprKindTag.Unary: {
      const { op, operand } = kind;
      let isTypeOfName: boolean = op === UnOp.Typeof && hir.exprs[operand].kind.kind === ExprKindTag.Ident;
      if (isTypeOfName) {
        const binding = self.bound.binding(operand);
        isTypeOfName = !(binding.kind === BindingTag.Symbol && self.bound.bindingKind(binding.value) === BindingKind.Import);
      }
      if (isTypeOfName) {
        const binding = self.bound.binding(operand);
        removal.dependsOnModuleFormat ||=
          binding.kind === BindingTag.CommonJs && (binding.value === CommonJsVariable.Module || binding.value === CommonJsVariable.Exports);
      } else {
        const all: Lasting<u32[]> = [operand];
        for (const operand of all) {
          const exprId = exprIdSome(operand);
          if (exprId === null) continue;
          parts.push([{ kind: TreeNodeTag.Expr, value: exprId }, rule]);
        }
      }
      if (op === UnOp.Void || op === UnOp.Not || op === UnOp.Typeof) return true;
      return false;
    }
    case ExprKindTag.Binary: {
      const { op, left, right } = kind;
      let isDecidedByLeft: boolean;
      switch (op) {
        case BinOp.And:
          isDecidedByLeft = self.isTruthyInBunRun(left) === false;
          break;
        case BinOp.Or:
          isDecidedByLeft = self.isTruthyInBunRun(left) === true;
          break;
        case BinOp.Nullish:
          isDecidedByLeft = self.isNullishInBunRun(left) === false;
          break;
        default:
          isDecidedByLeft = false;
      }
      const all: Lasting<u32[]> = [left];
      const operands = all;
      for (const operand of operands) {
        const exprId = exprIdSome(operand);
        if (exprId === null) continue;
        parts.push([{ kind: TreeNodeTag.Expr, value: exprId }, rule]);
      }
      if (!isDecidedByLeft) {
        const all: Lasting<u32[]> = [right];
        for (const operand of all) {
          const exprId = exprIdSome(operand);
          if (exprId === null) continue;
          parts.push([{ kind: TreeNodeTag.Expr, value: exprId }, rule]);
        }
      }
      switch (op) {
        case BinOp.EqEqEq:
        case BinOp.NotEqEq:
        case BinOp.Comma:
        case BinOp.And:
        case BinOp.Or:
        case BinOp.Nullish:
          return true;
        case BinOp.EqEq:
        case BinOp.NotEq:
        case BinOp.Lt:
        case BinOp.Le:
        case BinOp.Gt:
        case BinOp.Ge:
          if (rule === Rule.UnusedValue) return isAlwaysPrimitive(self, left) && isAlwaysPrimitive(self, right);
          return isAlwaysString(self, left) && isAlwaysString(self, right);
        case BinOp.Add: {
          const all: Lasting<[u32, u32][]> = [
            [left, right],
            [right, left],
          ];
          let found: boolean = false;
          for (const [text, empty] of all) {
            if (isAlwaysString(self, text)) {
              const kind = hir.exprs[empty].kind;
              if (kind.kind === ExprKindTag.String && kind.value === atomEmpty) {
                found = true;
                break;
              }
            }
          }
          return found;
        }
        default:
          return false;
      }
      break;
    }
    case ExprKindTag.Cond: {
      const test = kind.test;
      const branches2 = fileInBranches(hir, kind.branches);
      const isTestTruthyInBunRun = self.isTestTruthyInBunRun(test);
      if (isTestTruthyInBunRun !== null && isTestTruthyInBunRun) {
        const all: Lasting<u32[]> = [test, branches2.yes];
        for (const operand of all) {
          const exprId = exprIdSome(operand);
          if (exprId === null) continue;
          parts.push([{ kind: TreeNodeTag.Expr, value: exprId }, rule]);
        }
      } else if (isTestTruthyInBunRun !== null && !isTestTruthyInBunRun) {
        const all: Lasting<u32[]> = [test, branches2.no];
        for (const operand of all) {
          const exprId = exprIdSome(operand);
          if (exprId === null) continue;
          parts.push([{ kind: TreeNodeTag.Expr, value: exprId }, rule]);
        }
      } else {
        const all: Lasting<u32[]> = [test, branches2.yes, branches2.no];
        for (const operand of all) {
          const exprId = exprIdSome(operand);
          if (exprId === null) continue;
          parts.push([{ kind: TreeNodeTag.Expr, value: exprId }, rule]);
        }
      }
      return true;
    }
    case ExprKindTag.Array: {
      const items = kind.value;
      let inlinesArrays: boolean = !removal.isOfBuild || self.minifiesSyntax();
      if (inlinesArrays) {
        const range = items.range();
        const all = hir.ids;
        const [from, to] = range;
        let found: boolean = false;
        for (let i = from; i < to; i++) {
          const item = exprIdFrom(all[i]);
          const kind = hir.exprs[item].kind;
          const exprId = kind.kind === ExprKindTag.Spread && hir.exprs[kind.value].kind.kind === ExprKindTag.Array ? kind.value : null;
          if (exprId === null) continue;
          const kind2 = hir.exprs[exprId].kind;
          if (kind2.kind === ExprKindTag.Array && !kind2.value.isEmpty()) {
            found = true;
            break;
          }
        }
        inlinesArrays = found;
      }
      const range = items.range();
      const all = hir.ids;
      const [from, to] = range;
      for (let i = from; i < to; i++) {
        const item = exprIdFrom(all[i]);
        const kind = hir.exprs[item].kind;
        const exprId = kind.kind === ExprKindTag.Spread && hir.exprs[kind.value].kind.kind === ExprKindTag.Array ? kind.value : null;
        const part = exprId !== null && inlinesArrays ? exprId : null;
        parts.push([{ kind: TreeNodeTag.Expr, value: part ?? item }, rule]);
      }
      return true;
    }
    case ExprKindTag.Dot:
      if (kind.chain === Chain.No) {
        const obj = kind.obj;
        if (hir.exprs[obj].kind.kind === ExprKindTag.ImportMeta) {
          const key = fileInMemberKey(hir, e2);
          return (
            !(key !== null && key[1].kind === MemberKeyKind.Name && getValueOfMemberKey(key[1]) === main) && !self.isHotOfImportMeta(e2)
          );
        }
      }
      return isListedRead(self, e2);
    case ExprKindTag.New: {
      const call = kind.value;
      if (!hir.calls[call].isPure && (!removal.isOfBuild || self.minifiesSyntax())) {
        const knownConstruction = findKnownConstruction(self, hir.calls[call]);
        if (!(knownConstruction !== null && knownConstruction.kind === KnownConstructionKind.EmptyObject)) {
          if (knownConstruction !== null && knownConstruction.kind === KnownConstructionKind.Argument) {
            const argument = knownConstruction.value;
            const all: Lasting<u32[]> = [argument];
            for (const operand of all) {
              const exprId = exprIdSome(operand);
              if (exprId === null) continue;
              parts.push([{ kind: TreeNodeTag.Expr, value: exprId }, rule]);
            }
          } else if (
            knownConstruction !== null &&
            (knownConstruction.kind === KnownConstructionKind.ArrayOfArguments ||
              knownConstruction.kind === KnownConstructionKind.LeftOutWhereUnused)
          ) {
            const range = hir.calls[call].args.range();
            const all = hir.ids;
            const [from, to] = range;
            for (let i = from; i < to; i++) parts.push([{ kind: TreeNodeTag.Expr, value: exprIdFrom(all[i]) }, rule]);
          } else {
            return false;
          }
        }
        return true;
      }
      const call2 = kind.value;
      if (hir.calls[call2].isPure) {
        const range = hir.calls[call2].args.range();
        const all = hir.ids;
        const [from, to] = range;
        for (let i = from; i < to; i++) parts.push([{ kind: TreeNodeTag.Expr, value: exprIdFrom(all[i]) }, rule]);
        return true;
      }
      return false;
    }
    case ExprKindTag.Call: {
      const call = kind.value;
      if (hir.calls[call].isPure) {
        const range = hir.calls[call].args.range();
        const all = hir.ids;
        const [from, to] = range;
        for (let i = from; i < to; i++) parts.push([{ kind: TreeNodeTag.Expr, value: exprIdFrom(all[i]) }, rule]);
        return true;
      }
      return false;
    }
    case ExprKindTag.Object: {
      const props = kind.value;
      const from = props.start;
      const end = (props.start + props.len) >>> 0;
      let found: boolean = true;
      for (let i = from; i < end; i++) {
        const prop = propIdFrom(i);
        const prop2 = hir.props[prop];
        const all: Lasting<u32[]> = [prop2.value];
        for (const operand of all) {
          const exprId = exprIdSome(operand);
          if (exprId === null) continue;
          parts.push([{ kind: TreeNodeTag.Expr, value: exprId }, rule]);
        }
        const isKeyComputed =
          prop2.key.kind === PropKeyKind.Computed ||
          holdsFor(prop2.nameKind, nameKind => nameKind === NameKind.ComputedString || nameKind === NameKind.ComputedNumber);
        if (!(prop2.kind !== PropKind.Spread && !isKeyComputed)) {
          found = false;
          break;
        }
      }
      return found;
    }
    default:
      return false;
  }
}

function isListedRead(self: Pinned<Folder>, e: ExprId): boolean {
  const hir = self.hir;
  const path = pinned(new Vec<Bytes>(64));
  let e2: ExprId = e;
  for (;;) {
    const kind = hir.exprs[e2].kind;
    if (kind.kind === ExprKindTag.Dot && kind.chain === Chain.No) {
      const obj = kind.obj;
      const key = fileInMemberKey(hir, e2);
      if (!(key !== null && key[1].kind === MemberKeyKind.Name)) return false;
      const name = getValueOfMemberKey(key[1]);
      path.push(self.atoms.bytes(name));
      e2 = obj;
    } else {
      if (kind.kind === ExprKindTag.Ident) {
        const name = kind.value;
        if (self.bound.binding(e2).kind === BindingTag.Free && !isInWithScope(self.bound, e2)) {
          path.push(self.atoms.bytes(name));
          break;
        }
      }
      return false;
    }
  }
  reversePart(path.room, 0, path.length);
  return self.inputs.withIsReadLeftOutWhereUnused(path.all());
}

export function isAlwaysString(self: Pinned<Folder>, e: ExprId): boolean {
  const defined = self.findUserDefinedValue(e);
  const kind = self.hir.exprs[e].kind;
  return (
    kind.kind === ExprKindTag.String ||
    (kind.kind === ExprKindTag.Unary && kind.op === UnOp.Typeof) ||
    (defined !== null && defined.kind === DefineValueKind.Constant && defined.value.kind === ConstantKind.String)
  );
}

function isAlwaysPrimitive(self: Pinned<Folder>, e: ExprId): boolean {
  const hir = self.hir;
  const pending = pinned(vecOf<u32>([e]));
  while (pending.length > 0) {
    const e = pending.pop();
    const e2 = fileInSkipTypeAssertions(hir, e);
    const userDefinedValue = self.findUserDefinedValue(e2);
    if (userDefinedValue !== null && userDefinedValue.kind === DefineValueKind.Constant) continue;
    const kind = hir.exprs[e2].kind;
    switch (kind.kind) {
      case ExprKindTag.Null:
      case ExprKindTag.True:
      case ExprKindTag.False:
      case ExprKindTag.Number:
      case ExprKindTag.String:
      case ExprKindTag.BigInt:
      case ExprKindTag.Unary:
        break;
      case ExprKindTag.Binary: {
        const { op, left, right } = kind;
        if (op === BinOp.And || op === BinOp.Or || op === BinOp.Nullish) pending.pushAll(left, right);
        else if (op === BinOp.Comma) pending.push(right);
        break;
      }
      case ExprKindTag.Cond: {
        const branches2 = fileInBranches(hir, kind.branches);
        pending.pushAll(branches2.yes, branches2.no);
        break;
      }
      default:
        return false;
    }
  }
  return true;
}

function bindsAName(hir: Pinned<FileInInArena>, pattern: PatId): boolean {
  const kind = hir.pats[pattern].kind;
  switch (kind.kind) {
    case PatKindTag.Missing:
      return false;
    case PatKindTag.Ident:
      return true;
    case PatKindTag.Object: {
      const props = kind.value;
      const from = props.start;
      const end = (props.start + props.len) >>> 0;
      return anyFrom(from, end, i => bindsAName(hir, hir.patProps[patPropIdFrom(i)].value));
    }
    case PatKindTag.Array: {
      const elements = kind.value;
      const from = elements.start;
      const end = (elements.start + elements.len) >>> 0;
      return anyFrom(from, end, i => bindsAName(hir, hir.patElems[patElemIdFrom(i)].pat));
    }
  }
}

export function isRemovedWhereNeverRun(hir: Pinned<FileInInArena>, statement: StmtId): boolean {
  const kind = hir.stmts[statement].kind;
  let left: StmtId;
  let body: StmtId;
  switch (kind.kind) {
    case StmtKindTag.Empty:
    case StmtKindTag.Debugger:
    case StmtKindTag.Expr:
    case StmtKindTag.Class:
    case StmtKindTag.Interface:
    case StmtKindTag.TypeAlias:
    case StmtKindTag.Enum:
    case StmtKindTag.Return:
    case StmtKindTag.Throw:
    case StmtKindTag.Break:
    case StmtKindTag.Continue:
      return true;
    case StmtKindTag.Var: {
      const declarations = kind.value;
      const from = declarations.start;
      const end = (declarations.start + declarations.len) >>> 0;
      return allFrom(from, end, i => {
        const declaration = hir.varDecls[varDeclIdFrom(i)];
        return declaration.kind !== VarKind.Var || !bindsAName(hir, declaration.pat);
      });
    }
    case StmtKindTag.Fn: {
      const function_ = kind.value;
      return (hir.fns[function_].flags & (FLAGS_ASYNC | FLAGS_GENERATOR)) === 0;
    }
    case StmtKindTag.Block: {
      const range = kind.value.range();
      const all = hir.ids;
      const [from, to] = range;
      return allFrom(from, to, i => {
        const part = stmtIdFrom(all[i]);
        return stmtIdIsNone(part) || isRemovedWhereNeverRun(hir, part);
      });
    }
    case StmtKindTag.If: {
      const { yes, no } = kind;
      return (stmtIdIsNone(yes) || isRemovedWhereNeverRun(hir, yes)) && (stmtIdIsNone(no) || isRemovedWhereNeverRun(hir, no));
    }
    case StmtKindTag.While: {
      const body = kind.body;
      return stmtIdIsNone(body) || isRemovedWhereNeverRun(hir, body);
    }
    case StmtKindTag.DoWhile: {
      const body = kind.body;
      return stmtIdIsNone(body) || isRemovedWhereNeverRun(hir, body);
    }
    case StmtKindTag.Labeled: {
      const body = kind.body;
      return stmtIdIsNone(body) || isRemovedWhereNeverRun(hir, body);
    }
    case StmtKindTag.For: {
      const { init, body } = kind;
      return (stmtIdIsNone(init) || isRemovedWhereNeverRun(hir, init)) && (stmtIdIsNone(body) || isRemovedWhereNeverRun(hir, body));
    }
    case StmtKindTag.ForIn: {
      const { left: left2, body: body2 } = kind;
      left = left2;
      body = body2;
      break;
    }
    case StmtKindTag.ForOf: {
      const { left: left2, body: body2 } = kind;
      left = left2;
      body = body2;
      break;
    }
    case StmtKindTag.Try: {
      const { block, handler, finalizer } = kind;
      return (
        (stmtIdIsNone(block) || isRemovedWhereNeverRun(hir, block)) &&
        (stmtIdIsNone(handler) || isRemovedWhereNeverRun(hir, handler)) &&
        (stmtIdIsNone(finalizer) || isRemovedWhereNeverRun(hir, finalizer))
      );
    }
    default:
      return false;
  }
  return (stmtIdIsNone(left) || isRemovedWhereNeverRun(hir, left)) && (stmtIdIsNone(body) || isRemovedWhereNeverRun(hir, body));
}
