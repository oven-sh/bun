"use on demand";
import { type Bytes, kept } from "../../rust/bytes.ts";
import { Vec, vecOf } from "../../rust/vec.ts";
import type { Feature, TrimFeature } from "../trim/removable-features/index.ts";

export class TrimRequest implements Value {
  constructor(
    public removesUnused: boolean,
    readonly allow: Inline<Pinned<Vec<TrimFeature>>>,
    readonly remove: Inline<Pinned<Vec<TrimFeature>>>,
    readonly removeInternal: Inline<Pinned<Vec<Feature>>>,
    public locales: Pinned<Vec<Bytes>> | null,
    public logs: boolean,
    /** The result is what other executables are built on: it keeps all that a program can ask for, and can be trimmed again. */
    public isTemplate: boolean,
  ) {}

  moved(): TrimRequest {
    return new TrimRequest(
      this.removesUnused,
      this.allow.moved(),
      this.remove.moved(),
      this.removeInternal.moved(),
      this.locales,
      this.logs,
      this.isTemplate,
    );
  }

  become(this: Pinned<TrimRequest>, other: TrimRequest): void {
    this.removesUnused = other.removesUnused;
    this.allow.become(other.allow);
    this.remove.become(other.remove);
    this.removeInternal.become(other.removeInternal);
    this.locales = other.locales;
    this.logs = other.logs;
    this.isTemplate = other.isTemplate;
  }

  clone(this: Pinned<TrimRequest>): TrimRequest {
    const locales = this.locales;
    return new TrimRequest(
      this.removesUnused,
      this.allow.clone(),
      this.remove.clone(),
      this.removeInternal.clone(),
      locales !== null ? vecOf(locales.all().map(x => kept(x))) : null,
      this.logs,
      this.isTemplate,
    );
  }

  static default(): Pinned<TrimRequest> {
    "use inline";
    return new TrimRequest(
      /* removesUnused */ false,
      /* allow */ new Vec<TrimFeature>(),
      /* remove */ new Vec<TrimFeature>(),
      /* removeInternal */ new Vec<Feature>(),
      /* locales */ null,
      /* logs */ false,
      /* isTemplate */ false,
    );
  }

  isEnabled(this: Pinned<TrimRequest>): boolean {
    "use inline";
    return this.removesUnused || this.remove.length !== 0 || this.removeInternal.length !== 0 || this.locales !== null || this.isTemplate;
  }
}
