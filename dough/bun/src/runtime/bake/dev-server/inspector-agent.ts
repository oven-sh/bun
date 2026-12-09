"use on demand";
import type { VirtualMachine } from "../../../jsc/virtual-machine.ts";
import { bunFrontendDevServerAgentOf } from "../../../model/runtime/bake/dev-server/inspector-agent.ts";
import { vm } from "./index.ts";
import type { DevServer } from "./render.ts";

/**
 * The dev server's inspector agent, or `null` while the
 * `BunFrontendDevServer` domain is disabled. The agent's state is
 * `Cell`-based, so a shared borrow suffices. JS-thread only.
 */
export function inspector(self: DevServer): VirtualMachine | null {
  return bunFrontendDevServerAgentOf(vm(self));
}
