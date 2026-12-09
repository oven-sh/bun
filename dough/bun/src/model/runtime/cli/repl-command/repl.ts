"use on demand";
import { forgetSignal, handleSignal } from "../../../../../rust/calls.ts";
import { Ref } from "../../../../../rust/core.ts";
import { Relaxed } from "dough";
import { Mode, SetAttrWhen, type State } from "../../../../bun-core/tty.ts";
import { setMode } from "../../../core/tty.ts";
import { type Repl, SIGINT_DURING_WAIT } from "../../../../runtime/cli/repl.ts";

class SignalsEnabled implements Value {
  constructor(public value: Pinned<Repl>) {}

  drop(this: Pinned<SignalsEnabled>): void {
    "use inline";
    const ref = new Ref<State>(this.value.ttyState);
    setMode(ref, 0, Mode.Raw, SetAttrWhen.Drain);
    this.value.ttyState = ref.value;
    forgetSignal(2);
  }

  [Symbol.dispose](this: Pinned<SignalsEnabled>): void {
    "use inline";
    this.drop();
  }
}

export function enableSignalsDuringWait(it: Pinned<Repl>): SignalsEnabled {
  const ref = new Ref<State>(it.ttyState);
  setMode(ref, 0, Mode.Normal, SetAttrWhen.Drain);
  it.ttyState = ref.value;
  handleSignal(2, given => {
    Relaxed.store(SIGINT_DURING_WAIT, 0, true);
  });
  return new SignalsEnabled(it);
}
