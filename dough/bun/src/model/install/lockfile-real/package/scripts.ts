"use on demand";
import type { Bytes } from "../../../../../rust/bytes.ts";
import { type Aim, aimed } from "../../../../../rust/pointers.ts";
import { pinned } from "../../../../../rust/vec.ts";
import type { Log } from "../../../../ast/index.ts";
import { ThrownInstallErrorError } from "../../../../install/error.ts";
import { Lockfile, type StringBuilder } from "../../../../install/lockfile.ts";
import { type List, type Scripts, scriptsFillFromPackageJson } from "../../../../install/lockfile/package/scripts.ts";
import type { Tag } from "../../../../install/resolution.ts";
import { IS_PASSING } from "../../../parsers/json-stage2.ts";
import { LocalKey } from "../../../std/thread/local.ts";

let SCRIPTS_ROOM_HERE: PerThread<Pinned<LocalKey<Lockfile>> | null> = null;
function ROOM(): Pinned<LocalKey<Lockfile>> {
  return (SCRIPTS_ROOM_HERE ??= pinned(new LocalKey<Lockfile>(atFirst())));
}

function atFirst(): Lockfile {
  return Lockfile.initEmptyValue();
}

export function fillFromPackageJson(
  it: Aim<Scripts>,
  builder: Pinned<StringBuilder>,
  log: Log,
  folder: Bytes,
): boolean | ThrownInstallErrorError {
  const localkey = IS_PASSING();
  localkey.value = true;
  const result = scriptsFillFromPackageJson(it, builder, log, folder);
  const localkey2 = IS_PASSING();
  localkey2.value = false;
  if (result instanceof ThrownInstallErrorError) return result;
  return result;
}

export function createFromPackageJson(
  it: Aim<Scripts>,
  log: Log,
  folder: Bytes,
  name: Bytes,
  tag: Tag,
  allowsGyp: boolean,
): Pinned<List> | null | ThrownInstallErrorError {
  const localkey = ROOM();
  const room = localkey.value;
  room.buffers.stringBytes.length = 0;
  room.stringPool.map.clear();
  const gypfile = fillFromPackageJson(it, pinned(room.stringBuilder()), log, folder);
  if (gypfile instanceof ThrownInstallErrorError) return gypfile;
  const rebuilds = allowsGyp && aimed<Scripts>(it).wantsDefaultNodeGyp(folder, gypfile);
  return aimed<Scripts>(it).createList(room.buffers.stringBytes.bytes(), folder, name, tag, rebuilds);
}
