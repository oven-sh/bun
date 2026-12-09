"use on demand";
import { Ref, unreachable } from "../../rust/core.ts";
import { jsValueIsEmptyOrUndefinedOrNull } from "./jsvalue.ts";
import { Strong } from "./strong.ts";
import { JSVALUE_UNDEFINED, type JSValue } from "../model/jsc/js-value.ts";

function getValueOfJsRef(jsRef: JsRef): JSValue {
  switch (jsRef.kind) {
    case JsRefKind.Weak:
      return jsRef.value;
    default:
      unreachable();
  }
}

/**
 * Holds a reference to a JSValue with lifecycle management.
 *
 * JsRef is used to safely maintain a reference to a JavaScript object from native code,
 * with explicit control over whether the reference keeps the object alive during garbage collection.
 *
 * # Common Usage Pattern
 *
 * JsRef is typically used in native objects that need to maintain a reference to their
 * corresponding JavaScript wrapper object. The reference can be upgraded to "strong" when
 * the native object has pending work or active connections, and downgraded to "weak" when idle:
 *
 * ```ignore
 * struct MyNativeObject {
 *     this_value: JsCell<JsRef>, // `thisValue: "this_value"` in the `.bind.ts` file
 *     connection: SomeConnection,
 * }
 *
 * impl MyNativeObject {
 *     pub fn init(this_value: JsWrapper<'_, Self>, global: &JSGlobalObject) {
 *         // Start with strong ref - object has pending work (initialization)
 *         this_value.set_js_ref_strong(global);
 *     }
 *
 *     fn update_reference_type(&self, global: &JSGlobalObject) {
 *         if self.connection.is_active() {
 *             // Keep object alive while connection is active
 *             self.this_value.with_mut(|r| if r.is_not_empty() { r.upgrade(global) });
 *         } else {
 *             // Allow GC when connection is idle
 *             self.this_value.with_mut(|r| r.downgrade());
 *         }
 *     }
 *
 *     pub fn on_message(&self) {
 *         // Safely retrieve the JSValue if still alive
 *         let Some(this_value) = self.this_value.try_get() else { return };
 *         // Use this_value...
 *     }
 * }
 * ```
 *
 * # States
 *
 * - **Weak**: Holds a JSValue directly. Does NOT prevent garbage collection.
 *   The JSValue may become invalid if the object is collected.
 *   Use `tryGet()` to safely check if the value is still alive.
 *
 * - **Strong**: Holds a `Strong` reference that prevents garbage collection.
 *   The JavaScript object will stay alive as long as this reference exists, and a
 *   `Strong` always holds a value, so this state is never empty (`tryGet()` is `Some`).
 *   Released by dropping/overwriting the `JsRef`.
 *
 * - **Finalized**: The object was collected.
 *   Indicates the JSValue is no longer valid. `tryGet()` returns `null`.
 *
 * # Key Methods
 *
 * - `setJsRefWeak()` / `setJsRefStrong()`, on the object: the only ways to fill a JsRef
 * - `tryGet()`: Safely retrieve the JSValue if still alive (returns `null` if finalized or empty)
 * - `upgrade()`: Convert weak → strong to prevent GC
 * - `downgrade()`: Convert strong → weak to allow GC (keeps the JSValue if still alive)
 *
 * # When to Use Strong vs Weak
 *
 * Use **strong** references when:
 * - The native object has active operations (network connections, pending requests, timers)
 * - You need to guarantee the JS object stays alive
 * - You'll call methods on the JS object from callbacks
 *
 * Use **weak** references when:
 * - The native object is idle with no pending work
 * - The JS object should be GC-able if no other references exist
 * - You want to allow natural garbage collection
 *
 * Common pattern: Start strong, downgrade to weak when idle, upgrade to strong when active.
 * See ServerWebSocket, UDPSocket and MySQLConnection for examples.
 *
 * `JsRef` is `!Send + !Sync` (transitively via `JSValue` and `Strong`): the
 * `StrongRootBlock` slot backing `Strong` hangs off the per-VM JSVMClientData
 * and must be dropped on the JS thread.
 */
export const enum JsRefKind {
  Weak,
  Strong,
  Finalized,
}
export type JsRef =
  | { readonly kind: JsRefKind.Weak; readonly value: JSValue }
  | { readonly kind: JsRefKind.Strong; readonly value: Pinned<Strong> }
  | { readonly kind: JsRefKind.Finalized };

export function jsRefEmpty(): JsRef {
  return { kind: JsRefKind.Weak, value: JSVALUE_UNDEFINED };
}

export function jsRefTryGet(self: JsRef): JSValue | null {
  switch (self.kind) {
    case JsRefKind.Weak: {
      const weak = self.value;
      if (jsValueIsEmptyOrUndefinedOrNull(weak)) return null;
      return weak;
    }
    case JsRefKind.Strong:
      return self.value.get();
    case JsRefKind.Finalized:
      return null;
  }
}

/**
 * `tryGet().unwrap_or(JSValue.UNDEFINED)`. Convenience for callers that
 * previously stored a bare `JSValue` field and read it unconditionally —
 * the `JsRef` wrapper was added for GC-safety, so `get()` recovers the
 * original ergonomics.
 */
export function jsRefGet(self: JsRef): JSValue {
  return jsRefTryGet(self) ?? JSVALUE_UNDEFINED;
}

export function jsRefSetStrong(self: Ref<JsRef>, value: JSValue): void {
  const x = self.value;
  if (x.kind === JsRefKind.Strong) {
    x.value.set(value);
    return;
  }
  self.value = { kind: JsRefKind.Strong, value: Strong.create(value) } as JsRef;
}

export function jsRefUpgrade(self: JsRef): JsRef {
  switch (self.kind) {
    case JsRefKind.Weak: {
      const weak = getValueOfJsRef(self);
      self = { kind: JsRefKind.Strong, value: Strong.create(weak) } as JsRef;
      return self;
    }
    case JsRefKind.Strong:
    case JsRefKind.Finalized:
      return self;
  }
}

export function jsRefDowngrade(self: JsRef): JsRef {
  const x = self;
  switch (x.kind) {
    case JsRefKind.Weak:
      return self;
    case JsRefKind.Strong: {
      const strong = x.value;
      // The old `Strong` is dropped by the assignment below; the
      // `strong` borrow ends at its last use above, permitting
      // reassignment of `*self`.
      self = { kind: JsRefKind.Weak, value: strong.get() } as JsRef;
      return self;
    }
    case JsRefKind.Finalized:
      return self;
  }
}

export function jsRefIsNotEmpty(self: JsRef): boolean {
  switch (self.kind) {
    case JsRefKind.Weak: {
      const weak = self.value;
      return !jsValueIsEmptyOrUndefinedOrNull(weak);
    }
    case JsRefKind.Strong:
      return true;
    case JsRefKind.Finalized:
      return false;
  }
}

/** Test whether this reference is a strong reference. */
export function jsRefIsStrong(self: JsRef): boolean {
  "use inline";
  if (self.kind === JsRefKind.Strong) return true;
  return false;
}
