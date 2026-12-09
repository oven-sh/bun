"use on demand";
"use among threads";
import { stripPrefix } from "../../../../rust/buf.ts";
import { type Bytes, bytesNear } from "../../../../rust/bytes.ts";
import { numberFract, usizeOfFloat } from "../../../../rust/formatting.ts";
import { parseUsize } from "../../../../rust/integers.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { isUtf8 } from "../../../../simd/utf8.ts";
import { latin1, letters } from "dough";
import { split } from "../../../bun-core/string/immutable.ts";
import type { Expr } from "../../ast/expr.ts";
import { settings } from "../../ast/index.ts";
import type { Name } from "../../ast/name.ts";
import type { Cx } from "../../context.ts";
import { fixerReplace } from "../../fix.ts";
import { objectObject, objectStr, optionsObject } from "../../options.ts";
import { staticPropertyName } from "../../oxlint/ast-util.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { findName, mentionsBit } from "../../source.ts";
import { REQUIRE_BIT } from "../../tables.ts";
import { bitOfName } from "../../../model/lint/source.ts";
import { ExprTag } from "../../../sema/hir.ts";
import { type Json, JsonKind, jsonGet } from "../../../sema/json.ts";

const JEST_BIT: u32 = bitOfName("jest");

/** Disallow Jest functions that have been deprecated, renamed, or replaced. */
export class NoDeprecatedFunctions implements Value {
  constructor(
    /** Jest's major version. */
    readonly version: usize,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Jest, "no-deprecated-functions", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Dot, ExprTag.Index]);
  }

  static new(options: Lasting<Json[]>): NoDeprecatedFunctions {
    "use inline";
    const version = objectStr(objectObject(optionsObject(options, 0), "jest"), "version");
    const x = version !== null ? major(bytesNear(version)) : null;
    return new NoDeprecatedFunctions(x ?? 29);
  }

  start(file: File): Pinned<Vec<Name>> | null {
    if (!mentionsBit(file, JEST_BIT) && !mentionsBit(file, REQUIRE_BIT)) return null;
    const names = pinned(new Vec<Name>(72));
    for (const item of DEPRECATED_FUNCTIONS) {
      const name = findName(file, item[0]);
      if (name === null) continue;
      names.push(name);
    }
    return names.length !== 0 ? names : null;
  }

  onExpr(node: Expr, cx: Pinned<Cx<NoDeprecatedFunctions, Pinned<Vec<Name>>>>): void {
    const memberName = node.memberName();
    let holds: boolean;
    if (memberName !== null) {
      const name = memberName.name;
      holds = cx.state.all().some(other => other.eq2(name));
    } else {
      holds = true;
    }
    if (holds) {
      const property = staticPropertyName(node);
      if (property !== null) {
        let found: [string, usize, string, string] | null = null;
        for (const item of DEPRECATED_FUNCTIONS) {
          if (property.is(item[0])) {
            found = item;
            break;
          }
        }
        if (found !== null) {
          const [property, baseVersion, object, replacement] = found;
          const it = node.object();
          if (
            it !== null &&
            it.isIdent(object) &&
            !it.isParenthesized() &&
            !node.isJsxTagName() &&
            !node.isInTypeQuery() &&
            (jestVersion(cx.base.file) ?? this.version) >= baseVersion
          ) {
            const gone = pinned(
              cx
                .report(node, DEPRECATED_FUNCTION)
                .data("deprecated", `${object}.${property}`)
                .data("new", replacement)
                .fix(fixer => pinned(fixerReplace(fixer, node, replacement))),
            );
            gone.drop();
          }
        }
      }
    }
  }
}

const DEPRECATED_FUNCTION: Message = Message.new("", '"{{deprecated}}" has been deprecated in favor of "{{new}}"');

/** (property, major version that deprecated it, object it belongs to, replacement) */
const DEPRECATED_FUNCTIONS: Lasting<[string, usize, string, string][]> = [
  ["resetModuleRegistry", 15, "jest", "jest.resetModules"],
  ["addMatchers", 17, "jest", "expect.extend"],
  ["requireMock", 21, "require", "jest.requireMock"],
  ["requireActual", 21, "require", "jest.requireActual"],
  ["runTimersToTime", 22, "jest", "jest.advanceTimersByTime"],
  ["genMockFromModule", 26, "jest", "jest.createMockFromModule"],
];

/** Returns the `29` in `29.1.0`. */
function major(version: Bytes): usize | null {
  const parts = split(version, letters(".")).next();
  if (parts === null) return null;
  if (!isUtf8(parts)) return null;
  return parseUsize(latin1(parts), 10);
}

/** Reads `settings.jest.version`, which can be `29`, `"29.1.0"` or `"v29.1.0"`. */
function jestVersion(file: File): usize | null {
  const json = jsonGet(settings(file), letters("jest"));
  if (json === null) return null;
  const version = jsonGet(json, letters("version"));
  if (version === null) return null;
  if (version.kind === JsonKind.String) {
    const version2 = version.value;
    return major(stripPrefix(version2.bytes(), "v") ?? version2.bytes());
  }
  if (version.kind === JsonKind.Number) {
    const version2 = version.value;
    if (version2 >= 0 && numberFract(+version2) === 0) return usizeOfFloat(version2);
  }
  return null;
}
