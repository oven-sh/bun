"use on demand";
import type { Bytes } from "../../rust/bytes.ts";
import { pinned } from "../../rust/vec.ts";

const CHAR_TABLE: Inline<Bytes, 38> = new Uint8Array([
  73, 97, 98, 66, 75, 69, 99, 68, 103, 104, 106, 118, 105, 67, 108, 76, 102, 80, 82, 114, 110, 116, 85, 117, 112, 71, 119, 101, 120, 122,
  111, 113, 107, 65, 87, 100, 78, 70,
]);

function copied38Boolean(x: Lasting<boolean[]>): Lasting<boolean[]> {
  "use inline";
  return pinned(new Room38Boolean(x.slice())).all;
}

function filled38Boolean(x: boolean): Lasting<boolean[]> {
  "use inline";
  return pinned(new Room38Boolean(new Array<boolean>(38).fill(x))).all;
}

export const enum Tag {
  AddCommand,
  AutoCommand,
  BuildCommand,
  BunxCommand,
  CheckCommand,
  CompileCommand,
  CreateCommand,
  DiscordCommand,
  GetCompletionsCommand,
  HelpCommand,
  InitCommand,
  InfoCommand,
  InstallCommand,
  InstallCompletionsCommand,
  LinkCommand,
  LintCommand,
  FormatCommand,
  PackageManagerCommand,
  RemoveCommand,
  RunCommand,
  /** arg0 == 'node' */
  RunAsNodeCommand,
  TestCommand,
  UnlinkCommand,
  UpdateCommand,
  UpgradeCommand,
  ReplCommand,
  ReservedCommand,
  ExecCommand,
  PatchCommand,
  PatchCommitCommand,
  OutdatedCommand,
  UpdateInteractiveCommand,
  PublishCommand,
  AuditCommand,
  WhyCommand,
  DedupeCommand,
  PruneCommand,
  FuzzilliCommand,
}

/**
 * Used by crash reports.
 *
 * This must be kept in sync with https://github.com/oven-sh/bun.report/blob/62601d8aafb9c0d29554dfc3f8854044ec04d367/backend/remap.ts#L10
 */
export function tagChar(self: Tag): u8 {
  return CHAR_TABLE[self];
}

export function tagReadGlobalConfig(self: Tag): boolean {
  switch (self) {
    case Tag.BunxCommand:
    case Tag.PackageManagerCommand:
    case Tag.InstallCommand:
    case Tag.AddCommand:
    case Tag.RemoveCommand:
    case Tag.UpdateCommand:
    case Tag.PatchCommand:
    case Tag.PatchCommitCommand:
    case Tag.OutdatedCommand:
    case Tag.PublishCommand:
    case Tag.AuditCommand:
    case Tag.DedupeCommand:
    case Tag.PruneCommand:
      return true;
    default:
      return false;
  }
}

export function tagIsNpmRelated(self: Tag): boolean {
  switch (self) {
    case Tag.BunxCommand:
    case Tag.LinkCommand:
    case Tag.UnlinkCommand:
    case Tag.PackageManagerCommand:
    case Tag.InstallCommand:
    case Tag.AddCommand:
    case Tag.RemoveCommand:
    case Tag.UpdateCommand:
    case Tag.PatchCommand:
    case Tag.PatchCommitCommand:
    case Tag.OutdatedCommand:
    case Tag.PublishCommand:
    case Tag.AuditCommand:
    case Tag.DedupeCommand:
    case Tag.PruneCommand:
      return true;
    default:
      return false;
  }
}

class Room38Boolean implements Value {
  constructor(readonly all: Inline<Lasting<boolean[]>, 38>) {}
}

export const LOADS_CONFIG: Lasting<boolean[]> = ((): Lasting<boolean[]> => {
  const a = filled38Boolean(false);
  a[2] = true;
  a[5] = true;
  a[21] = true;
  a[15] = true;
  a[16] = true;
  a[12] = true;
  a[0] = true;
  a[18] = true;
  a[23] = true;
  a[28] = true;
  a[29] = true;
  a[17] = true;
  a[3] = true;
  a[1] = true;
  a[19] = true;
  a[20] = true;
  a[30] = true;
  a[31] = true;
  a[32] = true;
  a[33] = true;
  a[35] = true;
  a[36] = true;
  return copied38Boolean(a);
})();

export const ALWAYS_LOADS_CONFIG: Lasting<boolean[]> = ((): Lasting<boolean[]> => {
  const a = filled38Boolean(false);
  a[2] = true;
  a[5] = true;
  a[21] = true;
  a[15] = true;
  a[16] = true;
  a[12] = true;
  a[0] = true;
  a[18] = true;
  a[23] = true;
  a[28] = true;
  a[29] = true;
  a[17] = true;
  a[3] = true;
  a[30] = true;
  a[31] = true;
  a[32] = true;
  a[33] = true;
  a[35] = true;
  a[36] = true;
  return copied38Boolean(a);
})();

export const USES_GLOBAL_OPTIONS: Lasting<boolean[]> = ((): Lasting<boolean[]> => {
  const a = filled38Boolean(true);
  a[0] = false;
  a[33] = false;
  a[35] = false;
  a[36] = false;
  a[3] = false;
  a[4] = false;
  a[15] = false;
  a[16] = false;
  a[6] = false;
  a[11] = false;
  a[12] = false;
  a[14] = false;
  a[30] = false;
  a[31] = false;
  a[17] = false;
  a[28] = false;
  a[29] = false;
  a[32] = false;
  a[18] = false;
  a[22] = false;
  a[23] = false;
  a[34] = false;
  return copied38Boolean(a);
})();
