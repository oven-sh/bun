"use on demand";
"use among threads";
import { Buf } from "../../rust/buf.ts";
import { type Bytes, kept } from "../../rust/bytes.ts";
import { caught } from "../../rust/core.ts";
import { formatted } from "../../rust/formatting.ts";
import { asUtf8 } from "../../rust/highway.ts";
import { Vec, pinned } from "../../rust/vec.ts";
import {
  FileFile as File,
  RDONLY,
  Scope,
  ThrownInstallErrorError,
  ThrownSysErrorError,
  installErrorErrorName as errorName,
  openatA,
} from "../ahead.ts";
import { type Utf8Bytes, utf8BytesSlice } from "../bun-core/string/index.ts";
import { fdCwd } from "../bun-core/util.ts";
import { PackageManifest as GeneratedBindgenBunInstallJscPackageManifest } from "../codegen/generated-bindgen-bun-install-jsc.ts";
import { ThrownBindgenError } from "../common/records.ts";
import {
  ARCHITECTURE_CURRENT,
  ARCHITECTURE_NONE,
  OPERATING_SYSTEM_CURRENT,
  OPERATING_SYSTEM_NONE,
  architectureALL,
  architectureALLVALUE,
  architectureIsMatch as installTypesResolverHooksArchitectureIsMatch,
  architectureLookupName,
  architectureNegatable,
  operatingSystemALL,
  operatingSystemALLVALUE,
  operatingSystemIsMatch as installTypesResolverHooksOperatingSystemIsMatch,
  operatingSystemLookupName,
  operatingSystemNegatable,
} from "../install-types/resolver-hooks.ts";
import { jsHeapError } from "../jsc/bindgen.ts";
import { loadByFile } from "../model/install/npm/package-manifest.ts";

export function operatingSystemIsMatch(names: Pinned<Vec<Utf8Bytes>>): boolean {
  const operatingSystem = pinned(operatingSystemNegatable(OPERATING_SYSTEM_NONE));
  for (const name of names.all()) operatingSystem.withApply(utf8BytesSlice(name), operatingSystemLookupName);
  return installTypesResolverHooksOperatingSystemIsMatch(
    operatingSystem.combine<510>(operatingSystemALLVALUE, operatingSystemALL),
    OPERATING_SYSTEM_CURRENT,
  );
}

export function architectureIsMatch(names: Pinned<Vec<Utf8Bytes>>): boolean {
  const architecture = pinned(architectureNegatable(ARCHITECTURE_NONE));
  for (const name of names.all()) architecture.withApply(utf8BytesSlice(name), architectureLookupName);
  return installTypesResolverHooksArchitectureIsMatch(
    architecture.combine<4094>(architectureALLVALUE, architectureALL),
    ARCHITECTURE_CURRENT,
  );
}

export function parseManifest(manifestFilename: Bytes, registry: Bytes): GeneratedBindgenBunInstallJscPackageManifest {
  const result = caught(() => openatA(fdCwd(), manifestFilename, RDONLY, 0), ThrownSysErrorError);
  if (result instanceof ThrownSysErrorError) {
    const err = result.error;
    throw new ThrownBindgenError(jsHeapError(`failed to open manifest file "${asUtf8(manifestFilename)}": ${asUtf8(err.getName())}`));
  }
  const fd = result as i32;
  const manifestFile = pinned(File.fromFd(fd));
  using manifestFile2: Pinned<File> = manifestFile;
  const scope = pinned(Scope.default());
  scope.setUrl(kept(registry));
  const scopeLoadByFile = loadByFile(scope, manifestFile);
  if (scopeLoadByFile instanceof ThrownInstallErrorError) {
    const err = scopeLoadByFile.error;
    throw new ThrownBindgenError(jsHeapError(`failed to load manifest file: ${errorName(err)}`));
  }
  const maybePackageManifest = scopeLoadByFile;
  if (maybePackageManifest === null) throw new ThrownBindgenError(jsHeapError("manifest is invalid "));
  const m2 = maybePackageManifest;
  // TODO: we can add more information. for now just versions is fine
  const name2 = pinned(Buf.of(m2.getName()));
  const all = m2.versions;
  const versions = pinned(new Vec<Pinned<Buf>>());
  versions.reserve(all.length);
  for (const item of all) versions.push(Buf.ofText(formatted(f => item.fmt(m2.stringBuf).fmt(f))));
  return new GeneratedBindgenBunInstallJscPackageManifest(name2, versions);
}
