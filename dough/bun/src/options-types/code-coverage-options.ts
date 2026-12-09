"use on demand";
import { type Bytes, kept } from "../../rust/bytes.ts";
import { Vec, vecOf } from "../../rust/vec.ts";
import { letters } from "dough";
import { ALLOW_ASSERT } from "../bun-core/env.ts";

export class Fraction implements Value {
  constructor(
    readonly functions: number,
    readonly lines: number,
    /** This metric is less accurate right now */
    readonly stmts: number,
    readonly failing: boolean,
  ) {}

  withFailing(value: boolean): Fraction {
    "use inline";
    return new Fraction(this.functions, this.lines, this.stmts, /* failing */ value);
  }

  withFunctions(value: number): Fraction {
    "use inline";
    return new Fraction(/* functions */ value, this.lines, this.stmts, this.failing);
  }

  withLines(value: number): Fraction {
    "use inline";
    return new Fraction(this.functions, /* lines */ value, this.stmts, this.failing);
  }

  withStmts(value: number): Fraction {
    "use inline";
    return new Fraction(this.functions, this.lines, /* stmts */ value, this.failing);
  }

  static default(): Fraction {
    return new Fraction(/* functions */ 0.9, /* lines */ 0.9, /* stmts */ 0.75, /* failing */ false);
  }
}

export class CodeCoverageOptions implements Value {
  constructor(
    public skipTestFiles: boolean,
    public reporters: Reporters,
    /**
     * Defaults to `"coverage"`; owned `Box` so bunfig parsing can write a
     * heap value without leaking.
     */
    public reportsDirectory: Bytes,
    public fractions: Fraction,
    public ignoreSourcemap: boolean,
    public enabled: boolean,
    public failOnLowCoverage: boolean,
    /** Populated from CLI/bunfig. */
    readonly ignorePatterns: Inline<Pinned<Vec<Bytes>>>,
  ) {}

  moved(): CodeCoverageOptions {
    return new CodeCoverageOptions(
      this.skipTestFiles,
      this.reporters,
      this.reportsDirectory,
      this.fractions,
      this.ignoreSourcemap,
      this.enabled,
      this.failOnLowCoverage,
      this.ignorePatterns.moved(),
    );
  }

  clone(this: Pinned<CodeCoverageOptions>): CodeCoverageOptions {
    return new CodeCoverageOptions(
      this.skipTestFiles,
      this.reporters,
      kept(this.reportsDirectory),
      this.fractions,
      this.ignoreSourcemap,
      this.enabled,
      this.failOnLowCoverage,
      vecOf(this.ignorePatterns.all().map(x => kept(x))),
    );
  }

  static default(): Pinned<CodeCoverageOptions> {
    return new CodeCoverageOptions(
      /* skipTestFiles */ !ALLOW_ASSERT,
      new Reporters(true, false),
      /* reportsDirectory */ letters("coverage"),
      Fraction.default(),
      /* ignoreSourcemap */ false,
      /* enabled */ false,
      /* failOnLowCoverage */ false,
      /* ignorePatterns */ new Vec<Bytes>(),
    );
  }
}

export class Reporters implements Value {
  constructor(
    readonly text: boolean,
    readonly lcov: boolean,
  ) {}

  withText(value: boolean): Reporters {
    "use inline";
    return new Reporters(value, this.lcov);
  }

  withLcov(value: boolean): Reporters {
    "use inline";
    return new Reporters(this.text, value);
  }
}
