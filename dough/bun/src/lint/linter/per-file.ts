"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isSame, isText, kept } from "../../../rust/bytes.ts";
import { Vec, pinned, vecOf } from "../../../rust/vec.ts";
import { letters } from "dough";
import { sortSliceUnstableByKey } from "../../collections/index-sort.ts";
import { boxU8sCmp } from "../../common/answers.ts";
import { parsed, slice } from "../ast/index.ts";
import { Global, globalFromConfigValue, globalOf } from "../language.ts";
import type { JoinedComment } from "../languages.ts";
import { parseListConfig, parseStringConfig } from "./comment.ts";
import type { Eslint8 } from "./config/eslintrc.ts";
import { type ConfigComment, Label, configComments as directivesConfigComments } from "./directives.ts";
import { CommentGlobal, CommentVariables, Tables, environment } from "./globals/index.ts";
import type { File } from "../runner.ts";
import type { Span } from "../span.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { fxBuildHasherBuildHasher } from "../../model/rustc-hash.ts";
import { type Json, jsonAsObject, jsonGet } from "../../sema/json.ts";

/** Each field is computed lazily, once. */
export class PerFile implements Value {
  constructor(
    /** True if config comments are ignored (`noInlineConfig`, `--no-inline-config`). */
    public ignoresComments: boolean,
    public comments: Pinned<Vec<ConfigComment>> | null,
    public variables: Pinned<CommentVariables> | null,
  ) {}

  static default(): PerFile {
    return new PerFile(false, null, null);
  }
}

/** The variable-related part of ESLint's `applyInlineConfig`. */
function variablesIn(file: File, comments: Lasting<ConfigComment[]>): CommentVariables {
  const variables = pinned(CommentVariables.default());
  for (const comment of comments) {
    const text = slice(file, comment.value);
    switch (comment.label) {
      case Label.Env: {
        // ESLint 9+ rejects this comment. Without a config file it still tells us which globals the file
        // expects.
        const language = file.language;
        const eslint8 = language.eslint8;
        let tables: Tables;
        if (eslint8 !== null) tables = Tables.Eslint8;
        else if (eslint8 === null && language.hasNoForeignConfig) tables = Tables.Today;
        else continue;
        for (const name of parseListConfig(text).all()) {
          const eslint8 = language.eslint8;
          const eslint8s: Lasting<Pinned<Eslint8>[]> = eslint8 !== null ? [eslint8] : [];
          for (const part of eslint8s) {
            const json = jsonGet(part.environments, name);
            const globals: Json | null = json !== null ? jsonGet(json, letters("globals")) : null;
            const bufs: Lasting<[Pinned<Buf>, Json][]> | null = globals !== null ? jsonAsObject(globals) : null;
            const globals2: Lasting<[Pinned<Buf>, Json][]> = bufs !== null ? bufs : [];
            for (const item of globals2) {
              const f = (given: [Pinned<Buf>, Json]): [Bytes, Global] | null => {
                const name = given[0];
                const configValue = globalFromConfigValue(given[1]);
                if (configValue === null) return null;
                return [name.bytes(), configValue];
              };
              const it = f(item);
              if (it === null) continue;
              const k: Cow<Bytes, Pinned<Buf>> = { kind: CowKind.Owned, value: pinned(Buf.of(it[0])) };
              const v = it[1];
              variables.envCommentGlobals.insert(k, v);
            }
          }
          const name2: Bytes = isText(name, "es6") ? letters("es2015") : name;
          const bytess = environment(name2, tables);
          const bytess2: Lasting<Lasting<[Bytes, Global][]>[]> = bytess !== null ? [bytess] : [];
          for (const part of bytess2) {
            for (const item of part) {
              const k: Cow<Bytes, Pinned<Buf>> = { kind: CowKind.Borrowed, value: item[0] };
              const v = item[1];
              variables.envCommentGlobals.insert(k, v);
            }
          }
        }
        break;
      }
      case Label.Exported:
        for (const name of parseListConfig(text).all()) if (variables.isExported.insert(kept(name))) variables.exported.push(kept(name));
        break;
      case Label.Global: {
        const all = parseStringConfig(text).all();
        for (const [name, setting] of all) {
          const setting2 = setting !== null ? globalOf(setting.bytes()) : Global.Readonly;
          if (setting2 === null) continue;
          const known = variables.globalByName.get(name.bytes());
          const global = known !== null ? (known < variables.globals.length ? variables.globals.room[known] : null) : null;
          if (global !== null) {
            global.setting = setting2 as Global;
            global.comments.push(comment.span);
          } else {
            const at = variables.globals.length;
            const buffer = pinned(name.clone());
            variables.globalByName.insert(buffer.bytes(), at);
            variables.globals.push(new CommentGlobal(name.bytes(), setting2, vecOf([comment.span])));
          }
        }
        break;
      }
    }
  }
  return variables.moved();
}

/** Ignores the file's config comments from now on. */
export function ignoreConfigComments(self: File): void {
  self.lazy.linter.ignoresComments = true;
}

/** ESLint's `getInlineConfigNodes()`. */
export function configComments(self: File): Lasting<ConfigComment[]> {
  "use inline";
  self.lazy.linter.comments ??= directivesConfigComments(self);
  return self.lazy.linter.comments.all();
}

/** Returns the comment containing `span`, if that comment is a `JoinedComment`. */
export function joinedComment(self: File, span: Span): Pinned<JoinedComment> | null {
  const parsed2 = parsed(self);
  if (parsed2 === null) return null;
  return parsed2.joined.all().find(item => item.value.contains(span)) ?? null;
}

/** Returns the text at `span`, which must be inside a `ConfigComment`. */
export function sliceOfComment(self: File, span: Span): Bytes {
  const joined = joinedComment(self, span);
  if (joined !== null) {
    const all = joined.getText();
    const from = joined.indexOf(span.start);
    const to = joined.indexOf(span.end);
    return from <= to && to <= all.length ? cut(all, from, to) : NOTHING;
  }
  return slice(self, span);
}

function commentVariables(self: File): Pinned<CommentVariables> | null {
  const perFile = self.lazy.linter;
  if (!perFile.ignoresComments) return (perFile.variables ??= variablesIn(self, configComments(self)));
  return null;
}

/**
 * Variables listed in the file's `/* global * /` comments, in order of first mention. Includes the ones ESLint
 * marks with `variable.eslintExplicitGlobal` and the ones a comment turns off.
 */
export function globalsInComments(self: File): Lasting<CommentGlobal[]> {
  "use inline";
  const variables = commentVariables(self);
  return variables !== null ? variables.globals.all() : [];
}

/** Looks up `name` in `File.globalsInComments`. */
export function globalInComments(self: File, name: Bytes): Pinned<CommentGlobal> | null {
  const variables = commentVariables(self);
  if (variables === null) return null;
  const at = variables.globalByName.lookUp(name);
  if (at === undefined) return null;
  return at < variables.globals.length ? variables.globals.room[at] : null;
}

/** Returns `name`'s setting in the environments listed in the file's `/* eslint-env * /` comments. */
export function globalOfEnvironmentInComments(self: File, name: Bytes): Global | null {
  const variables = commentVariables(self);
  if (variables === null) return null;
  const state = fxBuildHasherBuildHasher();
  state.writeUsize(name.length);
  state.write(name);
  const variablesIsSame = variables.envCommentGlobals.rows.places.find(state.finish(), i =>
    isSame(cowDeref_U8s(variables.envCommentGlobals.rows.keys.room[i]), name),
  );
  return variablesIsSame !== null ? variables.envCommentGlobals.rows.values.room[variablesIsSame] : null;
}

/** Globals from the environments listed in the file's `/* eslint-env * /` comments, sorted by name. */
export function globalsOfEnvironmentsInComments(self: File): Vec<[Bytes, Global]> {
  const variables = commentVariables(self);
  if (variables === null) return new Vec<[Bytes, Global]>();
  const iterator = pinned(variables.envCommentGlobals.iter<Global, Global>());
  const all = pinned(new Vec<[Bytes, Global]>());
  for (let next = iterator.next(); next !== null; next = iterator.next()) all.push([cowDeref_U8s(next[0]), next[1]]);
  sortSliceUnstableByKey<[Bytes, Global], Bytes>(all.all(), it => it[0], boxU8sCmp);
  return all.moved();
}

/** Names listed in the file's `/* exported * /` comments. */
export function exportedInComments(self: File): Lasting<Bytes[]> {
  "use inline";
  const variables = commentVariables(self);
  return variables !== null ? variables.exported.all() : [];
}

/** True if `name` is in `File.exportedInComments`. */
export function isExportedInComments(self: File, name: Bytes): boolean {
  const variables = commentVariables(self);
  if (variables === null) return false;
  return variables.isExported.has(name);
}
