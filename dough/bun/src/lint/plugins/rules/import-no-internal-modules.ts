"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { type Bytes, isText, startsWithText } from "../../../../rust/bytes.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import { replaceOwned } from "../../../bun-core/index.ts";
import { containsChar, isNonEmptyField, splitAny } from "../../../bun-core/string/immutable.ts";
import type { Cx } from "../../context.ts";
import type { Minimatch } from "../../glob.ts";
import { objectArray, objectHas, optionsObject } from "../../options.ts";
import { globMatches, newGlob } from "../import-minimatch.ts";
import { resolvedFile } from "../import-resolve.ts";
import { ImportType, ImportTypes } from "../import-type.ts";
import { Systems, Visitor } from "../module-visitor.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { type Json, jsonAsStr } from "../../../sema/json.ts";

/** Forbid importing the submodules of other modules. */
export class NoInternalModules implements Value {
  constructor(
    readonly visitor: Pinned<Visitor>,
    /** `forbidRegexps` if there is a `forbid`, else `allowRegexps`. */
    readonly regexps: Pinned<Vec<Minimatch>>,
    readonly isForbid: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.Import, "no-internal-modules", Kind.Suggestion).getNeedsModules();
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  /** `reachingAllowed`, `reachingForbidden` */
  isListed(importPath: Bytes): boolean {
    "use inline";
    return this.regexps.all().some(x => globMatches(x, importPath));
  }

  static new(options: Lasting<Json[]>): NoInternalModules {
    const options2 = optionsObject(options, 0);
    const isForbid = objectHas(options2, "forbid");
    const all = objectArray(options2, isForbid ? "forbid" : "allow");
    const visitor = pinned(Visitor.of(pinned(new Systems(true, true, false))));
    const regexps = pinned(new Vec<Minimatch>());
    for (const item of all) {
      const pattern = jsonAsStr(item);
      if (pattern === null) continue;
      regexps.push(newGlob(pattern));
    }
    return new NoInternalModules(visitor, regexps, isForbid);
  }

  start(file: File): true | null {
    "use inline";
    const canReport = !this.isForbid || this.regexps.length !== 0;
    return (canReport && this.visitor.mayVisit(file)) || null;
  }

  finish(cx: Pinned<Cx<NoInternalModules>>): void {
    const file = cx.base.file;
    const types = ImportTypes.of(file);
    if (types === null) return;
    for (const visited of this.visitor.visit(file).all()) {
      const importPath = visited.specifier;
      const steps = pinned(toSteps(importPath));
      if (!this.isForbid) {
        const bytess = steps.all();
        let count = 0;
        for (const item of bytess) {
          if (startsWithText(item, "@")) continue;
          count++;
        }
        if (count <= 1) continue;
      }
      let isListed2 = this.regexps.length !== 0;
      if (isListed2) {
        const justSteps = pinned(new Buf());
        let isFirst = true;
        for (const step of steps.all()) {
          if (!isFirst) justSteps.push(ch("/"));
          isFirst = false;
          justSteps.add(step);
        }
        isListed2 = this.isListed(justSteps.bytes()) || this.isListed(concat(letters("/"), justSteps.bytes()).bytes());
      }
      let importType: ImportType;
      if (isListed2) {
        if (!this.isForbid) continue;
        importType = types.ofName(importPath, visited.isRequire);
      } else {
        const resolved = types.resolvers.resolve(file, importPath, visited.isRequire);
        // A module that doesn't resolve has no path to allow or forbid, so it isn't reported.
        const somePath = resolvedFile(resolved);
        if (somePath === null || this.isListed(cowDeref_U8s(normalizeSep(somePath))) !== this.isForbid) continue;
        importType = types.ofResolved(importPath, resolved);
      }
      // `potentialViolationTypes`
      switch (importType) {
        case ImportType.Parent:
        case ImportType.Index:
        case ImportType.Sibling:
        case ImportType.External:
        case ImportType.Internal:
          cx.report(visited.source, REACHING).data("importPath", importPath).drop();
          break;
      }
    }
  }
}

const REACHING: Message = Message.new("", 'Reaching to "{{importPath}}" is not allowed.');

function normalizeSep(somePath: Bytes): Cow<Bytes, Pinned<Buf>> {
  if (containsChar(somePath, ch("\\"))) return { kind: CowKind.Owned, value: replaceOwned(somePath, letters("\\"), letters("/")) };
  return { kind: CowKind.Borrowed, value: somePath };
}

function toSteps(somePath: Bytes): Vec<Bytes> {
  const steps = pinned(new Vec<Bytes>(128));
  const iterator = splitAny(somePath, letters("/\\"));
  for (let step = iterator.next(); step !== null; step = iterator.next()) {
    if (!isNonEmptyField(step)) continue;
    if (!(step.length === 1 && step[0] === ch("."))) {
      if (isText(step, "..")) {
        if (steps.length > 0) steps.pop();
      } else {
        steps.push(step);
      }
    }
  }
  return steps.moved();
}
