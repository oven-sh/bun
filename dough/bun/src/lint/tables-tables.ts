"use on demand";
"use among threads";
import type { StmtTag } from "./ast/stmt.ts";
import { STATEMENTS } from "./eslint/rules/no-restricted-imports.ts";

export const ON_TABLE_3: Lasting<StmtTag[]> = [STATEMENTS[0], STATEMENTS[1], STATEMENTS[2], STATEMENTS[3]];
