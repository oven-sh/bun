export declare function $callOn(f, self: unknown, ...args);

let receiver: unknown;
/** What has no face yet is kept elsewhere. This makes it one. */
let giver: (() => unknown) | null = null;

/** What follows is a call of a function value on `self`. */
export function $passing(self: unknown): void {
  receiver = self;
  giver = null;
}

export function $passingBy(give: () => unknown): void {
  giver = give;
}

export function $isPassedBy(give: () => unknown): boolean {
  return giver === give;
}

class Unknowable {}
/** In place of what JavaScript would pass, if that is not at hand */
export const $unknowable = new Unknowable();

export function $receiver(): unknown {
  const give = giver;
  if (give !== null) return give();
  check(!(receiver instanceof Unknowable));
  return receiver;
}

export function $mayLookAtThis(f: JSObject): boolean {
  return $H.looksAtThis(f) || !$H.takesAtMost(f, 255);
}
