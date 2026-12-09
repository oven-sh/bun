"use on demand";
"use among threads";
import { Buf, concat } from "../../../rust/buf.ts";
import { type Bytes, bytesOf, isSame, isText } from "../../../rust/bytes.ts";
import { orderOf } from "../../../rust/core.ts";
import { formatted } from "../../../rust/formatting.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { Vec, pinned, vecOf } from "../../../rust/vec.ts";
import { ch, letters } from "dough";
import { containsChar, isNonEmptyField, rsplitOnceChar, split, splitOnceChar } from "../../bun-core/string/immutable.ts";
import { ThrownInvalidOption, ThrownVecU8 } from "../../common/records.ts";
import { type Bundle, type Flags, writeFile, writeLine } from "./index.ts";
import { type Verdict, verdictFmt } from "../js/settled/index.ts";
import type { SortImports } from "../js/sort-imports/index.ts";
import { Settings } from "../js/sort-imports/settings.ts";
import { FormatOptions } from "../options.ts";
import { Names, Orders, Oxc, Tailwind } from "../tailwind.ts";
import { Keys, mapAfter } from "../../model/alloc/collections/btree/map.ts";

class SettledByLengthAsOrders extends Orders {
  ranksOf(a: Bytes): Pinned<Vec<u32 | null>> | null {
    return byLengthRanksOf(a);
  }

  hasTailwind(): boolean {
    return byLengthHasTailwind();
  }
}

export class Comparison implements Value {
  constructor(
    readonly verdict: Verdict,
    /** What `bun fmt` prints. `null`: it rejects the text. */
    readonly printed: Pinned<Buf> | null,
    /** The same without `settled` */
    readonly formatted: Pinned<Buf> | null,
  ) {}
}

function byLengthRanksOf(classes: Bytes): Pinned<Vec<u32 | null>> | null {
  const rank = (it: Bytes): u32 | null => (containsChar(it, ch("-")) ? it.length >>> 0 : null);
  const iterator = split(classes, letters(" "));
  const all = pinned(new Vec<u32 | null>());
  for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) all.push(rank(next));
  return all;
}

function byLengthHasTailwind(): boolean {
  return true;
}

function optionsOf(text: Bytes): Pinned<FormatOptions> | null {
  const options = pinned(FormatOptions.default());
  const sort = pinned(Settings.default());
  const iterator = split(text, letters("\n"));
  for (let line = iterator.iteratorNext(); line !== null; line = iterator.iteratorNext()) {
    if (!isNonEmptyField(line)) continue;
    const parts = splitOnceChar(line, 9);
    if (parts === null) return null;
    if (isText(parts[0], "tailwind")) {
      const kind = parts[1];
      options.tailwind = new Tailwind(
        /* functions */ Names.new(vecOf<Pinned<Buf>>([Buf.ofText("cn"), Buf.ofText("clsx")])),
        /* attributes */ Names.default(),
        /* preservesWhitespace */ false,
        /* preservesDuplicates */ false,
        /* followsPlugin */ isText(kind, "plugin"),
        Oxc.Absent,
        new SettledByLengthAsOrders(),
        /* hasMissed */ false,
      );
    } else {
      const name = parts[0];
      if (!sort.set(name, parts[1])) {
        const partsName = parts[0];
        const result = options.set(partsName, parts[1]) instanceof ThrownInvalidOption ? null : true;
        if (result === null) return null;
      }
    }
  }
  let sortImports: Pinned<SortImports> | null | undefined;
  try {
    sortImports = sort.compile();
  } catch (e) {
    if (!(e instanceof ThrownVecU8)) throw e;
    sortImports = undefined;
  }
  if (sortImports === undefined) return null;
  options.sortImports = sortImports;
  return options;
}

/**
 * Prints a line for each file: the verdict, what the formatter does with the file, whether both come to the same
 * result, and the path. With `--report=file`, what the formatter prints is written there as a bundle.
 */
export function run(
  bundle: Pinned<Bundle>,
  flags: Pinned<Flags>,
  compare: (a: Bytes, b: Bytes, c: Pinned<FormatOptions>) => Comparison,
): boolean {
  const options = pinned(FormatOptions.default());
  const report = pinned(new Buf());
  let directory: Bytes | null = null;
  let options2 = options;
  const iterator: Pinned<Keys<Bytes, Bytes>> = new Keys<Bytes, Bytes>(bundle.files.iter());
  for (;;) {
    const x = iterator.inner.range.from[0];
    const iteratorX = iterator.inner.range.to[0];
    const x2 = iterator.inner.range.from[1];
    const x3 = iterator.inner.range.to[1];
    if (!((orderOf(x, iteratorX) || orderOf(x2, x3)) < 0)) break;
    const [part, at] = iterator.inner.range.from;
    iterator.inner.range.from = mapAfter(iterator.inner.range.keys, iterator.inner.range.from);
    const bytes: [Bytes, Bytes] | null = [iterator.inner.range.keys[part].room[at], iterator.inner.range.values[part].room[at]];
    if (bytes === null) break;
    const path = bytes[0];
    const parts = rsplitOnceChar(path, ch("/"));
    const text = bundle.read(path);
    if (!(parts !== null && text !== null)) return false;
    const [parent, name] = parts;
    const old = directory;
    directory = parent;
    if (!(old !== null && isSame(old, parent))) {
      const text = bundle.read(concat(parent, letters("/options")).bytes());
      const parsed = text !== null ? optionsOf(text) : null;
      if (parsed === null) {
        writeLine(`invalid options in ${asUtf8(parent)}`);
        return false;
      }
      options2 = parsed;
    }
    if (isText(name, "options")) continue;
    const it = compare(path, text, options2);
    const formatted2 = it.formatted;
    const formatter = formatted2 !== null && isSame(formatted2.bytes(), text) ? "keeps" : formatted2 !== null ? "changes" : "rejects";
    const agreement = (
      it.printed === null || it.formatted === null
        ? it.printed === null && it.formatted === null
        : isSame(it.printed.bytes(), it.formatted.bytes())
    )
      ? "agree"
      : "DIFFER";
    writeLine(`${formatted(f => verdictFmt(it.verdict, f))} ${formatter} ${agreement} ${asUtf8(path)}`);
    const flagsReport = flags.report;
    const formatted3 = it.formatted;
    if (flagsReport !== null && formatted3 !== null) {
      const header = `=== /${asUtf8(path)} ${formatted3.length}\n`;
      report.add(concat(bytesOf(header), formatted3.bytes(), letters("\n")).bytes());
    }
  }
  const file = flags.report;
  if (file !== null) writeFile(file, report.bytes());
  return true;
}
