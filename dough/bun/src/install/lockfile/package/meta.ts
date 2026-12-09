"use on demand";
"use among threads";
import type { Bytes } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import { load16, load32, load64, store16, store32, store64 } from "dough";
import { OfU642 } from "../../../common/manuals.ts";
import {
  ARCHITECTURE_ALL,
  type Architecture,
  INVALID_PACKAGE_ID,
  LIBC_NONE,
  type Libc,
  OPERATING_SYSTEM_ALL,
  type OperatingSystem,
  architectureIsMatch,
  libcIsMatch,
  operatingSystemIsMatch,
} from "../../../install-types/resolver-hooks.ts";
import { Origin } from "../../index.ts";
import { Integrity, loadIntegrity } from "../../integrity.ts";
import type { StringBuilder } from "../../lockfile.ts";
import { type SemverStringString, stringSlice } from "../../../semver/index.ts";

export function loadMeta(from: Bytes, at: usize): Meta {
  return new Meta(
    from[at] as Origin,
    /* arch */ load16(from, at + 2),
    /* os */ load16(from, at + 4),
    /* libc */ from[at + 6],
    /* id */ load32(from, at + 8),
    /* manDir */ [load64(from, at + 12)],
    loadIntegrity(from, at + 20),
    from[at + 85] as HasInstallScript,
  );
}

export class Meta implements Value {
  constructor(
    public origin: Origin,
    public arch: Architecture,
    public os: OperatingSystem,
    /**
     * Stored in what used to be padding, so an older `bun.lockb` reads back as `Libc.NONE` (not
     * declared).
     */
    public libc: Libc,
    public id: u32,
    public manDir: SemverStringString,
    readonly integrity: Inline<Pinned<Integrity>>,
    /**
     * Shouldn't be used directly. Use `Meta.hasInstallScript()` and
     * `Meta.setHasInstallScript()` instead.
     *
     * `.Old` represents the value of this field before it was used
     * in the lockfile and should never be saved to a new lockfile.
     * There is a debug assert for this in `Lockfile.Package.Serializer.save()`.
     */
    public hasInstallScript: HasInstallScript,
  ) {}

  copy(): Meta {
    return new Meta(this.origin, this.arch, this.os, this.libc, this.id, this.manDir, this.integrity.copy(), this.hasInstallScript);
  }

  moved(): Meta {
    return new Meta(this.origin, this.arch, this.os, this.libc, this.id, this.manDir, this.integrity.moved(), this.hasInstallScript);
  }

  become(this: Pinned<Meta>, other: Meta): void {
    this.origin = other.origin;
    this.arch = other.arch;
    this.os = other.os;
    this.libc = other.libc;
    this.id = other.id;
    this.manDir = other.manDir;
    this.integrity.become(other.integrity);
    this.hasInstallScript = other.hasInstallScript;
  }

  store(this: Pinned<Meta>, to: Bytes, at: usize): void {
    to[at] |= this.origin;
    store16(to, at + 2, load16(to, at + 2) | this.arch);
    store16(to, at + 4, load16(to, at + 4) | this.os);
    to[at + 6] |= this.libc;
    store32(to, at + 8, (load32(to, at + 8) | this.id) >>> 0);
    store64(to, at + 12, load64(to, at + 12) | this.manDir[0]);
    this.integrity.store(to, at + 20);
    to[at + 85] |= this.hasInstallScript;
  }

  static default(): Meta {
    "use inline";
    return new Meta(
      Origin.Npm,
      ARCHITECTURE_ALL,
      /* os */ OPERATING_SYSTEM_ALL,
      LIBC_NONE,
      INVALID_PACKAGE_ID,
      /* manDir */ [0n],
      Integrity.default(),
      HasInstallScript.False,
    );
  }

  /**
   * Does the `cpu` arch, `os` and `libc` match the requirements listed in the package?
   * This is completely unrelated to "devDependencies", "peerDependencies", "optionalDependencies" etc
   */
  isDisabled(this: Pinned<Meta>, cpu: Architecture, os: OperatingSystem, libc: Libc): boolean {
    "use inline";
    return !architectureIsMatch(this.arch, cpu) || !operatingSystemIsMatch(this.os, os) || !libcIsMatch(this.libc, libc);
  }

  getHasInstallScript(this: Pinned<Meta>): boolean {
    return this.hasInstallScript === HasInstallScript.True;
  }

  setHasInstallScript(this: Pinned<Meta>, hasScript: boolean): void {
    this.hasInstallScript = hasScript ? HasInstallScript.True : HasInstallScript.False;
  }

  needsUpdate(this: Pinned<Meta>): boolean {
    return this.hasInstallScript === HasInstallScript.Old;
  }

  static init(): Meta {
    return Meta.default();
  }

  /**
   * Named `cloneInto` (not `clone`) to avoid shadowing `Clone.clone` now
   * that `Meta: Clone + Copy`.
   */
  cloneInto(this: Pinned<Meta>, id: u32, buf: Bytes, builder: Pinned<StringBuilder>): Meta {
    const manDir = builder.append<SemverStringString, typeof OfU642>(stringSlice(this.manDir, buf), OfU642);
    const integrity = pinned(this.integrity.copy());
    const { arch, os, libc, origin, hasInstallScript } = this;
    return new Meta(origin, arch, os, libc, id, manDir, integrity.moved(), hasInstallScript);
  }
}

export const enum HasInstallScript {
  Old,
  False,
  True,
}
