import { DiffKind, myersDiff } from "../../bun/diff/myers.ts";
import { $mustBe } from "./coded.ts";

type Step = $Shared<[number, string]>;

function partsOf(name: string, given): string[] {
  return $asMade(given, (it): string[] => {
    if (typeof it === "string") return it.split("");
    if ($kindOf(it) !== $Kind.List) return $mustBe(name, "an instance of Array", given);
    const all: string[] = [];
    for (const each of it) all.push(typeof each === "string" ? each : $mustBe(name + "[" + $str(all.length) + "]", "of type string", each));
    return all;
  });
}

export function diff(actual, expected): $Shared<Step[]> {
  if (typeof actual === "string" && actual === expected) return [];
  return myersDiff(partsOf("actual", actual), partsOf("expected", expected), false)!
    .toReversed()
    .map((it): Step => [it.kind === DiffKind.Equal ? 0 : it.kind === DiffKind.Insert ? 1 : -1, it.value]);
}
