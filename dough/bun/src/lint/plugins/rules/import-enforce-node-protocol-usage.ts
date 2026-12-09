"use on demand";
"use among threads";
import { concat, stripPrefix } from "../../../../rust/buf.ts";
import { type Bytes, isAsciiDigit } from "../../../../rust/bytes.ts";
import { saturatingAddU32, saturatingMulU32 } from "../../../../rust/integers.ts";
import { pinned } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import { split } from "../../../bun-core/string/immutable.ts";
import { wtf8OffsetOfUtf16Index } from "../../../bun-core/string/immutable/wtf8-text.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import { settings, slice } from "../../ast/index.ts";
import { type Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import type { Cx } from "../../context.ts";
import { fixerRemove, fixerReplace } from "../../fix.ts";
import { optionsStr } from "../../options.ts";
import { Settings } from "../import-settings.ts";
import { staticRequire } from "../module-visitor.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { Span } from "../../span.ts";
import { REQUIRE_BIT } from "../../tables.ts";
import { isBuiltinModule, isBuiltinModuleIn } from "../../utils/node.ts";
import { ExprTag } from "../../../sema/hir.ts";
import { type Json, jsonAsStr } from "../../../sema/json.ts";

const DECLARATIONS: [StmtTag, StmtTag] = [StmtTag.Import, StmtTag.ExportNamed];
const ON_TABLE_7: Lasting<StmtTag[]> = [DECLARATIONS[0], DECLARATIONS[1]];

/** Enforce either using, or omitting, the `node:` protocol when importing Node.js builtin modules. */
export class EnforceNodeProtocolUsage implements Value {
  constructor(readonly isNever: boolean) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.Import, "enforce-node-protocol-usage", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Call, ExprTag.ImportCall]).withStmts(ON_TABLE_7);
  }

  static new(options: Lasting<Json[]>): EnforceNodeProtocolUsage {
    "use inline";
    return new EnforceNodeProtocolUsage(optionsStr(options, 0) === "never");
  }

  narrow(file: File): On {
    const on = pinned(On.new().withExprs([ExprTag.ImportCall]).withStmts(ON_TABLE_7));
    if (mentionsBit(file, REQUIRE_BIT)) return on.withExprs([ExprTag.Call]);
    return on.copy();
  }

  start(file: File): [u32, u32, u32] | null | undefined {
    const nodeVersion = Settings.new(settings(file)).nodeVersion();
    if (nodeVersion === null) return null;
    // Upstream throws if the setting isn't a valid version.
    const versionText2 = jsonAsStr(nodeVersion);
    if (versionText2 === null) return undefined;
    const version = versionOf(versionText2);
    if (version === null) return undefined;
    return version;
  }

  onExpr(node: Expr, cx: Pinned<Cx<EnforceNodeProtocolUsage, [u32, u32, u32] | null>>): void {
    const kind = node.kind();
    const src =
      kind.kind === ExprKindTag.Call && !kind.value.isOptional()
        ? staticRequire(kind.value)
        : kind.kind === ExprKindTag.ImportCall
          ? kind.args.first(Expr)
          : null;
    if (src !== null) {
      const moduleName = src.asString();
      if (moduleName !== null) this.checkAndReport(src.span(), moduleName.bytes(), cx);
    }
  }

  onStmt(node: Stmt, cx: Pinned<Cx<EnforceNodeProtocolUsage, [u32, u32, u32] | null>>): void {
    const kind = node.kind();
    const moduleName =
      kind.kind === StmtKindTag.Import ? kind.value.spec() : kind.kind === StmtKindTag.ExportNamed ? kind.value.spec() : null;
    if (moduleName !== null) {
      const src = node.moduleSpecifierSpan();
      if (src !== null) this.checkAndReport(src, moduleName.bytes(), cx);
    }
  }

  checkAndReport(src: Span, moduleName: Bytes, cx: Pinned<Cx<EnforceNodeProtocolUsage, [u32, u32, u32] | null>>): void {
    const firstCharacterIndex = (src.start + 1) >>> 0;
    const actualModuleName = stripPrefix(moduleName, "node:");
    if (actualModuleName !== null) {
      if (this.isNever && (cx.state !== null ? isBuiltinModuleIn(actualModuleName, cx.state) : isBuiltinModule(actualModuleName))) {
        const gone = pinned(
          cx
            .report(src, FORBID_NODE_PROTOCOL)
            .data("moduleName", actualModuleName)
            .fix(fixer => {
              // Upstream removes five characters of the source, whatever they are: `"\x6eode:fs"`.
              const sourceText = slice(fixer, Span.new(firstCharacterIndex, src.end));
              const length = wtf8OffsetOfUtf16Index(sourceText, 5) >>> 0;
              return pinned(fixerRemove(fixer, Span.new(firstCharacterIndex, (firstCharacterIndex + length) >>> 0)));
            }),
        );
        gone.drop();
        return;
      }
    }
    if (
      actualModuleName === null &&
      !this.isNever &&
      (cx.state !== null ? isBuiltinModuleIn(moduleName, cx.state) : isBuiltinModule(moduleName))
    ) {
      const name = concat(letters("node:"), moduleName).bytes();
      const nodeVersion = cx.state;
      if (nodeVersion !== null ? isBuiltinModuleIn(name, nodeVersion) : isBuiltinModule(name)) {
        const gone = pinned(
          cx
            .report(src, REQUIRE_NODE_PROTOCOL)
            .data("moduleName", moduleName)
            .fix(fixer => pinned(fixerReplace(fixer, Span.empty(firstCharacterIndex), "node:"))),
        );
        gone.drop();
      }
    }
  }
}

const REQUIRE_NODE_PROTOCOL: Message = Message.new("", "Prefer `node:{{moduleName}}` over `{{moduleName}}`.");
const FORBID_NODE_PROTOCOL: Message = Message.new("", "Prefer `{{moduleName}}` over `node:{{moduleName}}`.");

/** `/^[0-9]+\.[0-9]+\.[0-9]+$/` */
function versionOf(versionText: Bytes): [u32, u32, u32] | null {
  const left = split(versionText, letters("."));
  let found: u32 | null | undefined = undefined;
  for (let part = left.iteratorNext(); part !== null; part = left.iteratorNext()) {
    const isNumber = part.length !== 0 && part.every(x => isAsciiDigit(x));
    if (isNumber) {
      let sum: u32 = 0;
      for (const item of part) sum = saturatingAddU32(saturatingMulU32(sum, 10), (item - ch("0")) & 255);
      found = sum;
    } else {
      found = null;
    }
    break;
  }
  if (found === undefined) return null;
  if (found === null) return null;
  let found2: u32 | null | undefined = undefined;
  for (let part = left.iteratorNext(); part !== null; part = left.iteratorNext()) {
    const isNumber = part.length !== 0 && part.every(x => isAsciiDigit(x));
    if (isNumber) {
      let sum: u32 = 0;
      for (const item of part) sum = saturatingAddU32(saturatingMulU32(sum, 10), (item - ch("0")) & 255);
      found2 = sum;
    } else {
      found2 = null;
    }
    break;
  }
  if (found2 === undefined) return null;
  if (found2 === null) return null;
  let found3: u32 | null | undefined = undefined;
  for (let part = left.iteratorNext(); part !== null; part = left.iteratorNext()) {
    const isNumber = part.length !== 0 && part.every(x => isAsciiDigit(x));
    if (isNumber) {
      let sum: u32 = 0;
      for (const item of part) sum = saturatingAddU32(saturatingMulU32(sum, 10), (item - ch("0")) & 255);
      found3 = sum;
    } else {
      found3 = null;
    }
    break;
  }
  if (found3 === undefined) return null;
  if (found3 === null) return null;
  let found4: u32 | null | undefined = undefined;
  for (let part = left.iteratorNext(); part !== null; part = left.iteratorNext()) {
    const isNumber = part.length !== 0 && part.every(x => isAsciiDigit(x));
    if (isNumber) {
      let sum: u32 = 0;
      for (const item of part) sum = saturatingAddU32(saturatingMulU32(sum, 10), (item - ch("0")) & 255);
      found4 = sum;
    } else {
      found4 = null;
    }
    break;
  }
  return found4 === undefined ? [found, found2, found3] : null;
}
