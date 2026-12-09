// Made by tools/from-rust/bun.sh.
import { wrapI64, wrapU64 } from "dough";
import { usizeOf } from "../rust/integers.ts";
import { UFIELD_CATEGORY_LIST, ULISTFMT_ELEMENT_FIELD } from "./constants-3.ts";
import { ConstrainedFieldPosition } from "./records-2.ts";
import { FormattedList } from "./records-3.ts";
import { constrainedFieldPositionSetState, constrainedFieldPositionSetToEnd } from "./icu-i18n-formattedvalue.ts";

/** Reports only elements. The iteration context is the number of elements passed. */
export function formattedListNextPosition(formattedList: Pinned<FormattedList>, cfpos: Pinned<ConstrainedFieldPosition>): boolean {
  const context = cfpos.context;
  const to = Math.trunc(formattedList.elements.length / 2);
  const at = usizeOf(wrapU64(context));
  if (at < to) {
    const start = formattedList.elements.room[at * 2];
    const limit = formattedList.elements.room[at * 2 + 1];
    if (!cfpos.isConstrained || cfpos.category === UFIELD_CATEGORY_LIST) {
      cfpos.context = wrapI64(context + 1n);
      constrainedFieldPositionSetState(cfpos, UFIELD_CATEGORY_LIST, ULISTFMT_ELEMENT_FIELD, start, limit);
      return true;
    }
  }
  constrainedFieldPositionSetToEnd(cfpos, formattedList.string_.length);
  return false;
}
