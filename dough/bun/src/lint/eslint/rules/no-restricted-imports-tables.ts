"use on demand";
"use among threads";
import { On } from "../../rule.ts";
import { ON_TABLE_3 } from "../../tables-tables.ts";
import { ExprTag } from "../../../sema/hir.ts";

export const NO_RESTRICTED_IMPORTS_ON: Pinned<On> = On.new().withStmts(ON_TABLE_3).withExprs([ExprTag.ImportCall]);
