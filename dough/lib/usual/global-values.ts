// What is global, where a program without types takes it for a value
const values = new Map<string, unknown>();

export function $$global(path: string, make: () => unknown): unknown {
  if (!values.has(path)) values.set(path, make());
  return values.get(path);
}

export function $$mustBeGlobal(self: unknown, path: string): void {
  check(values.has(path) && values.get(path) === self);
}

export function $$globalObject(path: string): unknown {
  return $$global(path, (): unknown => {
    const made: $Shared<$Record<unknown>> = new $Record<unknown>(8), tag = path === "globalThis" ? "global" : path === "crypto.subtle" ? "SubtleCrypto" : path;
    made.$hideSymbol($$wellKnown("@@toStringTag"), ["crypto", "navigator", "performance"].includes(tag) ? tag[0].toUpperCase() + tag.slice(1) : tag);
    if (["Math", "JSON", "Reflect", "console", "Intl", "Bun", "Atomics", "process", "navigator", "performance", "crypto"].includes(path)) made.$lacksOnly(path + ".");
    else if (path !== "globalThis") made.$makeOpaque();
    else for (const name of ["globalThis", "global", "self"]) made.$hide(name, made);
    return made;
  });
}

/** `all` are the names that there are. */
export function $$filled(into: unknown, path: string, members: unknown, all: string = ""): unknown {
  (members as $Record<unknown>).$furnishWhereLacked(into instanceof $Record ? into : $propertiesOf(into), path === "globalThis" ? "" : path + ".", false);
  if (all !== "") (into as $Record<unknown>).$withholdOthers(all);
  return into;
}

export function $argumentsNow(): string[] {
  return ((values.get("process") as $Record<unknown>).$get("argv") as $Placed<unknown[]>).map(it => $textOf(it));
}

const ofScripts = new Map<string, unknown>();

/** `holder` has what a script has declared with `let`, `const` or `class`. */
export function $$declaredByScript(name: string, holder: unknown): void {
  ofScripts.set(name, holder);
}

export function $$lookedFor(name: string): unknown {
  if ($mentions("%$$declaredByScript") && ofScripts.has(name)) return ofScripts.get(name)[name];
  return values.has("globalThis") ? values.get("globalThis")[name] : undefined;
}

export function $$free(name: string): unknown {
  if ($mentions("%$$declaredByScript") && ofScripts.has(name)) return ofScripts.get(name)[name];
  if (!values.has("globalThis") || !(name in values.get("globalThis"))) throw new ReferenceError(name + " is not defined");
  return values.get("globalThis")[name];
}

export function $$freeIn(all: unknown, name: string): unknown {
  return $$having(all, name)[name];
}

export function $$having(all: unknown, name: string): unknown {
  if ($mentions("%$$declaredByScript") && ofScripts.has(name)) return ofScripts.get(name);
  if (!(name in all)) throw new ReferenceError(name + " is not defined");
  return all;
}

export function $$setFree(all: unknown, name: string, value: unknown): unknown {
  return ($$having(all, name)[name] = value);
}

export function $$lackedFunction(path: string): unknown {
  return $$global("%" + path, (): unknown => $inPlaceOf(path.slice(path.lastIndexOf(".") + 1)));
}

export function $$lacked(): unknown {
  check(false);
  return undefined;
}
