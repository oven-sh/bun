"use on demand";
"use among threads";
import { Buf, zeros } from "../../../rust/buf.ts";
import { type Bytes, bytesNear, cut } from "../../../rust/bytes.ts";
import { displayed, formatted } from "../../../rust/formatting.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { ch, letters, u64 } from "dough";
import { PathSep, bytesToHexLower, hexByteLower } from "../../bun-core/fmt.ts";
import {
  ARCHITECTURE_ALL_VALUE,
  ARCHITECTURE_NAME_MAP_KVS,
  BEHAVIOR_NAMED_FLAGS,
  type Dependency,
  DependencyVersionValueKind,
  FromFrom,
  OPERATING_SYSTEM_ALL_VALUE,
  OPERATING_SYSTEM_NAME_MAP_KVS,
  type Repository,
  URIKind,
  architectureHas,
  libcSingleName,
  operatingSystemHas,
} from "../../install-types/resolver-hooks.ts";
import { Tag } from "../bin.ts";
import { ThrownInstallErrorError } from "../error.ts";
import { Origin, invalid_package_id } from "../index.ts";
import { TAG_UNKNOWN } from "../integrity.ts";
import {
  EntryKind,
  FORMAT_VERSION_V0,
  FORMAT_VERSION_V1,
  FORMAT_VERSION_V2,
  FORMAT_VERSION_V3,
  type FormatVersion,
  type Lockfile,
} from "../lockfile.ts";
import { Package, multiArrayListItemsName } from "./package.ts";
import { SCRIPTS_FIELD_NAMES } from "./package/scripts.ts";
import { IteratorPathStyle, depthBufUninit, relativePathAndDepth } from "./tree.ts";
import { tagName } from "../resolution.ts";
import { cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { GenericPath } from "../../paths/path.ts";
import { toPortable } from "../../paths/portable.ts";
import { type SemverStringString, stringFmtJson, stringSlice } from "../../semver/index.ts";
import type { VersionType } from "../../semver/version.ts";

function jsonStringifyDependency(
  this_: Lockfile,
  w: Pinned<WriteStream>,
  depId: u32,
  dep: Pinned<Dependency>,
  res: u32,
): true | ThrownInstallErrorError {
  const sb = this_.buffers.stringBytes.bytes();
  const result = w.beginObject();
  if (result instanceof ThrownInstallErrorError) return result;
  const objectField = w.objectField(letters("name"));
  if (objectField instanceof ThrownInstallErrorError) return objectField;
  const write = w.write(stringSlice(dep.name, sb), u8sWriteJson);
  if (write instanceof ThrownInstallErrorError) return write;
  if (dep.version.isNpmAlias()) {
    const objectField = w.objectField(letters("is_alias"));
    if (objectField instanceof ThrownInstallErrorError) return objectField;
    const write = w.write(true, boolWriteJson);
    if (write instanceof ThrownInstallErrorError) return write;
  }
  const objectField2 = w.objectField(letters("literal"));
  if (objectField2 instanceof ThrownInstallErrorError) return objectField2;
  const write2 = w.write(stringSlice(dep.version.literal, sb), u8sWriteJson);
  if (write2 instanceof ThrownInstallErrorError) return write2;
  const objectField3 = w.objectField(bytesNear(FromFrom(dep.version.tag())));
  if (objectField3 instanceof ThrownInstallErrorError) return objectField3;
  const x = dep.version.value;
  matched: {
    let path: SemverStringString;
    let info: Repository;
    arm2: {
      switch (x.kind) {
        case DependencyVersionValueKind.Uninitialized: {
          const writeNull = w.writeNull();
          if (writeNull instanceof ThrownInstallErrorError) return writeNull;
          break matched;
        }
        case DependencyVersionValueKind.Npm: {
          const info = x.value;
          const beginObject = w.beginObject();
          if (beginObject instanceof ThrownInstallErrorError) return beginObject;
          const objectField = w.objectField(letters("name"));
          if (objectField instanceof ThrownInstallErrorError) return objectField;
          const write = w.write(stringSlice(info.name, sb), u8sWriteJson);
          if (write instanceof ThrownInstallErrorError) return write;
          const objectField2 = w.objectField(letters("version"));
          if (objectField2 instanceof ThrownInstallErrorError) return objectField2;
          const print = w.print(`"${formatted(f => info.version.fmt(sb).fmt(f))}"`);
          if (print instanceof ThrownInstallErrorError) return print;
          w.endObject();
          break matched;
        }
        case DependencyVersionValueKind.DistTag: {
          const info = x.value;
          const beginObject = w.beginObject();
          if (beginObject instanceof ThrownInstallErrorError) return beginObject;
          const objectField = w.objectField(letters("name"));
          if (objectField instanceof ThrownInstallErrorError) return objectField;
          const write = w.write(stringSlice(info.name, sb), u8sWriteJson);
          if (write instanceof ThrownInstallErrorError) return write;
          const objectField2 = w.objectField(letters("tag"));
          if (objectField2 instanceof ThrownInstallErrorError) return objectField2;
          const write2 = w.write(stringSlice(info.name, sb), u8sWriteJson);
          if (write2 instanceof ThrownInstallErrorError) return write2;
          w.endObject();
          break matched;
        }
        case DependencyVersionValueKind.Tarball: {
          const info = x.value;
          const beginObject = w.beginObject();
          if (beginObject instanceof ThrownInstallErrorError) return beginObject;
          const uri = info.uri;
          let uriTag: string;
          let uriSlice: Bytes;
          if (uri.kind === URIKind.Local) {
            const s = uri.value;
            uriTag = "local";
            uriSlice = stringSlice(s, sb);
          } else {
            const s = uri.value;
            uriTag = "remote";
            uriSlice = stringSlice(s, sb);
          }
          const objectField = w.objectField(bytesNear(uriTag));
          if (objectField instanceof ThrownInstallErrorError) return objectField;
          const write = w.write(uriSlice, u8sWriteJson);
          if (write instanceof ThrownInstallErrorError) return write;
          const objectField2 = w.objectField(letters("package_name"));
          if (objectField2 instanceof ThrownInstallErrorError) return objectField2;
          const write2 = w.write(stringSlice(info.packageName, sb), u8sWriteJson);
          if (write2 instanceof ThrownInstallErrorError) return write2;
          w.endObject();
          break matched;
        }
        case DependencyVersionValueKind.Folder:
          path = x.value;
          break;
        case DependencyVersionValueKind.Symlink:
          path = x.value;
          break;
        case DependencyVersionValueKind.Workspace:
          path = x.value;
          break;
        case DependencyVersionValueKind.Git:
          info = x.value;
          break arm2;
        case DependencyVersionValueKind.Github:
          info = x.value;
          break arm2;
        case DependencyVersionValueKind.Catalog: {
          const info = x.value;
          const beginObject = w.beginObject();
          if (beginObject instanceof ThrownInstallErrorError) return beginObject;
          const objectField = w.objectField(letters("name"));
          if (objectField instanceof ThrownInstallErrorError) return objectField;
          const write = w.write(stringSlice(dep.name, sb), u8sWriteJson);
          if (write instanceof ThrownInstallErrorError) return write;
          const objectField2 = w.objectField(letters("version"));
          if (objectField2 instanceof ThrownInstallErrorError) return objectField2;
          const print = w.print(`"catalog:${displayed(stringFmtJson(info, sb, false))}"`);
          if (print instanceof ThrownInstallErrorError) return print;
          w.endObject();
          break matched;
        }
      }
      const write = w.write(stringSlice(path, sb), u8sWriteJson);
      if (write instanceof ThrownInstallErrorError) return write;
      break matched;
    }
    const beginObject = w.beginObject();
    if (beginObject instanceof ThrownInstallErrorError) return beginObject;
    const objectField = w.objectField(letters("owner"));
    if (objectField instanceof ThrownInstallErrorError) return objectField;
    const write = w.write(stringSlice(info.owner, sb), u8sWriteJson);
    if (write instanceof ThrownInstallErrorError) return write;
    const objectField2 = w.objectField(letters("repo"));
    if (objectField2 instanceof ThrownInstallErrorError) return objectField2;
    const write2 = w.write(stringSlice(info.repo, sb), u8sWriteJson);
    if (write2 instanceof ThrownInstallErrorError) return write2;
    const objectField3 = w.objectField(letters("committish"));
    if (objectField3 instanceof ThrownInstallErrorError) return objectField3;
    const write3 = w.write(stringSlice(info.committish, sb), u8sWriteJson);
    if (write3 instanceof ThrownInstallErrorError) return write3;
    const objectField4 = w.objectField(letters("resolved"));
    if (objectField4 instanceof ThrownInstallErrorError) return objectField4;
    const write4 = w.write(stringSlice(info.resolved, sb), u8sWriteJson);
    if (write4 instanceof ThrownInstallErrorError) return write4;
    const objectField5 = w.objectField(letters("package_name"));
    if (objectField5 instanceof ThrownInstallErrorError) return objectField5;
    const write5 = w.write(stringSlice(info.packageName, sb), u8sWriteJson);
    if (write5 instanceof ThrownInstallErrorError) return write5;
    w.endObject();
  }
  const objectField4 = w.objectField(letters("package_id"));
  if (objectField4 instanceof ThrownInstallErrorError) return objectField4;
  if (res === invalid_package_id) {
    const writeNull = w.writeNull();
    if (writeNull instanceof ThrownInstallErrorError) return writeNull;
  } else {
    const write = w.write_2<u32>(res, u32WriteJson);
    if (write instanceof ThrownInstallErrorError) return write;
  }
  const objectField5 = w.objectField(letters("behavior"));
  if (objectField5 instanceof ThrownInstallErrorError) return objectField5;
  const beginObject = w.beginObject();
  if (beginObject instanceof ThrownInstallErrorError) return beginObject;
  for (const [name, getter] of BEHAVIOR_NAMED_FLAGS) {
    if (getter(dep.behavior)) {
      const objectField = w.objectField(bytesNear(name));
      if (objectField instanceof ThrownInstallErrorError) return objectField;
      const write = w.write(true, boolWriteJson);
      if (write instanceof ThrownInstallErrorError) return write;
    }
  }
  w.endObject();
  const objectField6 = w.objectField(letters("id"));
  if (objectField6 instanceof ThrownInstallErrorError) return objectField6;
  const write3 = w.write_2<u32>(depId, u32WriteJson);
  if (write3 instanceof ThrownInstallErrorError) return write3;
  w.endObject();
  return true;
}

export function jsonStringify(this_: Lockfile, w: Pinned<WriteStream>): true | ThrownInstallErrorError {
  const sb = this_.buffers.stringBytes.bytes();
  const result = w.beginObject();
  if (result instanceof ThrownInstallErrorError) return result;
  const objectField = w.objectField(letters("format"));
  if (objectField instanceof ThrownInstallErrorError) return objectField;
  const write = w.write(bytesNear(formatVersionName(this_.format)), u8sWriteJson);
  if (write instanceof ThrownInstallErrorError) return write;
  const objectField2 = w.objectField(letters("meta_hash"));
  if (objectField2 instanceof ThrownInstallErrorError) return objectField2;
  const hex = zeros(64);
  const n = bytesToHexLower(this_.metaHash, hex);
  const write2 = w.write(cut(hex, 0, n), u8sWriteJson);
  if (write2 instanceof ThrownInstallErrorError) return write2;
  const objectField3 = w.objectField(letters("package_index"));
  if (objectField3 instanceof ThrownInstallErrorError) return objectField3;
  const beginObject = w.beginObject();
  if (beginObject instanceof ThrownInstallErrorError) return beginObject;
  const iterator = pinned(this_.packageIndex.iter());
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    const [k, entry] = next;
    const firstId = entry.kind === EntryKind.Id ? entry.value : entry.value.room[0];
    const name = stringSlice(multiArrayListItemsName(this_.packages)[firstId], sb);
    const objectField = w.objectField(name);
    if (objectField instanceof ThrownInstallErrorError) return objectField;
    if (entry.kind === EntryKind.Id) {
      const id = entry.value;
      const write = w.write_2<u32>(id, u32WriteJson);
      if (write instanceof ThrownInstallErrorError) return write;
    } else {
      const ids = entry.value;
      const beginArray = w.beginArray();
      if (beginArray instanceof ThrownInstallErrorError) return beginArray;
      for (const id of ids.all()) {
        const write = w.write_2<u32>(id, u32WriteJson);
        if (write instanceof ThrownInstallErrorError) return write;
      }
      const endArray = w.endArray();
      if (endArray instanceof ThrownInstallErrorError) return endArray;
    }
  }
  w.endObject();
  const objectField4 = w.objectField(letters("trees"));
  if (objectField4 instanceof ThrownInstallErrorError) return objectField4;
  const beginArray = w.beginArray();
  if (beginArray instanceof ThrownInstallErrorError) return beginArray;
  const dependencies = this_.buffers.dependencies.all();
  const hoistedDeps = this_.buffers.hoistedDependencies.all();
  const resolutions = this_.buffers.resolutions.all();
  const depthBuf = depthBufUninit();
  const pathBuf = pinned(GenericPath.new());
  const end = this_.buffers.trees.length;
  for (let treeId = 0; treeId < end; treeId++) {
    const beginObject = w.beginObject();
    if (beginObject instanceof ThrownInstallErrorError) return beginObject;
    const tree = pinned(this_.buffers.trees.room[treeId].copy());
    const objectField = w.objectField(letters("id"));
    if (objectField instanceof ThrownInstallErrorError) return objectField;
    const write = w.write_2<usize>(treeId, usizeWriteJson);
    if (write instanceof ThrownInstallErrorError) return write;
    const pathAndDepth = relativePathAndDepth(
      this_.buffers.trees.all(),
      hoistedDeps,
      this_.buffers.dependencies.all(),
      this_.buffers.stringBytes.bytes(),
      treeId,
      pathBuf,
      depthBuf,
      IteratorPathStyle.NodeModules,
    );
    const [relativePath, depth] = pathAndDepth;
    const objectField2 = w.objectField(letters("path"));
    if (objectField2 instanceof ThrownInstallErrorError) return objectField2;
    const write2 = w.write(cowDeref_U8s(toPortable(relativePath)), u8sWriteJson);
    if (write2 instanceof ThrownInstallErrorError) return write2;
    const objectField3 = w.objectField(letters("depth"));
    if (objectField3 instanceof ThrownInstallErrorError) return objectField3;
    const write3 = w.write_2<usize>(depth, usizeWriteJson);
    if (write3 instanceof ThrownInstallErrorError) return write3;
    const objectField4 = w.objectField(letters("dependencies"));
    if (objectField4 instanceof ThrownInstallErrorError) return objectField4;
    const beginObject2 = w.beginObject();
    if (beginObject2 instanceof ThrownInstallErrorError) return beginObject2;
    for (const treeDepId of tree.dependencies.get<u32>(hoistedDeps)) {
      const dep = dependencies[treeDepId];
      const packageId = resolutions[treeDepId];
      const objectField = w.objectField(stringSlice(dep.name, sb));
      if (objectField instanceof ThrownInstallErrorError) return objectField;
      const beginObject = w.beginObject();
      if (beginObject instanceof ThrownInstallErrorError) return beginObject;
      const objectField2 = w.objectField(letters("id"));
      if (objectField2 instanceof ThrownInstallErrorError) return objectField2;
      const write = w.write_2<u32>(treeDepId, u32WriteJson);
      if (write instanceof ThrownInstallErrorError) return write;
      const objectField3 = w.objectField(letters("package_id"));
      if (objectField3 instanceof ThrownInstallErrorError) return objectField3;
      const write2 = w.write_2<u32>(packageId, u32WriteJson);
      if (write2 instanceof ThrownInstallErrorError) return write2;
      w.endObject();
    }
    w.endObject();
    w.endObject();
  }
  w.endArray();
  const objectField5 = w.objectField(letters("dependencies"));
  if (objectField5 instanceof ThrownInstallErrorError) return objectField5;
  const beginArray2 = w.beginArray();
  if (beginArray2 instanceof ThrownInstallErrorError) return beginArray2;
  const dependencies2 = this_.buffers.dependencies.all();
  const resolutions2 = this_.buffers.resolutions.all();
  const end2 = dependencies2.length;
  for (let depId = 0; depId < end2; depId++) {
    const dep = dependencies2[depId];
    const res = resolutions2[depId];
    const stringifyDependency = jsonStringifyDependency(this_, w, depId, dep, res);
    if (stringifyDependency instanceof ThrownInstallErrorError) return stringifyDependency;
  }
  w.endArray();
  const objectField6 = w.objectField(letters("packages"));
  if (objectField6 instanceof ThrownInstallErrorError) return objectField6;
  const beginArray3 = w.beginArray();
  if (beginArray3 instanceof ThrownInstallErrorError) return beginArray3;
  const end3 = this_.packages.len;
  for (let i = 0; i < end3; i++) {
    const pkg = pinned(
      new Package<u64>(
        this_.packages.name.room[i],
        this_.packages.nameHash.room[i],
        this_.packages.resolution.room[i].copy(),
        this_.packages.dependencies.room[i],
        this_.packages.resolutions.room[i],
        this_.packages.meta.room[i].copy(),
        this_.packages.bin.room[i],
        this_.packages.scripts.room[i],
      ).copy(),
    );
    const beginObject = w.beginObject();
    if (beginObject instanceof ThrownInstallErrorError) return beginObject;
    const objectField = w.objectField(letters("id"));
    if (objectField instanceof ThrownInstallErrorError) return objectField;
    const write = w.write_2<usize>(i, usizeWriteJson);
    if (write instanceof ThrownInstallErrorError) return write;
    const objectField2 = w.objectField(letters("name"));
    if (objectField2 instanceof ThrownInstallErrorError) return objectField2;
    const write2 = w.write(stringSlice(pkg.name, sb), u8sWriteJson);
    if (write2 instanceof ThrownInstallErrorError) return write2;
    const objectField3 = w.objectField(letters("name_hash"));
    if (objectField3 instanceof ThrownInstallErrorError) return objectField3;
    const write3 = w.write(pkg.nameHash, u64WriteJson);
    if (write3 instanceof ThrownInstallErrorError) return write3;
    const objectField4 = w.objectField(letters("resolution"));
    if (objectField4 instanceof ThrownInstallErrorError) return objectField4;
    const res = pkg.resolution;
    const beginObject2 = w.beginObject();
    if (beginObject2 instanceof ThrownInstallErrorError) return beginObject2;
    const objectField5 = w.objectField(letters("tag"));
    if (objectField5 instanceof ThrownInstallErrorError) return objectField5;
    const write4 = w.write(bytesNear(tagName(res.tag) ?? ""), u8sWriteJson);
    if (write4 instanceof ThrownInstallErrorError) return write4;
    const objectField6 = w.objectField(letters("value"));
    if (objectField6 instanceof ThrownInstallErrorError) return objectField6;
    const write5 = w.write(bytesNear(formatted(f => res.fmt(sb, PathSep.Posix).fmt(f))), u8sWriteJson);
    if (write5 instanceof ThrownInstallErrorError) return write5;
    const objectField7 = w.objectField(letters("resolved"));
    if (objectField7 instanceof ThrownInstallErrorError) return objectField7;
    const write6 = w.write(bytesNear(displayed(res.fmtUrl(sb))), u8sWriteJson);
    if (write6 instanceof ThrownInstallErrorError) return write6;
    w.endObject();
    const objectField8 = w.objectField(letters("dependencies"));
    if (objectField8 instanceof ThrownInstallErrorError) return objectField8;
    const beginArray = w.beginArray();
    if (beginArray instanceof ThrownInstallErrorError) return beginArray;
    const from = pkg.dependencies.off;
    const end = (pkg.dependencies.off + pkg.dependencies.len) >>> 0;
    for (let depId = from; depId < end; depId++) {
      const write = w.write_2<u32>(depId, u32WriteJson);
      if (write instanceof ThrownInstallErrorError) return write;
    }
    w.endArray();
    if (pkg.meta.arch !== ARCHITECTURE_ALL_VALUE) {
      const objectField = w.objectField(letters("arch"));
      if (objectField instanceof ThrownInstallErrorError) return objectField;
      const beginArray = w.beginArray();
      if (beginArray instanceof ThrownInstallErrorError) return beginArray;
      for (const [key, value] of ARCHITECTURE_NAME_MAP_KVS) {
        if (architectureHas(pkg.meta.arch, value)) {
          const write = w.write(key, u8sWriteJson);
          if (write instanceof ThrownInstallErrorError) return write;
        }
      }
      w.endArray();
    }
    if (pkg.meta.os !== OPERATING_SYSTEM_ALL_VALUE) {
      const objectField = w.objectField(letters("os"));
      if (objectField instanceof ThrownInstallErrorError) return objectField;
      const beginArray = w.beginArray();
      if (beginArray instanceof ThrownInstallErrorError) return beginArray;
      for (const [key, value] of OPERATING_SYSTEM_NAME_MAP_KVS) {
        if (operatingSystemHas(pkg.meta.os, value)) {
          const write = w.write(key, u8sWriteJson);
          if (write instanceof ThrownInstallErrorError) return write;
        }
      }
      w.endArray();
    }
    const libc = libcSingleName(pkg.meta.libc);
    if (libc !== null) {
      const objectField = w.objectField(letters("libc"));
      if (objectField instanceof ThrownInstallErrorError) return objectField;
      const beginArray = w.beginArray();
      if (beginArray instanceof ThrownInstallErrorError) return beginArray;
      const write = w.write(libc, u8sWriteJson);
      if (write instanceof ThrownInstallErrorError) return write;
      w.endArray();
    }
    const objectField9 = w.objectField(letters("integrity"));
    if (objectField9 instanceof ThrownInstallErrorError) return objectField9;
    if (pkg.meta.integrity.tag !== TAG_UNKNOWN) {
      const print = w.print(`"${displayed(pkg.meta.integrity)}"`);
      if (print instanceof ThrownInstallErrorError) return print;
    } else {
      const writeNull = w.writeNull();
      if (writeNull instanceof ThrownInstallErrorError) return writeNull;
    }
    const objectField10 = w.objectField(letters("man_dir"));
    if (objectField10 instanceof ThrownInstallErrorError) return objectField10;
    const write7 = w.write(stringSlice(pkg.meta.manDir, sb), u8sWriteJson);
    if (write7 instanceof ThrownInstallErrorError) return write7;
    const objectField11 = w.objectField(letters("origin"));
    if (objectField11 instanceof ThrownInstallErrorError) return objectField11;
    const write8 = w.write(bytesNear(originName(pkg.meta.origin)), u8sWriteJson);
    if (write8 instanceof ThrownInstallErrorError) return write8;
    const objectField12 = w.objectField(letters("bin"));
    if (objectField12 instanceof ThrownInstallErrorError) return objectField12;
    switch (pkg.bin.tag) {
      case Tag.None: {
        const writeNull = w.writeNull();
        if (writeNull instanceof ThrownInstallErrorError) return writeNull;
        break;
      }
      case Tag.File: {
        const beginObject = w.beginObject();
        if (beginObject instanceof ThrownInstallErrorError) return beginObject;
        const objectField = w.objectField(letters("file"));
        if (objectField instanceof ThrownInstallErrorError) return objectField;
        const write = w.write(stringSlice(pkg.bin.file(), sb), u8sWriteJson);
        if (write instanceof ThrownInstallErrorError) return write;
        w.endObject();
        break;
      }
      case Tag.NamedFile: {
        const beginObject = w.beginObject();
        if (beginObject instanceof ThrownInstallErrorError) return beginObject;
        const namedFile = pkg.bin.namedFile();
        const objectField = w.objectField(letters("name"));
        if (objectField instanceof ThrownInstallErrorError) return objectField;
        const write = w.write(stringSlice(namedFile[0], sb), u8sWriteJson);
        if (write instanceof ThrownInstallErrorError) return write;
        const objectField2 = w.objectField(letters("file"));
        if (objectField2 instanceof ThrownInstallErrorError) return objectField2;
        const write2 = w.write(stringSlice(namedFile[1], sb), u8sWriteJson);
        if (write2 instanceof ThrownInstallErrorError) return write2;
        w.endObject();
        break;
      }
      case Tag.Dir: {
        const objectField = w.objectField(letters("dir"));
        if (objectField instanceof ThrownInstallErrorError) return objectField;
        const write = w.write(stringSlice(pkg.bin.dir(), sb), u8sWriteJson);
        if (write instanceof ThrownInstallErrorError) return write;
        break;
      }
      default: {
        const beginObject = w.beginObject();
        if (beginObject instanceof ThrownInstallErrorError) return beginObject;
        const data = pkg.bin.map().get(this_.buffers.externStrings.all());
        let binI: usize = 0;
        while (binI < data.length) {
          const objectField = w.objectField(data[binI].slice(sb));
          if (objectField instanceof ThrownInstallErrorError) return objectField;
          const result = w.write(data[binI + 1].slice(sb), u8sWriteJson);
          if (result instanceof ThrownInstallErrorError) return result;
          binI += 2;
        }
        w.endObject();
        break;
      }
    }
    const objectField13 = w.objectField(letters("scripts"));
    if (objectField13 instanceof ThrownInstallErrorError) return objectField13;
    const beginObject3 = w.beginObject();
    if (beginObject3 instanceof ThrownInstallErrorError) return beginObject3;
    for (const [fieldName, getter] of SCRIPTS_FIELD_NAMES) {
      const script = stringSlice(getter(pkg.scripts), sb);
      if (script.length !== 0) {
        const objectField = w.objectField(bytesNear(fieldName));
        if (objectField instanceof ThrownInstallErrorError) return objectField;
        const write = w.write(script, u8sWriteJson);
        if (write instanceof ThrownInstallErrorError) return write;
      }
    }
    w.endObject();
    w.endObject();
  }
  w.endArray();
  const buf = zeros(100);
  const objectField7 = w.objectField(letters("workspace_paths"));
  if (objectField7 instanceof ThrownInstallErrorError) return objectField7;
  const beginObject2 = w.beginObject();
  if (beginObject2 instanceof ThrownInstallErrorError) return beginObject2;
  const all = this_.workspacePaths.getKeys();
  const values = this_.workspacePaths.getValues<[u64], Vec<SemverStringString>, [u64]>();
  const count = Math.min(all.length, values.length);
  for (let i = 0; i < count; i++) {
    const k = all[i];
    const v = values[i];
    const cap = 100;
    let cursor = buf;
    const bytes = bytesNear(`${k}`);
    const fits = Math.min(bytes.length, cursor.length);
    cursor.set(bytes.subarray(0, fits));
    cursor = cursor.subarray(fits);
    const len = cap - cursor.length;
    const objectField = w.objectField(cut(buf, 0, len));
    if (objectField instanceof ThrownInstallErrorError) return objectField;
    const write = w.write(stringSlice(v, sb), u8sWriteJson);
    if (write instanceof ThrownInstallErrorError) return write;
  }
  w.endObject();
  const objectField8 = w.objectField(letters("workspace_versions"));
  if (objectField8 instanceof ThrownInstallErrorError) return objectField8;
  const beginObject3 = w.beginObject();
  if (beginObject3 instanceof ThrownInstallErrorError) return beginObject3;
  const keys = this_.workspaceVersions.getKeys();
  const values2 = this_.workspaceVersions.getValues<VersionType<u64>, Vec<VersionType<u64>>, VersionType<u64>>();
  const count2 = Math.min(keys.length, values2.length);
  for (let i = 0; i < count2; i++) {
    const k = keys[i];
    const v = values2[i];
    const cap = 100;
    let cursor = buf;
    const bytes = bytesNear(`${k}`);
    const fits = Math.min(bytes.length, cursor.length);
    cursor.set(bytes.subarray(0, fits));
    cursor = cursor.subarray(fits);
    const len = cap - cursor.length;
    const objectField = w.objectField(cut(buf, 0, len));
    if (objectField instanceof ThrownInstallErrorError) return objectField;
    const print = w.print(`"${formatted(f => v.fmt(sb).fmt(f))}"`);
    if (print instanceof ThrownInstallErrorError) return print;
  }
  w.endObject();
  w.endObject();
  return true;
}

/** Tag name for the non-exhaustive `FormatVersion`. */
function formatVersionName(v: FormatVersion): string {
  "use inline";
  switch (v) {
    case FORMAT_VERSION_V0:
      return "v0";
    case FORMAT_VERSION_V1:
      return "v1";
    case FORMAT_VERSION_V2:
      return "v2";
    case FORMAT_VERSION_V3:
      return "v3";
  }
  return "";
}

function originName(o: Origin): string {
  "use inline";
  switch (o) {
    case Origin.Local:
      return "local";
    case Origin.Npm:
      return "npm";
    default:
      return "tarball";
  }
}

function boolWriteJson(self: boolean, out: Pinned<Buf>, given: WriteStreamOptions): void {
  "use inline";
  out.add(self ? letters("true") : letters("false"));
}

function u32WriteJson(self: u32, out: Pinned<Buf>, opts: WriteStreamOptions): void {
  "use inline";
  // `.emitNonportableNumbersAsStrings` quotes any integer
  // outside ±2^53 so JS `JSON.parse` round-trips exactly.
  const v = u64(self);
  if (opts.emitNonportableNumbersAsStrings && v > 0x20000000000000n) {
    out.push(34);
    out.addText(String(v));
    out.push(34);
    return;
  }
  out.addText(String(v));
}

function u64WriteJson(self: u64, out: Pinned<Buf>, opts: WriteStreamOptions): void {
  "use inline";
  // `.emitNonportableNumbersAsStrings` quotes any integer
  // outside ±2^53 so JS `JSON.parse` round-trips exactly.
  if (opts.emitNonportableNumbersAsStrings && self > 0x20000000000000n) {
    out.push(34);
    out.addText(String(self));
    out.push(34);
    return;
  }
  out.addText(String(self));
}

function usizeWriteJson(self: usize, out: Pinned<Buf>, opts: WriteStreamOptions): void {
  "use inline";
  // `.emitNonportableNumbersAsStrings` quotes any integer
  // outside ±2^53 so JS `JSON.parse` round-trips exactly.
  const v = u64(self);
  if (opts.emitNonportableNumbersAsStrings && v > 0x20000000000000n) {
    out.push(34);
    out.addText(String(v));
    out.push(34);
    return;
  }
  out.addText(String(v));
}

function u8sWriteJson(self: Bytes, out: Pinned<Buf>, given: WriteStreamOptions): void {
  encodeJsonString(self, out);
}

/**
 * Quote + escape the minimal RFC-8259 set (`"`, `\`, U+0000..U+001F). Input is
 * treated as already-valid UTF-8/WTF-8; the lockfile string buffer never
 * carries lone control bytes outside that range, so high-bit bytes pass
 * through unescaped.
 */
function encodeJsonString(s: Bytes, out: Pinned<Buf>): void {
  out.push(ch('"'));
  for (const c of s) {
    switch (c) {
      case ch('"'):
        out.addShort(0x225cn, 2);
        continue;
      case ch("\\"):
        out.addShort(0x5c5cn, 2);
        continue;
      case 10:
        out.addShort(0x6e5cn, 2);
        continue;
      case 13:
        out.addShort(0x725cn, 2);
        continue;
      case 9:
        out.addShort(0x745cn, 2);
        continue;
    }
    if (c <= 31) {
      out.addShort(0x3030755cn, 4);
      out.add(hexByteLower(c));
      continue;
    }
    out.push(c);
  }
  out.push(ch('"'));
}

/**
 * JSON stringify options. Only the three fields the lockfile binding sets
 * are modelled.
 */
export class WriteStreamOptions implements Value {
  constructor(
    /**
     * `.whitespace = .indent_N` — number of spaces per nesting level. `0`
     * would be `.minified`; the binding always passes `2`.
     */
    readonly indent: usize,
    readonly emitNonportableNumbersAsStrings: boolean,
  ) {}
}

/**
 * JSON write stream over an in-memory `Vec<u8>`, sufficient for
 * `parseLockfile`.
 */
export class WriteStream implements Value {
  constructor(
    readonly out: Inline<Pinned<Buf>>,
    readonly opts: WriteStreamOptions,
    public depth: usize,
    /**
     * Per open container: have we emitted ≥1 element yet (i.e. does the next
     * element need a leading `,`)?
     */
    readonly hadElement: Inline<Pinned<Vec<boolean>>>,
    /**
     * Set by `objectField`; the immediately-following `write`/`print` is the
     * field's value and so skips the element separator (which `objectField`
     * already emitted).
     */
    public afterField: boolean,
  ) {}

  static new(opts: WriteStreamOptions): WriteStream {
    "use inline";
    return new WriteStream(/* out */ new Buf(), opts, /* depth */ 0, /* hadElement */ new Vec<boolean>(), /* afterField */ false);
  }

  newlineIndent(this: Pinned<WriteStream>): void {
    "use inline";
    if (this.opts.indent === 0) return;
    this.out.push(10);
    const end = this.depth * this.opts.indent;
    for (let i = 0; i < end; i++) this.out.push(ch(" "));
  }

  /**
   * Emit the `,` + newline + indent that precedes the next element of the
   * current container (or just newline + indent for the first). Object
   * values short-circuit: their separator was emitted by `objectField`.
   */
  valueStart(this: Pinned<WriteStream>): void {
    if (this.afterField) {
      this.afterField = false;
      return;
    }
    const last = this.hadElement.length - 1;
    if (this.hadElement.length > 0) {
      if (this.hadElement.room[last]) this.out.push(ch(","));
      this.hadElement.room[last] = true;
      this.newlineIndent();
    }
  }

  beginObject(this: Pinned<WriteStream>): true | ThrownInstallErrorError {
    "use inline";
    this.valueStart();
    this.out.push(ch("{"));
    this.depth++;
    this.hadElement.push(false);
    return true;
  }

  endObject(this: Pinned<WriteStream>): true | ThrownInstallErrorError {
    const x = this.hadElement.length > 0 ? this.hadElement.pop() : null;
    const had = x ?? false;
    this.depth--;
    if (had) this.newlineIndent();
    this.out.push(ch("}"));
    return true;
  }

  beginArray(this: Pinned<WriteStream>): true | ThrownInstallErrorError {
    "use inline";
    this.valueStart();
    this.out.push(ch("["));
    this.depth++;
    this.hadElement.push(false);
    return true;
  }

  endArray(this: Pinned<WriteStream>): true | ThrownInstallErrorError {
    const x = this.hadElement.length > 0 ? this.hadElement.pop() : null;
    const had = x ?? false;
    this.depth--;
    if (had) this.newlineIndent();
    this.out.push(ch("]"));
    return true;
  }

  objectField(this: Pinned<WriteStream>, name: Bytes): true | ThrownInstallErrorError {
    "use inline";
    this.valueStart();
    encodeJsonString(name, this.out);
    this.out.add(this.opts.indent > 0 ? letters(": ") : letters(":"));
    this.afterField = true;
    return true;
  }

  write<T>(
    this: Pinned<WriteStream>,
    value: T,
    writeJsonT_: (self: T, out: Pinned<Buf>, given: WriteStreamOptions) => void,
  ): true | ThrownInstallErrorError {
    "use inline";
    this.valueStart();
    writeJsonT_(value, this.out, this.opts);
    return true;
  }

  write_2<T>(
    this: Pinned<WriteStream>,
    value: T,
    writeJsonT_: (self: T, out: Pinned<Buf>, opts: WriteStreamOptions) => void,
  ): true | ThrownInstallErrorError {
    this.valueStart();
    writeJsonT_(value, this.out, this.opts);
    return true;
  }

  writeNull(this: Pinned<WriteStream>): true | ThrownInstallErrorError {
    "use inline";
    this.valueStart();
    this.out.addShort(0x6c6c756en, 4);
    return true;
  }

  print(this: Pinned<WriteStream>, args: string): true | ThrownInstallErrorError {
    "use inline";
    this.valueStart();
    this.out.addText(args);
    return true;
  }
}
