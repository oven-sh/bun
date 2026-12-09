"use on demand";
"use among threads";
import { unreachable } from "../../../../rust/core.ts";
import { Formatter } from "../../../../rust/formatting.ts";
import { DiagnosticClass } from "./diagnostic-class.ts";
import { Category } from "../../messages.ts";

export const enum FileOrigin {
  NoFile,
  ProgramSource,
  TestedSource,
  ProgramJavaScript,
  DependencySource,
  DependencyJavaScript,
  Declarations,
  Runtime,
  EvaluatedText,
}

export function effectFmt(self: Effect, f: Formatter): true | null {
  "use inline";
  const x = "StopsBuild Warns WithdrawsTrust Dropped InternalError";
  let x2: usize;
  switch (self) {
    case Effect.StopsBuild:
      x2 = 0;
      break;
    case Effect.Warns:
      x2 = 11;
      break;
    case Effect.WithdrawsTrust:
      x2 = 17;
      break;
    case Effect.Dropped:
      x2 = 32;
      break;
    default:
      x2 = 40;
      break;
  }
  f.add(x.slice(x2).split(" ")[0]);
  return true;
}

export const enum Effect {
  StopsBuild,
  Warns,
  WithdrawsTrust,
  Dropped,
  InternalError,
}

function effectOfError(origin: FileOrigin, class_: DiagnosticClass): Effect {
  switch (class_) {
    case DiagnosticClass.DeclarationFile:
    case DiagnosticClass.EmittedOutput:
      return Effect.Dropped;
    case DiagnosticClass.Style:
      if (origin === FileOrigin.NoFile || origin === FileOrigin.ProgramSource) return Effect.StopsBuild;
      if (origin === FileOrigin.TestedSource) return Effect.Warns;
      if (
        origin === FileOrigin.ProgramJavaScript ||
        origin === FileOrigin.DependencySource ||
        origin === FileOrigin.DependencyJavaScript ||
        origin === FileOrigin.Declarations ||
        origin === FileOrigin.Runtime ||
        origin === FileOrigin.EvaluatedText
      )
        return Effect.Dropped;
      unreachable();
    case DiagnosticClass.TypeScriptGrammar:
    case DiagnosticClass.MissingDeclaration:
      if (origin === FileOrigin.TestedSource) return Effect.Warns;
      if (origin === FileOrigin.NoFile || origin === FileOrigin.ProgramSource) return Effect.StopsBuild;
      if (
        origin === FileOrigin.ProgramJavaScript ||
        origin === FileOrigin.DependencyJavaScript ||
        origin === FileOrigin.Declarations ||
        origin === FileOrigin.EvaluatedText
      )
        return Effect.Dropped;
      if (origin === FileOrigin.DependencySource || origin === FileOrigin.Runtime) return Effect.Dropped;
      unreachable();
    case DiagnosticClass.Semantic:
      if (origin === FileOrigin.TestedSource) return Effect.Warns;
      if (origin === FileOrigin.NoFile || origin === FileOrigin.ProgramSource) return Effect.StopsBuild;
      if (
        origin === FileOrigin.ProgramJavaScript ||
        origin === FileOrigin.DependencyJavaScript ||
        origin === FileOrigin.Declarations ||
        origin === FileOrigin.EvaluatedText
      )
        return Effect.Dropped;
      if (origin === FileOrigin.DependencySource || origin === FileOrigin.Runtime) return Effect.WithdrawsTrust;
      unreachable();
    default:
      if (origin === FileOrigin.Runtime) return Effect.InternalError;
      if (
        origin === FileOrigin.NoFile ||
        origin === FileOrigin.ProgramSource ||
        origin === FileOrigin.TestedSource ||
        origin === FileOrigin.ProgramJavaScript ||
        origin === FileOrigin.DependencySource ||
        origin === FileOrigin.DependencyJavaScript ||
        origin === FileOrigin.Declarations
      )
        return Effect.StopsBuild;
      if (origin === FileOrigin.EvaluatedText) return Effect.WithdrawsTrust;
      unreachable();
  }
}

export function effectOf(origin: FileOrigin, class_: DiagnosticClass, category: Category): Effect {
  switch (category) {
    case Category.Suggestion:
    case Category.Message:
      if (class_ === DiagnosticClass.EarlyError) return effectOfError(origin, class_);
      return Effect.Dropped;
    case Category.Error:
      return effectOfError(origin, class_);
    default: {
      const effect = effectOfError(origin, class_);
      if (effect === Effect.StopsBuild || effect === Effect.Warns) return Effect.Warns;
      return Effect.Dropped;
    }
  }
}
