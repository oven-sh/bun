"use on demand";
"use among threads";
import { orderOf } from "../../../../rust/core.ts";
import { Formatter } from "../../../../rust/formatting.ts";
import { ThrownUsize } from "../../../../rust/lists.ts";
import { searchBy } from "../../../../rust/vec.ts";

const FMT_TABLE: Inline<Lasting<usize[]>, 7> = [0, 11, 29, 38, 57, 63, 79];

export function diagnosticClassFmt(self: DiagnosticClass, f: Formatter): true | null {
  "use inline";
  f.add(
    "EarlyError TypeScriptGrammar Semantic MissingDeclaration Style DeclarationFile EmittedOutput".slice(FMT_TABLE[self]).split(" ")[0],
  );
  return true;
}

export const enum DiagnosticClass {
  EarlyError,
  TypeScriptGrammar,
  Semantic,
  MissingDeclaration,
  Style,
  DeclarationFile,
  EmittedOutput,
}

const MISSING_DECLARATION_CODES: Lasting<u32[]> = [
  0x900, 2307, 2311, 2318, 2468, 2503, 2550, 2552, 2580, 2581, 2582, 2583, 2584, 2585, 2591, 2592, 2593, 2662, 2663, 2664, 2665, 2688, 2694,
  2726, 2727, 2732, 2812, 2833, 2834, 2835, 2867, 2868, 2874, 2875, 2879, 2882, 6053, 6263, 6305, 7016, 7042, 18004,
];

const MODULE_SYNTAX_CODES: Lasting<u32[]> = [
  1205, 1269, 1272, 0x500, 1281, 1282, 1283, 1284, 1285, 1286, 1287, 1288, 1289, 1290, 1291, 1292, 1293, 1294, 1295, 1448, 1484, 1485, 2748,
  2865, 2866, 18055, 18056,
];

const EMITTED_OUTPUT_CODES: Lasting<u32[]> = [
  1202, 1203, 1218, 1309, 1323, 1324, 1343, 1378, 1432, 1470, 1471, 1479, 1541, 1542, 1543, 1544, 2343, 2354, 2725, 2807, 2823, 2854, 2856,
  6059, 6142, 6307, 17004, 18057,
];

const STYLE_CODES: Lasting<u32[]> = [
  1313, 1345, 2564, 2578, 2683, 2774, 2801, 2845, 2869, 2871, 2872, 2873, 4111, 0x1010, 4113, 4114, 4115, 4116, 4117, 4119, 4120, 4121,
  4122, 4123, 4127, 0x1020, 6133, 6138, 6192, 6196, 6198, 6199, 6205, 7005, 7006, 7008, 7009, 7010, 7011, 7012, 7013, 7015, 7017, 7018,
  7019, 7020, 7022, 7023, 7024, 7025, 7026, 7027, 7028, 7029, 7030, 7031, 7032, 7033, 7034, 7039, 7041, 7051, 7052, 7053, 7054, 7055, 7057,
];

export function diagnosticClassOfCode(code: u32): DiagnosticClass {
  if (!(searchBy(STYLE_CODES, x => orderOf(x, code)) instanceof ThrownUsize)) return DiagnosticClass.Style;
  if (!(searchBy(MISSING_DECLARATION_CODES, x => orderOf(x, code)) instanceof ThrownUsize)) return DiagnosticClass.MissingDeclaration;
  if (!(searchBy(MODULE_SYNTAX_CODES, x => orderOf(x, code)) instanceof ThrownUsize)) return DiagnosticClass.TypeScriptGrammar;
  if (!(searchBy(EMITTED_OUTPUT_CODES, x => orderOf(x, code)) instanceof ThrownUsize)) return DiagnosticClass.EmittedOutput;
  return DiagnosticClass.Semantic;
}

export function diagnosticClassOfGrammarCode(code: u32): DiagnosticClass {
  "use inline";
  if (diagnosticClassOfCode(code) === DiagnosticClass.EmittedOutput) return DiagnosticClass.EmittedOutput;
  return DiagnosticClass.TypeScriptGrammar;
}

export function diagnosticClassEarlyErrorIf(isEarlyError: boolean, otherwise: DiagnosticClass): DiagnosticClass {
  "use inline";
  if (isEarlyError) return DiagnosticClass.EarlyError;
  return otherwise;
}

export function diagnosticClassStricter(self: DiagnosticClass, other: DiagnosticClass): DiagnosticClass {
  "use inline";
  if (other < self) return other;
  return self;
}
