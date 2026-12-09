"use on demand";
"use among threads";
import { Buf, listed } from "../../../rust/buf.ts";
import { type Bytes, cut, isSame } from "../../../rust/bytes.ts";
import { orderOf, unreachable } from "../../../rust/core.ts";
import { orderOfOptions } from "../../../rust/formatting.ts";
import { type One, oneOf } from "../../../rust/pointers.ts";
import { Records } from "../../../rust/records.ts";
import { Vec, filled, partitionPoint, pinned, vecOf } from "../../../rust/vec.ts";
import { ch, letters, subarray } from "dough";
import { indexOf } from "../../bun-core/string/immutable.ts";
import { jsWhitespaceLen, jsWhitespaceLenBack } from "../../bun-core/string/immutable/whitespace.ts";
import { sortSliceByKey } from "../../collections/index-sort.ts";
import { i32AndI32CmpOrd2 } from "../../common/answers.ts";
import { OfU32 } from "../../common/manuals.ts";
import { Severity } from "../context.ts";
import { Fix, Removal } from "../fix.ts";
import { LintMessage, NotNumbers, OfRuleId, type RuleId, type Suggestion, Suppression, ruleIdEq } from "./message.ts";
import { joinedComment } from "./per-file.ts";
import type { File } from "../runner.ts";
import { Span } from "../span.ts";
import "../../model/rustc-hash.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";

const REPORT_TABLE: Bytes = listed([ch("'")]);

export const enum Kind {
  Disable,
  Enable,
  DisableLine,
  DisableNextLine,
}

/** A comment that disables or enables rules: ESLint's `parentDirective`. */
export class Parent implements Value {
  constructor(
    public comment: Span,
    /** The list of rules as written, trimmed. */
    public list: Bytes,
    public listSpan: Span,
    /** The names in `list`, whether or not a rule with that name exists. */
    readonly names: Inline<Pinned<Vec<Bytes>>>,
    public justification: Bytes,
    /** The comment's start position. */
    public start: [u32, u32],
    /** `eslint` or `oxlint`, depending on the comment's prefix. */
    public tool: string,
  ) {}

  moved(): Parent {
    return new Parent(this.comment, this.list, this.listSpan, this.names.moved(), this.justification, this.start, this.tool);
  }

  become(this: Pinned<Parent>, other: Parent): void {
    this.comment = other.comment;
    this.list = other.list;
    this.listSpan = other.listSpan;
    this.names.become(other.names);
    this.justification = other.justification;
    this.start = other.start;
    this.tool = other.tool;
  }
}

/** One rule of such a comment, or all rules if it doesn't list any. */
export class Directive implements Value {
  constructor(
    readonly kind: Kind,
    /** The comment's start. For `eslint-disable-next-line`, its end. */
    readonly line: u32,
    readonly column: u32,
    readonly rule: RuleId | null,
    /** As written. */
    readonly name: Bytes,
    /** An index into the `Parent`s. */
    readonly parent: u32,
  ) {}
}

/** A position in the file from which a rule, or all rules, are disabled or enabled. */
class Switch implements Value {
  constructor(
    readonly disables: boolean,
    readonly line: u32,
    readonly column: u32,
    /** An index into the `Directive`s. */
    readonly source: u32,
  ) {}
}

export class Input implements Value {
  constructor(
    readonly file: File,
    public parents: Lasting<Parent[]>,
    readonly directives: Lasting<Directive[]>,
    readonly reportUnused: Severity,
    readonly wantsFixes: boolean,
    /** `LintOptions.wantsSuppressions` */
    readonly wantsSuppressions: boolean,
    /** The enabled rules that were filtered out. Directives that disable them aren't reported. */
    readonly rulesToIgnore: Lasting<RuleId[]>,
    /** There are more such rules, whose names aren't known here. */
    readonly hasSkippedRules: boolean,
    /**
     * Rules that are off, when there's no config file. An unused directive that lists one isn't reported, because it
     * may be there for another tool.
     */
    readonly off: Lasting<RuleId[]>,
  ) {}

  rule(this: Pinned<Input>, switch_: Switch): RuleId | null {
    return this.directives[switch_.source].rule;
  }

  isIgnored(this: Pinned<Input>, rule: RuleId | null): boolean {
    "use inline";
    // A directive for all rules may be used by a rule that didn't run.
    if (rule === null) return this.rulesToIgnore.length !== 0 || this.hasSkippedRules;
    return this.rulesToIgnore.some(other => ruleIdEq(other, rule)) || this.off.some(other => ruleIdEq(other, rule));
  }

  /** `createIndividualDirectivesRemoval`: removes `name` from `parent`'s list. */
  removalFromList(this: Pinned<Input>, parent: Pinned<Parent>, name: Bytes): Span | null {
    const text = this.file.hir.text;
    const str = parent.list;
    const joined = joinedComment(this.file, parent.listSpan);
    let listStart: usize;
    if (joined !== null) {
      listStart = joined.indexOf(parent.listSpan.start);
    } else {
      const start = parent.comment.start;
      if (parent.comment.start > text.length) return null;
      const index = indexOf(cut(text, parent.comment.start), str);
      if (index === null) return null;
      listStart = start + index;
    }
    // `(?:^|\s*,\s*)(?<quote>['"]?)name\k<quote>(?:\s*,\s*|$)`
    let from: usize = 0;
    for (;;) {
      const found = indexOf(cut(str, from), name);
      if (found === null) break;
      const at = from + found;
      from = at + 1;
      const end = at + name.length;
      let start: usize = at;
      let end2: usize = end;
      let x: u8 | null;
      if (at >= 1) {
        const at2 = at - 1;
        x = at2 < str.length ? str[at2] : null;
      } else {
        x = null;
      }
      if (x !== null && (x === 39 || x === 34)) {
        const quote = x as u8;
        if (end2 < str.length && str[end2] === quote) {
          start--;
          end2++;
        }
      }
      let commaBefore: usize | null = null;
      if (start > 0) {
        let i: usize = start;
        while (jsWhitespaceLenBack(cut(str, 0, i)) > 0) i -= jsWhitespaceLenBack(cut(str, 0, i));
        if (i === 0 || str[i - 1] !== ch(",")) continue;
        commaBefore = i - 1;
        const i2 = i - 1;
        let i3: usize = i2;
        while (jsWhitespaceLenBack(cut(str, 0, i3)) > 0) i3 -= jsWhitespaceLenBack(cut(str, 0, i3));
        start = i3;
      }
      let commaAfter: usize | null = null;
      let i: usize = end2;
      while (jsWhitespaceLen(cut(str, i)) > 0) i += jsWhitespaceLen(cut(str, i));
      if (i < str.length && str[i] === ch(",")) {
        commaAfter = i;
        const i2 = i + 1;
        let i3: usize = i2;
        while (jsWhitespaceLen(cut(str, i3)) > 0) i3 += jsWhitespaceLen(cut(str, i3));
        end2 = i3;
      } else if (end2 !== str.length) {
        continue;
      }
      // In the middle of the list, one of the two commas stays.
      let start2: usize;
      let end3: usize;
      if (commaBefore !== null && commaAfter !== null) {
        start2 = commaBefore;
        end3 = commaAfter;
      } else {
        start2 = start;
        end3 = end2;
      }
      const start3 = listStart + start2;
      const end4 = listStart + end3;
      return joined !== null ? joined.spanOf([start3, end4]) : Span.new(start3 >>> 0, end4 >>> 0);
    }
    return null;
  }

  /**
   * Removes a whole comment. ESLint replaces it with a space, which leaves a line with only a space on it, or a
   * space at the end of a line, and `bun fmt --check` fails on both. With no config file, a comment that ends its
   * line is removed along with the spaces around it, and with the line break too if nothing else is on the line.
   */
  removalOf(this: Pinned<Input>, comment: Span): Fix {
    const surroundings = pinned(Removal.of(this.file.hir.text, comment));
    if (!this.file.language.hasNoForeignConfig || surroundings.lineBreak === null) return new Fix(comment, Buf.ofText(" "));
    return new Fix(surroundings.wholeLines() ?? surroundings.withSpaces, new Buf());
  }

  /**
   * `processUnusedDirectives`, plus the messages that `applyDirectives` builds from its result. `unused` holds
   * indices into the directives.
   */
  report(this: Pinned<Input>, unused: Lasting<u32[]>, out: Pinned<Vec<Pinned<LintMessage>>>): void {
    const groups = pinned(new Vec<[u32, Pinned<Vec<u32>>]>());
    const groupOfParent = pinned(HashMap.default2<u32, usize, typeof OfU32>(OfU32));
    for (const directive of unused) {
      const parent = this.directives[directive].parent;
      const group = groupOfParent.getOrInsertWith(parent, () => {
        groups.push([parent, new Vec<u32>()]);

        return groups.length - 1;
      });
      groups.room[group][1].push(directive);
    }
    const all = groups.all();
    for (const [parent, group] of all) {
      const parent2 = this.parents[parent];
      const isWholeComment = parent2.names.all().every(x => {
        return group.all().some(x2 => isSame(this.directives[x2].name, x));
      });
      if (!isWholeComment) {
        for (const directive of group.all()) {
          const name = this.directives[directive].name;
          const span = this.removalFromList(parent2, name);
          if (span === null) continue;
          const description = pinned(Buf.of(REPORT_TABLE));
          description.add(name);
          description.push(ch("'"));
          out.push(this.message(directive, parent2, description.bytes(), new Fix(span, new Buf())));
        }
        continue;
      }
      const groupAll = group.all();
      const quoted = pinned(new Vec<Bytes>());
      for (const item of groupAll) {
        const name = this.directives[item].name;
        if (name.length === 0) continue;
        quoted.push(name);
      }
      const description = pinned(new Buf());
      const bytess = quoted.all();
      for (let i = 0; i < bytess.length; i++) {
        const name = bytess[i];
        if (i > 0) {
          const x = i + 1 === quoted.length;
          description.add(quoted.length === 2 ? letters(" or ") : x ? letters(", or ") : letters(", "));
        }
        description.push(ch("'"));
        description.add(name);
        description.push(ch("'"));
      }
      const fix = pinned(this.removalOf(parent2.comment));
      out.push(this.message(group.room[0], parent2, description.bytes(), fix));
    }
  }

  message(this: Pinned<Input>, directive: u32, parent: Pinned<Parent>, description: Bytes, fix: Pinned<Fix>): LintMessage {
    const directive2 = this.directives[directive];
    const tool = parent.tool;
    const kind = directive2.kind;
    const message = pinned(
      Buf.ofText(
        kind === Kind.Enable
          ? `Unused ${tool}-enable directive (no matching ${tool}-disable directives were found`
          : `Unused ${tool}-disable directive (no problems were reported`,
      ),
    );
    if (description.length !== 0) {
      message.add(directive2.kind === Kind.Enable ? letters(" for ") : letters(" from "));
      message.add(description);
    }
    message.addShort(0x2e29n, 2);
    let line: u32;
    let column: u32;
    if (directive2.kind === Kind.DisableNextLine) {
      line = parent.start[0];
      column = parent.start[1];
    } else {
      line = directive2.line;
      column = directive2.column;
    }
    return new LintMessage(
      /* ruleId */ null,
      /* severity */ this.reportUnused,
      message.moved(),
      /* messageId */ null,
      line,
      column,
      /* end */ null,
      /* isFatal */ false,
      /* claim */ null,
      this.wantsFixes ? fix : null,
      /* suggestions */ new Records<Suggestion>(),
      new Vec<Suppression>(),
      /* commentsApplyAt */ null,
      NotNumbers.default(),
      /* details */ null,
      /* constantHelp */ null,
      /* reported */ 0,
    );
  }

  /**
   * `collectUsedEnableDirectives`: marks the `eslint-enable` directives that end a range started by an earlier
   * `eslint-disable`.
   */
  markUsedEnables(this: Pinned<Input>, switches: Lasting<Switch[]>, isUsed: Lasting<boolean[]>): void {
    // The next `eslint-enable` for each rule, and for all rules.
    const enabled = pinned(new Vec<[RuleId | null, u32]>());
    for (let i = switches.length - 1; i >= 0; i--) {
      const switch_ = switches[i];
      const rule = this.rule(switch_);
      if (!switch_.disables) {
        if (rule === null) enabled.length = 0;
        const all = enabled.all();
        let entry: One<[RuleId | null, u32]> | null = null;
        for (let i2 = 0; i2 < all.length; i2++) {
          const ruleId2 = all[i2][0];
          if (ruleId2 === null || rule === null ? ruleId2 === null && rule === null : ruleIdEq(ruleId2, rule)) {
            entry = oneOf(all, i2);
            break;
          }
        }
        if (entry !== null) entry[0] = [entry[0][0], switch_.source];
        else enabled.push([rule, switch_.source]);
      } else if (rule === null) {
        const all = enabled.drainFrom(0);
        for (const [, source] of all) isUsed[source] = true;
      } else {
        const all = enabled.all();
        let found: [RuleId | null, u32] | null = null;
        for (const item of all) {
          const ruleId2 = item[0];
          if (ruleId2 === null || rule === null ? ruleId2 === null && rule === null : ruleIdEq(ruleId2, rule)) {
            found = item;
            break;
          }
        }
        let ruleId: [RuleId | null, u32] | null;
        if (found !== null) {
          ruleId = found;
        } else {
          const ruleIds = enabled.all();
          let ruleId2: [RuleId | null, u32] | null = null;
          for (const ruleId of ruleIds) {
            if (ruleId[0] === null) {
              ruleId2 = ruleId;
              break;
            }
          }
          ruleId = ruleId2;
        }
        if (ruleId !== null) isUsed[ruleId[1]] = true;
      }
    }
  }

  /**
   * `applyDirectives`. `switches` and `messages` are sorted by position. It's linear in both, apart from the
   * comments that are in effect at the same time.
   */
  withApply(
    this: Pinned<Input>,
    switches: Lasting<Switch[]>,
    messages: Lasting<Pinned<LintMessage>[]>,
    unused: Pinned<Vec<Pinned<LintMessage>>>,
  ): void {
    if (switches.length === 0) return;
    const isUsed = pinned(vecOf(filled(this.directives.length, false)));
    // The disabling switches that no later switch has undone, as indices into `switches`, in order: those for all
    // rules, and those for each rule.
    const activeForAll = pinned(new Vec<u32>());
    const activeFor = pinned(HashMap.default2<RuleId, Pinned<Vec<u32>>, typeof OfRuleId>(OfRuleId));
    // For each rule that was enabled by name: the index of the last switch that did so.
    const enabledAt = pinned(HashMap.default2<RuleId, u32, typeof OfRuleId>(OfRuleId));
    let next: usize = 0;
    for (const message of messages) {
      const messagePosition = message.line | 0;
      const messagePosition2 = message.column | 0;
      for (;;) {
        if (next >= switches.length) break;
        const switch_ = switches[next];
        const x = switch_.line | 0;
        const x2 = switch_.column | 0;
        if (!((orderOf(x, messagePosition) || orderOf(x2, messagePosition2)) <= 0)) break;
        const rule = this.rule(switch_);
        if (switch_.disables && rule === null) {
          activeForAll.push(next >>> 0);
        } else if (switch_.disables && rule !== null) {
          const x = activeFor.getOrInsertWith(rule, () => new Vec<u32>());
          x.push(next >>> 0);
        } else if (!switch_.disables && rule === null) {
          activeForAll.length = 0;
          activeFor.clear();
          enabledAt.clear();
        } else {
          if (!(!switch_.disables && rule !== null)) unreachable();
          const i = activeFor.find(rule);
          if (i !== null) activeFor.rows.remove_6(i);
          enabledAt.insert(rule, next >>> 0);
        }
        next++;
      }
      const rule = message.ruleId;
      // A directive that disables all rules doesn't apply to a rule that has been enabled since.
      let x: u32 | null;
      if (rule !== null) {
        x = enabledAt.get(rule);
      } else {
        x = null;
      }
      let forAll: Lasting<u32[]>;
      if (x !== null) {
        const since = x;
        forAll = subarray(
          activeForAll.room,
          partitionPoint(activeForAll.room, 0, activeForAll.length, given => given <= since),
          activeForAll.length,
        );
      } else {
        forAll = activeForAll.all();
      }
      let x2: Pinned<Vec<u32>> | null;
      if (rule !== null) {
        x2 = activeFor.get(rule);
      } else {
        x2 = null;
      }
      const forRule: Lasting<u32[]> = x2 !== null ? x2.all() : [];
      const wasSuppressed = message.suppressions.length !== 0;
      // The last one decides which comment counts as used.
      const forAllX = forAll.length > 0 ? forAll[forAll.length - 1] : null;
      const y = forRule.length > 0 ? forRule[forRule.length - 1] : null;
      const x3 = orderOfOptions(y, forAllX, (x, y) => orderOf(x, y)) < 0 ? forAllX : y;
      const last: u32 | null = x3 !== null ? switches[x3].source : null;
      if (this.wantsSuppressions) {
        let all = forAll;
        let one: Lasting<u32[]> = forRule;
        for (;;) {
          const left = all;
          let x: u32 | null;
          done2: {
            if (left.length > 0 && one.length > 0) {
              const a = left[0];
              const b = one[0];
              if (a < b) {
                const left = all;
                if (left.length > 0) all = subarray(left, 1);
                x = left.length > 0 ? left[0] : null;
                break done2;
              }
            }
            if (one.length > 0) {
              const left = one;
              if (left.length > 0) one = subarray(left, 1);
              x = left.length > 0 ? left[0] : null;
            } else {
              const left = all;
              if (left.length > 0) all = subarray(left, 1);
              x = left.length > 0 ? left[0] : null;
            }
          }
          if (x === null) break;
          const source = switches[x].source;
          const parent = this.parents[this.directives[source].parent];
          message.suppressions.push(Suppression.directive(parent.justification));
        }
      } else {
        const x = forAll.length > 0 ? forAll[forAll.length - 1] : null;
        const y = forRule.length > 0 ? forRule[forRule.length - 1] : null;
        const x2 = orderOfOptions(y, x, (x, y) => orderOf(x, y)) < 0 ? x : y;
        const all: Lasting<u32[]> = x2 !== null ? [x2] : [];
        for (const item of all) {
          const source = switches[item].source;
          const parent = this.parents[this.directives[source].parent];
          message.suppressions.push(Suppression.directive(parent.justification));
        }
      }
      if (last !== null && !wasSuppressed) isUsed.room[last] = true;
    }
    if (this.reportUnused === Severity.Off) return;
    const disables = pinned(new Vec<u32>());
    for (const switche of switches) {
      if (!switche.disables) continue;
      if (!(!isUsed.room[switche.source] && !this.isIgnored(this.rule(switche)))) continue;
      disables.push(switche.source);
    }
    const enables = pinned(new Vec<u32>());
    if (switches.some(x => this.directives[x.source].kind === Kind.Enable)) {
      const isUsed = pinned(vecOf(filled(this.directives.length, false)));
      this.markUsedEnables(switches, isUsed.all());
      for (const switche of switches) {
        if (this.directives[switche.source].kind !== Kind.Enable) continue;
        if (!(!isUsed.room[switche.source] && !this.isIgnored(this.rule(switche)))) continue;
        enables.push(switche.source);
      }
    }
    this.report(disables.all(), unused);
    this.report(enables.all(), unused);
  }
}

/**
 * Adds its suppressions to each of `messages`, which are sorted by position. Also adds a message for each unused
 * comment, if those should be reported.
 */
export function applyDisableDirectives(input: Pinned<Input>, messages: Pinned<Vec<Pinned<LintMessage>>>): void {
  const blocks = pinned(new Vec<Switch>());
  const lines = pinned(new Vec<Switch>());
  const all = input.directives;
  for (let i = 0; i < all.length; i++) {
    const directive = all[i];
    const source = i >>> 0;
    const kind = directive.kind;
    let firstLine: u32;
    switch (kind) {
      case Kind.Disable:
      case Kind.Enable:
        blocks.push(new Switch(directive.kind === Kind.Disable, directive.line, directive.column, source));
        continue;
      case Kind.DisableLine:
        firstLine = directive.line;
        break;
      default:
        firstLine = (directive.line + 1) >>> 0;
        break;
    }
    lines.push(new Switch(/* disables */ true, firstLine, /* column */ 1, source));
    lines.push(new Switch(/* disables */ false, (firstLine + 1) >>> 0, /* column */ 0, source));
  }
  sortSliceByKey(blocks.all(), (it: Switch): [i32, i32] => [it.line | 0, it.column | 0], i32AndI32CmpOrd2);
  sortSliceByKey(lines.all(), (it: Switch): [i32, i32] => [it.line | 0, it.column | 0], i32AndI32CmpOrd2);
  const unused = pinned(new Vec<Pinned<LintMessage>>());
  input.withApply(blocks.all(), messages.all(), unused);
  input.withApply(lines.all(), messages.all(), unused);
  if (unused.length !== 0) {
    messages.add(unused.all());
    unused.length = 0;
    LintMessage.sort(messages.all());
  }
}
