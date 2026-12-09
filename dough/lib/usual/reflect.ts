export function $mustBeTarget<T>(x: T, name: string): void {
  if ($asMade(x, (it): boolean => $kindOf(it) === $Kind.Primitive)) throw new TypeError("Reflect." + name + " requires the first argument be an object");
}

function mustBeItself(x: unknown, receiver: unknown): void {
  check(receiver === undefined || $sameOfAny(x, receiver));
}

function mayBeRun<T, K>(x: T, key: K): boolean {
  return $asMade(x, (it): boolean => $kindOf(it) === $Kind.Instance && ("," + $inheritedBy(it) + ",").includes(" " + $keyText(key) + ","));
}

function isOnlyRead<T, K>(x: T, key: K): boolean {
  return $asMade(x, (it): boolean => $kindOf(it) === $Kind.Instance && ("," + $inheritedBy(it) + ",").includes(",get " + $keyText(key) + ","));
}

export abstract class Reflect {
  static get<K>(x: unknown, key: K, receiver?: unknown): unknown {
    $mustBeTarget(x, "get");
    mustBeItself(x, receiver);
    return x[key];
  }

  static set<K>(x: unknown, key: K, value: Own<unknown>, receiver?: unknown): boolean {
    $mustBeTarget(x, "set");
    mustBeItself(x, receiver);
    if (isOnlyRead(x, key)) return false;
    if ($mentions("freeze") && Object.isFrozen(x)) return check(!mayBeRun(x, key)), false;
    x[key] = value;
    return true;
  }

  static has<T, K>(x: T, key: K): boolean {
    $mustBeTarget(x, "has");
    return $hasKey(x, key);
  }

  static deleteProperty<K>(x: unknown, key: K): boolean {
    $mustBeTarget(x, "deleteProperty");
    if ($mentions("freeze") && Object.isFrozen(x)) return !$has(x, key);
    return $asMade(x, (it): boolean => $removed(it, key));
  }

  static ownKeys<T>(x: T) {
    $mustBeTarget(x, "ownKeys");
    return $asMade(x, (it): string[] => {
      if ($kindOf(it) === $Kind.List && !("$items" in it)) return [...Object.keys(it), "length"];
      return Object.getOwnPropertyNames(it);
    });
  }

  static apply<T, A>(f, self: T, args: A) {
    $mayBeArguments(args.length);
    return $calledLoosely(f, args, self);
  }
}

export abstract class Reflect$counted {
  static get$3<K>(x: unknown, key: K, receiver: unknown): unknown {
    $mustBeTarget(x, "get");
    check($sameOfAny(x, receiver));
    return x[key];
  }

  static set$4<K>(x: unknown, key: K, value: Own<unknown>, receiver: unknown): boolean {
    $mustBeTarget(x, "set");
    check($sameOfAny(x, receiver));
    return Reflect.set(x, key, value);
  }
}
