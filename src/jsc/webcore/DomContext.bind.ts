import * as b from "../../codegen/bindgen-lib.ts";

const heap = { capability: "heap" } as const;
const js = { capability: "js" } as const;

export const DomContext = b.native({
  rustPath: "crate::webcore::DomContext",
  cpp: "WebCore::ScriptExecutionContext",
  weak: true,
  calledFromCpp: {
    /** Any thread. */
    generateIdentifier: { static: true, returns: b.u32 },
    /** Any thread. */
    exists: { static: true, args: { identifier: b.u32 }, returns: b.bool },
    /** Any thread. */
    postTaskTo: { static: true, args: { identifier: b.u32, task: b.cppTask }, returns: b.bool },
    /** Any thread. */
    ensureOnContextThread: { static: true, args: { identifier: b.u32, task: b.cppTask }, returns: b.bool },
    postTask: { args: { task: b.cppTask } },
    postTaskAfterYield: { args: { task: b.cppTask } },

    identifier: { returns: b.u32 },
    globalObject: { returns: b.globalObject },
    isMainThread: { returns: b.bool },
    isForModuleGraph: { returns: b.bool },
    isStopped: { returns: b.bool },
    isJSExecutionForbidden: { returns: b.bool, rustName: "is_js_execution_forbidden" },

    createForRealm: { static: true, args: { identifier: b.u32 }, returns: b.self, ...heap },
    giveUpIdentifier: { returns: b.u32 },
    markTerminating: {},
    prepareForDestruction: heap,
    globalObjectDestroyed: {},

    createForModuleGraph: { returns: b.self, passThis: true },
    setModuleGraph: { args: { graph: b.any }, ...heap },
    ownGraphContext: { args: { made: b.self }, ...js },
    stop: js,
    moduleGraphDestroyed: { passThis: true },
    isModuleGraphLive: { static: true, args: { identifier: b.u32 }, returns: b.bool },
    ownerOfSQLiteDatabase: { static: true, returns: b.u32, rustName: "owner_of_sqlite_database", ...heap },
  },
  calledFromRust: {
    ofRealm: { returns: b.self, ...heap },
    /** That of the `Bun.ModuleGraph` whose script is running, or else of the realm. */
    current: { returns: b.self, ...heap },
    isRealmRetired: { returns: b.bool, ...heap },
    /** Without `graph`, it leaves whichever is current. Returns the async context to put back, if it has changed. */
    enterModuleGraph: { args: { graph: b.any.orAbsent }, returns: b.any.orAbsent, ...heap },
    leaveModuleGraph: { args: { previous: b.any }, ...heap },
    clearRegistryOfModuleGraph: { args: { graph: b.any }, ...heap },
    clearRequireCacheOfModuleGraph: { args: { graph: b.any }, ...js },
    closeDatabasesOfModuleGraph: { args: { identifier: b.u32 } },
    releaseWebLocks: { args: { identifier: b.u32 } },
  },
});
