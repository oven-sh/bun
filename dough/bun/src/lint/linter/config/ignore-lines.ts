"use on demand";
"use among threads";
import { stripSuffix } from "../../../../rust/buf.ts";
import type { Bytes } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import { IgnoreOptions, IgnoreRules, Verdict } from "../../ignore.ts";

export class IgnoreLines implements Value {
  constructor(
    readonly rules: Pinned<IgnoreRules>,
    /** They're from an `.oxlintrc.json`. */
    readonly isOxlint: boolean,
  ) {}

  /** `GitignoreBuilder::addLine` for each line. oxlint silently skips a line that's rejected. */
  static ofOxlint(lines: Lasting<Bytes[]>): IgnoreLines {
    const options = new IgnoreOptions(true, false);
    const rules = pinned(IgnoreRules.new(options));
    for (const line of lines) rules.addLine(line);
    return new IgnoreLines(rules, true);
  }

  /**
   * Returns lines that are matched like those of a `.gitignore` that oxlint reads. That's how bunfig.toml's
   * `ignorePatterns` are matched with an oxlint config too.
   */
  static ofBunfig(lines: Lasting<Bytes[]>): IgnoreLines {
    "use inline";
    const base = IgnoreLines.ofOxlint(lines);
    return new IgnoreLines(base.rules, false);
  }

  /** `ignore({ allowRelativePaths: true }).add(lines)`: `IgnorePattern.createIgnore` in `@eslint/eslintrc`. */
  static ofEslint8(lines: Lasting<Bytes[]>): IgnoreLines {
    const options = new IgnoreOptions(false, true);
    const rules = pinned(IgnoreRules.new(options));
    for (const line of lines) rules.addLine(line);
    return new IgnoreLines(rules, false);
  }

  /**
   * True if `path` is ignored. `path` is relative to the directory that the lines belong to, and ends with a slash
   * if it's a directory. `isIgnored` is the verdict so far, which is kept if no line matches.
   */
  isIgnored(path: Bytes, isIgnored2: boolean): boolean {
    const directory = stripSuffix(path, "/");
    let path2: Bytes;
    let isDirectory: boolean;
    if (directory !== null) {
      path2 = directory;
      isDirectory = true;
    } else {
      path2 = path;
      isDirectory = false;
    }
    // This lets a `!` line un-ignore a file inside an ignored directory, which isn't possible in a
    // `.gitignore`.
    // The caller has already checked the parent directories, outermost first. Without a `!` line they can't
    // change the verdict.
    const verdict =
      this.isOxlint && this.rules.hasExceptions
        ? this.rules.verdictWithParents(path2, isDirectory)
        : this.rules.verdict(path2, isDirectory);
    switch (verdict) {
      case Verdict.Ignored:
        // A directory in which a `!` line could match still has to be read.
        return !(this.isOxlint && isDirectory && this.rules.mayKeepInside(path2));
      case Verdict.Unignored:
        return false;
      default:
        return isIgnored2;
    }
  }
}
