import { fixedOf } from "dough";
import { Vec8, bytesOf, isSame } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";

const BYTES_REACT = bytesOf("react");
const BYTES_SLASH_JSX_MINUS_DEV_MINUS_RUNTIME = bytesOf("/jsx-dev-runtime");
const BYTES_SLASH_JSX_MINUS_RUNTIME = bytesOf("/jsx-runtime");
const BYTES_REACT_ = bytesOf("React");
const BYTES_CREATEELEMENT = bytesOf("createElement");
const BYTES_FRAGMENT = bytesOf("Fragment");

/**
 * 3-state including `_None` so `Pragma.runtime` preserves the zero value
 * when an `api.Jsx` arrives with `runtime == _none`. `#[default]` is
 * `Automatic`.
 */
export const enum JSXRuntime {
  _None,
  Automatic,
  Classic,
}

/** Port of `options.JSX.RuntimeDevelopmentPair`. */
export class RuntimeDevelopmentPair implements Value {
  constructor(
    readonly runtime: JSXRuntime,
    readonly development: boolean | null,
  ) {}
}

/**
 * `Cow::Borrowed` keeps the default/clone path zero-alloc (borrowing
 * `defaults::IMPORT_SOURCE_DEV`/`IMPORT_SOURCE`); `Cow::Owned` covers
 * the `set_import_source()` override path.
 */
class ImportSource implements Value {
  constructor(
    public development: Bytes,
    public production: Bytes,
  ) {}

  static initial(): ImportSource {
    "use inline";
    return new ImportSource(IMPORT_SOURCE_DEV, IMPORT_SOURCE);
  }
}

/**
 * All string fields default to borrowed `'static` data
 * (the `defaults::*` slices), so `Pragma::default()` and the derived
 * `Clone` perform **zero** heap allocations in the common case. Hot callers
 * — `RuntimeTranspilerStore` (per transpiled module) and `Resolver`
 * (per resolve) — clone this struct on every operation.
 */
export class Pragma {
  constructor(
    public factory: Fixed<Bytes>,
    public fragment: Fixed<Bytes>,
    public runtime: JSXRuntime,
    readonly importSource: ImportSource,
    /**
     * Facilitates automatic JSX importing
     * Set on a per file basis like this:
     * /** @jsxImportSource @emotion/core * /
     */
    public classicImportSource: Bytes,
    public packageName: Bytes,
    /**
     * Configuration Priority:
     * - `--define=process.env.NODE_ENV=...`
     * - `NODE_ENV=...`
     * - tsconfig.json's `compilerOptions.jsx` (`react-jsx` or `react-jsxdev`)
     */
    public development: boolean,
    public parse: boolean,
    public sideEffects: boolean,
  ) {}

  importFrom(packageName: Bytes): void {
    const before = this.packageName;
    this.packageName = packageName;
    this.setImportSource();
    this.packageName = before;
  }

  copy(): Pragma {
    const source = new ImportSource(this.importSource.development, this.importSource.production);
    return new Pragma(
      this.factory,
      this.fragment,
      this.runtime,
      source,
      this.classicImportSource,
      this.packageName,
      this.development,
      this.parse,
      this.sideEffects,
    );
  }

  static initial(): Pragma {
    "use inline";
    return new Pragma(FACTORY, FRAGMENT, JSXRuntime.Automatic, ImportSource.initial(), BYTES_REACT, BYTES_REACT, true, true, false);
  }

  getImportSource(): Bytes {
    if (this.development) return this.importSource.development;
    return this.importSource.production;
  }

  /**
   * When `package_name` is the default `"react"`, this borrows the
   * interned `defaults::IMPORT_SOURCE*` with zero allocations.
   */
  setImportSource(): void {
    this.importSource.development = Pragma.concatOrInterned(this.packageName, BYTES_SLASH_JSX_MINUS_DEV_MINUS_RUNTIME, IMPORT_SOURCE_DEV);
    this.importSource.production = Pragma.concatOrInterned(this.packageName, BYTES_SLASH_JSX_MINUS_RUNTIME, IMPORT_SOURCE);
  }

  static concatOrInterned(pkg: Uint8Array, suffix: Bytes, interned: Bytes): Bytes {
    "use inline";
    if (
      pkg.length + suffix.length === interned.length &&
      isSame(interned.subarray(0, pkg.length), pkg) &&
      isSame(interned.subarray(pkg.length), suffix)
    )
      return interned;
    const out = new Vec8(pkg.length + suffix.length);
    out.add(pkg);
    out.add(suffix);
    return out.finish();
  }
}

const FACTORY: Fixed<Bytes> = fixedOf<Bytes>([BYTES_REACT_, BYTES_CREATEELEMENT]);

const FRAGMENT: Fixed<Bytes> = fixedOf<Bytes>([BYTES_REACT_, BYTES_FRAGMENT]);

const IMPORT_SOURCE_DEV: Bytes = bytesOf("react/jsx-dev-runtime");

const IMPORT_SOURCE: Bytes = bytesOf("react/jsx-runtime");
