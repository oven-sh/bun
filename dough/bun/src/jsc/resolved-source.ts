"use on demand";
import type { Bytes } from "../../rust/bytes.ts";
import type { Ast } from "../ast/ast-result.ts";
import { ExportsKind } from "../ast/nodes.ts";
import { intoRaw } from "../bun-core/global.ts";
import { CoreString } from "../bun-core/string/index.ts";
import { type ResolvedSourceTag, resolvedSourceTagDefault } from "./index.ts";
import { JSValue } from "../model/jsc/js-value.ts";

/**
 * C++ `ResolvedSource` (headers-handwritten.h). Every string field is owned
 * by whichever frame holds the struct: dropped here on the Rust side, or by
 * `~ErrorableResolvedSource` once written into a C++ out-param. Consumers
 * (`Zig::SourceProvider.create`) take the fields they keep by transfer.
 */
export class ResolvedSource implements Value {
  constructor(
    readonly sourceCode: CoreString,
    readonly sourceUrl: CoreString,
    public isCommonjsModule: boolean,
    /**
     * When .tag is .common_js_custom_extension, this is special-cased to hold
     * the JSFunction extension. It is kept alive by
     * - This structure is stored on the stack
     * - There is a JSC::Strong reference to it
     */
    readonly cjsCustomExtensionIndex: JSValue,
    readonly jsvalueForExport: JSValue,
    readonly tag: ResolvedSourceTag,
    readonly alreadyBundled: boolean,
    /** `sourceCode` also depends on macro results or `import.meta.glob` matches, so `IsolatedModuleCache` skips it. */
    readonly dependsOnMoreThanSource: boolean,
  ) {}

  moved(): ResolvedSource {
    return new ResolvedSource(
      this.sourceCode.moved(),
      this.sourceUrl.moved(),
      this.isCommonjsModule,
      this.cjsCustomExtensionIndex,
      this.jsvalueForExport,
      this.tag,
      this.alreadyBundled,
      this.dependsOnMoreThanSource,
    );
  }

  /** Build every freshly transpiled `ResolvedSource` with this, so `dependsOnMoreThanSource` can't be forgotten. */
  static printed(ast: PrintedAst, sourceCode: CoreString): Pinned<ResolvedSource> {
    "use inline";
    return new ResolvedSource(
      sourceCode,
      /* sourceUrl */ CoreString.default(),
      ast.isCommonjsModule,
      /* cjsCustomExtensionIndex */ JSValue.default(),
      JSValue.default(),
      resolvedSourceTagDefault(),
      /* alreadyBundled */ false,
      ast.dependsOnMoreThanSource,
    );
  }
}

/** The AST fields a `ResolvedSource` needs, copied out before the printer consumes the AST. */
export class PrintedAst implements Value {
  constructor(
    readonly isCommonjsModule: boolean,
    readonly dependsOnMoreThanSource: boolean,
  ) {}

  static new(ast: Pinned<Ast>): PrintedAst {
    "use inline";
    return new PrintedAst(ast.hasCommonjsExportNames || ast.exportsKind === ExportsKind.Cjs, ast.dependsOnMoreThanSource);
  }
}

/**
 * `ResolvedSource.bytecodeCache`: C++ sees `{ uint8_t* ptr; size_t len; bool owned; bool persistent; uint32_t entry_offset; }`
 * (headers-handwritten.h flattens these into `ResolvedSource`; keep the two in step).
 * When `owned`, `ptr` is a `heap::into_raw(Box<[u8]>)` freed on drop (or by
 * the C++ consumer once it `std::exchange`s the pointer out); otherwise it is
 * borrowed from the standalone module graph or the compile cache.
 */
export class Bytecode implements Value {
  static default(): Bytecode {
    return new Bytecode();
  }

  static owned(bytes: Bytes): Bytecode {
    "use inline";
    if (bytes.length === 0) return Bytecode.default();
    intoRaw(bytes);
    return new Bytecode();
  }
}
