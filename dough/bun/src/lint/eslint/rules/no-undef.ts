"use on demand";
"use among threads";
import { Buf, orderOfBytes } from "../../../../rust/buf.ts";
import type { Bytes } from "../../../../rust/bytes.ts";
import { asUtf8 } from "../../../../rust/highway.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { bitOf } from "dough";
import { sortSliceByCachedKey } from "../../../collections/index-sort.ts";
import { u32Cmp } from "../../../common/answers.ts";
import type { Name } from "../../ast/name.ts";
import { nodeFile } from "../../ast/node.ts";
import { StmtTag } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { Global } from "../../language.ts";
import { isDeclaredByTypes } from "../../linter/globals/inferred.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { UnresolvedOrder } from "../../oxlint/hash-order.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Reference, SemanticSymbol, globalNamed, referenceList, variables } from "../../semantic/index.ts";
import { ByName } from "../../source.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { configGlobalsInOrder } from "../../../model/lint/linter/globals.ts";
import { HashMap, OfHashMapHashMapU32U8FxBuildHasher } from "../../../model/std/collections/hash/map.ts";
import { distanceOfCandidate, runesOf } from "../../../sema/check/regexp-scanner.ts";
import { UnOp } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";
import { OfU32 as ManualsOfU32 } from "../../../common/manuals.ts";

/** Disallow the use of undeclared variables unless mentioned in `/*global * /` comments. */
export class NoUndef implements Value {
  constructor(readonly considersTypeof: boolean) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("no-undef", Kind.Problem).recommended().reportsAtTheEnd().hints();
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new(options: Lasting<Json[]>): NoUndef {
    "use inline";
    return new NoUndef(objectBoolOr(optionsObject(options, 0), "typeof", false));
  }

  finish(cx: Pinned<Cx<NoUndef>>): void {
    // oxlint doesn't report a name that may refer to a type. And in oxc, only an expression and the `a` of
    // `export { a }` reference a variable, not the `a` of `import b = a.c`, `export as namespace a`, `a is T` or
    // `<a:b />`.
    const isOxlint = cx.base.file.language.isOxlint;
    const file = cx.base.file;
    // Bit flags: a name's global variable can be used as a value, and as a type.
    const forValue = 1 as u8;
    const forType = 2 as u8;
    const globals = pinned(
      ByName.default<u8, typeof OfHashMapHashMapU32U8FxBuildHasher, Buf>(OfHashMapHashMapU32U8FxBuildHasher, () =>
        HashMap.default2_3<u32, typeof ManualsOfU32>(ManualsOfU32),
      ),
    );
    // With no config file, a name that the file tests with `typeof` isn't reported anywhere in it. The author knows
    // it may be missing: `if (typeof define === "function" && define.amd) define(factory);`
    const trustsTypeof = cx.base.file.language.hasNoForeignConfig && !this.considersTypeof;
    let tested: Pinned<Vec<Name>> | null = null;
    const found = pinned(new Vec<Reference>());
    const all = referenceList(file).unresolved();
    const list = referenceList(file).all.all();
    for (const item of all) {
      const reference = new Reference(file, list[item]);
      let holds = isOxlint;
      if (holds) {
        holds = reference.isType() && reference.expr()?.isParenthesized() !== true;
        if (!holds) {
          const e = reference.expr();
          if (e === null) {
            holds = reference.node().kind !== NodeKind.ExportSpec;
          } else {
            // The `a` of `export default a` can be a type, in JavaScript too.
            holds = !e.isParenthesized();
            if (holds) {
              const parent = e.parent();
              holds = parent.kind === NodeKind.Stmt && parent.value.tag() === StmtTag.ExportDefault;
            }
          }
        }
      }
      if (holds || (!this.considersTypeof && hasTypeofOperator(reference))) continue;
      const name = reference.getName();
      const global = globals.getOrInsertWithU8(name, () => {
        const global2 = globalNamed(file, name);
        if (global2 !== null) return (bitOf(global2.accepts(false)) * forValue) | (bitOf(global2.accepts(true)) * forType);
        return 0;
      });
      // `reference.global().isSome()`
      if ((reference.isValue() && (global & forValue) !== 0) || (reference.isType() && (global & forType) !== 0)) continue;
      if (isDeclaredByTypes(file, name.bytes())) continue;
      if (trustsTypeof) {
        if (tested === null) {
          tested = null;
          const unresolved = referenceList(file).unresolved();
          const list = referenceList(file).all.all();
          const vec = pinned(new Vec<Name>());
          for (const item of unresolved) {
            const reference = new Reference(file, list[item]);
            if (!hasTypeofOperator(reference)) continue;
            vec.push(reference.getName());
          }
          tested = vec;
        }
        if (tested.all().some(other => other.eq2(name))) continue;
      }
      found.push(reference);
    }
    // oxlint's rule iterates over oxc's table of unresolved references, name by name.
    if (isOxlint && found.length > 1) {
      const order = UnresolvedOrder.new(file);
      // The sort is stable, so references to the same name stay in source order.
      sortSliceByCachedKey(found.all(), it => order.rank(it.getName()), u32Cmp);
    }
    for (const reference of found.all()) {
      cx.reportReference(reference, UNDEF)
        .data("name", reference.getName())
        .hintWith(() => hint(reference))
        .drop();
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const UNDEF: Message = Message.new("undef", "'{{name}}' is not defined.");

/** ESLint's `hasTypeOfOperator`. */
function hasTypeofOperator(reference: Reference): boolean {
  const expr = reference.expr();
  const node = expr !== null ? expr.parent() : null;
  if (node !== null && node.kind === NodeKind.Expr) {
    const parent = node.value;
    if (parent.unaryOp() === UnOp.Typeof) return true;
  }
  return false;
}

/** Globals that `bun test` defines in test files. */
const BUN_TEST_GLOBALS: Lasting<string[]> = [
  "afterAll",
  "afterEach",
  "beforeAll",
  "beforeEach",
  "describe",
  "expect",
  "it",
  "jest",
  "mock",
  "spyOn",
  "test",
  "vi",
];

function hint(reference: Reference): string {
  const name = reference.getName();
  const language = nodeFile(reference.node()).language;
  if (name.isAny(BUN_TEST_GLOBALS)) return 'With bun test, import it from "bun:test".';
  const globals = pinned(configGlobalsInOrder(language));
  const all = globals.all();
  const iterator = pinned(reference.scope().chain());
  const name2 = name.bytes();
  const nameRunes = pinned(runesOf(name2));
  let bestDistance: number = Math.floor(+(nameRunes.length * 0.4)) + 0.9;
  let best: Bytes | null = null;
  for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
    const file = next.file;
    const [from, end]: [usize, usize] = variables(file).rangeOfScope(next.id);
    for (let i = from; i < end; i++) {
      const candidate = SemanticSymbol.at(file, i >>> 0)
        .getName()
        .bytes();
      const distance = distanceOfCandidate([name2, nameRunes.all()], candidate, bestDistance);
      if (distance === null) continue;
      if (distance < bestDistance) {
        bestDistance = distance;
        best = candidate as Bytes | null;
      } else {
        if (best === null || orderOfBytes(candidate, best) < 0) best = candidate as Bytes | null;
      }
    }
  }
  for (const candidate of all) {
    if (candidate[1] === Global.Off) continue;
    const candidate2 = cowDeref_U8s(candidate[0]);
    const distance = distanceOfCandidate([name2, nameRunes.all()], candidate2, bestDistance);
    if (distance === null) continue;
    if (distance < bestDistance) {
      bestDistance = distance;
      best = candidate2;
    } else {
      if (best === null || orderOfBytes(candidate2, best) < 0) best = candidate2;
    }
  }
  if (best !== null) {
    return `Did you mean "${asUtf8(best)}"?`;
  }
  return "If it's a global, declare it in [lint.globals] in bunfig.toml.";
}
