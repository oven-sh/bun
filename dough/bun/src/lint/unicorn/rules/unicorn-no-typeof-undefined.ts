"use on demand";
"use among threads";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import { UnOp } from "../../../sema/hir.ts";

export const NO_TYPEOF_UNDEFINED: Message = Message.new("", "Compare with `undefined` directly instead of using `typeof`.");

export const UNICORN_NO_TYPEOF_NO_TYPEOF_UNDEFINED_META: Pinned<Meta> = Meta.oxlint(Plugin.Unicorn, "no-typeof-undefined", Kind.Suggestion)
  .withFixable(Fixable.Code)
  .getHasSuggestions();

export const UNICORN_NO_TYPEOF_NO_TYPEOF_UNDEFINED_ON: Pinned<On> = On.new().withUnaries([UnOp.Typeof]);
