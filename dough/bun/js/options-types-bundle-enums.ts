export const enum Format {
  /**
   * ES module format
   * This is the default format
   */
  Esm,
  /**
   * Immediately-invoked function expression
   * (function(){
   *     ...
   * })();
   */
  Iife,
  /** CommonJS */
  Cjs,
  /**
   * Bake uses a special module format for Hot-module-reloading. It includes a
   * runtime payload, sourced from src/bake/hmr-runtime-{side}.ts.
   *
   * ((unloadedModuleRegistry, config) => {
   *   ... runtime code ...
   * })({
   *   "module1.ts": ...,
   *   "module2.ts": ...,
   * }, { ...metadata... });
   */
  InternalBakeDev,
}

/** package.json `"type"` field. */
export const enum ModuleType {
  Unknown,
  Cjs,
  Esm,
}
