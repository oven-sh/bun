import { ch } from "dough";
import { Level } from "./ast-op.ts";
import { BProperty } from "./ast-b.ts";
import { ArrayBinding } from "./ast-nodes.ts";
import { Printer, exprFlagNone, printSpace } from "./printer.ts";
import { printExpr } from "./printer-4.ts";

export function maybePrintDefaultBindingValueBProperty(printer: Printer, property: BProperty): void {
  const default_ = BProperty.defaultValue(property);
  if (default_ !== null) {
    printSpace(printer);
    printer.writer.push(ch("="));
    printSpace(printer);
    printExpr(printer, default_, Level.Comma, exprFlagNone());
    return;
  }
}

export function maybePrintDefaultBindingValueArrayBinding(printer: Printer, property: ArrayBinding): void {
  const default_ = ArrayBinding.defaultValue(property);
  if (default_ !== null) {
    printSpace(printer);
    printer.writer.push(ch("="));
    printSpace(printer);
    printExpr(printer, default_, Level.Comma, exprFlagNone());
    return;
  }
}
