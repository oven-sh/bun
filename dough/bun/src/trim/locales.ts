"use on demand";
import { makeAsciiLowercase, orderOfBytes, zeros } from "../../rust/buf.ts";
import { type Bytes, isAsciiLetter, kept } from "../../rust/bytes.ts";
import { unreachable } from "../../rust/core.ts";
import { ThrownUsize } from "../../rust/lists.ts";
import { Vec, pinned, searchBy, sortPart } from "../../rust/vec.ts";
import { letters } from "dough";
import { splitAny } from "../ahead.ts";
import { ThrownTrimRequestError, TrimRequestErrorKind } from "./error.ts";
import { type LocaleGroup, type UsedLocales, UsedLocalesKind, localeGroupCmp } from "./model.ts";
import type { IcuLanguage } from "./table.ts";

export function resolveWantedGroups(
  used: UsedLocales,
  requested: Lasting<Bytes[]> | null,
  languages: Lasting<Pinned<IcuLanguage>[]>,
): WantedLocaleGroups {
  if (languages.length === 0) return { kind: WantedLocaleGroupsKind.All };
  const groups = pinned(new Vec<u16>());
  if (requested !== null) {
    for (const tag of requested) {
      const group = findTagGroup(languages, tag);
      if (group === null) throw new ThrownTrimRequestError({ kind: TrimRequestErrorKind.UnknownLocale, value: kept(tag) });
      groups.push(group);
    }
  } else {
    if (requested === null && used.kind === UsedLocalesKind.Unknown) return { kind: WantedLocaleGroupsKind.All };
    if (!(requested === null && used.kind === UsedLocalesKind.Listed)) unreachable();
    const tags = used.value;
    for (const tag of tags.all()) {
      const group = findTagGroup(languages, tag);
      if (group === null) return { kind: WantedLocaleGroupsKind.All };
      groups.push(group);
    }
  }
  sortPart(groups.room, 0, groups.length, (x, y) => localeGroupCmp(x, y));
  groups.dedup((x, y) => x === y);
  return { kind: WantedLocaleGroupsKind.Listed, value: groups };
}

function findTagGroup(languages: Lasting<Pinned<IcuLanguage>[]>, tag: Bytes): LocaleGroup | null {
  const name = languageOf(tag);
  if (name === null) return null;
  return findGroup(languages, name);
}

function languageOf(tag: Bytes): Bytes | null {
  const language = splitAny(tag, letters("-_")).next();
  if (language === null) return null;
  if (!(language.length === 2 || language.length === 3) || !language.every(x => isAsciiLetter(x))) return null;
  const name = zeros(4);
  name.set(language);
  makeAsciiLowercase(name);
  return kept(name);
}

function findGroup(languages: Lasting<Pinned<IcuLanguage>[]>, name: Bytes): LocaleGroup | null {
  "use inline";
  const position = searchBy(languages, x => orderOfBytes(x.name, name));
  if (!!(position instanceof ThrownUsize)) return null;
  return languages[position].group;
}

export function wantedLocaleGroupsContains(self: WantedLocaleGroups, group: LocaleGroup): boolean {
  "use inline";
  if (self.kind === WantedLocaleGroupsKind.All) return true;
  const groups = self.value;
  return !(searchBy(groups.all(), x => localeGroupCmp(x, group)) instanceof ThrownUsize);
}

export const enum WantedLocaleGroupsKind {
  All,
  Listed,
}
export type WantedLocaleGroups =
  | { readonly kind: WantedLocaleGroupsKind.All }
  | { readonly kind: WantedLocaleGroupsKind.Listed; readonly value: Pinned<Vec<LocaleGroup>> };
