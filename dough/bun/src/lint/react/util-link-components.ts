"use on demand";
"use among threads";
import { type Bytes, isSame } from "../../../rust/bytes.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { letters } from "dough";
import { settings } from "../ast/index.ts";
import type { File } from "../runner.ts";
import { type Json, JsonKind, jsonAsStr, jsonGet } from "../../sema/json.ts";

/** The parts where `getFormComponents` and `getLinkComponents` differ. */
class Components implements Value {
  constructor(
    /** The key in the settings. */
    readonly setting: Bytes,
    readonly defaultComponent: Bytes,
    /** The key in an element of the setting. */
    readonly attribute: Bytes,
    readonly defaultAttribute: Bytes,
  ) {}

  /** `settings[..] || []`, the way `concat` appends it to the default: a non-array value becomes one element. */
  fromSettings(file: File): Lasting<Json[]> {
    const one = jsonGet(settings(file), this.setting);
    if (one !== null && one.kind === JsonKind.Array) return one.value.all();
    if (one !== null && one.kind === JsonKind.String) {
      const falsy = one.value;
      if (falsy.length === 0) return [];
    }
    if (one !== null) return [one];
    return [];
  }

  defaultAttributes(): Vec<Bytes> {
    "use inline";
    const vec = pinned(new Vec<Bytes>(64));
    vec.push(this.defaultAttribute);
    return vec.moved();
  }

  /** `new Map(..).get(name)`. If two entries have the same name, the later one wins. */
  get(file: File, name: Bytes): Pinned<Vec<Bytes>> | null {
    const all = this.fromSettings(file);
    let fromSettings: Pinned<Vec<Bytes>> | null = null;
    for (let i = all.length - 1; i >= 0; i--) {
      const f = (value: Json): Pinned<Vec<Bytes>> | null => {
        const str = jsonAsStr(value);
        if (str !== null) return isSame(str, name) ? this.defaultAttributes() : null;
        const json = jsonGet(value, letters("name"));
        if (json === null) return null;
        const jsonStr = jsonAsStr(json);
        if (jsonStr === null) return null;
        return isSame(jsonStr, name) ? utilLinkComponentsConcat(jsonGet(value, this.attribute)) : null;
      };
      const bytess = f(all[i]);
      if (bytess !== null) {
        fromSettings = bytess;
        break;
      }
    }
    const isDefault = isSame(name, this.defaultComponent);
    return fromSettings ?? (isDefault ? this.defaultAttributes() : null);
  }
}

const FORM_COMPONENTS: Components = new Components(
  /* setting */ letters("formComponents"),
  /* defaultComponent */ letters("form"),
  /* attribute */ letters("formAttribute"),
  /* defaultAttribute */ letters("action"),
);

const LINK_COMPONENTS: Components = new Components(
  /* setting */ letters("linkComponents"),
  /* defaultComponent */ letters("a"),
  /* attribute */ letters("linkAttribute"),
  /* defaultAttribute */ letters("href"),
);

/** `[].concat(value)`. Only strings are kept, because nothing else can be an attribute name. */
function utilLinkComponentsConcat(value: Json | null): Vec<Bytes> {
  if (value !== null && value.kind === JsonKind.Array) {
    const jsons = value.value.all();
    const vec = pinned(new Vec<Bytes>(64));
    for (const json of jsons) {
      const str = jsonAsStr(json);
      if (str === null) continue;
      vec.push(str);
    }
    return vec.moved();
  }
  if (value !== null && value.kind === JsonKind.String) {
    const one = value.value;
    const vec = pinned(new Vec<Bytes>(64));
    vec.push(one.bytes());
    return vec.moved();
  }
  return new Vec<Bytes>(64);
}

/** `getFormComponents(context).get(name)` */
export function getFormComponent(file: File, name: Bytes): Pinned<Vec<Bytes>> | null {
  return FORM_COMPONENTS.get(file, name);
}

/** `getLinkComponents(context).get(name)` */
export function getLinkComponent(file: File, name: Bytes): Pinned<Vec<Bytes>> | null {
  return LINK_COMPONENTS.get(file, name);
}
