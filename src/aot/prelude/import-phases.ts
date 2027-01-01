declare var $visibility: "Public" | "Private" | "PrivateRecursive";
declare function $newCppFunction(file: string, symbol: string, length: number): (...args: unknown[]) => any;

// The modules of src/aot/load/import_phases.rs call these two.
$visibility = "Private";
export function loadModuleSource(specifier: unknown, options: unknown, referrer: unknown): unknown {
  return $newCppFunction("BunModuleSource.cpp", "jsFunctionLoadModuleSource", 3)(specifier, options, referrer);
}

$visibility = "Private";
export function throwWithoutModuleSource(key: unknown): unknown {
  return $newCppFunction("BunModuleSource.cpp", "jsFunctionThrowWithoutModuleSource", 1)(key);
}

// import.source() and import.defer() of a name that the build has not resolved.
$visibility = "Private";
export function importSourceByName(specifier: unknown, options: unknown, referrer: unknown): unknown {
  return $newCppFunction("BunModuleSource.cpp", "jsFunctionImportSourceByName", 3)(specifier, options, referrer);
}

$visibility = "Private";
export function importDeferredByName(specifier: unknown, options: unknown, referrer: unknown): unknown {
  return $newCppFunction("BunModuleSource.cpp", "jsFunctionImportDeferredByName", 3)(specifier, options, referrer);
}
