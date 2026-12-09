let receiver: unknown;

/** What follows is a call of a function value on `self`. */
export function $passing(self: unknown): void {
  receiver = self;
}

class Unknowable {}
/** In place of what JavaScript would pass, if that is not at hand */
export const $unknowable = new Unknowable();

export function $receiver(): unknown {
  check(!(receiver instanceof Unknowable));
  return receiver;
}
