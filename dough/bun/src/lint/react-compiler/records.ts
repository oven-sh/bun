"use on demand";
"use among threads";
import { Records } from "../../../rust/records.ts";
import type { Finding } from "./finding.ts";

export class ThrownVecFindingFinding {
  constructor(readonly error: Pinned<Records<Finding>>) {}
}
