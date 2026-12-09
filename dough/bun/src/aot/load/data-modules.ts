"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, kept, startsWithText } from "../../../rust/bytes.ts";
import { caught, unreachable } from "../../../rust/core.ts";
import { positionFrom } from "../../../rust/lists.ts";
import { boxed } from "../../../rust/pointers.ts";
import { pinned, roomy } from "../../../rust/vec.ts";
import { letters } from "dough";
import type { LoadMessages } from "../diagnostics.ts";
import { DataFailure, type SourceFile, type SourceProvider, ThrownDataFailure } from "./source-provider.ts";
import { Kind0, Location } from "../../ast/index.ts";
import { Loader } from "../../ast/loader.ts";
import { cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { allocSliceCopy } from "../../model/alloc/mimalloc-arena.ts";
import { EntryKind, HashMap } from "../../model/std/collections/hash/map.ts";
import { type Interner, OfU32, type SemaAtom } from "../../sema/atom.ts";
import { skipTrivia } from "../../sema/check/spans.ts";
import { toNative } from "../../sema/driver/host.ts";
import {
  type ExprId,
  ExprKindTag,
  type IdList,
  type PropId,
  PropKind,
  type Span,
  StmtKindTag,
  UnOp,
  exprIdFrom,
  propIdFrom,
  propKeyName,
  stmtIdFrom,
} from "../../sema/hir.ts";
import {
  type DataModule,
  DataModuleKind,
  type DataValue,
  DataValueKind,
  type HostValue,
  moduleFromData,
} from "../../sema/hir-from-data.ts";
import type { FileInInArena } from "../../sema/node.ts";
import { summarize } from "../../sema/parser/summarize.ts";

class ParsedDataModule implements Value {
  constructor(
    readonly hir: Inline<Pinned<FileInInArena>>,
    readonly hostValues: Lasting<[ExprId, HostValue][]>,
    readonly webAssembly: Pinned<Buf> | null,
    readonly isCThatMayReachEngine: boolean,
    readonly failure: Pinned<Buf> | null,
    readonly failedAt: Location | null,
  ) {}
}

export function parseDataModule(
  provider: SourceProvider,
  messages: LoadMessages,
  source: SourceFile,
  atoms: Pinned<Interner>,
): Pinned<ParsedDataModule> {
  let failure: Pinned<Buf> | null = null as Pinned<Buf> | null;
  let failedAt: Location | null = null as Location | null;
  let module: DataModule | ThrownDataFailure;
  try {
    module = messages.withLogALogDataModule(log => {
      const result = caught(() => provider.parseData(source, atoms, log), ThrownDataFailure);
      if (result instanceof ThrownDataFailure && result.error === DataFailure.InvalidText) {
        const all = log.msgs.all();
        const first = positionFrom(0, all.length, i => all[i].kind === Kind0.Err);
        if (first !== null) {
          failure = Buf.of(cowDeref_U8s(log.msgs.room[first].data.text));
          const location = log.msgs.room[first].data.location;
          failedAt = location !== null ? location.clone() : null;
          for (const message of log.msgs.all()) {
            if (message.kind !== Kind0.Err) continue;
            message.kind = Kind0.Warn;
          }
          const old = log.errors;
          log.errors = 0;
          log.warnings = (log.warnings + old) >>> 0;
        }
      }
      for (const message of log.msgs.all()) {
        if (message.data.location !== null) continue;
        const native = toNative(source.path);
        message.data.location = new Location(
          /* file */ kept(native),
          /* namespace */ letters("file"),
          /* lineText */ null,
          /* length */ 0,
          /* offset */ 0,
          /* line */ 0,
          /* column */ 0,
        );
      }
      if (result instanceof ThrownDataFailure) throw result;
      return result;
    });
  } catch (e) {
    if (!(e instanceof ThrownDataFailure)) throw e;
    module = e;
  }
  const inPlaceOfFailed: DataModule = {
    kind: DataModuleKind.Value,
    default_: { kind: DataValueKind.Undefined },
    exportsKeys: false,
  };
  let dataModule: DataModule;
  try {
    if (module instanceof ThrownDataFailure) throw module;
    dataModule = module;
  } catch (e) {
    if (!(e instanceof ThrownDataFailure)) throw e;
    dataModule = inPlaceOfFailed;
  }
  const dataModuleModuleFromData = moduleFromData(dataModule, atoms);
  const file = dataModuleModuleFromData.file;
  const hostValues = dataModuleModuleFromData.hostValues;
  // The run time finds compiled WebAssembly by its bytes, whatever read them.
  const isWebAssembly =
    !(module instanceof ThrownDataFailure) &&
    (source.loader === Loader.Wasm ||
      (source.loader === Loader.File && startsWithText(source.contents, "\u0000asm\u0001\u0000\u0000\u0000")));
  return new ParsedDataModule(
    /* hir */ file.moved(),
    hostValues,
    isWebAssembly ? Buf.of(source.contents) : null,
    /* isCThatMayReachEngine */ !(module instanceof ThrownDataFailure) &&
      module.kind === DataModuleKind.CompiledC &&
      module.functions === null,
    failure,
    failedAt,
  );
}

export function parseJson(text: Bytes, atoms: Pinned<Interner>): DataValue | null {
  if (skipTrivia(text, 0) === text.length) return null;
  const hir = summarize(letters("/value.json"), null, text, atoms, false, false, false);
  if (hir.hasErrors || hir.hasParseDiagnostics) return null;
  const jsonValue = computeJsonValue(hir);
  if (jsonValue === null) return null;
  const box = boxed(jsonValue);
  return box.value;
}

function computeJsonValue(hir: Pinned<FileInInArena>): DataValue | null {
  const range = hir.body.range();
  const all = hir.ids;
  const [from, to] = range;
  let root: u32 | null = null;
  for (let i = from; i < to; i++) {
    const statement = stmtIdFrom(all[i]);
    const kind = hir.stmts[statement].kind;
    const exprId = kind.kind === StmtKindTag.ExportAssign || kind.kind === StmtKindTag.Expr ? kind.value : null;
    if (exprId !== null) {
      root = exprId;
      break;
    }
  }
  if (root === null) return null;
  const values = pinned(roomy<DataValue | null>(hir.exprs.length));
  for (const expr of hir.exprs) {
    const kind = expr.kind;
    let value: DataValue | null;
    matched: {
      switch (kind.kind) {
        case ExprKindTag.Null:
          value = { kind: DataValueKind.Null };
          break;
        case ExprKindTag.True:
          value = { kind: DataValueKind.Boolean, value: true };
          break;
        case ExprKindTag.False:
          value = { kind: DataValueKind.Boolean, value: false };
          break;
        case ExprKindTag.Number: {
          const index = kind.value;
          value = { kind: DataValueKind.Number, value: hir.numbers[index] };
          break;
        }
        case ExprKindTag.String: {
          const text = kind.value;
          value = { kind: DataValueKind.String, value: text };
          break;
        }
        case ExprKindTag.Unary:
          switch (kind.op) {
            case UnOp.Minus: {
              const operand = kind.operand;
              const dataValue = computedValue(values.all(), operand);
              if (dataValue !== null && dataValue.kind === DataValueKind.Number) {
                const number = dataValue.value;
                value = { kind: DataValueKind.Number, value: -number };
              } else {
                value = null;
              }
              break matched;
            }
            default:
              value = null;
              break matched;
          }
          unreachable();
        case ExprKindTag.Array:
          value = collectArrayItems(hir, kind.value, values.all());
          break;
        case ExprKindTag.Object: {
          const props = kind.value;
          value = collectObjectEntries(hir, props, values.all());
          break;
        }
        case ExprKindTag.Missing:
        case ExprKindTag.Ident:
        case ExprKindTag.PrivateIdentifier:
        case ExprKindTag.This:
        case ExprKindTag.Super:
        case ExprKindTag.BigInt:
        case ExprKindTag.Regex:
        case ExprKindTag.Template:
        case ExprKindTag.TaggedTemplate:
        case ExprKindTag.Fn:
        case ExprKindTag.Class:
        case ExprKindTag.Dot:
        case ExprKindTag.Index:
        case ExprKindTag.Call:
        case ExprKindTag.New:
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
          value = null;
          break;
      }
    }
    values.push(value);
  }
  return computedValue(values.all(), root);
}

function computedValue(values: Lasting<(DataValue | null)[]>, expr: ExprId): DataValue | null {
  "use inline";
  if (expr >= values.length) return null;
  return values[expr];
}

function collectArrayItems(hir: Pinned<FileInInArena>, items: IdList<ExprId>, values: Lasting<(DataValue | null)[]>): DataValue | null {
  const itemValues = pinned(roomy<DataValue>(items.len));
  const range = items.range();
  const all = hir.ids;
  const [from, to] = range;
  for (let i = from; i < to; i++) {
    const item = exprIdFrom(all[i]);
    const dataValue = computedValue(values, item);
    if (dataValue === null) return null;
    itemValues.push(dataValue);
  }
  return { kind: DataValueKind.Array, value: allocSliceCopy<DataValue>(itemValues.all()) };
}

function collectObjectEntries(hir: Pinned<FileInInArena>, props: Span<PropId>, values: Lasting<(DataValue | null)[]>): DataValue | null {
  const entries = pinned(roomy<[u32, DataValue]>(props.len));
  const entryIndexes = pinned(HashMap.default2<SemaAtom, usize, typeof OfU32>(OfU32));
  entryIndexes.reserve(props.len);
  const from = props.start;
  const end = (props.start + props.len) >>> 0;
  for (let i = from; i < end; i++) {
    const prop = propIdFrom(i);
    const prop2 = hir.props[prop];
    if (prop2.kind !== PropKind.Init) return null;
    const key = propKeyName(prop2.key);
    if (key === null) return null;
    const value = computedValue(values, prop2.value);
    if (value === null) return null;
    const entry = entryIndexes.entry(key);
    if (entry.kind === EntryKind.Occupied) {
      const index = entry.value;
      const at = index.rows.values.room[index.at];
      entries.room[at] = [entries.room[at][0], value];
    } else {
      const index = entry.value;
      index.rows.add(index.hash, index.key, entries.length);
      entries.push([key, value]);
    }
  }
  return { kind: DataValueKind.Object, value: allocSliceCopy<[SemaAtom, DataValue]>(entries.all()) };
}
