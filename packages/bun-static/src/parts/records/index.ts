// Objects of which one part has every use become records: bare values at fixed offsets. One that has a single owner is stored inside
// that. This needs sealed built-ins and --with records. See "Records" in DESIGN.md.

import { HIDDEN, PRIVATE } from "../../scope";
import { filesIn } from "../annotations";
import type { Part, PartLowering } from "../lower";
import { OwnedFields } from "./declared";
import { Embedder } from "./embed";
import { Layouts } from "./layouts";
import { Owners } from "./owners";
import { Types } from "./types";

/** A number is a position in the source. */
type Explanation = (string | number)[];
const OWNERS = {
  field: "field",
  private: "field",
  variable: "captured variable",
  capture: "closure that captures",
  element: "array",
};
const shown = (key: string) => (key.startsWith(PRIVATE) ? key.replace(/^\D+\d+_/, "#") : key.replace(HIDDEN, ""));

export const hasOwnedFields = (start: number, end: number) => filesIn(start, end).some(file => file.owned);
/** Changes the code of all functions of the part between these positions. */
export function makeRecords(
  part: Part,
  lowerings: PartLowering[],
  start: number,
  end: number,
  { infersRecords, checks, explains }: { infersRecords: boolean; checks: boolean; explains: boolean },
) {
  const declared = hasOwnedFields(start, end) ? new OwnedFields(lowerings) : undefined;
  const types = new Types(part, lowerings);
  if (!infersRecords) return (declared?.finish(types), []);
  const layouts = new Layouts(types);
  const owners = layouts.all.size ? new Owners(layouts) : undefined;
  if (owners) new Embedder(owners, start, checks);
  declared?.finish(types);
  for (const lowering of lowerings) if (lowering.fn.isDissolved) lowering.fn = { ...lowering.fn, classNode: undefined };
  return explains && !part.isSystem ? [...(owners ? explainOwners(owners) : []), ...explainOthers(types)] : [];
}

function explainOthers({ sites }: Types): Explanation[] {
  return sites.flatMap(({ at, slot }) => {
    const { cause } = slot.root.own!;
    return slot.type
      ? []
      : [
          [
            at.node.start,
            " is no record because of ",
            typeof cause === "string" ? cause : (cause?.node?.start ?? "another part"),
          ],
        ];
  });
}
function explainOwners(owners: Owners): Explanation[] {
  const { layouts } = owners;
  const places = Map.groupBy(owners.places.values(), place => place.layout);
  return [...layouts.all.values()].flatMap(layout => {
    const what = ` record { ${[...layout.fields.keys()].map(shown).join(", ")} }`;
    const verdicts = (places.get(layout) ?? []).flatMap(({ kind, name, isEmbedded, refusal }) => {
      const owner = `the ${OWNERS[kind]} ${shown(name)}`.trim();
      return isEmbedded
        ? [`, embedded in ${owner}`]
        : refusal
          ? [`, not in ${owner}: ${refusal[0]} at `, refusal[1].node.start]
          : [];
    });
    return layout.sites.map(({ at }, n) => [at.node.start, what, ...(n ? [] : verdicts)]);
  });
}
