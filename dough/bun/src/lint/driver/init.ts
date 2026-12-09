"use on demand";
"use among threads";
import { Buf, concat, trimAsciiEnd } from "../../../rust/buf.ts";
import { type Bytes, bytesNear, cut, endsWithText, startsWithText } from "../../../rust/bytes.ts";
import { caught, unreachable } from "../../../rust/core.ts";
import { pinned } from "../../../rust/vec.ts";
import { bitOf, letters } from "dough";
import type { Expr } from "../../ast/expr.ts";
import { replaceOwned } from "../../bun-core/index.ts";
import { containsChar, immutableCountChar, indexOf } from "../../bun-core/string/immutable.ts";
import { BOM, bomDetect, bomRemoveAndConvertToUtf8AndFree } from "../../bun-core/string/immutable/unicode.ts";
import { ThrownVecU8 } from "../../common/records.ts";
import { SystemErrno } from "../../errno/linux-errno.ts";
import { writeError } from "./format/summary.ts";
import { describe, read, writeAtomically, writeNew } from "./fs.ts";
import { type Environment, Outcome } from "./run.ts";
import { Notation, ThrownJsonSyntaxError, withParsed } from "../json.ts";
import { basename, join, relative } from "../paths.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { repeat } from "../../model/alloc/slice.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import { ThrownSysErrorError } from "../../sys/error.ts";
import { GuardedBy } from "../../threading/guarded.ts";
import { OfBuf } from "../../common/manuals.ts";

/** The section one command adds. */
class Section implements Value {
  constructor(
    readonly name: string,
    /** Everything after the `[name]` header. Each commented-out line is a valid setting once its `# ` is removed. */
    readonly body: string,
    /** The `package.json` key that holds the config of the tool this command replaces. */
    readonly keyInPackage: string,
  ) {}

  text(lineBreak: Bytes): Buf {
    "use inline";
    const text = `[${this.name}]\n${this.body}`;
    return replaceOwned(bytesNear(text), letters("\n"), lineBreak);
  }

  /** `Ok` describes what was done. `Err` explains why nothing was. */
  tryAdd(other: Bytes | null, above: Bytes | null, cwd: Bytes): Buf {
    if (other !== null) {
      const key = startsWithText(basename(other), "package.") ? `${this.keyInPackage} in ` : "";
      const displayPath = pinned(relative(cwd, other));
      return concat(letters("Using "), bytesNear(key), displayPath.bytes(), letters(". bunfig.toml is not needed."));
    }
    if (above !== null) {
      const end = ` already has a [${this.name}] section`;
      return concat(above, bytesNear(end));
    }
    const path = pinned(join(cwd, letters("bunfig.toml")));
    const before = caught((): Pinned<Buf> => read(path.bytes()), ThrownSysErrorError);
    if (before instanceof ThrownSysErrorError) {
      if (before instanceof ThrownSysErrorError) {
        if (before.error.getErrno() === SystemErrno.ENOENT) {
          try {
            writeNew(cwd, path.bytes(), this.text(letters("\n")).bytes());
          } catch (e) {
            if (!(e instanceof ThrownVecU8)) throw e;
            throw new ThrownVecU8(cannot("write", e.error.bytes()));
          }
          return Buf.ofText(`Created bunfig.toml with a [${this.name}] section`);
        }
      }
      if (!(before instanceof ThrownSysErrorError)) unreachable();
      throw new ThrownVecU8(cannot("read", describe(before.error).bytes()));
    }
    const bom = bomDetect(before.bytes());
    const text: Cow<Bytes, Pinned<Buf>> = bom !== null
      ? { kind: CowKind.Owned, value: bomRemoveAndConvertToUtf8AndFree(bom, before.clone()) }
      : { kind: CowKind.Borrowed, value: before.bytes() };
    const hasSection = (file: Expr): boolean => file.get(bytesNear(this.name)) !== null;
    let hasSection2: boolean;
    try {
      hasSection2 = withParsed(Notation.Toml, cowDeref_U8s(text), hasSection);
    } catch (e) {
      if (!(e instanceof ThrownJsonSyntaxError)) throw e;
      const error = e.error;
      const location = `\n  at bunfig.toml:${error.line}:${error.column}`;
      throw new ThrownVecU8(cannot("read", concat(error.message.bytes(), bytesNear(location)).bytes()));
    }
    if (hasSection2) {
      return Buf.ofText(`bunfig.toml already has a [${this.name}] section`);
    }
    const at: usize | null = indexOf(cowDeref_U8s(text), letters("\r\n"));
    const lineBreak = at !== null && !containsChar(cut(cowDeref_U8s(text), 0, at), 10) ? letters("\r\n") : letters("\n");
    // Leave one empty line between the existing content and the new section.
    const contentLen = trimAsciiEnd(cowDeref_U8s(text)).length;
    const wanted = contentLen === 0 ? 0 : 2;
    const isInALine = cowDeref_U8s(text).length !== 0 && !endsWithText(cowDeref_U8s(text), "\n");
    const breaks = Math.max(Math.max(wanted - immutableCountChar(cut(cowDeref_U8s(text), contentLen), 10), 0), bitOf(isInALine));
    const buf = pinned(new Buf());
    const bufs: Lasting<Pinned<Buf>[]> = [repeat(lineBreak, breaks), this.text(lineBreak)];
    for (const buf2 of bufs) buf.add(buf2.bytes());
    let added = buf;
    if (bom === BOM.Utf16Le) {
      const buf = pinned(new Buf());
      for (const part of added.bytes()) {
        const all: Lasting<u8[]> = [part, 0];
        for (const item of all) buf.push(item);
      }
      added = buf;
    }
    try {
      const alreadyWritten = GuardedBy.default<Pinned<HashSet<Pinned<Buf>, typeof OfBuf>>, HashSet<Pinned<Buf>, typeof OfBuf>>(() =>
        HashSet.default<Pinned<Buf>, typeof OfBuf>(OfBuf),
      );
      const buf = pinned(new Buf());
      const bufs: Lasting<Pinned<Buf>[]> = [before, added];
      for (const buf2 of bufs) buf.add(buf2.bytes());
      writeAtomically(alreadyWritten, cwd, path.bytes(), buf.bytes());
    } catch (e) {
      if (!(e instanceof ThrownVecU8)) throw e;
      throw new ThrownVecU8(cannot("write", e.error.bytes()));
    }
    return Buf.ofText(`Added [${this.name}] to bunfig.toml`);
  }

  /**
   * `other` is another tool's config file, if one applies in the working directory. `above` is the bunfig.toml above
   * the working directory whose section this run uses, if any.
   */
  add(other: Bytes | null, above: Bytes | null, environment: Pinned<Environment>): Outcome {
    const out = pinned(Outcome.default());
    const done = caught((): Pinned<Buf> => this.tryAdd(other, above, environment.cwd.bytes()), ThrownVecU8);
    if (!(done instanceof ThrownVecU8)) {
      out.stdout.become(concat(done.bytes(), letters("\n")));
    } else {
      const why = done.error;
      writeError(out.stderr, environment.stderr.colors, why.bytes());
      out.exitCode = 2;
    }
    return out.moved();
  }
}

export const LINT: Section = new Section(
  "lint",
  '# typeAware = true   # also run the rules that need types\n\n[lint.rules]\n# "no-console" = "warn"\n# "eqeqeq" = ["error", "smart"]\n',
  "eslintConfig",
);

export const FORMAT: Section = new Section("fmt", "# printWidth = 100\n# semi = false\n", "prettier");

function cannot(verb: string, why: Bytes): Buf {
  "use inline";
  return concat(letters("Cannot "), bytesNear(verb), letters(" bunfig.toml: "), why);
}
