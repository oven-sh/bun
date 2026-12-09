"use on demand";
import { createUtf8ForJs } from "../../jsc/bun-string-jsc.ts";
import { JSValue } from "../../model/jsc/js-value.ts";
import { type CommandTag, CommandTagKind } from "../../sql/postgres/command-tag.ts";

export function commandTagToJsTag(self: CommandTag): JSValue {
  let x: JSValue;
  switch (self.kind) {
    case CommandTagKind.Insert:
      x = JSValue.jsNumber(1);
      break;
    case CommandTagKind.Delete:
      x = JSValue.jsNumber(2);
      break;
    case CommandTagKind.Update:
      x = JSValue.jsNumber(3);
      break;
    case CommandTagKind.Merge:
      x = JSValue.jsNumber(4);
      break;
    case CommandTagKind.Select:
      x = JSValue.jsNumber(5);
      break;
    case CommandTagKind.Move:
      x = JSValue.jsNumber(6);
      break;
    case CommandTagKind.Fetch:
      x = JSValue.jsNumber(7);
      break;
    case CommandTagKind.Copy:
      x = JSValue.jsNumber(8);
      break;
    case CommandTagKind.Other: {
      const tag = self.value;
      x = createUtf8ForJs(tag);
      break;
    }
  }
  return x;
}

export function commandTagToJsNumber(self: CommandTag): JSValue {
  switch (self.kind) {
    case CommandTagKind.Other:
      return JSValue.jsNumber(0);
    case CommandTagKind.Insert: {
      const val = self.value;
      return JSValue.jsNumber(Number(val));
    }
    case CommandTagKind.Delete: {
      const val = self.value;
      return JSValue.jsNumber(Number(val));
    }
    case CommandTagKind.Update: {
      const val = self.value;
      return JSValue.jsNumber(Number(val));
    }
    case CommandTagKind.Merge: {
      const val = self.value;
      return JSValue.jsNumber(Number(val));
    }
    case CommandTagKind.Select: {
      const val = self.value;
      return JSValue.jsNumber(Number(val));
    }
    case CommandTagKind.Move: {
      const val = self.value;
      return JSValue.jsNumber(Number(val));
    }
    case CommandTagKind.Fetch: {
      const val = self.value;
      return JSValue.jsNumber(Number(val));
    }
    case CommandTagKind.Copy: {
      const val = self.value;
      return JSValue.jsNumber(Number(val));
    }
  }
}
