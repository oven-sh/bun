"use on demand";

/** Why an `AbortHandle`'s owner is being told to stop. */
export const enum AbortCauseKind {
  /** Its `AbortSignal` fired; the value is `signal.reason`. */
  Signal,
  /**
   * The context it belongs to is stopping, or had stopped when the handle
   * was armed. Nothing is reported to its script: script is forbidden for
   * `StopReason.VmTeardown`, and a `Bun.ModuleGraph` that was disposed hears nothing more.
   */
  ContextStopped,
}
export type AbortCause = { readonly kind: AbortCauseKind.Signal } | { readonly kind: AbortCauseKind.ContextStopped };
