"use on demand";
import { forgetSignal, handleSignal } from "../../../../../rust/calls.ts";
import { turnLoop } from "../../../../../rust/testing.ts";
import { Relaxed } from "dough";
import type { VirtualMachine } from "../../../../jsc/virtual-machine.ts";
import { ABORT_SIGNAL } from "../../../../runtime/cli/test/parallel/coordinator.ts";

export function tickUntil(vm: VirtualMachine, isOver: () => boolean): void {
  "use inline";
  while (!isOver()) {
    vm.eventLoop.tick();
    if (!isOver()) turnLoop(true);
  }
}

export class Guard implements Value {
  unused: u8 = 0;

  drop(this: Pinned<Guard>): void {
    "use inline";
    this.uninstall();
  }

  [Symbol.dispose](this: Pinned<Guard>): void {
    "use inline";
    this.drop();
  }

  uninstall(this: Pinned<Guard>): void {
    "use inline";
    for (const item of [2, 15] as const) forgetSignal(item);
  }
}

export function install(): Guard {
  "use inline";
  for (const signal of [2, 15] as const) {
    handleSignal(signal, signal2 => {
      Relaxed.store(ABORT_SIGNAL, 0, signal2);
    });
  }
  return new Guard();
}
