"use on demand";
"use among threads";
import { type Bytes, isText } from "../../../../rust/bytes.ts";
import { boxed } from "../../../../rust/pointers.ts";
import { ch } from "dough";
import { immutableIndexOfChar } from "../../../bun-core/string/immutable.ts";
import { Expr } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { calleeName } from "../../oxlint/ast-util.ts";
import { BunEach, BunEachAsTrace, CALLED, bunCalls, isListed, listOption, moduleCalls, staticPrefix } from "../bun.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import { type File, groupedExpr } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import {
  type ReferenceKind,
  Trace,
  type TraceMap,
  TraceMapAsTrace,
  isEsm_NoCwdDependentPathFileSystem,
} from "../../utils/eslint-utils/reference-tracker.ts";
import { bitOfName } from "../../../model/lint/source.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

class NoCwdDependentPathFileSystemAsTrace extends Trace {
  info(a: ReferenceKind): u16 | null {
    return fileSystemInfo(a);
  }

  isEsm(): boolean {
    return isEsm_NoCwdDependentPathFileSystem();
  }

  member(a: usize): [string, Trace] | null {
    return fileSystemMember(a);
  }

  get(a: Bytes): [string, Trace] | null {
    return fileSystemGet(a);
  }
}

/**
 * Disallow a literal relative path where it's resolved against the process's working directory.
 *
 * That's the case in the `node:fs` functions, `path.resolve()`, `Bun.file()` and `Bun.write()`.
 */
export class NoCwdDependentPath implements Value {
  constructor(readonly functions: Lasting<Bytes[]>) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.Bun, "no-cwd-dependent-path", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new(options: Lasting<Json[]>): NoCwdDependentPath {
    return new NoCwdDependentPath(listOption(options, "functions", []));
  }

  finish(cx: Pinned<Cx<NoCwdDependentPath>>): void {
    const file = cx.base.file;
    if (FILE_SYSTEM.names.some(x => mentionsBit(file, bitOfName(x)))) {
      const calls = moduleCalls(file, new BunEachAsTrace(boxed(FILE_SYSTEM))).all();
      for (const [e, name] of calls) {
        const call = e.asCall();
        if (call === null) continue;
        const arguments_ = call.args();
        if (!(name === SYMLINK[0] || name === SYMLINK[1])) {
          const path = arguments_.first(Expr);
          if (path !== null && isRelativePath(path)) cx.report(path, WORKING_DIRECTORY).data("path", path.text()).drop();
        }
        if (name !== "") {
          const path = arguments_.get(1, Expr);
          if (path !== null && isRelativePath(path)) cx.report(path, WORKING_DIRECTORY).data("path", path.text()).drop();
        }
      }
    }
    if (PATH.names.some(x => mentionsBit(file, bitOfName(x)))) {
      // If any argument is absolute, `resolve()` starts from it instead of the working directory.
      for (const arguments_ of moduleCalls(file, new BunEachAsTrace(boxed(PATH))).all()) {
        const call = arguments_[0].asCall();
        if (call === null) continue;
        const callArguments = call.args();
        if (callArguments.every(Expr, argument => !!isRelativePath(argument))) {
          const path = callArguments.first(Expr);
          if (path !== null && isRelativePath(path)) cx.report(path, WORKING_DIRECTORY).data("path", path.text()).drop();
        }
      }
    }
    for (const arguments_ of bunCalls(file, ["file", "write"]).all()) {
      const call = arguments_[0].asCall();
      if (call === null) continue;
      const callArguments = call.args();
      const path = callArguments.first(Expr);
      if (path !== null && isRelativePath(path)) cx.report(path, WORKING_DIRECTORY).data("path", path.text()).drop();
    }
    if (this.functions.length !== 0) {
      for (const item of file.exprsOf(ExprTag.Call)) {
        const call = groupedExpr(file, item).asCall();
        if (call === null) continue;
        const name = calleeName(call);
        if (name !== null && isListed(this.functions, name.bytes())) {
          const path = call.args().first(Expr);
          if (path !== null && isRelativePath(path)) cx.report(path, WORKING_DIRECTORY).data("path", path.text()).drop();
        }
      }
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const WORKING_DIRECTORY: Message = Message.new(
  "workingDirectory",
  "{{path}} is relative to the working directory of the process. Resolve it from `import.meta.dirname`.",
);

/** The `node:fs` functions whose second parameter is also a path. */
const TWO_PATHS: Lasting<string[]> = ["copyFile", "copyFileSync", "cp", "cpSync", "link", "linkSync", "rename", "renameSync"];

/** The first parameter of these is relative to the second. */
const SYMLINK: [string, string] = ["symlink", "symlinkSync"];

function fileSystemInfo(given: ReferenceKind): u16 | null {
  return null;
}

function fileSystemMember(given: usize): [string, Trace] | null {
  return null;
}

function fileSystemGet(name: Bytes): [string, Trace] | null {
  // The default export is the module itself. The tracker handles that as long as the map has no `default` entry.
  // `glob` takes a pattern, not a path.
  if (isText(name, "default") || isText(name, "glob") || isText(name, "globSync")) return null;
  if (isText(name, "promises")) return ["promises", new NoCwdDependentPathFileSystemAsTrace()];
  let known: string | null = null;
  outer: {
    for (const item of TWO_PATHS) {
      if (isText(name, item)) {
        known = item;
        break outer;
      }
    }
    for (const item of [SYMLINK[0], SYMLINK[1]] as const) {
      if (isText(name, item)) {
        known = item;
        break outer;
      }
    }
  }
  return [known ?? "", new TraceMapAsTrace(boxed<TraceMap>(CALLED))];
}

const FILE_SYSTEM: BunEach = new BunEach(["node:fs", "fs", "node:fs/promises", "fs/promises"], new NoCwdDependentPathFileSystemAsTrace());

const PATH: BunEach = new BunEach(
  ["node:path", "path"],
  new BunEachAsTrace(boxed(new BunEach(["resolve"], new TraceMapAsTrace(boxed<TraceMap>(CALLED))))),
);

/** True if a path that starts with `start` is relative. False for `/a`, `\\a\b`, `C:\a` and `file:///a`. */
function isRelative(start: Bytes): boolean {
  const colon = immutableIndexOfChar(start, ch(":"));
  const slash = immutableIndexOfChar(start, ch("/"));
  const hasScheme = colon !== null && (slash === null || colon < slash);
  return !(start.length === 0 || (start.length >= 1 && (start[0] === ch("/") || start[0] === ch("\\")))) && !hasScheme;
}

function isRelativePath(e: Expr): boolean {
  "use inline";
  const prefix = staticPrefix(e);
  return prefix !== null && isRelative(prefix[0]);
}
