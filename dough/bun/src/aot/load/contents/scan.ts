"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import type { Bytes } from "../../../../rust/bytes.ts";
import { Vec, pinned, vecOf } from "../../../../rust/vec.ts";
import { letters } from "dough";
import type { BuiltinNames } from "../../builtins/names.ts";
import type { ResolvedBuiltins } from "../../builtins/resolve.ts";
import { FileContents } from "../contents.ts";
import {
  contentsScanFinishNames,
  contentsScanLookAtCall,
  contentsScanLookAtKey,
  contentsScanLookAtKeys,
  contentsScanLookAtKeysOfClasses,
  contentsScanLookAtSite,
  contentsScanLookAtText,
  contentsScanLookAtTextInData,
  findModulesSpelledAsKeysInData,
  findModulesSpelledInData,
} from "./load-names.ts";
import { ContentsScan, type WorkerStart } from "./worker-entries.ts";
import type { RuntimeModules } from "../runtime-modules.ts";
import type { BuiltinId } from "../../../codegen/aot-builtin-ids.ts";
import {
  type ExportLookup,
  ExportLookupKind,
  canonicalId,
  findExport,
  findName,
  global,
  moduleBySpecifier,
  namespaceOf,
} from "../../../codegen/aot-builtin-table.ts";
import { u32AndExprIdAndExprIdCmpOrd2 } from "../../../common/answers.ts";
import { ConstantKind, DecisionKind, FoldedValueKind, getValueOfConstant, getValueOfFoldedValue } from "../../../sema/fold.ts";
import { BinOp, type ExprId, type ExprKind, ExprKindTag, PropKeyKind, fileInIdAt, fileInTemplateTexts } from "../../../sema/hir.ts";
import { DataValueKind } from "../../../sema/hir-from-data.ts";
import type { FileInInArena } from "../../../sema/node.ts";
import type { FinishedFile } from "../../../sema/resolve/code-host.ts";
import { sharedSortUnstableByKey } from "../../../sema/util.ts";

export class ScanInput implements Value {
  constructor(
    public builtinNames: Pinned<BuiltinNames>,
    readonly runtimeModules: Pinned<RuntimeModules>,
    readonly runsTests: boolean,
    readonly loadsCodeFromDisk: boolean,
    readonly isFile: (a: Bytes) => boolean,
    readonly isData: (a: Bytes) => boolean,
    readonly findPathAtRunTime: (a: usize | null) => Pinned<Buf>,
    readonly seesBackslashes: boolean | null,
    readonly writeUrl: (a: Bytes, b: Bytes | null) => Pinned<Buf> | null,
  ) {}
}

class WorkerConstructors implements Value {
  constructor(
    readonly global: BuiltinId | null,
    readonly ofNode: BuiltinId | null,
  ) {}

  static find(): WorkerConstructors {
    const name = findName(letters("Worker"));
    const threads = moduleBySpecifier(letters("node:worker_threads"));
    const ofNode: ExportLookup =
      name !== null && threads !== null ? findExport(namespaceOf(threads), name) : { kind: ExportLookupKind.Unlisted };
    const id = name !== null ? global(name) : null;
    const builtinId = id !== null ? canonicalId(id) : null;
    const ofNodeBuiltinId: BuiltinId | null = ofNode.kind === ExportLookupKind.Found ? canonicalId(ofNode.value) : null;
    return new WorkerConstructors(builtinId, ofNodeBuiltinId);
  }

  has(builtin: BuiltinId): boolean {
    "use inline";
    const object: BuiltinId | null = canonicalId(builtin);
    return object === this.global || object === this.ofNode;
  }
}

function isMadeFromData(hir: Pinned<FileInInArena>): boolean {
  return hir.sourceLen === 0;
}

function contentsScanLookAtFoldedText(self: Pinned<ContentsScan>, expression: ExprId): void {
  const hir = self.request.hir;
  const constant = self.request.analysis.decisions.constant(hir, expression);
  if (
    (constant.kind === FoldedValueKind.Constant && constant.value.kind === ConstantKind.String) ||
    (constant.kind === FoldedValueKind.ConstantOutsideDeadZone && constant.value.kind === ConstantKind.String)
  ) {
    const text = getValueOfConstant(getValueOfFoldedValue(constant));
    contentsScanLookAtText(self, expression, text);
  }
}

function contentsScanLookAtFoldedData(self: Pinned<ContentsScan>, expression: ExprId): void {
  const decision = self.request.analysis.decisions.decision(expression);
  if (decision.kind !== DecisionKind.Data) return;
  const data = decision.value;
  const pending = pinned(vecOf([data]));
  while (pending.length > 0) {
    const value = pending.pop();
    switch (value.kind) {
      case DataValueKind.String: {
        const text = value.value;
        contentsScanLookAtTextInData(self, text);
        break;
      }
      case DataValueKind.Array:
        pending.add(value.value);
        break;
      case DataValueKind.Object: {
        const properties = value.value;
        for (const [key, value] of properties) {
          contentsScanLookAtKey(self, { kind: PropKeyKind.Name, value: key });
          pending.push(value);
        }
        break;
      }
      case DataValueKind.Undefined:
      case DataValueKind.Null:
      case DataValueKind.Boolean:
      case DataValueKind.Number:
      case DataValueKind.BigInt:
      case DataValueKind.Temporal:
        break;
    }
  }
}

function contentsScanLookAtExpression(
  self: Pinned<ContentsScan>,
  expression: ExprId,
  kind: ExprKind,
  constructors: WorkerConstructors,
): void {
  const hir = self.request.hir;
  switch (kind.kind) {
    case ExprKindTag.String: {
      const text = kind.value;
      contentsScanLookAtText(self, expression, text);
      return;
    }
    case ExprKindTag.Template: {
      const exprs = kind.exprs;
      if (exprs.isEmpty()) {
        contentsScanLookAtText(self, expression, fileInIdAt(hir, fileInTemplateTexts(hir, exprs), 0));
        return;
      }
      contentsScanLookAtFoldedText(self, expression);
      return;
    }
    case ExprKindTag.Binary:
      if (kind.op === BinOp.Add) {
        contentsScanLookAtFoldedText(self, expression);
        return;
      }
      return;
    case ExprKindTag.New:
      self.lookAtConstruction(expression);
      return;
    case ExprKindTag.Assign: {
      const op = kind.op !== 255 ? (kind.op as BinOp) : null;
      self.lookAtPathStored(op, kind.target);
      return;
    }
    case ExprKindTag.Object: {
      const properties = kind.value;
      contentsScanLookAtKeys(self, properties);
      return;
    }
    case ExprKindTag.Call: {
      const call = kind.value;
      contentsScanLookAtFoldedText(self, expression);
      contentsScanLookAtFoldedData(self, expression);
      contentsScanLookAtCall(self, expression, call);
      if (hir.exprs[hir.calls[call].callee].kind.kind === ExprKindTag.Super) {
        self.lookAtConstruction(expression);
        return;
      }
      return;
    }
    case ExprKindTag.Ident:
    case ExprKindTag.Dot:
    case ExprKindTag.Index: {
      contentsScanLookAtFoldedText(self, expression);
      const builtin = self.findBuiltinThatMayBeNamed(expression);
      if (builtin !== null && constructors.has(builtin)) {
        self.lookAtNameOfWorkerConstructor(expression);
        return;
      }
      return;
    }
    case ExprKindTag.Missing:
    case ExprKindTag.PrivateIdentifier:
    case ExprKindTag.This:
    case ExprKindTag.Super:
    case ExprKindTag.Null:
    case ExprKindTag.True:
    case ExprKindTag.False:
    case ExprKindTag.Number:
    case ExprKindTag.BigInt:
    case ExprKindTag.Regex:
    case ExprKindTag.TaggedTemplate:
    case ExprKindTag.Array:
    case ExprKindTag.Fn:
    case ExprKindTag.Class:
    case ExprKindTag.Unary:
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

export function scanFile(
  request: Pinned<FinishedFile>,
  builtins: Pinned<ResolvedBuiltins>,
  input: Pinned<ScanInput>,
): Pinned<FileContents> {
  const { hir, analysis } = request;
  if (isMadeFromData(hir)) {
    const found = FileContents.default();
    found.names.writtenAsValues.become(findModulesSpelledInData(request, input));
    found.names.writtenAsKeys.become(findModulesSpelledAsKeysInData(request, input));
    return found;
  }
  const scan = pinned(
    new ContentsScan(
      request,
      builtins,
      input,
      /* found */ FileContents.default().moved(),
      /* holdersOfOwnFile */ new Vec<u32>(),
      /* levelsAboveRoot */ null,
      /* exportedNames */ null,
      /* writtenNames */ null,
    ),
  );
  const end = analysis.importSites.length;
  for (let index = 0; index < end; index++) {
    contentsScanLookAtSite(scan, index);
    scan.lookAtNameAskedOfResolver(index);
  }
  const constructors = WorkerConstructors.find();
  const all = hir.exprs;
  const count = all.length;
  for (let i = 0; i < count; i++) {
    const node = all[i];
    if (!analysis.decisions.isDeadExpr(i)) contentsScanLookAtExpression(scan, i, node.kind, constructors);
  }
  scan.lookAtNamesOfOwnFile();
  scan.lookAtPathsWrittenFromOwnFolder();
  scan.lookAtLoadsOfWorkerThreads();
  scan.lookAtConstructionsBehindModuleHandedOn();
  contentsScanLookAtKeysOfClasses(scan);
  contentsScanFinishNames(scan);
  const starts = scan.found.workerStarts;
  sharedSortUnstableByKey(
    starts.all(),
    (start: Pinned<WorkerStart>): [u32, ExprId, ExprId] => [hir.exprs[start.at].pos, start.at, start.nameNode],
    u32AndExprIdAndExprIdCmpOrd2,
  );
  starts.dedup((x, y) => x.equals(y));
  return scan.found;
}
