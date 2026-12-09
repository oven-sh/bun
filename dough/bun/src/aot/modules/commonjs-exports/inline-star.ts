"use on demand";
"use among threads";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { subarray } from "dough";
import type { ResolvedBuiltins } from "../../builtins/resolve.ts";
import { Mutability } from "../../builtins/table/entries.ts";
import type { KnownHelpers } from "../../known-helpers.ts";
import { KnownReferenceKind } from "../../known-helpers/find.ts";
import { Shape } from "../../known-helpers/published.ts";
import { BuiltinId } from "../../../codegen/aot-builtin-ids.ts";
import {
  MemberLookupKind,
  canonicalId,
  findName,
  isLocked,
  lookupEntry,
  member as aotBuiltinTableMember,
} from "../../../codegen/aot-builtin-table.ts";
import type { Interner, SemaAtom } from "../../../sema/atom.ts";
import { type BoundInInArena, FnOwnerKind, ParentKind, type SymbolId } from "../../../sema/bind/index.ts";
import { BindingInitializerKind, BindingTag, equalsBinding } from "../../../sema/bind/runtime.ts";
import {
  Chain,
  type ExprId,
  ExprKindTag,
  type PropId,
  PropKeyKind,
  PropKind,
  type Span,
  type StmtId,
  StmtKindTag,
  fileInIdAt,
  propIdFrom,
} from "../../../sema/hir.ts";
import { fileInSkipTypeAssertions } from "../../../sema/hir/expr-flags.ts";
import { fileInRuntimePropertyKey } from "../../../sema/hir/runtime-syntax.ts";
import type { FileInInArena } from "../../../sema/node.ts";
import type { FileId } from "../../../sema/program.ts";

export class InlineStar implements Value {
  constructor(
    public statement: StmtId,
    readonly call: ExprId,
    readonly holder: SymbolId,
    readonly holderName: ExprId,
    readonly list: SymbolId | null,
    readonly redefinesNames: boolean,
    readonly start: u32,
    readonly end: u32,
  ) {}

  holds(this: Pinned<InlineStar>, hir: Pinned<FileInInArena>, expression: ExprId): boolean {
    "use inline";
    return this.start <= hir.exprs[expression].pos && hir.exprs[expression].end <= this.end;
  }
}

export class InlineStarInput implements Value {
  constructor(
    readonly file: FileId,
    readonly atoms: Pinned<Interner>,
    readonly hir: Pinned<FileInInArena>,
    readonly bound: Pinned<BoundInInArena>,
    readonly builtins: Pinned<ResolvedBuiltins>,
    readonly knownHelpers: Pinned<KnownHelpers>,
  ) {}
}

function isCertain(builtins: Pinned<ResolvedBuiltins>, builtin: BuiltinId): boolean {
  "use inline";
  return isLocked(builtin) && lookupEntry(builtin).mutability === Mutability.AlwaysLocked && !builtins.isUnlocked(builtin);
}

export function readListOfNames(
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  stars: Lasting<Pinned<InlineStar>[]>,
  list: SymbolId,
): Pinned<Vec<SemaAtom>> | null {
  const bindingInitializer = bound.bindingInitializer(hir, list);
  if (bindingInitializer.kind !== BindingInitializerKind.Expression) return null;
  const literal = bindingInitializer.value;
  const kind = hir.exprs[fileInSkipTypeAssertions(hir, literal)].kind;
  if (kind.kind !== ExprKindTag.Object) return null;
  const properties = kind.value;
  if (!bound.isStableBinding(list) || bound.isVisibleToEval(list)) return null;
  const isReadByStar = (mention: ExprId): boolean => stars.some(x => x.holds(hir, mention));
  const isFirst = stars.every(x => hir.exprs[literal].end <= x.start);
  const end = hir.exprs.length;
  const all: Pinned<Vec<ExprId>> = new Vec<u32>();
  all.reserve(end);
  for (let item = 0; item < end; item++) all.push(item);
  let left = all.all();
  if (!isFirst) return null;
  let found: boolean = true;
  for (;;) {
    const left2 = left;
    if (left2.length === 0) break;
    left = subarray(left2, 1);
    const mention = left2[0];
    if (!(
      hir.exprs[mention].kind.kind === ExprKindTag.Ident && equalsBinding(bound.binding(mention), { kind: BindingTag.Symbol, value: list })
    ))
      continue;
    if (!isReadByStar(mention)) {
      found = false;
      break;
    }
  }
  if (!found) return null;
  return namesOfLiteral(hir, properties);
}

function namesOfLiteral(hir: Pinned<FileInInArena>, properties: Span<PropId>): Pinned<Vec<SemaAtom>> | null {
  const from = properties.start;
  const end = (properties.start + properties.len) >>> 0;
  const all = pinned(new Vec<u32>());
  let found: boolean = true;
  for (let i = from; i < end; i++) {
    const property = propIdFrom(i);
    const kind = hir.props[property].kind;
    const propertyKey = fileInRuntimePropertyKey(hir, property);
    const atom = kind === PropKind.Init && propertyKey.kind === PropKeyKind.Name ? propertyKey.value : null;
    if (atom !== null) all.push(atom);
    if (atom === null) {
      found = false;
      break;
    }
  }
  return found ? all : null;
}

function findsForEachOfLists(input: InlineStarInput, name: SemaAtom): boolean {
  const builtinName = findName(input.atoms.bytes(name));
  const found = builtinName !== null ? aotBuiltinTableMember(BuiltinId.ArrayPrototype, builtinName) : null;
  if (found !== null && found.kind === MemberLookupKind.Found) {
    const member = found.value;
    if (canonicalId(member) === BuiltinId.ArrayPrototypeForEach) return true;
  }
  return false;
}

export function findInlineStars(input: InlineStarInput): Vec<Pinned<InlineStar>> {
  const { hir, bound, builtins } = input;
  const helpers = input.knownHelpers.file(input.file);
  if (helpers === null) return new Vec<Pinned<InlineStar>>();
  const found = pinned(new Vec<Pinned<InlineStar>>());
  const all = helpers.functions;
  for (const [function_, known] of all) {
    const shape = known.shape;
    let redefinesNames: boolean;
    switch (shape) {
      case Shape.ExportStarInline:
      case Shape.ExportStarInlineIfUnlisted:
      case Shape.ExportStarInLineDefinesGettersForNamesThatDiffer:
      case Shape.ExportStarInlineIfDifferent:
        redefinesNames = true;
        break;
      case Shape.ExportStarInlineIfMissing:
        redefinesNames = false;
        break;
      default:
        continue;
    }
    if (!known.reliesOnFacts) continue;
    const item = known.references.length === 1 ? known.references[0] : null;
    let list: u32 | null;
    let holder: u32;
    if (known.references.length === 1 && item !== null && item.kind === KnownReferenceKind.Holder) {
      const holder2 = item.symbol;
      list = null;
      holder = holder2;
    } else {
      const item = known.references.length === 2 ? known.references[0] : null;
      const knownItem = known.references.length === 2 ? known.references[1] : null;
      if (
        known.references.length === 2 &&
        item !== null &&
        item.kind === KnownReferenceKind.Holder &&
        knownItem !== null &&
        knownItem.kind === KnownReferenceKind.Holder
      ) {
        const list2 = item.symbol;
        const knownItemHolder = knownItem.symbol;
        list = list2;
        holder = knownItemHolder;
      } else {
        continue;
      }
    }
    const owner = bound.fns[function_].owner;
    if (owner.kind !== FnOwnerKind.Expr) continue;
    const callback = owner.value;
    const parentOfExpr = bound.parentOfExpr(callback);
    if (parentOfExpr.kind !== ParentKind.Expr) continue;
    const call = parentOfExpr.value;
    const kind = hir.exprs[call].kind;
    if (kind.kind !== ExprKindTag.Call) continue;
    const each = kind.value;
    const each2 = hir.calls[each];
    const kind2 = hir.exprs[each2.callee].kind;
    if (!(kind2.kind === ExprKindTag.Dot && kind2.chain === Chain.No)) continue;
    const { obj: keys, name } = kind2;
    const kind3 = hir.exprs[keys].kind;
    if (kind3.kind !== ExprKindTag.Call) continue;
    const listing = kind3.value;
    const listing2 = hir.calls[listing];
    if (
      each2.chain !== Chain.No ||
      each2.args.len !== 1 ||
      fileInIdAt(hir, each2.args, 0) !== callback ||
      !findsForEachOfLists(input, name) ||
      listing2.chain !== Chain.No ||
      listing2.args.len !== 1 ||
      builtins.builtinOfExpression(listing2.callee) !== BuiltinId.ObjectKeys ||
      !isCertain(builtins, BuiltinId.ObjectKeys) ||
      !isCertain(builtins, BuiltinId.ArrayPrototypeForEach)
    )
      continue;
    const holderName = fileInIdAt(hir, listing2.args, 0);
    const boundParentOfExpr = bound.parentOfExpr(call);
    if (boundParentOfExpr.kind !== ParentKind.Stmt) continue;
    const statement = boundParentOfExpr.value;
    if (
      hir.exprs[holderName].kind.kind !== ExprKindTag.Ident ||
      !equalsBinding(bound.binding(holderName), { kind: BindingTag.Symbol, value: holder })
    )
      continue;
    const kind4 = hir.stmts[statement].kind;
    if (!(kind4.kind === StmtKindTag.Expr && kind4.value === call)) continue;
    found.push(
      new InlineStar(statement, call, holder, holderName, list, redefinesNames, /* start */ hir.exprs[call].pos, hir.exprs[call].end),
    );
  }
  return found.moved();
}
