"use on demand";
import { AUTO_REQUIREMENTS } from "./arguments.ts";
import type { RuntimeRequirement } from "../../trim/removable-features/requirement.ts";

export const AUTO_REQUIREMENTS_AT_HAND: Inline<Lasting<RuntimeRequirement[]>, 124> = AUTO_REQUIREMENTS.slice();
