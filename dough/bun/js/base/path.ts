import { asciiLower, ch } from "dough";
import { NOTHING, bytesOf, display, indexOfText, isText } from "../../rust/bytes.ts";
import type { Bytes } from "../../rust/bytes.ts";
import { validIdentifier } from "./text.ts";

export class PathName implements Value {
  constructor(
    readonly base: Bytes,
    readonly dir: Bytes,
    readonly ext: Bytes,
    readonly filename: Bytes,
  ) {}

  static of(whole: Bytes): PathName {
    let path = whole;
    let base = whole;
    let dir = NOTHING;
    for (let i = path.lastIndexOf(ch("/")); i >= 0; i = path.lastIndexOf(ch("/"))) {
      if (i + 1 < path.length) {
        base = path.subarray(i + 1);
        dir = path.subarray(0, i);
        break;
      }
      base = path = path.subarray(0, i);
    }
    const dot = base.lastIndexOf(ch("."));
    const filename = dir.length > 0 ? whole.subarray(dir.length + 1) : whole;
    return dot < 0 ? new PathName(base, dir, NOTHING, filename) : new PathName(base.subarray(0, dot), dir, base.subarray(dot), filename);
  }

  nonUniqueBase(): Bytes {
    return this.dir.length > 0 && isText(this.base, "index") ? PathName.of(this.dir).base : this.base;
  }

  identifier(): string {
    return validIdentifier(this.nonUniqueBase());
  }
}

const FILE = bytesOf("file");

export class Path implements Value {
  constructor(
    readonly pretty: Bytes,
    readonly text: Bytes,
    readonly namespace: Bytes = FILE,
    readonly isDisabled: boolean = false,
    readonly isSymlink: boolean = false,
  ) {}

  static of(text: Bytes): Path {
    return new Path(text, text);
  }

  withText(text: Bytes): Path {
    return new Path(this.pretty, text, this.namespace, this.isDisabled, this.isSymlink);
  }

  withPretty(pretty: Bytes): Path {
    return new Path(pretty, this.text, this.namespace, this.isDisabled, this.isSymlink);
  }

  withNamespace(namespace: Bytes): Path {
    return new Path(this.pretty, this.text, namespace, this.isDisabled, this.isSymlink);
  }

  withIsDisabled(isDisabled: boolean): Path {
    return new Path(this.pretty, this.text, this.namespace, isDisabled, this.isSymlink);
  }

  name(): PathName {
    return PathName.of(this.text);
  }

  isNodeModule(): boolean {
    return indexOfText(this.name().dir, "/node_modules/") >= 0;
  }

  isDependency(): boolean {
    const parts = display(this.name().dir)
      .split("/")
      .filter(part => part !== "");
    return parts.some((part, i) => part.includes("@@@") || part.startsWith("@G@") || (isNodeModules(part) && i + 1 < parts.length));
  }
}

const isNodeModules = (part: string): boolean => part.length === 12 && asciiLower(part) === "node_modules";

export function packageOf(path: Uint8Array): string | null {
  const names = display(path).split("/");
  const at = names.lastIndexOf("node_modules");
  if (at < 0 || at + 2 >= names.length) return null;
  return names[at + 1].startsWith("@") && at + 3 < names.length ? names[at + 1] + "/" + names[at + 2] : names[at + 1];
}
