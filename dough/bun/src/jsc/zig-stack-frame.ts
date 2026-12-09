"use on demand";
import { type Bytes, startsWith } from "../../rust/bytes.ts";
import { Formatter, formatted, tinted } from "../../rust/formatting.ts";
import { asUtf8 } from "../../rust/highway.ts";
import { SEP_STR } from "../bun-alloc/index.ts";
import { type CoreString, utf8BytesSlice } from "../bun-core/string/index.ts";
import { MAX_PATH_BYTES, ordinalIsValid, ordinalOneBased } from "../bun-core/util.ts";
import {
  ZIG_STACK_FRAME_CODE_CONSTRUCTOR,
  ZIG_STACK_FRAME_CODE_EVAL,
  ZIG_STACK_FRAME_CODE_FUNCTION,
  ZIG_STACK_FRAME_CODE_GLOBAL,
  ZIG_STACK_FRAME_CODE_WASM,
  type ZigStackFrameCode,
} from "./zig-stack-frame-code.ts";
import type { ZigStackFramePosition } from "./zig-stack-frame-position.ts";
import { isAbsolute, root, withoutLeadingSep, withoutTrailingSep } from "../paths/index.ts";
import { GenericPath } from "../paths/path.ts";
import type { HeapBackend } from "../paths/path-backend.ts";
import type { URL } from "../url/index.ts";

/** Represents a single frame in a stack trace */
export class ZigStackFrame implements Value {
  constructor(
    public functionName: CoreString,
    public sourceUrl: CoreString,
    public position: ZigStackFramePosition,
    public codeType: ZigStackFrameCode,
    readonly isAsync: boolean,
    /** This informs formatters whether to display as a blob URL or not */
    public remapped: boolean,
  ) {}

  /**
   * The frame's source as a report that lists files relative to `dir` (the JUnit
   * reporter, the GitHub Actions annotation) prints it.
   *
   * Only an absolute path is made relative. A source URL that is not a path (a
   * `data:` or `blob:` URL, `node:fs`, the name from a `//# sourceURL=` comment)
   * is printed as-is, like `SourceURLFormatter` prints it.
   */
  static relativeSourceUrl(dir: Bytes, sourceUrl: Bytes): Pinned<GenericPath<Pinned<HeapBackend>>> {
    "use inline";
    if (!isAbsolute(sourceUrl) || sourceUrl.length >= MAX_PATH_BYTES) return GenericPath.fromU8(sourceUrl);
    return GenericPath.relative(dir, sourceUrl);
  }

  nameFormatter(this: Pinned<ZigStackFrame>, enableColor: boolean): NameFormatter {
    "use inline";
    return new NameFormatter(this.functionName, this.codeType, enableColor, this.isAsync);
  }

  sourceUrlFormatter(
    this: Pinned<ZigStackFrame>,
    rootPath: Bytes,
    origin: Pinned<URL> | null,
    lineColumn: LineColumn,
    enableColor: boolean,
  ): Pinned<SourceURLFormatter> {
    "use inline";
    return new SourceURLFormatter(this.sourceUrl, this.position, enableColor, origin, lineColumn, this.remapped, rootPath);
  }
}

/** Whether `SourceURLFormatter` appends the frame's `:line:column` to the source URL. */
export const enum LineColumn {
  Include,
  Exclude,
}

class SourceURLFormatter implements Value {
  constructor(
    readonly sourceUrl: CoreString,
    readonly position: ZigStackFramePosition,
    public enableColor: boolean,
    readonly origin: Pinned<URL> | null,
    readonly lineColumn: LineColumn,
    readonly remapped: boolean,
    readonly rootPath: Bytes,
  ) {}

  fmt(this: Pinned<SourceURLFormatter>, f: Formatter): true | null {
    // `Output.prettyFmt!` expands to a `&'static str` literal (substituting `<r>`/`<cyan>`/
    // etc. for ANSI sequences at compile time), so it is usable as a `write!` format string.
    if (this.enableColor) f.add("\u001b[0m\u001b[36m");
    const sourceSlice_ = this.sourceUrl.toUtf8();
    let sourceSlice = utf8BytesSlice(sourceSlice_);
    if (!this.remapped) {
      const origin = this.origin;
      if (origin !== null) {
        f.add(asUtf8(origin.displayProtocol()));
        f.add("://");
        f.add(asUtf8(origin.displayHostname()));
        f.add(":");
        f.add(asUtf8(origin.port));
        f.add("/blob:");
        if (startsWith(sourceSlice, this.rootPath)) sourceSlice = sourceSlice.subarray(this.rootPath.length);
      }
      f.add(asUtf8(sourceSlice));
    } else if (this.enableColor) {
      const notRoot = this.rootPath.length > root(this.rootPath).length;
      if (notRoot && startsWith(sourceSlice, this.rootPath)) {
        const rootPath = withoutTrailingSep(this.rootPath);
        const relativePath = withoutLeadingSep(sourceSlice.subarray(this.rootPath.length));
        f.add("\u001b[2m");
        f.add(asUtf8(rootPath));
        f.add(SEP_STR);
        f.add("\u001b[0m\u001b[36m");
        f.add(asUtf8(relativePath));
      } else {
        f.add(asUtf8(sourceSlice));
      }
    } else {
      f.add(asUtf8(sourceSlice));
    }
    if (
      this.lineColumn === LineColumn.Include &&
      sourceSlice.length !== 0 &&
      (ordinalIsValid(this.position.line) || ordinalIsValid(this.position.column))
    ) {
      f.add(tinted(this.enableColor, c => `${c.r}${c.d}:`));
    }
    if (this.enableColor) f.add("\u001b[0m");
    if (this.lineColumn === LineColumn.Include) {
      if (ordinalIsValid(this.position.line) && ordinalIsValid(this.position.column)) {
        f.add(
          tinted(
            this.enableColor,
            c => `${c.yellow}${ordinalOneBased(this.position.line)}${c.r}${c.d}:${c.yellow}${ordinalOneBased(this.position.column)}${c.r}`,
          ),
        );
      } else if (ordinalIsValid(this.position.line)) {
        f.add(tinted(this.enableColor, c => `${c.yellow}${ordinalOneBased(this.position.line)}${c.r}`));
      }
    }
    return true;
  }
}

class NameFormatter implements Value {
  constructor(
    readonly functionName: CoreString,
    readonly codeType: ZigStackFrameCode,
    readonly enableColor: boolean,
    readonly isAsync: boolean,
  ) {}

  fmt(f: Formatter): true | null {
    const name = this.functionName;
    if (this.codeType === ZIG_STACK_FRAME_CODE_EVAL) {
      f.add(tinted(this.enableColor, c => `${c.r}${c.d}eval${c.r}`));
      if (!name.isEmpty()) {
        f.add(tinted(this.enableColor, c => ` ${c.r}${c.b}${c.i}${formatted(f => name.fmt2(f))}${c.r}`));
      }
    } else if (this.codeType === ZIG_STACK_FRAME_CODE_FUNCTION) {
      if (!name.isEmpty()) {
        if (this.enableColor) {
          if (this.isAsync) {
            f.add(`\u001b[0m\u001b[1m\u001b[3masync ${formatted(f => name.fmt2(f))}\u001b[0m`);
          } else {
            f.add(`\u001b[0m\u001b[1m\u001b[3m${formatted(f => name.fmt2(f))}\u001b[0m`);
          }
        } else if (this.isAsync) {
          f.add(`async ${formatted(f => name.fmt2(f))}`);
        } else {
          f.add(formatted(f => name.fmt2(f)));
        }
      } else if (this.enableColor) {
        if (this.isAsync) f.add("\u001b[0m\u001b[2masync <anonymous>\u001b[0m");
        else f.add("\u001b[0m\u001b[2m<anonymous>\u001b[0m");
      } else {
        if (this.isAsync) f.add("async ");
        f.add("<anonymous>");
      }
    } else if (this.codeType !== ZIG_STACK_FRAME_CODE_GLOBAL) {
      if (this.codeType === ZIG_STACK_FRAME_CODE_WASM) {
        if (!name.isEmpty()) f.add(formatted(f => name.fmt2(f)));
        else f.add("WASM");
      } else if (this.codeType === ZIG_STACK_FRAME_CODE_CONSTRUCTOR) {
        f.add(`new ${formatted(f => name.fmt2(f))}`);
      } else if (!name.isEmpty()) {
        f.add(formatted(f => name.fmt2(f)));
      }
    }
    return true;
  }
}
