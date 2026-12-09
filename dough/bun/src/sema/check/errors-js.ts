"use on demand";
"use among threads";
import { FnOwnerKind } from "../bind/index.ts";
import { diagnosticClassEarlyErrorIf, diagnosticClassOfCode } from "./aot/diagnostic-class.ts";
import { decoratorPosition } from "./decorators.ts";
import type { Checker } from "./flow.ts";
import { checkerBound, checkerHir } from "./index.ts";
import { Reported, addDiagnostic, errorAt } from "./sink.ts";
import { endOfTokenBefore } from "./spans.ts";
import {
  type DecoratorOwner,
  DecoratorOwnerKind,
  FLAGS_AMBIENT,
  FLAGS_DEFAULT,
  FLAGS_EXPORT,
  FileKind,
  ModifierKindTag,
  StmtKindTag,
  endOfExpr,
  equalsDecoratorOwner,
  fileInModifierList,
  fileInStmtModifiers,
  stmtIdFrom,
} from "../hir.ts";
import type { FileId } from "../program.ts";

/** `plainJSErrors` (compiler/program.go): the codes reported for JavaScript that isn't opted into checking. Sorted. */
export const PLAIN_JS_ERRORS: Lasting<u32[]> = [
  1005, 1009, 1013, 1014, 1029, 1030, 1031, 1042, 1044, 1048, 1049, 1053, 1054, 1089, 1090, 1091, 1097, 1100, 1101, 1102, 1104, 1105, 1106,
  1107, 1111, 1113, 1114, 1115, 1116, 1123, 1155, 1156, 1162, 1171, 1172, 1174, 1182, 1184, 1186, 1188, 1189, 1190, 1191, 1193, 1197, 1200,
  1210, 1211, 1214, 1215, 1248, 1255, 1258, 1262, 1308, 1312, 1325, 1341, 1344, 1358, 1359, 1368, 1450, 1451, 1473, 1474, 2451, 2462, 2480,
  2492, 2501, 2528, 2566, 2633, 2752, 2753, 2803, 2839, 2852, 5076, 17000, 17001, 17012, 18006, 18007, 18012, 18013, 18016, 18036, 18038,
  18041,
];

/**
 * The codes TypeScript's checker only reports through `grammarErrorOnNode` and similar functions, so never in a file
 * with parse errors. Sorted.
 */
export const GRAMMAR_ERRORS: Lasting<u32[]> = [
  1014, 1015, 1016, 1017, 1018, 1019, 1020, 1021, 1022, 0x400, 0x404, 1029, 1030, 1031, 1035, 1036, 1038, 1039, 0x410, 1042, 1044, 1046,
  1047, 1048, 1049, 1051, 1052, 1053, 1054, 1070, 1071, 1079, 1089, 1090, 1092, 1093, 1094, 1095, 1096, 1097, 1098, 1099, 1106, 1107, 1108,
  1111, 1113, 1114, 1117, 1118, 1119, 1120, 1123, 1155, 1163, 1171, 1172, 1173, 1174, 1175, 1176, 1182, 1183, 1187, 1191, 1193, 1196, 1197,
  1200, 1202, 1203, 1207, 1211, 1216, 1218, 1221, 1222, 1242, 1243, 1246, 1247, 1248, 1249, 1254, 1257, 1265, 1266, 1268, 1273, 1274, 1275,
  1277, 1300, 1312, 1317, 1318, 1323, 1324, 1325, 1326, 1330, 1331, 1332, 1333, 1334, 1335, 1337, 1338, 1354, 1358, 1363, 1392, 1450, 1451,
  1454, 1463, 1464, 1491, 1492, 1493, 1494, 1495, 1545, 1546, 1547, 1548, 2410, 2480, 2492, 2501, 2566, 2633, 2639, 2666, 2667, 2714, 2737,
  2803, 2823, 2856, 2857, 5076, 5085, 5086, 5087, 7060, 7061, 8020, 8023, 17000, 17001, 17012, 18006, 18007, 18010, 18019, 18036, 18038,
  18041, 18057, 18058, 18059, 18060, 18061,
];

/** `IsCheckJSEnabledForFile` */
export function isCheckJs(self: Checker, file: FileId): boolean {
  "use inline";
  return self.files.module(file).facts.checkDirective ?? self.files.options.checkJs === true;
}

/** `IsPlainJSFile`: JavaScript for which checking is neither enabled nor disabled. */
export function isPlainJs(self: Checker, file: FileId): boolean {
  "use inline";
  const facts = self.files.module(file).facts;
  return facts.isJs && facts.checkDirective === null && self.files.options.checkJs === null;
}

/** True if anything other than syntax errors is reported. */
export function reportsSemanticErrors(self: Checker, file: FileId): boolean {
  return !self.files.skipsTypeChecking(file);
}

/**
 * `checkGrammarSourceFile`: 1046. At the top level of a declaration file, a value declaration must have `declare`
 * or `export`. Only the first one that doesn't is reported.
 */
export function checkDeclareModifiers(self: Checker, file: FileId): void {
  const hir = checkerHir(self, file);
  if (hir.kind !== FileKind.Declaration) return;
  const range = hir.body.range();
  const all = hir.ids;
  const [from, to] = range;
  for (let i = from; i < to; i++) {
    const s = stmtIdFrom(all[i]);
    switch (hir.stmts[s].kind.kind) {
      case StmtKindTag.Fn:
      case StmtKindTag.Class:
      case StmtKindTag.Enum:
      case StmtKindTag.Module:
      case StmtKindTag.Var: {
        const found = fileInModifierList(hir, fileInStmtModifiers(hir, s)).some(item => {
          const kind = item.kind;
          return kind.kind === ModifierKindTag.Keyword && (kind.value & (FLAGS_AMBIENT | FLAGS_EXPORT | FLAGS_DEFAULT)) !== 0;
        });
        if (!found) {
          const start = hir.stmts[s].start;
          errorAt(self, [file, start, 0], 1046, []);
          return;
        }
        break;
      }
    }
  }
}

/**
 * `getAdditionalJSSyntacticDiagnostics`: the first decorator of each parameter, in a file the checker doesn't
 * check.
 */
export function getAdditionalJsSyntacticDiagnostics(self: Checker, file: FileId): void {
  const hir = checkerHir(self, file);
  if (!hir.isJs || hir.legacyDecorators || isCheckJs(self, file)) return;
  const bound = checkerBound(self, file);
  let previousOwner: DecoratorOwner | null = null;
  const list = hir.decorators;
  const all: Lasting<[DecoratorOwner, u32][]> = list !== null ? list.all() : [];
  for (const [owner, decorator] of all) {
    const old = previousOwner;
    previousOwner = owner;
    if (!(old !== null && equalsDecoratorOwner(old, owner)) && owner.kind === DecoratorOwnerKind.Param) {
      const parameter = owner.value;
      // `decorator.Loc`, which starts at the end of the previous token. `export` and `default` can come
      // before it.
      const atSign = decoratorPosition(self, file, decorator).atSign;
      const pos = endOfTokenBefore(self, file, atSign);
      const at = endOfExpr(hir, decorator);
      // `bun run` reads one on a parameter of a member of a class.
      const boundAt = bound.paramFn[parameter];
      const function_ = boundAt < bound.fns.length ? bound.fns[boundAt] : null;
      const isInClass = function_ !== null && function_.owner.kind === FnOwnerKind.Member;
      const class_ = diagnosticClassEarlyErrorIf(!isInClass, diagnosticClassOfCode(1206));
      addDiagnostic(self, Reported.bare([file, pos, at], 1206).withClass(class_));
    }
  }
}

// From src/sema/check/errors_js.rs:
// A port of `canIncludeBindAndCheckDiagnostics`, `getBindAndCheckDiagnosticsWithChecker` and
// `getAdditionalJSSyntacticDiagnostics` (TypeScript 7.0.2, compiler/program.go). `checkJSSyntax` (parser/parser.go)
// runs in the parser: `hir::DiagnosticKind::Js`.
