"use on demand";
import { bunVm } from "../../model/jsc/js-global-object.ts";
import { AddedInPhase, Phase, bunTestCloneActiveStrong, refDataValueEntry } from "./bun-test.ts";

/** Also true inside a hook that a preload registered, because a preload's `beforeAll` runs once for all test files. */
export function JSMock__isInPreload(): boolean {
  const virtualmachine = bunVm();
  if (virtualmachine.isInPreload) return true;
  const buntest = bunTestCloneActiveStrong();
  if (buntest === null) return false;
  let buntestLives = true;
  try {
    if (buntest.it.value.phase !== Phase.Execution || buntest.it.value.execution.activeGroup() === null) return false;
    const sequenceEntryId = refDataValueEntry(buntest.it.value.getCurrentStateData(), buntest.it.value);
    return sequenceEntryId !== null && buntest.it.value.entryOf(sequenceEntryId).addedInPhase === AddedInPhase.Preload;
  } finally {
    if (buntestLives) buntest.drop();
  }
}
