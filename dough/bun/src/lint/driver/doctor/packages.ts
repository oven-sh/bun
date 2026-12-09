"use on demand";
"use among threads";
import { Buf, orderOfBytes, stripPrefixBytes } from "../../../../rust/buf.ts";
import { type Bytes, bytesNear, cut, isSame, isText, startsWithText } from "../../../../rust/bytes.ts";
import { orNull } from "../../../../rust/core.ts";
import { tinted } from "../../../../rust/formatting.ts";
import { addAsUtf8, asUtf8 } from "../../../../rust/highway.ts";
import { type One, oneOf } from "../../../../rust/pointers.ts";
import { Vec, pinned, vecOf } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import { indexOfCharUsize, isNonEmptyField, splitAny } from "../../../bun-core/string/immutable.ts";
import { mergeSortSliceBy } from "../../../collections/index-sort.ts";
import { installedPackage } from "../configs.ts";
import { sorted, texts } from "../doctor.ts";
import { read } from "../fs.ts";
import { printConfigObject, printConfigText } from "../print-config.ts";
import { NEW_TABLE } from "../tables.ts";
import { parse } from "../../json.ts";
import { basename, dirname, join } from "../../paths.ts";
import { type Json, JsonKind, jsonAsBool, jsonAsObject, jsonAsStr, jsonGet } from "../../../sema/json.ts";
import { ThrownSysErrorError } from "../../../sys/error.ts";

const IS_FOR_FORMATTING_TABLE: Lasting<Bytes[]> = [letters("prettier-plugin"), letters("prettier-config")];
const IS_FOR_LINTING_TABLE: Lasting<Bytes[]> = [letters("eslint-plugin"), letters("eslint-config"), letters("eslint-import-resolver")];

/** Places that can use a package but aren't checked. */
const NOT_CHECKED: [string, string, string] = ["other tools' configs", "CI files", "Git hooks"];

const JSON_TABLE: Lasting<string[]> = [NOT_CHECKED[0], NOT_CHECKED[1], NOT_CHECKED[2]];

function equalsNeed(need: Need, need2: Need): boolean {
  switch (need.kind) {
    case NeedKind.Rules:
      return need2.kind === NeedKind.Rules;
    case NeedKind.Files:
      return need2.kind === NeedKind.Files;
    case NeedKind.SkippedFiles:
      return need2.kind === NeedKind.SkippedFiles;
    case NeedKind.Configuration:
      return need2.kind === NeedKind.Configuration && isSame(need.value.bytes(), need2.value.bytes());
    case NeedKind.Defaults:
      return need2.kind === NeedKind.Defaults;
    case NeedKind.Script:
      return need2.kind === NeedKind.Script && isSame(need.value.bytes(), need2.value.bytes());
    case NeedKind.LintStaged:
      return need2.kind === NeedKind.LintStaged;
    case NeedKind.Dependent:
      return need2.kind === NeedKind.Dependent && isSame(need.value.bytes(), need2.value.bytes());
  }
}

/** True if `name` is `family-..`, `@scope/family` or `@scope/family-..`. */
function isInFamily(name: Bytes, family: Bytes): boolean {
  const x = name.length > 0 ? name[0] : null;
  const slash = indexOfCharUsize(name, ch("/"));
  let isScoped: boolean;
  let own: Bytes;
  if (x !== null && x === ch("@") && slash !== null) {
    isScoped = true;
    own = cut(name, slash + 1);
  } else {
    isScoped = false;
    own = name;
  }
  const rest = stripPrefixBytes(own, family);
  if (rest !== null && rest.length === 0) return isScoped;
  if (rest !== null) return startsWithText(rest, "-");
  return false;
}

/**
 * True if the package `name` only exists to serve ESLint or oxlint. `vite-plugin-eslint` doesn't, because it serves
 * Vite.
 */
export function isForLinting(name: Bytes): boolean {
  "use inline";
  return (
    isText(name, "eslint") ||
    isText(name, "oxlint") ||
    isText(name, "oxlint-tsgolint") ||
    isText(name, "typescript-eslint") ||
    startsWithText(name, "@eslint/") ||
    startsWithText(name, "@typescript-eslint/") ||
    IS_FOR_LINTING_TABLE.some(x => isInFamily(name, x))
  );
}

/** Same for Prettier and oxfmt. */
export function isForFormatting(name: Bytes): boolean {
  "use inline";
  return (
    isText(name, "prettier") ||
    isText(name, "oxfmt") ||
    startsWithText(name, "@prettier/plugin-") ||
    IS_FOR_FORMATTING_TABLE.some(x => isInFamily(name, x))
  );
}

/** Why a package has to stay installed. */
export const enum NeedKind {
  /** Some of its rules run in JavaScript. */
  Rules,
  /** It lints or formats files. */
  Files,
  /** `bun fmt` skips files because of a plugin it doesn't have. Until that changes, only the old tool formats them. */
  SkippedFiles,
  /** The config file can't be loaded without it. The value is the file's name as shown to the user. */
  Configuration,
  /** There's no config file, so having this dependency is what picks whose defaults apply. */
  Defaults,
  /** The `package.json` script with this name runs it. */
  Script,
  /** A `lint-staged` command in `package.json` runs it. */
  LintStaged,
  /** This package depends on it and is staying. */
  Dependent,
}
export type Need =
  | { readonly kind: NeedKind.Rules }
  | { readonly kind: NeedKind.Files }
  | { readonly kind: NeedKind.SkippedFiles }
  | { readonly kind: NeedKind.Configuration; readonly value: Pinned<Buf> }
  | { readonly kind: NeedKind.Defaults }
  | { readonly kind: NeedKind.Script; readonly value: Pinned<Buf> }
  | { readonly kind: NeedKind.LintStaged }
  | { readonly kind: NeedKind.Dependent; readonly value: Pinned<Buf> };

function needKey(self: Need): Bytes {
  switch (self.kind) {
    case NeedKind.Rules:
      return letters("rules");
    case NeedKind.Files:
      return letters("files");
    case NeedKind.SkippedFiles:
      return letters("skipped_files");
    case NeedKind.Configuration:
      return letters("config");
    case NeedKind.Defaults:
      return letters("defaults");
    case NeedKind.Script:
      return letters("script");
    case NeedKind.LintStaged:
      return letters("lint_staged");
    case NeedKind.Dependent:
      return letters("dependent");
  }
}

/** The file, script or package that needs it. */
function needBy(self: Need): Bytes | null {
  switch (self.kind) {
    case NeedKind.Configuration:
      return self.value.bytes();
    case NeedKind.Script:
      return self.value.bytes();
    case NeedKind.Dependent:
      return self.value.bytes();
    case NeedKind.Rules:
    case NeedKind.Files:
    case NeedKind.SkippedFiles:
    case NeedKind.Defaults:
    case NeedKind.LintStaged:
      return null;
  }
}

/** The reason printed after the names of `count` packages. */
function needExplanation(self: Need, count: usize): string {
  let it: string;
  let its: string;
  if (count === 1) {
    it = "it";
    its = "its";
  } else {
    it = "them";
    its = "their";
  }
  switch (self.kind) {
    case NeedKind.Rules:
      return `${its} rules run in JavaScript`;
    case NeedKind.Files:
      return `some files go to ${it}`;
    case NeedKind.SkippedFiles:
      return `the skipped files need ${it}`;
    case NeedKind.Configuration: {
      const file = self.value;
      return `${asUtf8(file.bytes())} loads ${it}`;
    }
    case NeedKind.Defaults:
      return `${its} defaults apply while package.json has ${it}`;
    case NeedKind.Script: {
      const script = self.value;
      return `the "${asUtf8(script.bytes())}" script runs ${it}`;
    }
    case NeedKind.LintStaged:
      return `lint-staged runs ${it}`;
    case NeedKind.Dependent: {
      const package_ = self.value;
      return `${asUtf8(package_.bytes())} needs ${it}`;
    }
  }
}

/** Sorted keys of the objects at `json[section]`, for each of `sections`. */
function namesIn(json: Json, sections: Lasting<Bytes[]>): Vec<Pinned<Buf>> {
  const names = pinned(new Vec<Pinned<Buf>>());
  for (const part of sections) {
    const f = (it: Bytes): Lasting<[Pinned<Buf>, Json][]> | null => {
      const json2 = jsonGet(json, it);
      if (json2 === null) return null;
      return jsonAsObject(json2);
    };
    const bufs = f(part);
    if (bufs === null) continue;
    for (const buf of bufs) names.push(buf[0].clone());
  }
  return sorted(names);
}

/** The packages that the package with the manifest `installed` doesn't work without. */
function requiredBy(installed: Json): Vec<Pinned<Buf>> {
  const meta = jsonGet(installed, letters("peerDependenciesMeta"));
  const names = pinned(namesIn(installed, [letters("peerDependencies")]));
  names.retain(it => {
    const name = it.bytes();
    let optional: boolean | null;
    if (meta !== null) {
      const f = (it: Json): boolean | null => {
        const json = jsonGet(it, name);
        if (json === null) return null;
        const json2 = jsonGet(json, letters("optional"));
        if (json2 === null) return null;
        return jsonAsBool(json2);
      };
      optional = f(meta);
    } else {
      optional = null;
    }
    return optional !== true;
  });
  names.add(namesIn(installed, [letters("dependencies")]).all());
  return names.moved();
}

/** True if any word of the shell command `command` is `name` or a path ending in `name`. */
function runs(command: Bytes, name: Bytes): boolean {
  const iterator = splitAny(command, letters(" \t\n;&|()\"'"));
  let found: boolean = false;
  for (let word = iterator.next(); word !== null; word = iterator.next()) {
    if (!isNonEmptyField(word)) continue;
    if (isSame(word, name) || isSame(basename(word), name)) {
      found = true;
      break;
    }
  }
  return found;
}

/** Finds the part of `manifest` (a parsed `package.json`) that runs the command `name`. */
function runBy(manifest: Json, name: Bytes): Need | null {
  const json = jsonGet(manifest, letters("scripts"));
  const bufs = json !== null ? jsonAsObject(json) : null;
  const all: Lasting<[Pinned<Buf>, Json][]> = bufs !== null ? bufs : [];
  let found: [Pinned<Buf>, Json] | null = null;
  for (const item of all) {
    const commands = item[1];
    let holds: boolean;
    if (commands.kind === JsonKind.Array) {
      const found = commands.value.all().some(item => {
        const command = jsonAsStr(item);
        if (command === null) return false;
        return runs(command, name);
      });
      holds = found;
    } else {
      const command = jsonAsStr(commands);
      holds = command !== null && runs(command, name);
    }
    if (holds) {
      found = item;
      break;
    }
  }
  const result = found;
  if (result !== null) {
    const script = result[0];
    return { kind: NeedKind.Script, value: pinned(script.clone()) };
  }
  const json2 = jsonGet(manifest, letters("lint-staged"));
  const bufs2 = json2 !== null ? jsonAsObject(json2) : null;
  const bufs3: Lasting<[Pinned<Buf>, Json][]> = bufs2 !== null ? bufs2 : [];
  let holds: boolean = false;
  for (const [, commands] of bufs3) {
    let holds2: boolean;
    if (commands.kind === JsonKind.Array) {
      const found = commands.value.all().some(item => {
        const command = jsonAsStr(item);
        if (command === null) return false;
        return runs(command, name);
      });
      holds2 = found;
    } else {
      const command = jsonAsStr(commands);
      holds2 = command !== null && runs(command, name);
    }
    if (holds2) {
      holds = true;
      break;
    }
  }
  return holds ? { kind: NeedKind.LintStaged } : null;
}

/** The verdict on `package.json`'s dependencies: which can be removed, and which are still needed and why. */
export class Packages implements Value {
  constructor(
    readonly removable: Inline<Pinned<Vec<Pinned<Buf>>>>,
    readonly needed: Inline<Pinned<Vec<[Pinned<Buf>, Need]>>>,
  ) {}

  moved(): Packages {
    return new Packages(this.removable.moved(), this.needed.moved());
  }

  static default(): Packages {
    "use inline";
    return new Packages(new Vec<Pinned<Buf>>(), new Vec<[Pinned<Buf>, Need]>());
  }

  /**
   * Reads the `package.json` closest to `cwd`. `isToolPackage` says whether a package only exists to serve the
   * replaced tool. `need` says why a run still needs a package, if it does.
   */
  static new(cwd: Bytes, isToolPackage: (a: Bytes) => boolean, need: (a: Bytes) => Need | null): Packages {
    const packages = pinned(Packages.default());
    let next: Bytes | null = cwd;
    const next2 = (): Bytes | null => {
      const current = next;
      if (current === null) return null;
      const parent = dirname(current);
      next = parent.length < current.length ? parent : null;
      return current;
    };
    let nearest: [Bytes, Pinned<Buf>] | null = null;
    for (let item = next2(); item !== null; item = next2()) {
      const f = (it: Bytes): [Bytes, Pinned<Buf>] | null => {
        const buf: Pinned<Buf> | null = orNull(() => read(join(it, letters("package.json")).bytes()), ThrownSysErrorError);
        if (buf === null) return null;
        return [it, buf];
      };
      const f2 = f(item);
      if (f2 !== null) {
        nearest = f2;
        break;
      }
    }
    const bytes: [Bytes, Json | null] | null = nearest !== null ? [nearest[0], parse(nearest[1].bytes())] : null;
    if (!(bytes !== null && bytes[1] !== null)) return packages.moved();
    const directory = bytes[0];
    const manifest = bytes[1];
    const staying = pinned(new Vec<Pinned<Buf>>());
    for (const name of namesIn(manifest, NEW_TABLE).all()) {
      const toolPackage = isToolPackage(name.bytes());
      const need2 = need(name.bytes());
      let need3: Need | null;
      if (need2 !== null) {
        need3 = need2;
      } else {
        const run = runBy(manifest, name.bytes());
        need3 = run !== null && toolPackage ? run : null;
      }
      if (need3 !== null) {
        const need = need3 as Need;
        packages.needed.push([name.clone(), need]);
      } else if (need3 === null && toolPackage) {
        packages.removable.push(name);
        continue;
      }
      staying.push(name);
    }
    // A package that stays keeps its own dependencies installed, and so on down the tree.
    for (;;) {
      const stays: Pinned<Buf> | null = staying.length > 0 ? staying.pop() : null;
      if (!(stays !== null && packages.removable.length !== 0)) break;
      const installed = installedPackage(directory, stays.bytes());
      if (installed === null) continue;
      const uses = pinned(requiredBy(installed));
      const bufs = packages.removable.taken().all();
      const yes = pinned(new Vec<Pinned<Buf>>());
      const no = pinned(new Vec<Pinned<Buf>>());
      for (const buf of bufs) {
        if (uses.all().some(other => isSame(other.bytes(), buf.bytes()))) yes.push(buf);
        else no.push(buf);
      }
      packages.removable.become(no);
      for (const name of yes.all()) {
        const need: Need = { kind: NeedKind.Dependent, value: pinned(stays.clone()) };
        packages.needed.push([name.clone(), need]);
        staying.push(name);
      }
    }
    mergeSortSliceBy<[Pinned<Buf>, Need]>(packages.needed.all(), (a, b) => orderOfBytes(a[0].bytes(), b[0].bytes()));
    return packages.moved();
  }

  json(this: Pinned<Packages>): Json {
    const all = this.needed.all();
    const texts2 = texts(this.removable.all());
    const vec = pinned(new Vec<Json>());
    vec.reserve(all.length);
    for (const [name, need] of all) {
      const by2 = needBy(need);
      vec.push(
        printConfigObject(
          vecOf([
            [letters("name"), printConfigText(name.bytes())],
            [letters("reason"), printConfigText(needKey(need))],
            [letters("by"), by2 !== null ? printConfigText(by2) : { kind: JsonKind.Null }],
          ]),
        ),
      );
    }
    const json2: Json = { kind: JsonKind.Array, value: vec };
    const vec2 = pinned(new Vec<Json>());
    vec2.reserve(3);
    for (const item of [NOT_CHECKED[0], NOT_CHECKED[1], NOT_CHECKED[2]] as const) vec2.push(printConfigText(bytesNear(item)));
    return printConfigObject(
      vecOf([
        [letters("removable"), texts2],
        [letters("needed"), json2],
        [letters("not_checked"), { kind: JsonKind.Array, value: vec2 }],
      ]),
    );
  }

  write(this: Pinned<Packages>, out: Pinned<Buf>, colors: boolean): void {
    if (this.removable.length === 0 && this.needed.length === 0) return;
    out.push(10);
    if (this.removable.length !== 0) {
      const names = pinned(new Buf());
      let isFirst = true;
      for (const item of this.removable.all()) {
        if (!isFirst) names.addShort(0x202cn, 2);
        isFirst = false;
        names.add(item.bytes());
      }
      out.addText(tinted(colors, c => `${c.green}You can remove:${c.r} `));
      addAsUtf8(out, names.bytes());
      out.push(10);
    }
    const groups = pinned(new Vec<[Need, Pinned<Vec<Bytes>>]>());
    const all = this.needed.all();
    for (const [name, need] of all) {
      const needs = groups.all();
      let group: One<[Need, Pinned<Vec<Bytes>>]> | null = null;
      for (let i = 0; i < needs.length; i++) {
        if (equalsNeed(needs[i][0], need)) {
          group = oneOf(needs, i);
          break;
        }
      }
      if (group !== null) group[0][1].push(name.bytes());
      else groups.push([need, vecOf([name.bytes()])]);
    }
    const needs = groups.all();
    for (let at = 0; at < needs.length; at++) {
      const [need, names] = needs[at];
      const label = at === 0 ? "Still needed:  " : "               ";
      let x: true | null;
      if (colors) {
        const buf = pinned(new Buf());
        let isFirst = true;
        for (const name of names.all()) {
          if (!isFirst) buf.addShort(0x202cn, 2);
          isFirst = false;
          buf.add(name);
        }
        out.addText(label);
        out.push(32);
        addAsUtf8(out, buf.bytes());
        out.addShort(0x286d325b1b20n, 6);
        out.addText(needExplanation(need, names.length));
        out.addShort(0xa6d305b1b29n, 6);
        x = true;
      } else {
        const buf = pinned(new Buf());
        let isFirst = true;
        for (const name of names.all()) {
          if (!isFirst) buf.addShort(0x202cn, 2);
          isFirst = false;
          buf.add(name);
        }
        out.addText(label);
        out.push(32);
        addAsUtf8(out, buf.bytes());
        out.addShort(0x2820n, 2);
        out.addText(needExplanation(need, names.length));
        out.addShort(0xa29n, 2);
        x = true;
      }
    }
    if (this.removable.length !== 0) {
      let x: true | null;
      if (colors) {
        out.addText("\u001b[2mNot checked:    ");
        out.addText(JSON_TABLE.join(", "));
        out.addShort(0xa6d305b1bn, 5);
        x = true;
      } else {
        out.addText("Not checked:    ");
        out.addText(JSON_TABLE.join(", "));
        out.push(10);
        x = true;
      }
    }
  }
}
