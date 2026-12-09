"use on demand";
import { unreachable } from "../../../rust/core.ts";
import { type Aim, aimed } from "../../../rust/pointers.ts";
import { Claim, claimFor, giveUpClaim } from "../../../rust/script.ts";
import { BundleJs, CallerOfTheBuild, ParkedBuild, ViWait } from "../../ahead.ts";
import { type ContextId, contextIdFromRaw } from "../../event-loop/concurrent-task.ts";
import { type AbortCause, AbortCauseKind } from "../../jsc/script-execution-context.ts";

function embedsHandle<T extends Embeds>(self: T): Pinned<AbortHandle> {
  "use inline";
  if (self instanceof BundleJs) return bundleJsHandle(self);
  if (self instanceof ParkedBuild) return parkedBuildHandle(self);
  if (self instanceof ViWait) return viWaitHandle(self);
  unreachable();
}

type Embeds = BundleJs | ParkedBuild | ViWait;

/** The number of an owner of the host, 0 for the program itself */
export type ScriptExecutionContext = u32;

export function scriptExecutionContextRoot(): ScriptExecutionContext {
  return 0;
}

export function scriptExecutionContextId(self: ScriptExecutionContext): ContextId {
  return contextIdFromRaw(self);
}

function bundleJsHandle(self: Pinned<BundleJs>): Pinned<AbortHandle> {
  return self.abortHandle;
}

function callerOfTheBuildHandle(self: CallerOfTheBuild): Pinned<AbortHandle> {
  return self.handle;
}

function parkedBuildHandle(self: ParkedBuild): Pinned<AbortHandle> {
  return self.abortHandle;
}

function viWaitHandle(self: ViWait): Pinned<AbortHandle> {
  return self.abortHandle;
}

export class AbortHandle implements Value {
  constructor(
    public claim: Claim | null,
    public contextStopped: boolean,
  ) {}

  static default(): AbortHandle {
    return new AbortHandle(null, false);
  }

  static forOwner(): AbortHandle {
    return AbortHandle.default();
  }

  getContextStopped(this: Pinned<AbortHandle>): boolean {
    return this.contextStopped;
  }

  static armOwner<O extends Embeds, OClass extends { onAbort(this_: O | null, cause: AbortCause): void }>(
    owner: O | null,
    context: ScriptExecutionContext,
    classOfO: OClass,
  ): void {
    "use inline";
    if (context === 0) return;
    const handle = embedsHandle(owner!);
    handle.claim = claimFor(context, () => {
      handle.contextStopped = true;
      classOfO.onAbort(owner, { kind: AbortCauseKind.ContextStopped });
    });
  }

  static armOwnerCallerOfTheBuild(owner: Aim<CallerOfTheBuild> | null, context: ScriptExecutionContext): void {
    if (context === 0) return;
    const handle = callerOfTheBuildHandle(aimed<CallerOfTheBuild>(owner!));
    handle.claim = claimFor(context, () => {
      handle.contextStopped = true;
      CallerOfTheBuild.onAbort(owner, { kind: AbortCauseKind.ContextStopped });
    });
  }

  leave(this: Pinned<AbortHandle>): void {
    "use inline";
    const claim = this.claim;
    this.claim = null;
    if (claim !== null) giveUpClaim(claim);
  }
}
