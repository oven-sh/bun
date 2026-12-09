"use on demand";
"use among threads";
import { Buf, concat, orderOfBytes } from "../../../rust/buf.ts";
import { type Bytes, bytesOf, isSame } from "../../../rust/bytes.ts";
import { caught } from "../../../rust/core.ts";
import { saturatingSubU64, u64OfFloat } from "../../../rust/integers.ts";
import { positionFrom } from "../../../rust/lists.ts";
import { type One, oneOf } from "../../../rust/pointers.ts";
import { Vec, pinned, vecOf } from "../../../rust/vec.ts";
import { letters, swap, u64, wrapU64 } from "dough";
import { jsonStringify } from "../../bun-core/string/index.ts";
import { mergeSortSliceBy } from "../../collections/index-sort.ts";
import "../../common/answers.ts";
import { ThrownFatal, ThrownVecU8 } from "../../common/records.ts";
import { SystemErrno } from "../../errno/linux-errno.ts";
import { Severity } from "../context.ts";
import { scopeOf } from "./format/oxlint.ts";
import { read, writeNew } from "./fs.ts";
import { Counts, type FileResult } from "./results.ts";
import { parse } from "../json.ts";
import { type LintMessage, RuleIdKind, Suppression, ruleIdToVec } from "../linter/message.ts";
import { parseRuleId } from "../linter/registry.ts";
import { fromNative, relative as lintPathsRelative, resolve } from "../paths.ts";
import { type Json, JsonKind, jsonAsObject, jsonGet, jsonIntoObject } from "../../sema/json.ts";
import { ThrownSysErrorError } from "../../sys/error.ts";
import { exists } from "../../sys/index.ts";

export const DEFAULT_FILE_NAME: Bytes = bytesOf("eslint-suppressions.json");

/** The same file's name with an oxlint config. */
export const OXLINT_FILE_NAME: Bytes = bytesOf("oxlint-suppressions.json");

/**
 * Returns the file's name for `message`'s rule. `null` if it can't be suppressed. With `isOxlint`, the file is
 * oxlint's. It uses oxlint's diagnostic names, `typescript/array-type` for `typescript(array-type)`, and has no
 * entries for type checker errors.
 */
export function ruleOf(message: Pinned<LintMessage>, isOxlint: boolean): Pinned<Buf> | null {
  const messageId = message.ruleId;
  if (messageId === null) return null;
  if (!isOxlint) return ruleIdToVec(messageId);
  if (messageId.kind === RuleIdKind.Unknown) return null;
  const id = pinned(ruleIdToVec(messageId));
  const ruleId = parseRuleId(id.bytes());
  const buf: Pinned<Buf> = ruleId[0].length === 0 ? Buf.of(ruleId[1]) : concat(scopeOf(messageId, ruleId[0]), letters("/"), ruleId[1]);
  return buf;
}

/** `countViolationsByRule` */
function countViolations(messages: Lasting<Pinned<LintMessage>[]>, isOxlint: boolean): Vec<[Pinned<Buf>, u64]> {
  const counts = pinned(new Vec<[Pinned<Buf>, u64]>());
  for (const rule of messages) {
    if (rule.severity !== Severity.Error) continue;
    const rule2 = ruleOf(rule, isOxlint);
    if (rule2 === null) continue;
    const all = counts.all();
    let entry: One<[Pinned<Buf>, u64]> | null = null;
    for (let i = 0; i < all.length; i++) {
      if (isSame(all[i][0].bytes(), rule2.bytes())) {
        entry = oneOf(all, i);
        break;
      }
    }
    if (entry !== null) entry[0] = [entry[0][0], wrapU64(entry[0][1] + 1n)];
    else counts.push([rule2, 1n]);
  }
  return counts.moved();
}

function entry(entries: Pinned<Vec<[Pinned<Buf>, Pinned<Vec<[Pinned<Buf>, u64]>>]>>, key: Bytes): Pinned<Vec<[Pinned<Buf>, u64]>> {
  const all = entries.all();
  const position = positionFrom(0, all.length, i => isSame(all[i][0].bytes(), key));
  let at: usize;
  if (position !== null) {
    at = position;
  } else {
    entries.push([Buf.of(key), pinned(new Vec<[Pinned<Buf>, u64]>())]);
    at = entries.length - 1;
  }
  return entries.room[at][1];
}

/**
 * `load`. A missing file is treated as empty, and an unreadable one like one that doesn't parse. ESLint accepts
 * any object, and its `save` then drops whatever it didn't understand. Here, a file that isn't shaped like
 * `{ file: { rule: { count } } }` is assumed to be something else, like a `package.json`, and is rejected.
 */
export function suppressionsLoad(path: Bytes): Vec<[Pinned<Buf>, Pinned<Vec<[Pinned<Buf>, u64]>>]> {
  const read2 = caught((): Pinned<Buf> => read(path), ThrownSysErrorError);
  if (read2 instanceof ThrownSysErrorError) {
    if (read2.error.getErrno() === SystemErrno.ENOENT) return new Vec<[Pinned<Buf>, Pinned<Vec<[Pinned<Buf>, u64]>>]>();
  }
  let text: Pinned<Buf> | null;
  try {
    if (read2 instanceof ThrownSysErrorError) throw read2;
    text = read2;
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    text = null;
  }
  const parsed = text !== null ? parse(text.bytes()) : null;
  const files = parsed !== null ? jsonIntoObject(parsed) : null;
  if (files === null) throw new ThrownFatal(concat(letters("Failed to parse suppressions file at "), path));
  const all = files.all();
  const vec = pinned(new Vec<[Pinned<Buf>, Pinned<Vec<[Pinned<Buf>, u64]>>]>());
  let found: boolean = true;
  for (const item of all) {
    const f = (given: [Pinned<Buf>, Json]): [Pinned<Buf>, Pinned<Vec<[Pinned<Buf>, u64]>>] | null => {
      const [file, rules] = given;
      const x = pinned(file.clone());
      const f2 = (rules: Json): Pinned<Vec<[Pinned<Buf>, u64]>> | null => {
        const bufs = jsonAsObject(rules);
        if (bufs === null) return null;
        const vec = pinned(new Vec<[Pinned<Buf>, u64]>());
        let holds: boolean = true;
        for (const buf of bufs) {
          const f = ([rule, json]: [Pinned<Buf>, Json]): [Pinned<Buf>, u64] | null => {
            const x = pinned(rule.clone());
            const json2 = jsonGet(json, letters("count"));
            const x2 = json2 !== null && json2.kind === JsonKind.Number ? u64OfFloat(json2.value) : null;
            if (x2 === null) return null;
            return [x, x2];
          };
          const bufF = f(buf);
          if (bufF !== null) vec.push(bufF);
          if (bufF === null) {
            holds = false;
            break;
          }
        }
        return holds ? vec : null;
      };
      const bufs = f2(rules);
      if (bufs === null) return null;
      return [x, bufs];
    };
    const bufs = f(item);
    if (bufs !== null) vec.push(bufs);
    if (bufs === null) {
      found = false;
      break;
    }
  }
  if (!found) throw new ThrownFatal(concat(letters("Not a suppressions file: "), path));
  return vec.moved();
}

/**
 * `save`. The output matches `stringify(suppressions, { space: 2 })` from `json-stable-stringify`. See
 * `fs::writeNew` for `cwd`.
 */
export function suppressionsSave(self: Pinned<Vec<[Pinned<Buf>, Pinned<Vec<[Pinned<Buf>, u64]>>]>>, cwd: Bytes, path: Bytes): void {
  mergeSortSliceBy<[Pinned<Buf>, Pinned<Vec<[Pinned<Buf>, u64]>>]>(self.all(), (a, b) => orderOfBytes(a[0].bytes(), b[0].bytes()));
  const out = pinned(Buf.ofText("{"));
  const all = self.all();
  for (let i = 0; i < all.length; i++) {
    const [file, rules] = all[i];
    mergeSortSliceBy<[Pinned<Buf>, u64]>(rules.all(), (a, b) => orderOfBytes(a[0].bytes(), b[0].bytes()));
    out.add(i > 0 ? letters(",\n  ") : letters("\n  "));
    jsonStringify(file.bytes(), out);
    out.addShort(0x7b203an, 3);
    const bufs = rules.all();
    for (let j = 0; j < bufs.length; j++) {
      const [rule, count] = bufs[j];
      out.add(j > 0 ? letters(",\n    ") : letters("\n    "));
      jsonStringify(rule.bytes(), out);
      out.addText(': {\n      "count": ');
      out.addText(String(count));
      out.addShort(0x7d202020200an, 6);
    }
    out.add(rules.length === 0 ? letters("}") : letters("\n  }"));
  }
  out.add(self.length === 0 ? letters("}") : letters("\n}"));
  try {
    writeNew(cwd, path, out.bytes());
  } catch (e) {
    if (!(e instanceof ThrownVecU8)) throw e;
    throw new ThrownFatal(concat(letters("Cannot write "), path, letters(": "), e.error.bytes()));
  }
}

/** `suppress`. `rules` limits it to these rules. `null` means all. */
export function suppressionsSuppress(
  self: Pinned<Vec<[Pinned<Buf>, Pinned<Vec<[Pinned<Buf>, u64]>>]>>,
  results: Lasting<FileResult[]>,
  cwd: Bytes,
  rules: Lasting<Pinned<Buf>[]> | null,
  isOxlint: boolean,
): void {
  for (const result of results) {
    const relative = pinned(lintPathsRelative(cwd, fromNative(result.path.bytes()).bytes()));
    const all = countViolations(result.messages.all(), isOxlint).all();
    for (const [rule, count] of all) {
      if (rules === null || rules.some(other => isSame(other.bytes(), rule.bytes()))) {
        const entries = entry(self, relative.bytes());
        const bufs = entries.all();
        const position = positionFrom(0, bufs.length, i => isSame(bufs[i][0].bytes(), rule.bytes()));
        let at: usize;
        if (position !== null) {
          at = position;
        } else {
          entries.push([Buf.of(rule.bytes()), 0n]);
          at = entries.length - 1;
        }
        entries.room[at] = [entries.room[at][0], count];
      }
    }
  }
}

/** `applySuppressions`. Returns the unused suppressions. */
export function suppressionsApply(
  self: Pinned<Vec<[Pinned<Buf>, Pinned<Vec<[Pinned<Buf>, u64]>>]>>,
  results: Lasting<FileResult[]>,
  cwd: Bytes,
  isOxlint: boolean,
): Vec<[Pinned<Buf>, Pinned<Vec<[Pinned<Buf>, u64]>>]> {
  const unused = pinned(new Vec<[Pinned<Buf>, Pinned<Vec<[Pinned<Buf>, u64]>>]>());
  for (const result of results) {
    const relative = pinned(lintPathsRelative(cwd, fromNative(result.path.bytes()).bytes()));
    const result2 = self.all().find(item => isSame(item[0].bytes(), relative.bytes())) ?? null;
    if (result2 === null) continue;
    const suppressed = result2[1];
    const violations = pinned(countViolations(result.messages.all(), isOxlint));
    let wasSuppressed: boolean = false;
    const bufs = violations.all();
    for (const [rule, count] of bufs) {
      const buf = suppressed.all().find(item => isSame(item[0].bytes(), rule.bytes())) ?? null;
      if (buf === null) continue;
      const tolerated = buf[1];
      if (count <= tolerated) {
        // `suppressMessagesByRule`
        const lintMessages = result.messages.taken().all();
        const yes = pinned(new Vec<Pinned<LintMessage>>());
        const no = pinned(new Vec<Pinned<LintMessage>>());
        for (const lintMessage of lintMessages) {
          const buf = ruleOf(lintMessage, isOxlint);
          if (buf !== null && isSame(buf.bytes(), rule.bytes())) yes.push(lintMessage);
          else no.push(lintMessage);
        }
        for (const message of yes.all()) message.suppressions.become(vecOf([Suppression.file()]));
        result.messages.become(no);
        result.suppressed.add(yes.all());
        yes.length = 0;
        wasSuppressed = true;
      }
      if (count < tolerated) {
        const next = wrapU64(tolerated - count);
        const entries = entry(unused, relative.bytes());
        const bufs = entries.all();
        const position = positionFrom(0, bufs.length, i => isSame(bufs[i][0].bytes(), rule.bytes()));
        let at: usize;
        if (position !== null) {
          at = position;
        } else {
          entries.push([Buf.of(rule.bytes()), 0n]);
          at = entries.length - 1;
        }
        entries.room[at] = [entries.room[at][0], next];
      }
    }
    for (const item of suppressed.all()) {
      if (!!violations.all().some(x => isSame(x[0].bytes(), item[0].bytes()))) continue;
      const [rule, tolerated] = item;
      const entries = entry(unused, relative.bytes());
      const bufs = entries.all();
      const position = positionFrom(0, bufs.length, i => isSame(bufs[i][0].bytes(), rule.bytes()));
      let at: usize;
      if (position !== null) {
        at = position;
      } else {
        entries.push([Buf.of(rule.bytes()), 0n]);
        at = entries.length - 1;
      }
      entries.room[at] = [entries.room[at][0], tolerated];
    }
    if (wasSuppressed) result.counts.become(Counts.of(result.messages.all()));
  }
  return unused.moved();
}

/** `prune`, given what `Suppressions::apply` returned. */
export function suppressionsPrune(
  self: Pinned<Vec<[Pinned<Buf>, Pinned<Vec<[Pinned<Buf>, u64]>>]>>,
  unused: Pinned<Vec<[Pinned<Buf>, Pinned<Vec<[Pinned<Buf>, u64]>>]>>,
  cwd: Bytes,
): void {
  const all = unused.all();
  for (const [file, rules] of all) {
    const bufs = self.all();
    let found: One<[Pinned<Buf>, Pinned<Vec<[Pinned<Buf>, u64]>>]> | null = null;
    for (let i = 0; i < bufs.length; i++) {
      if (isSame(bufs[i][0].bytes(), file.bytes())) {
        found = oneOf(bufs, i);
        break;
      }
    }
    if (found === null) continue;
    const suppressed = found[0][1];
    const rulesBufs = rules.all();
    for (const [rule, count] of rulesBufs) {
      let kept = 0;
      for (let i = 0; i < suppressed.length; i++) {
        if (isSame(suppressed.room[i][0].bytes(), rule.bytes()))
          suppressed.room[i] = [suppressed.room[i][0], saturatingSubU64(suppressed.room[i][1], count)];
        if (suppressed.room[i][1] > 0n) swap(suppressed.room, kept++, i);
      }
      suppressed.length = kept;
    }
  }
  self.retain(it => it[1].length !== 0 && exists(resolve(cwd, it[0].bytes()).bytes()));
}

export function suppressionsIsEmpty(self: Pinned<Vec<[Pinned<Buf>, Pinned<Vec<[Pinned<Buf>, u64]>>]>>): boolean {
  return self.length === 0;
}
