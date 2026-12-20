import { builtinModules } from "node:module";

export const compiles = ["node:domain", "node:punycode"];

// An engine that runs compiled code has no ShadowRealm.
const globalNames = Object.getOwnPropertyNames(globalThis).filter(name => name !== "ShadowRealm");

export const data = {
  builtinModules,
  globalNames,
  unlistedGlobals: globalNames.filter(name => !Object.prototype.propertyIsEnumerable.call(globalThis, name)),
  navigatorPlatform: navigator.platform,
  processConfig: process.config,
  entryTypes: PerformanceObserver.supportedEntryTypes,
};
