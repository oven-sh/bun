"use on demand";
"use among threads";
import { EnvironmentConfig } from "./hir/environment-config.ts";

/**
 * Bun-side options for the React Compiler pass.
 *
 * This is the Bun port of upstream's `PluginOptions`
 * (`vendor/react-compiler/crates/react_compiler/src/entrypoint/plugin_options.rs`);
 * only the fields the Bun integration actually consumes are kept.
 */
export class ReactCompilerOptions implements Value {
  constructor(
    readonly filename: string | null,
    /** `"infer"` / `"annotation"` / `"syntax"` / `"all"`. Defaults to `"infer"`. */
    readonly compilationMode: string | null,
    /** `"none"` / `"critical_errors"` / `"all_errors"`. Defaults to `"none"`. */
    readonly panicThreshold: string | null,
    /** React target version (`"17"` / `"18"` / `"19"`). Defaults to `"19"`. */
    readonly target: string | null,
    readonly environment: Inline<Pinned<EnvironmentConfig>>,
    /** Dynamic gating: source module path for `@dynamicGating({"source":"..."})`. */
    readonly dynamicGating: string | null,
    /** `"client"` (default), `"ssr"`, or `"lint"`. */
    readonly outputMode: string | null,
    /**
     * Test-only: read leading `// @key value` pragmas from the source and
     * apply them to `self` before compiling. Set by the fixture runner.
     */
    readonly parseTestPragmas: boolean,
  ) {}

  moved(): ReactCompilerOptions {
    return new ReactCompilerOptions(
      this.filename,
      this.compilationMode,
      this.panicThreshold,
      this.target,
      this.environment.moved(),
      this.dynamicGating,
      this.outputMode,
      this.parseTestPragmas,
    );
  }

  clone(this: Pinned<ReactCompilerOptions>): ReactCompilerOptions {
    return new ReactCompilerOptions(
      this.filename,
      this.compilationMode,
      this.panicThreshold,
      this.target,
      this.environment.clone(),
      this.dynamicGating,
      this.outputMode,
      this.parseTestPragmas,
    );
  }

  static default(): ReactCompilerOptions {
    "use inline";
    return new ReactCompilerOptions(
      /* filename */ null,
      /* compilationMode */ null,
      /* panicThreshold */ null,
      /* target */ null,
      EnvironmentConfig.default(),
      /* dynamicGating */ null,
      /* outputMode */ null,
      /* parseTestPragmas */ false,
    );
  }
}
