"use on demand";
"use among threads";
import { Buf, concat, stripPrefix } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, endsWithText, isSame, isText, startsWithText } from "../../../../rust/bytes.ts";
import { orNull } from "../../../../rust/core.ts";
import { defined } from "../../../../rust/pointers.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import { contains, split } from "../../../bun-core/string/immutable.ts";
import { jsonStringifyAlloc } from "../../../bun-core/string/index.ts";
import { settings } from "../../ast/index.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { modules as modulesModules } from "../../modules.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { dirname, normalize, portable, relative, resolve } from "../../paths.ts";
import { type Resolved, Resolvers, resolvedFile as pluginsImportResolveResolvedFile, resolvedIsFound } from "../import-resolve.ts";
import { Settings } from "../import-settings.ts";
import { type Visited, Visitor } from "../module-visitor.ts";
import { Regex } from "../../regex/index.ts";
import { ThrownValidatorSyntaxError } from "../../regex/validator.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import type { Span } from "../../span.ts";
import type { Json } from "../../../sema/json.ts";

/** Forbid unnecessary path segments in import and require statements. */
export class NoUselessPathSegments implements Value {
  constructor(
    readonly visitor: Pinned<Visitor>,
    readonly noUselessIndex: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.Import, "no-useless-path-segments", Kind.Suggestion).withFixable(Fixable.Code).getNeedsModules();
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new(options: Lasting<Json[]>): NoUselessPathSegments {
    "use inline";
    const options2 = optionsObject(options, 0);
    return new NoUselessPathSegments(Visitor.new(options2), objectBoolOr(options2, "noUselessIndex", false));
  }

  start(file: File): true | null {
    "use inline";
    return (modulesModules(file) !== null && this.visitor.mayVisit(file)) || null;
  }

  finish(cx: Pinned<Cx<NoUselessPathSegments>>): void {
    const file = cx.base.file;
    const sources = pinned(this.visitor.visit(file));
    sources.retain(it => startsWithText(it.specifier, "."));
    if (sources.length === 0) return;
    const resolvers = Resolvers.of(settings(file));
    const modules = modulesModules(file);
    if (!(resolvers !== null && modules !== null)) return;
    const context = pinned(
      new Context(
        file,
        modules.cwd(),
        resolvers.moved(),
        Settings.new(settings(file)),
        this.noUselessIndex,
        /* regexUnnecessaryIndex */ undefined,
      ),
    );
    for (const source of sources.all()) {
      const proposedPath = context.checkSourceValue(source);
      if (proposedPath === null) continue;
      const gone = pinned(
        cx
          .report(source.source, USELESS)
          .data<Bytes>("importPath", source.specifier)
          .fix((fixer): Pinned<Fix> => fixerReplace<Span, Pinned<Buf>>(fixer, source.source, jsonStringifyAlloc(proposedPath.bytes())))
          .data<Pinned<Buf>>("proposedPath", proposedPath),
      );
      gone.drop();
    }
  }
}

const USELESS: Message = Message.new("", 'Useless path segments for "{{importPath}}", should be "{{proposedPath}}"');

function toRelativePath(relativePath: Pinned<Buf>): Buf {
  if (endsWithText(relativePath.bytes(), "/")) relativePath.length > 0 ? relativePath.pop() : null;
  const afterDots = stripPrefix(relativePath.bytes(), "..") ?? stripPrefix(relativePath.bytes(), ".");
  if (afterDots !== null && (afterDots.length === 0 || (afterDots.length >= 1 && afterDots[0] === ch("/")))) return relativePath.moved();
  return concat(letters("./"), relativePath.bytes());
}

/** `countRelativeParents`, for a path that hasn't been split yet. */
function countRelativeParents(pathSegments: Bytes): usize {
  const iterator = split(pathSegments, letters("/"));
  let count = 0;
  for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
    if (!isText(next, "..")) continue;
    count++;
  }
  return count;
}

/** The variables that `checkSourceValue` closes over. */
class Context implements Value {
  constructor(
    readonly file: File,
    readonly cwd: Bytes,
    readonly resolvers: Inline<Pinned<Resolvers>>,
    readonly settings: Inline<Pinned<Settings>>,
    readonly noUselessIndex: boolean,
    /** `null` if `new RegExp` throws. */
    public regexUnnecessaryIndex: Pinned<Regex> | null | undefined,
  ) {}

  /** `regexUnnecessaryIndex.test(importPath)` */
  isUnnecessaryIndex(this: Pinned<Context>, importPath: Bytes): boolean {
    if (!contains(importPath, letters("/index"))) return false;
    if (this.regexUnnecessaryIndex === undefined) {
      const list = pinned(this.settings.fileExtensions());
      const fileExtensions = pinned(new Buf());
      let isFirst = true;
      for (const item of list.all()) {
        if (!isFirst) fileExtensions.addShort(0x5c7cn, 2);
        isFirst = false;
        fileExtensions.add(item);
      }
      this.regexUnnecessaryIndex = orNull(
        () => Regex.fromBytes(concat(letters(".*\\/index(\\"), fileExtensions.bytes(), letters(")?$")).bytes(), NOTHING),
        ThrownValidatorSyntaxError,
      );
    }
    const regex = defined(this.regexUnnecessaryIndex);
    return regex !== null && regex.test(importPath);
  }

  /** `checkSourceValue`. Returns the path it passes to `reportWithProposedPath`. */
  checkSourceValue(this: Pinned<Context>, source: Visited): Pinned<Buf> | null {
    const importPath = source.specifier;
    let resolvedPath: Resolved | null = null;
    // `normalize`
    const normedPath = pinned(toRelativePath(normalize(importPath)));
    if (!isSame(normedPath.bytes(), importPath)) {
      const resolved = this.resolvers.resolve(this.file, importPath, source.isRequire);
      const path = normedPath.bytes();
      const resolvedNormed = this.resolvers.resolve(this.file, path, source.isRequire);
      // `undefined`, `null` and a path are three different results.
      const resolvedFile = pluginsImportResolveResolvedFile(resolved);
      const resolvedNormedFile = pluginsImportResolveResolvedFile(resolvedNormed);
      if (
        resolvedIsFound(resolved) === resolvedIsFound(resolvedNormed) &&
        (resolvedFile === null || resolvedNormedFile === null
          ? resolvedFile === null && resolvedNormedFile === null
          : isSame(resolvedFile, resolvedNormedFile))
      )
        return normedPath;
      resolvedPath = resolved as Resolved | null;
    }
    if (this.noUselessIndex && this.isUnnecessaryIndex(importPath)) {
      const parentDirectory = dirname(importPath);
      // "Try to find ambiguous imports"
      let holds = !((parentDirectory.length === 1 && parentDirectory[0] === ch(".")) || isText(parentDirectory, ".."));
      if (holds) {
        holds = this.settings
          .fileExtensions()
          .all()
          .some(x => {
            const path = concat(parentDirectory, x).bytes();
            return pluginsImportResolveResolvedFile(this.resolvers.resolve(this.file, path, source.isRequire)) !== null;
          });
      }
      if (holds) return concat(parentDirectory, letters("/"));
      return Buf.of(parentDirectory);
    }
    if (startsWithText(importPath, "./")) return null;
    const resolvedPath2 = resolvedPath ?? this.resolvers.resolve(this.file, importPath, source.isRequire);
    const path = pluginsImportResolveResolvedFile(resolvedPath2);
    if (path === null) return null;
    const resolvedPath3 = pinned(resolve(this.cwd, path));
    const filename = pinned(portable(this.file.path, this.file.path));
    const currentDir = pinned(resolve(this.cwd, dirname(filename.bytes())));
    const countImportPath = countRelativeParents(importPath);
    const countExpected = countRelativeParents(relative(currentDir.bytes(), resolvedPath3.bytes()).bytes());
    if (!(countImportPath >= countExpected && countImportPath - countExpected > 0)) return null;
    const diff = countImportPath - countExpected;
    const iterator = split(importPath, letters("/"));
    const iterator2 = split(importPath, letters("/"));
    const all = pinned(new Vec<Bytes>());
    let count = 0;
    while (count < countExpected) {
      const next = iterator.iteratorNext();
      if (next === null) break;
      count++;
      all.push(next);
    }
    let count2 = 0;
    for (let next = iterator2.iteratorNext(); next !== null; next = iterator2.iteratorNext()) {
      if (!(count2++ >= countImportPath + diff)) continue;
      all.push(next);
    }
    const relativePath2 = pinned(new Buf());
    let isFirst = true;
    for (const item of all.all()) {
      if (!isFirst) relativePath2.push(ch("/"));
      isFirst = false;
      relativePath2.add(item);
    }
    return toRelativePath(relativePath2);
  }
}
