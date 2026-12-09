import { ch, fixedOf } from "dough";
import { NOTHING, Vec8, bytesOf, display, isText, kept } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { unreachable } from "../rust/core.ts";
import { saturatingAdd32 } from "../rust/numbers.ts";
import { BytesMap, IntMap } from "../rust/maps.ts";
import { attemptFailure, hasStack } from "./base/failure.ts";
import { NO_REF, RefTag, innerIndex, isValidRef, keyOfRef, noneIfMost, sliceOfRef, tagOfRef } from "./base/ref.ts";
import type { SymbolRef } from "./base/ref.ts";
import { PathName } from "./base/path.ts";
import { validIdentifier } from "./base/text.ts";
import { SymbolKind } from "./ast-symbol.ts";
import { BindingTag } from "./ast-binding.ts";
import { Class } from "./ast-g.ts";
import { ImportKind, PropertyFlag } from "./ast.ts";
import type { Loc } from "./ast.ts";
import {
  CallKind,
  CallUnwrap,
  EArray,
  EArrow,
  EBigInt,
  EBinary,
  ECall,
  EDot,
  EFunction,
  EIndex,
  EJSXElement,
  ENew,
  EObject,
  ESpread,
  EUnary,
} from "./ast-e.ts";
import type {
  EBoolean,
  ECommonJSExportIdentifier,
  EIdentifier,
  EImportIdentifier,
  ENewTarget,
  ENumber,
  EPrivateIdentifier,
} from "./ast-e.ts";
import {
  EAwait,
  EIf,
  EImport,
  EInlinedEnum,
  ERegExp,
  ERequireString,
  EString,
  ETemplate,
  EYield,
  TemplateContentsKind,
} from "./ast-e-2.ts";
import type { ERequireResolveString } from "./ast-e-2.ts";
import { Expr, ExprTag, exprDataEString } from "./ast-expr.ts";
import { exprDataAsEString, exprDataEIf, exprDataETemplate } from "./ast-expr-2.ts";
import { BArray, BProperty } from "./ast-b.ts";
import { rangeOfIdentifier503 } from "./parser-lexer-5.ts";
import { AllowUnresolvedKind, DeferredImportNamespace, OutputFormat, TransposeState, allowUnresolvedAllows } from "./parser-parser.ts";
import { P, reportStackOverflow } from "./parser-p.ts";
import { transposeRequire } from "./parser-p-4.ts";
import { newSymbol } from "./parser-p-7.ts";
import { addImportRecord } from "./parser-p-8.ts";
import { isRequireMarker, recordDestructuredAliases } from "./parser-p-13.ts";
import { ImportItemStatus, LocRef, NamedImport, NoOptionalChain } from "./ast-nodes.ts";
import { IMPORT_RECORD_FLAGS_HANDLES_IMPORT_ERRORS } from "./tables.ts";

const BYTES_REQUIRE_NS = bytesOf("require_ns");

export function newExprECall(p: P, t: ECall, loc: Loc): Expr {
  // The import-record side-effect is order-independent of `Expr.init`'s
  // Store allocation.
  const expr = new Expr(loc, { kind: ExprTag.ECall, value: t });
  if (p.scanOnly) {
    const data = expr.data;
    if (data.kind === ExprTag.ECall) {
      const call = data.value;
      const data2 = call.target.data;
      if (data2.kind === ExprTag.EIdentifier) {
        const ident = data2.value;
        if (isText(loadNameFromRef(p, ident), "require") && call.args.length === 1) {
          const data3 = call.args[0].data;
          if (data3.kind === ExprTag.EString) {
            const s = data3.value;
            addImportRecord(p, ImportKind.Require, loc, s.string());
          }
        }
      }
    }
  }
  return expr;
}

export function newExprEArrow(p: P, t: EArrow, loc: Loc): Expr {
  // The import-record side-effect is order-independent of `Expr.init`'s
  // Store allocation.
  const expr = new Expr(loc, { kind: ExprTag.EArrow, value: t });
  if (p.scanOnly) {
    const data = expr.data;
    if (data.kind === ExprTag.ECall) {
      const call = data.value;
      const data2 = call.target.data;
      if (data2.kind === ExprTag.EIdentifier) {
        const ident = data2.value;
        if (isText(loadNameFromRef(p, ident), "require") && call.args.length === 1) {
          const data3 = call.args[0].data;
          if (data3.kind === ExprTag.EString) {
            const s = data3.value;
            addImportRecord(p, ImportKind.Require, loc, s.string());
          }
        }
      }
    }
  }
  return expr;
}

export function newExprEObject(p: P, t: EObject, loc: Loc): Expr {
  // The import-record side-effect is order-independent of `Expr.init`'s
  // Store allocation.
  const expr = new Expr(loc, { kind: ExprTag.EObject, value: t });
  if (p.scanOnly) {
    const data = expr.data;
    if (data.kind === ExprTag.ECall) {
      const call = data.value;
      const data2 = call.target.data;
      if (data2.kind === ExprTag.EIdentifier) {
        const ident = data2.value;
        if (isText(loadNameFromRef(p, ident), "require") && call.args.length === 1) {
          const data3 = call.args[0].data;
          if (data3.kind === ExprTag.EString) {
            const s = data3.value;
            addImportRecord(p, ImportKind.Require, loc, s.string());
          }
        }
      }
    }
  }
  return expr;
}

export function newExprENull(p: P, loc: Loc): Expr {
  // The import-record side-effect is order-independent of `Expr.init`'s
  // Store allocation.
  const expr = new Expr(loc, { kind: ExprTag.ENull });
  if (p.scanOnly) {
    const data = expr.data;
    if (data.kind === ExprTag.ECall) {
      const call = data.value;
      const data2 = call.target.data;
      if (data2.kind === ExprTag.EIdentifier) {
        const ident = data2.value;
        if (isText(loadNameFromRef(p, ident), "require") && call.args.length === 1) {
          const data3 = call.args[0].data;
          if (data3.kind === ExprTag.EString) {
            const s = data3.value;
            addImportRecord(p, ImportKind.Require, loc, s.string());
          }
        }
      }
    }
  }
  return expr;
}

export function newExprEAwait(p: P, t: EAwait, loc: Loc): Expr {
  // The import-record side-effect is order-independent of `Expr.init`'s
  // Store allocation.
  const expr = new Expr(loc, { kind: ExprTag.EAwait, value: t });
  if (p.scanOnly) {
    const data = expr.data;
    if (data.kind === ExprTag.ECall) {
      const call = data.value;
      const data2 = call.target.data;
      if (data2.kind === ExprTag.EIdentifier) {
        const ident = data2.value;
        if (isText(loadNameFromRef(p, ident), "require") && call.args.length === 1) {
          const data3 = call.args[0].data;
          if (data3.kind === ExprTag.EString) {
            const s = data3.value;
            addImportRecord(p, ImportKind.Require, loc, s.string());
          }
        }
      }
    }
  }
  return expr;
}

export function newExprEImport(p: P, t: EImport, loc: Loc): Expr {
  // The import-record side-effect is order-independent of `Expr.init`'s
  // Store allocation.
  const expr = new Expr(loc, { kind: ExprTag.EImport, value: t });
  if (p.scanOnly) {
    const data = expr.data;
    if (data.kind === ExprTag.ECall) {
      const call = data.value;
      const data2 = call.target.data;
      if (data2.kind === ExprTag.EIdentifier) {
        const ident = data2.value;
        if (isText(loadNameFromRef(p, ident), "require") && call.args.length === 1) {
          const data3 = call.args[0].data;
          if (data3.kind === ExprTag.EString) {
            const s = data3.value;
            addImportRecord(p, ImportKind.Require, loc, s.string());
          }
        }
      }
    }
  }
  return expr;
}

export function newExprClass(p: P, t: Class, loc: Loc): Expr {
  // The import-record side-effect is order-independent of `Expr.init`'s
  // Store allocation.
  const expr = new Expr(loc, { kind: ExprTag.EClass, value: t });
  if (p.scanOnly) {
    const data = expr.data;
    if (data.kind === ExprTag.ECall) {
      const call = data.value;
      const data2 = call.target.data;
      if (data2.kind === ExprTag.EIdentifier) {
        const ident = data2.value;
        if (isText(loadNameFromRef(p, ident), "require") && call.args.length === 1) {
          const data3 = call.args[0].data;
          if (data3.kind === ExprTag.EString) {
            const s = data3.value;
            addImportRecord(p, ImportKind.Require, loc, s.string());
          }
        }
      }
    }
  }
  return expr;
}

export function newExprEBinary(p: P, t: EBinary, loc: Loc): Expr {
  // The import-record side-effect is order-independent of `Expr.init`'s
  // Store allocation.
  const expr = new Expr(loc, { kind: ExprTag.EBinary, value: t });
  if (p.scanOnly) {
    const data = expr.data;
    if (data.kind === ExprTag.ECall) {
      const call = data.value;
      const data2 = call.target.data;
      if (data2.kind === ExprTag.EIdentifier) {
        const ident = data2.value;
        if (isText(loadNameFromRef(p, ident), "require") && call.args.length === 1) {
          const data3 = call.args[0].data;
          if (data3.kind === ExprTag.EString) {
            const s = data3.value;
            addImportRecord(p, ImportKind.Require, loc, s.string());
          }
        }
      }
    }
  }
  return expr;
}

export function newExprEIdentifier(p: P, t: EIdentifier, loc: Loc): Expr {
  // The import-record side-effect is order-independent of `Expr.init`'s
  // Store allocation.
  const expr = new Expr(loc, { kind: ExprTag.EIdentifier, value: t });
  if (p.scanOnly) {
    const data = expr.data;
    if (data.kind === ExprTag.ECall) {
      const call = data.value;
      const data2 = call.target.data;
      if (data2.kind === ExprTag.EIdentifier) {
        const ident = data2.value;
        if (isText(loadNameFromRef(p, ident), "require") && call.args.length === 1) {
          const data3 = call.args[0].data;
          if (data3.kind === ExprTag.EString) {
            const s = data3.value;
            addImportRecord(p, ImportKind.Require, loc, s.string());
          }
        }
      }
    }
  }
  return expr;
}

export function newExprEThis(p: P, loc: Loc): Expr {
  // The import-record side-effect is order-independent of `Expr.init`'s
  // Store allocation.
  const expr = new Expr(loc, { kind: ExprTag.EThis });
  if (p.scanOnly) {
    const data = expr.data;
    if (data.kind === ExprTag.ECall) {
      const call = data.value;
      const data2 = call.target.data;
      if (data2.kind === ExprTag.EIdentifier) {
        const ident = data2.value;
        if (isText(loadNameFromRef(p, ident), "require") && call.args.length === 1) {
          const data3 = call.args[0].data;
          if (data3.kind === ExprTag.EString) {
            const s = data3.value;
            addImportRecord(p, ImportKind.Require, loc, s.string());
          }
        }
      }
    }
  }
  return expr;
}

export function newExprEMissing(p: P, loc: Loc): Expr {
  // The import-record side-effect is order-independent of `Expr.init`'s
  // Store allocation.
  const expr = new Expr(loc, { kind: ExprTag.EMissing });
  if (p.scanOnly) {
    const data = expr.data;
    if (data.kind === ExprTag.ECall) {
      const call = data.value;
      const data2 = call.target.data;
      if (data2.kind === ExprTag.EIdentifier) {
        const ident = data2.value;
        if (isText(loadNameFromRef(p, ident), "require") && call.args.length === 1) {
          const data3 = call.args[0].data;
          if (data3.kind === ExprTag.EString) {
            const s = data3.value;
            addImportRecord(p, ImportKind.Require, loc, s.string());
          }
        }
      }
    }
  }
  return expr;
}

export function newExprEArray(p: P, t: EArray, loc: Loc): Expr {
  // The import-record side-effect is order-independent of `Expr.init`'s
  // Store allocation.
  const expr = new Expr(loc, { kind: ExprTag.EArray, value: t });
  if (p.scanOnly) {
    const data = expr.data;
    if (data.kind === ExprTag.ECall) {
      const call = data.value;
      const data2 = call.target.data;
      if (data2.kind === ExprTag.EIdentifier) {
        const ident = data2.value;
        if (isText(loadNameFromRef(p, ident), "require") && call.args.length === 1) {
          const data3 = call.args[0].data;
          if (data3.kind === ExprTag.EString) {
            const s = data3.value;
            addImportRecord(p, ImportKind.Require, loc, s.string());
          }
        }
      }
    }
  }
  return expr;
}

export function newExprESpread(p: P, t: ESpread, loc: Loc): Expr {
  // The import-record side-effect is order-independent of `Expr.init`'s
  // Store allocation.
  const expr = new Expr(loc, { kind: ExprTag.ESpread, value: t });
  if (p.scanOnly) {
    const data = expr.data;
    if (data.kind === ExprTag.ECall) {
      const call = data.value;
      const data2 = call.target.data;
      if (data2.kind === ExprTag.EIdentifier) {
        const ident = data2.value;
        if (isText(loadNameFromRef(p, ident), "require") && call.args.length === 1) {
          const data3 = call.args[0].data;
          if (data3.kind === ExprTag.EString) {
            const s = data3.value;
            addImportRecord(p, ImportKind.Require, loc, s.string());
          }
        }
      }
    }
  }
  return expr;
}

export function newExprEFunction(p: P, t: EFunction, loc: Loc): Expr {
  // The import-record side-effect is order-independent of `Expr.init`'s
  // Store allocation.
  const expr = new Expr(loc, { kind: ExprTag.EFunction, value: t });
  if (p.scanOnly) {
    const data = expr.data;
    if (data.kind === ExprTag.ECall) {
      const call = data.value;
      const data2 = call.target.data;
      if (data2.kind === ExprTag.EIdentifier) {
        const ident = data2.value;
        if (isText(loadNameFromRef(p, ident), "require") && call.args.length === 1) {
          const data3 = call.args[0].data;
          if (data3.kind === ExprTag.EString) {
            const s = data3.value;
            addImportRecord(p, ImportKind.Require, loc, s.string());
          }
        }
      }
    }
  }
  return expr;
}

export function newExprEImportIdentifier(p: P, t: EImportIdentifier, loc: Loc): Expr {
  // The import-record side-effect is order-independent of `Expr.init`'s
  // Store allocation.
  const expr = new Expr(loc, { kind: ExprTag.EImportIdentifier, value: t });
  if (p.scanOnly) {
    const data = expr.data;
    if (data.kind === ExprTag.ECall) {
      const call = data.value;
      const data2 = call.target.data;
      if (data2.kind === ExprTag.EIdentifier) {
        const ident = data2.value;
        if (isText(loadNameFromRef(p, ident), "require") && call.args.length === 1) {
          const data3 = call.args[0].data;
          if (data3.kind === ExprTag.EString) {
            const s = data3.value;
            addImportRecord(p, ImportKind.Require, loc, s.string());
          }
        }
      }
    }
  }
  return expr;
}

export function newExprERequireString(p: P, t: ERequireString, loc: Loc): Expr {
  // The import-record side-effect is order-independent of `Expr.init`'s
  // Store allocation.
  const expr = new Expr(loc, { kind: ExprTag.ERequireString, value: t });
  if (p.scanOnly) {
    const data = expr.data;
    if (data.kind === ExprTag.ECall) {
      const call = data.value;
      const data2 = call.target.data;
      if (data2.kind === ExprTag.EIdentifier) {
        const ident = data2.value;
        if (isText(loadNameFromRef(p, ident), "require") && call.args.length === 1) {
          const data3 = call.args[0].data;
          if (data3.kind === ExprTag.EString) {
            const s = data3.value;
            addImportRecord(p, ImportKind.Require, loc, s.string());
          }
        }
      }
    }
  }
  return expr;
}

export function newExprEDot(p: P, t: EDot, loc: Loc): Expr {
  // The import-record side-effect is order-independent of `Expr.init`'s
  // Store allocation.
  const expr = new Expr(loc, { kind: ExprTag.EDot, value: t });
  if (p.scanOnly) {
    const data = expr.data;
    if (data.kind === ExprTag.ECall) {
      const call = data.value;
      const data2 = call.target.data;
      if (data2.kind === ExprTag.EIdentifier) {
        const ident = data2.value;
        if (isText(loadNameFromRef(p, ident), "require") && call.args.length === 1) {
          const data3 = call.args[0].data;
          if (data3.kind === ExprTag.EString) {
            const s = data3.value;
            addImportRecord(p, ImportKind.Require, loc, s.string());
          }
        }
      }
    }
  }
  return expr;
}

export function newExprEImportMeta(p: P, loc: Loc): Expr {
  // The import-record side-effect is order-independent of `Expr.init`'s
  // Store allocation.
  const expr = new Expr(loc, { kind: ExprTag.EImportMeta });
  if (p.scanOnly) {
    const data = expr.data;
    if (data.kind === ExprTag.ECall) {
      const call = data.value;
      const data2 = call.target.data;
      if (data2.kind === ExprTag.EIdentifier) {
        const ident = data2.value;
        if (isText(loadNameFromRef(p, ident), "require") && call.args.length === 1) {
          const data3 = call.args[0].data;
          if (data3.kind === ExprTag.EString) {
            const s = data3.value;
            addImportRecord(p, ImportKind.Require, loc, s.string());
          }
        }
      }
    }
  }
  return expr;
}

export function newExprEString(p: P, t: EString, loc: Loc): Expr {
  // The import-record side-effect is order-independent of `Expr.init`'s
  // Store allocation.
  const expr = new Expr(loc, { kind: ExprTag.EString, value: t });
  if (p.scanOnly) {
    const data = expr.data;
    if (data.kind === ExprTag.ECall) {
      const call = data.value;
      const data2 = call.target.data;
      if (data2.kind === ExprTag.EIdentifier) {
        const ident = data2.value;
        if (isText(loadNameFromRef(p, ident), "require") && call.args.length === 1) {
          const data3 = call.args[0].data;
          if (data3.kind === ExprTag.EString) {
            const s = data3.value;
            addImportRecord(p, ImportKind.Require, loc, s.string());
          }
        }
      }
    }
  }
  return expr;
}

export function newExprESuper(p: P, loc: Loc): Expr {
  // The import-record side-effect is order-independent of `Expr.init`'s
  // Store allocation.
  const expr = new Expr(loc, { kind: ExprTag.ESuper });
  if (p.scanOnly) {
    const data = expr.data;
    if (data.kind === ExprTag.ECall) {
      const call = data.value;
      const data2 = call.target.data;
      if (data2.kind === ExprTag.EIdentifier) {
        const ident = data2.value;
        if (isText(loadNameFromRef(p, ident), "require") && call.args.length === 1) {
          const data3 = call.args[0].data;
          if (data3.kind === ExprTag.EString) {
            const s = data3.value;
            addImportRecord(p, ImportKind.Require, loc, s.string());
          }
        }
      }
    }
  }
  return expr;
}

export function newExprENumber(p: P, t: ENumber, loc: Loc): Expr {
  // The import-record side-effect is order-independent of `Expr.init`'s
  // Store allocation.
  const expr = new Expr(loc, { kind: ExprTag.ENumber, value: t });
  if (p.scanOnly) {
    const data = expr.data;
    if (data.kind === ExprTag.ECall) {
      const call = data.value;
      const data2 = call.target.data;
      if (data2.kind === ExprTag.EIdentifier) {
        const ident = data2.value;
        if (isText(loadNameFromRef(p, ident), "require") && call.args.length === 1) {
          const data3 = call.args[0].data;
          if (data3.kind === ExprTag.EString) {
            const s = data3.value;
            addImportRecord(p, ImportKind.Require, loc, s.string());
          }
        }
      }
    }
  }
  return expr;
}

export function newExprEUnary(p: P, t: EUnary, loc: Loc): Expr {
  // The import-record side-effect is order-independent of `Expr.init`'s
  // Store allocation.
  const expr = new Expr(loc, { kind: ExprTag.EUnary, value: t });
  if (p.scanOnly) {
    const data = expr.data;
    if (data.kind === ExprTag.ECall) {
      const call = data.value;
      const data2 = call.target.data;
      if (data2.kind === ExprTag.EIdentifier) {
        const ident = data2.value;
        if (isText(loadNameFromRef(p, ident), "require") && call.args.length === 1) {
          const data3 = call.args[0].data;
          if (data3.kind === ExprTag.EString) {
            const s = data3.value;
            addImportRecord(p, ImportKind.Require, loc, s.string());
          }
        }
      }
    }
  }
  return expr;
}

export function newExprEIndex(p: P, t: EIndex, loc: Loc): Expr {
  // The import-record side-effect is order-independent of `Expr.init`'s
  // Store allocation.
  const expr = new Expr(loc, { kind: ExprTag.EIndex, value: t });
  if (p.scanOnly) {
    const data = expr.data;
    if (data.kind === ExprTag.ECall) {
      const call = data.value;
      const data2 = call.target.data;
      if (data2.kind === ExprTag.EIdentifier) {
        const ident = data2.value;
        if (isText(loadNameFromRef(p, ident), "require") && call.args.length === 1) {
          const data3 = call.args[0].data;
          if (data3.kind === ExprTag.EString) {
            const s = data3.value;
            addImportRecord(p, ImportKind.Require, loc, s.string());
          }
        }
      }
    }
  }
  return expr;
}

export function newExprEUndefined(p: P, loc: Loc): Expr {
  // The import-record side-effect is order-independent of `Expr.init`'s
  // Store allocation.
  const expr = new Expr(loc, { kind: ExprTag.EUndefined });
  if (p.scanOnly) {
    const data = expr.data;
    if (data.kind === ExprTag.ECall) {
      const call = data.value;
      const data2 = call.target.data;
      if (data2.kind === ExprTag.EIdentifier) {
        const ident = data2.value;
        if (isText(loadNameFromRef(p, ident), "require") && call.args.length === 1) {
          const data3 = call.args[0].data;
          if (data3.kind === ExprTag.EString) {
            const s = data3.value;
            addImportRecord(p, ImportKind.Require, loc, s.string());
          }
        }
      }
    }
  }
  return expr;
}

export function newExprENew(p: P, t: ENew, loc: Loc): Expr {
  // The import-record side-effect is order-independent of `Expr.init`'s
  // Store allocation.
  const expr = new Expr(loc, { kind: ExprTag.ENew, value: t });
  if (p.scanOnly) {
    const data = expr.data;
    if (data.kind === ExprTag.ECall) {
      const call = data.value;
      const data2 = call.target.data;
      if (data2.kind === ExprTag.EIdentifier) {
        const ident = data2.value;
        if (isText(loadNameFromRef(p, ident), "require") && call.args.length === 1) {
          const data3 = call.args[0].data;
          if (data3.kind === ExprTag.EString) {
            const s = data3.value;
            addImportRecord(p, ImportKind.Require, loc, s.string());
          }
        }
      }
    }
  }
  return expr;
}

function newExprERequireResolveString(p: P, t: ERequireResolveString, loc: Loc): Expr {
  // The import-record side-effect is order-independent of `Expr.init`'s
  // Store allocation.
  const expr = new Expr(loc, { kind: ExprTag.ERequireResolveString, value: t });
  if (p.scanOnly) {
    const data = expr.data;
    if (data.kind === ExprTag.ECall) {
      const call = data.value;
      const data2 = call.target.data;
      if (data2.kind === ExprTag.EIdentifier) {
        const ident = data2.value;
        if (isText(loadNameFromRef(p, ident), "require") && call.args.length === 1) {
          const data3 = call.args[0].data;
          if (data3.kind === ExprTag.EString) {
            const s = data3.value;
            addImportRecord(p, ImportKind.Require, loc, s.string());
          }
        }
      }
    }
  }
  return expr;
}

export function newExprEBoolean(p: P, t: EBoolean, loc: Loc): Expr {
  // The import-record side-effect is order-independent of `Expr.init`'s
  // Store allocation.
  const expr = new Expr(loc, { kind: ExprTag.EBoolean, value: t });
  if (p.scanOnly) {
    const data = expr.data;
    if (data.kind === ExprTag.ECall) {
      const call = data.value;
      const data2 = call.target.data;
      if (data2.kind === ExprTag.EIdentifier) {
        const ident = data2.value;
        if (isText(loadNameFromRef(p, ident), "require") && call.args.length === 1) {
          const data3 = call.args[0].data;
          if (data3.kind === ExprTag.EString) {
            const s = data3.value;
            addImportRecord(p, ImportKind.Require, loc, s.string());
          }
        }
      }
    }
  }
  return expr;
}

export function newExpr(p: P, t: EString, loc: Loc): Expr {
  // The import-record side-effect is order-independent of `Expr.init`'s
  // Store allocation.
  const expr = new Expr(loc, { kind: ExprTag.EString, value: t.copy() });
  if (p.scanOnly) {
    const data = expr.data;
    if (data.kind === ExprTag.ECall) {
      const call = data.value;
      const data2 = call.target.data;
      if (data2.kind === ExprTag.EIdentifier) {
        const ident = data2.value;
        if (isText(loadNameFromRef(p, ident), "require") && call.args.length === 1) {
          const data3 = call.args[0].data;
          if (data3.kind === ExprTag.EString) {
            const s = data3.value;
            addImportRecord(p, ImportKind.Require, loc, s.string());
          }
        }
      }
    }
  }
  return expr;
}

export function newExprEInlinedEnum(p: P, t: EInlinedEnum, loc: Loc): Expr {
  // The import-record side-effect is order-independent of `Expr.init`'s
  // Store allocation.
  const expr = new Expr(loc, { kind: ExprTag.EInlinedEnum, value: t });
  if (p.scanOnly) {
    const data = expr.data;
    if (data.kind === ExprTag.ECall) {
      const call = data.value;
      const data2 = call.target.data;
      if (data2.kind === ExprTag.EIdentifier) {
        const ident = data2.value;
        if (isText(loadNameFromRef(p, ident), "require") && call.args.length === 1) {
          const data3 = call.args[0].data;
          if (data3.kind === ExprTag.EString) {
            const s = data3.value;
            addImportRecord(p, ImportKind.Require, loc, s.string());
          }
        }
      }
    }
  }
  return expr;
}

export function newExprECommonJSExportIdentifier(p: P, t: ECommonJSExportIdentifier, loc: Loc): Expr {
  // The import-record side-effect is order-independent of `Expr.init`'s
  // Store allocation.
  const expr = new Expr(loc, { kind: ExprTag.ECommonjsExportIdentifier, value: t });
  if (p.scanOnly) {
    const data = expr.data;
    if (data.kind === ExprTag.ECall) {
      const call = data.value;
      const data2 = call.target.data;
      if (data2.kind === ExprTag.EIdentifier) {
        const ident = data2.value;
        if (isText(loadNameFromRef(p, ident), "require") && call.args.length === 1) {
          const data3 = call.args[0].data;
          if (data3.kind === ExprTag.EString) {
            const s = data3.value;
            addImportRecord(p, ImportKind.Require, loc, s.string());
          }
        }
      }
    }
  }
  return expr;
}

export function newExprEIf(p: P, t: EIf, loc: Loc): Expr {
  // The import-record side-effect is order-independent of `Expr.init`'s
  // Store allocation.
  const expr = new Expr(loc, { kind: ExprTag.EIf, value: t });
  if (p.scanOnly) {
    const data = expr.data;
    if (data.kind === ExprTag.ECall) {
      const call = data.value;
      const data2 = call.target.data;
      if (data2.kind === ExprTag.EIdentifier) {
        const ident = data2.value;
        if (isText(loadNameFromRef(p, ident), "require") && call.args.length === 1) {
          const data3 = call.args[0].data;
          if (data3.kind === ExprTag.EString) {
            const s = data3.value;
            addImportRecord(p, ImportKind.Require, loc, s.string());
          }
        }
      }
    }
  }
  return expr;
}

export function newExprENewTarget(p: P, t: ENewTarget, loc: Loc): Expr {
  // The import-record side-effect is order-independent of `Expr.init`'s
  // Store allocation.
  const expr = new Expr(loc, { kind: ExprTag.ENewTarget, value: t });
  if (p.scanOnly) {
    const data = expr.data;
    if (data.kind === ExprTag.ECall) {
      const call = data.value;
      const data2 = call.target.data;
      if (data2.kind === ExprTag.EIdentifier) {
        const ident = data2.value;
        if (isText(loadNameFromRef(p, ident), "require") && call.args.length === 1) {
          const data3 = call.args[0].data;
          if (data3.kind === ExprTag.EString) {
            const s = data3.value;
            addImportRecord(p, ImportKind.Require, loc, s.string());
          }
        }
      }
    }
  }
  return expr;
}

export function newExprERegExp(p: P, t: ERegExp, loc: Loc): Expr {
  // The import-record side-effect is order-independent of `Expr.init`'s
  // Store allocation.
  const expr = new Expr(loc, { kind: ExprTag.ERegExp, value: t });
  if (p.scanOnly) {
    const data = expr.data;
    if (data.kind === ExprTag.ECall) {
      const call = data.value;
      const data2 = call.target.data;
      if (data2.kind === ExprTag.EIdentifier) {
        const ident = data2.value;
        if (isText(loadNameFromRef(p, ident), "require") && call.args.length === 1) {
          const data3 = call.args[0].data;
          if (data3.kind === ExprTag.EString) {
            const s = data3.value;
            addImportRecord(p, ImportKind.Require, loc, s.string());
          }
        }
      }
    }
  }
  return expr;
}

export function newExprETemplate(p: P, t: ETemplate, loc: Loc): Expr {
  // The import-record side-effect is order-independent of `Expr.init`'s
  // Store allocation.
  const expr = new Expr(loc, { kind: ExprTag.ETemplate, value: t });
  if (p.scanOnly) {
    const data = expr.data;
    if (data.kind === ExprTag.ECall) {
      const call = data.value;
      const data2 = call.target.data;
      if (data2.kind === ExprTag.EIdentifier) {
        const ident = data2.value;
        if (isText(loadNameFromRef(p, ident), "require") && call.args.length === 1) {
          const data3 = call.args[0].data;
          if (data3.kind === ExprTag.EString) {
            const s = data3.value;
            addImportRecord(p, ImportKind.Require, loc, s.string());
          }
        }
      }
    }
  }
  return expr;
}

export function newExprEYield(p: P, t: EYield, loc: Loc): Expr {
  // The import-record side-effect is order-independent of `Expr.init`'s
  // Store allocation.
  const expr = new Expr(loc, { kind: ExprTag.EYield, value: t });
  if (p.scanOnly) {
    const data = expr.data;
    if (data.kind === ExprTag.ECall) {
      const call = data.value;
      const data2 = call.target.data;
      if (data2.kind === ExprTag.EIdentifier) {
        const ident = data2.value;
        if (isText(loadNameFromRef(p, ident), "require") && call.args.length === 1) {
          const data3 = call.args[0].data;
          if (data3.kind === ExprTag.EString) {
            const s = data3.value;
            addImportRecord(p, ImportKind.Require, loc, s.string());
          }
        }
      }
    }
  }
  return expr;
}

export function newExprEJSXElement(p: P, t: EJSXElement, loc: Loc): Expr {
  // The import-record side-effect is order-independent of `Expr.init`'s
  // Store allocation.
  const expr = new Expr(loc, { kind: ExprTag.EJsxElement, value: t });
  if (p.scanOnly) {
    const data = expr.data;
    if (data.kind === ExprTag.ECall) {
      const call = data.value;
      const data2 = call.target.data;
      if (data2.kind === ExprTag.EIdentifier) {
        const ident = data2.value;
        if (isText(loadNameFromRef(p, ident), "require") && call.args.length === 1) {
          const data3 = call.args[0].data;
          if (data3.kind === ExprTag.EString) {
            const s = data3.value;
            addImportRecord(p, ImportKind.Require, loc, s.string());
          }
        }
      }
    }
  }
  return expr;
}

export function newExprEPrivateIdentifier(p: P, t: EPrivateIdentifier, loc: Loc): Expr {
  // The import-record side-effect is order-independent of `Expr.init`'s
  // Store allocation.
  const expr = new Expr(loc, { kind: ExprTag.EPrivateIdentifier, value: t });
  if (p.scanOnly) {
    const data = expr.data;
    if (data.kind === ExprTag.ECall) {
      const call = data.value;
      const data2 = call.target.data;
      if (data2.kind === ExprTag.EIdentifier) {
        const ident = data2.value;
        if (isText(loadNameFromRef(p, ident), "require") && call.args.length === 1) {
          const data3 = call.args[0].data;
          if (data3.kind === ExprTag.EString) {
            const s = data3.value;
            addImportRecord(p, ImportKind.Require, loc, s.string());
          }
        }
      }
    }
  }
  return expr;
}

export function newExprEBigInt(p: P, t: EBigInt, loc: Loc): Expr {
  // The import-record side-effect is order-independent of `Expr.init`'s
  // Store allocation.
  const expr = new Expr(loc, { kind: ExprTag.EBigInt, value: t });
  if (p.scanOnly) {
    const data = expr.data;
    if (data.kind === ExprTag.ECall) {
      const call = data.value;
      const data2 = call.target.data;
      if (data2.kind === ExprTag.EIdentifier) {
        const ident = data2.value;
        if (isText(loadNameFromRef(p, ident), "require") && call.args.length === 1) {
          const data3 = call.args[0].data;
          if (data3.kind === ExprTag.EString) {
            const s = data3.value;
            addImportRecord(p, ImportKind.Require, loc, s.string());
          }
        }
      }
    }
  }
  return expr;
}

export function loadNameFromRef(p: P, ref: SymbolRef): Bytes {
  const tag = tagOfRef(ref);
  if (tag === RefTag.Symbol) return p.symbols[innerIndex(ref)].originalName;
  if (tag === RefTag.SourceContentsSlice) {
    return sliceOfRef(p.lexer.contents, ref);
  }
  if (tag === RefTag.AllocatedName) return p.allocatedNames[innerIndex(ref)];
  unreachable();
}

/**
 * use this instead of checking p.source.index
 * because when not bundling, p.source.index is `0`
 */
export function isSourceRuntime(p: P): boolean {
  "use inline";
  return p.options.bundle && p.source.index === 0;
}

/**
 * Extracts a matchable "shape" from a dynamic import argument.
 * Template literals: static parts joined by \x00 placeholders.
 * Everything else: empty string.
 */
function extractDynamicSpecifierShape(p: P, arg: Expr, buf: Vec8): Bytes {
  const tmpl = exprDataETemplate(arg.data);
  if (tmpl !== null) {
    if (tmpl.tag !== null) return NOTHING;
    const head = tmpl.head;
    if (head.kind === TemplateContentsKind.Cooked) {
      const head2 = head.value;
      buf.add(head2.string());
    } else {
      return NOTHING;
    }
    const items = tmpl.getParts();
    for (const part of items) {
      buf.push(0);
      const tail = part.tail;
      if (tail.kind === TemplateContentsKind.Cooked) {
        const tail2 = tail.value;
        buf.add(tail2.string());
      } else {
        return NOTHING;
      }
    }
    return kept(buf.view());
  }
  return NOTHING;
}

export function checkDynamicSpecifier(p: P, arg: Expr, loc: Loc, kind: string): void {
  let holds2 = !p.options.bundle;
  if (!holds2) {
    let holds = false;
    const allowUnresolved = p.options.allowUnresolved;
    if (allowUnresolved.kind === AllowUnresolvedKind.All) holds = true;
    holds2 = holds;
  }
  if (holds2) return;
  const shapeBuf = new Vec8();
  const shape = extractDynamicSpecifierShape(p, arg, shapeBuf);
  if (!allowUnresolvedAllows(p.options.allowUnresolved, shape)) {
    const r = rangeOfIdentifier503(p.source, loc);
    if (shape.length !== 0) {
      // Print a human-readable shape: replace \x00 with *
      const display2 = shape;
      for (let i = 0; i < display2.length; i++) if (display2[i] === 0) display2[i] = ch("*");
      p.log.errorWithNote(
        p.source,
        r,
        `This ${kind} expression will not be bundled because the argument is not a string literal`,
        `The specifier shape "${display(display2)}" does not match any --allow-unresolved pattern. To allow it, add a matching pattern: Bun.build({ allowUnresolved: ["${display(display2)}"] }) or --allow-unresolved '${display(display2)}'`,
        r,
      );
    } else {
      p.log.errorWithNote(
        p.source,
        r,
        `This ${kind} expression will not be bundled because the argument is not a string literal`,
        'To allow opaque dynamic specifiers, use Bun.build({ allowUnresolved: [""] }) or pass --allow-unresolved with an empty-string pattern',
        r,
      );
    }
  }
}

/**
 * Applies `leaf` to every branch of a nested ternary. Loops over the `no` branches and only
 * recurses into `yes`. Returns `None` after logging a stack overflow.
 */
function transposeEachBranch(p: P, arg: Expr, leaf: (a: P, b: Expr) => Expr): Expr | null {
  const data = arg.data;
  if (data.kind !== ExprTag.EIf) return leaf(p, arg);
  const first = data.value;
  if (!hasStack() || p.reportedStackOverflow) {
    reportStackOverflow(p, arg.loc);
    return null;
  }
  const root = new Expr(arg.loc, { kind: ExprTag.EIf, value: new EIf(first.test, first.yes, first.no) });
  let link: EIf = exprDataEIf(root.data)!;
  for (;;) {
    const found = transposeEachBranch(p, link.yes, leaf);
    if (found === null) return null;
    link.yes = found;
    const no = link.no;
    const data2 = no.data;
    if (data2.kind !== ExprTag.EIf) {
      link.no = leaf(p, no);
      return root;
    }
    const next = data2.value;
    link.no = new Expr(no.loc, { kind: ExprTag.EIf, value: new EIf(next.test, next.yes, next.no) });
    link = exprDataEIf(link.no.data)!;
  }
}

export function maybeTransposeIfImport(p: P, arg: Expr, state: TransposeState): Expr | null {
  return transposeEachBranch(p, arg, (p2: P, branch: Expr): Expr => transposeImport(p2, branch, state));
}

export function maybeTransposeIfRequire(p: P, arg: Expr, state: TransposeState): Expr | null {
  return transposeEachBranch(p, arg, (p2: P, branch: Expr): Expr => transposeRequire(p2, branch, state));
}

export function maybeTransposeIfRequireResolve(p: P, arg: Expr, state: Expr): Expr | null {
  return transposeEachBranch(p, arg, (p2: P, branch: Expr): Expr => transposeRequireResolve(p2, branch, state));
}

/**
 * Record the destructured property names of an `await import()` /
 * `import().then(({...}) => ...)` / `require()` result under the given
 * namespace ref. Returns `None` (and records nothing) if any property is
 * not a simple `{key}` / `{key: ident}` / `{key = default}` shape — the
 * caller must then leave the namespace escaped. A trailing `{...rest}`
 * registers `rest` as a namespace local so later `rest.foo` accesses are
 * recorded too. The expression itself is never rewritten.
 * `keep_all`: every key counts as observed even if its local is never
 * read (`export const { a } = …` re-exports it).
 */
export function tryTrackDynamicImportDestructure(
  p: P,
  namespaceRef: SymbolRef,
  records: u32[],
  properties: Fixed<BProperty>,
  keepAll: boolean,
): true | null {
  const map = p.importItemsForNamespace.get(keyOfRef(namespaceRef))!;
  const restRef = recordDestructuredAliases(map, properties, keepAll);
  if (restRef === undefined) return null;
  if (restRef !== null) {
    const [rest, loc] = restRef;
    p.dynamicImportCopiedLocals.set(keyOfRef(rest), true);
    registerDynamicImportNamespaceLocalMulti(p, rest, loc, records);
  }
  // The destructured locals live in this scope: a direct `eval` here can
  // read them (or the namespace) by name.
  for (const importRecordId of records)
    p.importsToConvertFromDynamicImport.push(new DeferredImportNamespace(new LocRef(-1, namespaceRef), importRecordId, p.currentScope));
  return true;
}

/**
 * Registers the items of each tracked call as named imports of its record,
 * as `import { alias as local }` would: the linker matches each against
 * the export and merges the symbol. One it does not bind reads as written
 * (`LinkerContext::match_imports_with_exports_for_file`). An exported local
 * stays a local, or an importer of this file would bind through it and
 * load the module eagerly. Runs after `ImportScanner` records exports.
 */
export function registerDynamicImportItems(p: P): void {
  if (p.dynamicImportAliases.size === 0) return;
  const exported = new IntMap<boolean>();
  for (const export_ of p.namedExports.values) exported.set(keyOfRef(export_.ref), true);
  const end = p.dynamicImportAliases.size;
  for (let i = 0; i < end; i++) {
    const record = p.dynamicImportAliases.keys[i];
    const items = p.dynamicImportAliases.values[i].items;
    for (const item of items) {
      if (exported.has(keyOfRef(item.local))) continue;
      p.isImportItem.set(keyOfRef(item.local), true);
      // A name the importee does not export reads `undefined`, as it
      // does off a namespace object, rather than failing the build.
      p.symbols[innerIndex(item.local)].importItemStatus = ImportItemStatus.Generated;
      p.namedImports.set(keyOfRef(item.local), new NamedImport([], item.alias, -1, item.namespaceRef, record, false, false));
    }
  }
}

/**
 * The import record `ns.name` reads an export of, when `ns` holds that one
 * module's namespace, so the read can become an import item.
 */
export function dynamicImportItemRecord(p: P, ns: SymbolRef, name: Uint8Array): u32 | null {
  if (!p.options.bundle || p.options.outputFormat === OutputFormat.InternalBakeDev || p.dynamicImportCopiedLocals.has(keyOfRef(ns)))
    return null;
  const found = p.dynamicImportNamespaceLocals.get(keyOfRef(ns));
  if (found === null) return null;
  if (1 !== found.length) return null;
  const record = found[0];
  if (p.dynamicImportNeedsObject.has(record) || isRequireMarker(p.importRecords[record], name)) return null;
  // A destructure of `ns` already holds the name with its own local.
  const found2 = p.importItemsForNamespace.get(keyOfRef(ns));
  if (found2 === null) return null;
  const existing = found2.get(name);
  if (existing !== null && !p.isImportItem.has(keyOfRef(existing.ref))) return null;
  return record;
}

/**
 * `const { a, b: c } = …` or `.then(({ a }) => …)`: the locals may become
 * import items. One already read (before its declaration, or from a
 * function above it) stays a local, since that read must not see the
 * export.
 */
export function noteDestructuredLocals(p: P, properties: Fixed<BProperty>): void {
  // The dev server does not link, so nothing would bind them. A bound
  // name leaves the pattern, and `...rest` would then collect it.
  if (
    !p.options.bundle ||
    p.options.outputFormat === OutputFormat.InternalBakeDev ||
    properties.some(p2 => (p2.flags & (1 << PropertyFlag.IsSpread)) !== 0)
  )
    return;
  for (const prop of properties) {
    const data = prop.value.data;
    if (
      data.kind === BindingTag.BIdentifier &&
      prop.defaultValue === null &&
      (prop.flags & (1 << PropertyFlag.IsSpread)) === 0 &&
      p.symbols[innerIndex(data.value.ref)].useCountEstimate === 0
    ) {
      const id = data.value;
      p.dynamicImportDestructuredLocals.set(keyOfRef(id.ref), true);
    }
  }
}

/**
 * Register a user-declared local (`const|let|var ns`, `.then(ns => …)`,
 * `{...rest}`) as a dynamic-import namespace so later `ns.foo` accesses
 * are recorded for tree-shaking.
 */
export function registerDynamicImportNamespaceLocal(p: P, local: SymbolRef, loc: Loc, importRecordId: u32): void {
  registerDynamicImportNamespaceLocalMulti(p, local, loc, [importRecordId]);
}

/**
 * One declaration binding `local` to any of `records` (a conditional
 * initializer); its accesses are attributed to every one of them.
 */
export function registerDynamicImportNamespaceLocalMulti(p: P, local: SymbolRef, loc: Loc, records: u32[]): void {
  // One local re-bound to another namespace later (`var {..., ...r} = `
  // twice, or an unwrap-cjs require local): accesses can't be
  // attributed, all escape.
  if (p.importItemsForNamespace.has(keyOfRef(local))) {
    const others = p.dynamicImportNamespaceLocals.get(keyOfRef(local));
    if (others !== null) {
      const items = others.slice();
      for (const r of items) p.dynamicImportEscapedRecords.set(r, true);
    }
    for (const r of records) p.dynamicImportEscapedRecords.set(r, true);
    return;
  }
  if (records.length === 0) return;
  // `ns.a` can only be rewritten to `a` when `ns` is one namespace.
  if (records.length > 1) for (const r of records) p.dynamicImportNeedsObject.set(r, true);
  p.importItemsForNamespace.set(keyOfRef(local), new BytesMap<LocRef>());
  p.dynamicImportNamespaceLocals.set(keyOfRef(local), records.slice());
  for (const importRecordId of records)
    p.importsToConvertFromDynamicImport.push(new DeferredImportNamespace(new LocRef(loc, local), importRecordId, p.currentScope));
}

/** One use of `ns` (counted by `record_usage`) is an accounted-for read. */
export function noteTrackedNamespaceUse(p: P, ns: SymbolRef): void {
  if (p.isRevisitForSubstitution || p.isControlFlowDead) return;
  const entry = p.namespaceTrackedUses.entry(keyOfRef(ns), 0);
  p.namespaceTrackedUses.values[entry.index] = saturatingAdd32(p.namespaceTrackedUses.values[entry.index], 1);
}

/**
 * `ns` in a position that only tests it for null/truthiness (`if (ns)`,
 * `!ns`, `ns ? a : b`, `ns && …`, `ns == null`, `typeof ns`): no export is
 * observed, so the use does not make the namespace escape.
 */
export function ignoreNamespaceLocalTestUse(p: P, expr: Expr): void {
  const data = expr.data;
  if (data.kind === ExprTag.EIdentifier && p.dynamicImportNamespaceLocals.has(keyOfRef(data.value))) {
    const id = data.value;
    noteTrackedNamespaceUse(p, id);
    return;
  }
}

/**
 * `const ns = cond ? require("./a") : cond2 ? await import("./b") : null` —
 * collect the import records of the branches; `None` if any branch is
 * something else.
 */
export function conditionalNamespaceRecords(p: P, expr: Expr, out: u32[]): true | null {
  for (;;) {
    const data = expr.data;
    if (data.kind !== ExprTag.EIf) break;
    const e = data.value;
    if (!hasStack() || p.reportedStackOverflow) {
      reportStackOverflow(p, expr.loc);
      return null;
    }
    const found = conditionalNamespaceRecords(p, e.yes, out);
    if (found === null) return null;
    expr = e.no;
  }
  const data2 = expr.data;
  if (data2.kind === ExprTag.ERequireString && p.options.bundle && noneIfMost(data2.value.unwrappedId) === null) {
    const req = data2.value;
    out.push(req.importRecordIndex);
    return true;
  }
  if (data2.kind === ExprTag.EAwait) {
    const aw = data2.value;
    const data3 = aw.value.data;
    if (data3.kind === ExprTag.EImport && isValidRef(data3.value.namespaceRef)) {
      const im = data3.value;
      noteTrackedNamespaceUse(p, im.namespaceRef);
      out.push(im.importRecordIndex);
      return true;
    }
    return null;
  }
  if (data2.kind === ExprTag.ENull || data2.kind === ExprTag.EUndefined) return true;
  return null;
}

/**
 * `Promise.all([import("a"), import("b"), other])` — returns the array
 * literal's items when the callee is the unbound global `Promise.all` and
 * the single argument is an array literal without spread.
 */
export function promiseAllImportItems(p: P, call: ECall): EArray | null {
  const data = call.target.data;
  if (data.kind !== ExprTag.EDot) return null;
  const dot = data.value;
  if (dot.optionalChain !== NoOptionalChain.None || !isText(dot.name, "all")) return null;
  const data2 = dot.target.data;
  if (data2.kind !== ExprTag.EIdentifier) return null;
  const id = data2.value;
  const sym = p.symbols[innerIndex(id)];
  if (sym.kind !== SymbolKind.Unbound || !isText(sym.originalName, "Promise")) return null;
  const args = call.args;
  if (args.length !== 1) return null;
  const data3 = args[0].data;
  if (data3.kind !== ExprTag.EArray) return null;
  const arr = data3.value;
  const items = arr.items;
  if (
    items.some(e => {
      const data4 = e.data;
      if (data4.kind === ExprTag.ESpread) return true;
      return false;
    })
  )
    return null;
  if (
    !items.some(e => {
      const data4 = e.data;
      if (data4.kind === ExprTag.EImport && isValidRef(data4.value.namespaceRef)) return true;
      return false;
    })
  )
    return null;
  return arr;
}

/**
 * Pair each `import()` in a `Promise.all([...])` array with the matching
 * element of an array destructuring pattern and record the referenced
 * exports (track-only: the expressions are left intact). An `import()`
 * with no corresponding binding element observes no exports.
 */
export function trackPromiseAllDestructure(p: P, arr: EArray, pattern: BArray): void {
  if (pattern.hasSpread) return;
  const items = arr.items;
  const bindings = pattern.items;
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const data = item.data;
    if (data.kind !== ExprTag.EImport) continue;
    const im = data.value;
    if (!isValidRef(im.namespaceRef)) continue;
    if (i >= bindings.length) {
      noteTrackedNamespaceUse(p, im.namespaceRef);
      continue;
    }
    const b = bindings[i];
    if (b.defaultValue !== null) continue;
    const data2 = b.binding.data;
    switch (data2.kind) {
      case BindingTag.BMissing:
        noteTrackedNamespaceUse(p, im.namespaceRef);
        break;
      case BindingTag.BObject: {
        const obj = data2.value;
        if (tryTrackDynamicImportDestructure(p, im.namespaceRef, [im.importRecordIndex], obj.getProperties(), false) !== null)
          noteTrackedNamespaceUse(p, im.namespaceRef);
        break;
      }
      case BindingTag.BIdentifier: {
        const id = data2.value;
        const local = id.ref;
        if (p.importItemsForNamespace.has(keyOfRef(local))) continue;
        registerDynamicImportNamespaceLocal(p, local, b.binding.loc, im.importRecordIndex);
        noteTrackedNamespaceUse(p, im.namespaceRef);
        break;
      }
    }
  }
}

/**
 * `require("str")` of an ES module returns its (wrapped or split-out)
 * namespace, so the same referenced-export tracking as `import()`
 * applies. Mints a namespace ref for the record so
 * `try_track_dynamic_import_destructure` / `maybe_rewrite_property_access`
 * can record aliases against it.
 */
export function requireNamespaceRef(p: P, req: ERequireString): SymbolRef | null {
  if (!p.options.bundle || noneIfMost(req.unwrappedId) !== null) return null;
  const ns = newSymbol(p, SymbolKind.Other, BYTES_REQUIRE_NS);
  p.moduleScope.generated.push(ns);
  p.importItemsForNamespace.set(keyOfRef(ns), new BytesMap<LocRef>());
  p.dynamicImportNamespaceLocals.set(keyOfRef(ns), [req.importRecordIndex]);
  p.dynamicImportCopiedLocals.set(keyOfRef(ns), true);
  p.importsToConvertFromDynamicImport.push(new DeferredImportNamespace(new LocRef(-1, ns), req.importRecordIndex, null));
  return ns;
}

function transposeImport(p: P, arg: Expr, state: TransposeState): Expr {
  // The argument must be a string
  const str = exprDataAsEString(arg.data);
  if (str !== null) {
    let str2: EString = str;
    // Ignore calls to import() if the control flow is provably dead here.
    // We don't want to spend time scanning the required files if they will
    // never be used.
    if (p.isControlFlowDead) return newExprENull(p, arg.loc);
    const importRecordIndex = addImportRecord(p, ImportKind.Dynamic, arg.loc, str2.slice());
    const loader = state.importLoader;
    if (loader !== null) p.importRecords[importRecordIndex].loader = loader;
    p.importRecords[importRecordIndex].flags =
      (state.isAwaitTarget && p.fnOrArrowDataVisit.tryBodyCount !== 0) || state.isThenCatchTarget
        ? p.importRecords[importRecordIndex].flags | IMPORT_RECORD_FLAGS_HANDLES_IMPORT_ERRORS
        : p.importRecords[importRecordIndex].flags & ~IMPORT_RECORD_FLAGS_HANDLES_IMPORT_ERRORS;
    p.importRecordsForCurrentPart.push(importRecordIndex);
    // Mint a namespace symbol for this import() so that property
    // accesses / destructuring of the awaited result can be recorded
    // and the importee's unobserved exports tree-shaken. It counts as
    // escaped unless exactly the consumer of this expression (`s_local`,
    // `maybe_rewrite_property_access`, `.then`, …) notes a tracked use.
    let namespaceRef: SymbolRef;
    if (p.options.bundle && p.options.outputFormat !== OutputFormat.InternalBakeDev) {
      const pathName = PathName.of(str2.slice());
      const s = new Vec8();
      const result = s.addUtf8(`import_${validIdentifier(pathName.nonUniqueBase())}`);
      const name = s.finish();
      const ns = newSymbol(p, SymbolKind.Other, name);
      p.moduleScope.generated.push(ns);
      p.importItemsForNamespace.set(keyOfRef(ns), new BytesMap<LocRef>());
      p.importsToConvertFromDynamicImport.push(new DeferredImportNamespace(new LocRef(arg.loc, ns), importRecordIndex, null));
      namespaceRef = ns;
    } else {
      namespaceRef = NO_REF;
    }
    return newExprEImport(p, new EImport(arg, state.importOptions, importRecordIndex, namespaceRef), state.loc);
  }
  if (p.options.warnAboutUnbundledModules) {
    // Use a debug log so people can see this if they want to
    const r = rangeOfIdentifier503(p.source, state.loc);
    p.log.debug(p.source, r, 'This "import" expression cannot be bundled because the argument is not a string literal');
  }
  attemptFailure(() => checkDynamicSpecifier(p, arg, arg.loc, "import()"));
  return newExprEImport(p, new EImport(arg, state.importOptions, 0xffffffff, NO_REF), state.loc);
}

function transposeRequireResolve(p: P, arg: Expr, requireResolveRef: Expr): Expr {
  // The argument must be a string
  const data = arg.data;
  if (data.kind === ExprTag.EString) return transposeRequireResolveKnownString(p, arg, requireResolveRef.loc);
  if (p.options.warnAboutUnbundledModules) {
    // Use a debug log so people can see this if they want to
    const r = rangeOfIdentifier503(p.source, arg.loc);
    p.log.debug(p.source, r, 'This "require.resolve" expression cannot be bundled because the argument is not a string literal');
  }
  attemptFailure(() => checkDynamicSpecifier(p, arg, arg.loc, "require.resolve()"));
  return newExprECall(
    p,
    new ECall(requireResolveRef, fixedOf([arg]), NoOptionalChain.None, CallKind.AsPrinted, -1, CallUnwrap.Never, false),
    arg.loc,
  );
}

export function transposeRequireResolveKnownString(p: P, arg: Expr, loc: Loc): Expr {
  "use inline";
  // Used for forcing CommonJS
  // Ignore calls to import() if the control flow is provably dead here.
  // We don't want to spend time scanning the required files if they will
  // never be used.
  if (p.isControlFlowDead) return newExprENull(p, arg.loc);
  const importRecordIndex = addImportRecord(p, ImportKind.RequireResolve, arg.loc, exprDataEString(arg.data)!.string());
  p.importRecords[importRecordIndex].flags =
    p.fnOrArrowDataVisit.tryBodyCount !== 0
      ? p.importRecords[importRecordIndex].flags | IMPORT_RECORD_FLAGS_HANDLES_IMPORT_ERRORS
      : p.importRecords[importRecordIndex].flags & ~IMPORT_RECORD_FLAGS_HANDLES_IMPORT_ERRORS;
  p.importRecordsForCurrentPart.push(importRecordIndex);
  return newExprERequireResolveString(p, importRecordIndex, loc);
}
