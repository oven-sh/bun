"use on demand";
"use among threads";
import { DEPENDENCY_GROUP_FOUR, type DependencyGroup } from "../install-types/resolver-hooks.ts";
import { SCRIPTS_NAMES } from "./lockfile.ts";

export const LOCKFILE_REAL_SCRIPTS_NAMES_AT_HAND: Inline<Lasting<string[]>, 6> = SCRIPTS_NAMES.slice();

export const UPDATE_PACKAGE_JSON_AND_INSTALL_WITH_MANAGER_WITH_UPDATES_TABLE: Lasting<DependencyGroup[]> = [
  DEPENDENCY_GROUP_FOUR[0],
  DEPENDENCY_GROUP_FOUR[1],
  DEPENDENCY_GROUP_FOUR[2],
  DEPENDENCY_GROUP_FOUR[3],
];
