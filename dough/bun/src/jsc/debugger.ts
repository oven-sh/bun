"use on demand";

/**
 * Type-erased per-`Debugger` slot for an inspector agent implemented in a
 * higher-tier crate (a forward dep this crate cannot name).
 *
 * `agent` is the opaque C++ inspector-agent pointer the backend pushes on
 * domain enable (null while disabled) through a `HOST_EXPORT` defined next
 * to the slot's owner; `sequence` is a free-running counter for the owner's
 * use. `Debugger` only stores the slot — it never interprets either field.
 * The fields are private so every outside access flows through the named
 * accessors below, keeping the owning module's interpretation the only one.
 */
export class ErasedAgentSlot implements Value {
  unused: u8 = 0;

  moved(): ErasedAgentSlot {
    return new ErasedAgentSlot();
  }

  static default(): Pinned<ErasedAgentSlot> {
    return new ErasedAgentSlot();
  }
}

export const enum Mode {
  /** Bun acts as the server. https://debug.bun.sh/ uses this */
  Listen,
  /** Bun connects to this path. The VSCode extension uses this. */
  Connect,
}

export class Debugger implements Value {
  constructor(
    readonly setBreakpointOnFirstLine: boolean,
    readonly mode: Mode,
    readonly testReporterAgent: Inline<Pinned<TestReporterAgent>>,
    readonly extensionAgent: Inline<Pinned<ErasedAgentSlot>>,
    public mustBlockUntilConnected: boolean,
  ) {}
}

export class TestReporterAgent implements Value {
  constructor(
    /**
     * Shared `describe`/`test` ID counter for both the live
     * (`ScopeFunctions.call`) and retroactive reporting paths.
     */
    public nextTestId: i32,
  ) {}

  moved(): TestReporterAgent {
    return new TestReporterAgent(this.nextTestId);
  }

  static default(): Pinned<TestReporterAgent> {
    return new TestReporterAgent(0);
  }
}

/** this enum is kept in sync with c++ InspectorTestReporterAgent.cpp `enum class BunTestStatus` */
export const enum TestStatus {
  Pass,
  Fail,
  Timeout,
  Skip,
  Todo,
  SkippedBecauseLabel,
}

export const enum TestType {
  Test,
  Describe,
}
