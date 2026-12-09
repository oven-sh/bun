import { $asAtom, $clock } from "../primitives.ts";

declare function $isUsual(): boolean;

export function atom(s: string): Atom {
  return s.hash >= 0x80000000 ? $asAtom(s) : $H.intern(s);
}

/** It gets copies of what is only lent. */
function applied<A>(f: unknown, self: unknown, args: A): unknown {
  const list = $H.newList();
  for (const a of args) $H.append(list, $copied(a));
  return $H.apply(f, self, list, 0);
}

export abstract class console {
  static log<A>(...args: A): void {
    applied($global("console").log, $global("console"), args);
  }

  static error<A>(...args: A): void {
    applied($global("console").error, $global("console"), args);
  }
}

export abstract class JSON {
  static stringify<A>(...args: A): string {
    return applied($global("JSON").stringify, undefined, args) as string;
  }
}

export abstract class Date {
  static now(): int {
    return $isUsual() ? ($global("Date").now() as int) : Math.floor($clock(true));
  }
}
