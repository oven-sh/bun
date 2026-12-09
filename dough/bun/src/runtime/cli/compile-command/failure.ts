"use on demand";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, bytesOf } from "../../../../rust/bytes.ts";
import { Formatter } from "../../../../rust/formatting.ts";
import { pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { quote } from "../../../bun-core/fmt.ts";
import { IdentityError } from "../../../exe-format/identity.ts";
import type { CompileTarget } from "../../../options-types/compile-target.ts";
import { type AssetError, AssetErrorKind, RequestOrigin, requestOriginSubject } from "../compile-command.ts";
import { type StandaloneGraphErrorError, errorName } from "../../../standalone-graph/error.ts";
import { type CompileError, compileErrorSlice } from "../../../standalone-graph/standalone-module-graph.ts";
import type { SysErrorError } from "../../../sys/error.ts";
import { type TrimError, trimErrorWriteMessage } from "../../../trim/error.ts";

export function compileFailureWriteMessage(
  self: CompileFailure,
  requestOrigin: RequestOrigin,
  target: Pinned<CompileTarget>,
  out: Pinned<Buf>,
): void {
  switch (self.kind) {
    case CompileFailureKind.NoCompiler:
      writeUnavailable(requestOrigin, out);
      return;
    case CompileFailureKind.NoIdentity: {
      const error = self.value;
      writeUnavailable(requestOrigin, out);
      const reason =
        error === IdentityError.NoBuildId ? letters(": it was linked without a build id") : letters(": its build id could not be read");
      out.add(reason);
      return;
    }
    case CompileFailureKind.CrossCompilation:
      out.addText(requestOriginSubject(requestOrigin));
      out.addText(" can't cross-compile. It only builds for the platform it runs on");
      if (requestOrigin === RequestOrigin.CompileCommand) {
        out.addText(
          "\nnote: run this on the target platform, or pass --no-aot to bundle your code with the Bun runtime instead, like bun build --compile",
        );
        return;
      }
      return;
    case CompileFailureKind.TemplateUnreadable: {
      const error = self.error;
      const formatter = new Formatter();
      target.fmt(formatter);
      const formatter2 = new Formatter();
      error.fmt(formatter2);
      out.addText("failed to read executable for '");
      out.addText(formatter.text);
      out.addShort(0x203a27n, 3);
      out.addText(formatter2.text);
      return;
    }
    case CompileFailureKind.TemplateIsNotBun:
      out.add(self.path.bytes());
      out.addText(
        " can't run code compiled by this Bun. It isn't a Bun executable, or it's a different version. Use the same version of Bun, built for this platform",
      );
      return;
    case CompileFailureKind.TemplateDiffers: {
      const { path, difference } = self;
      out.add(path.bytes());
      out.addText(" can't run code compiled by this Bun: ");
      out.add(difference.bytes());
      out.addText("\nnote: use a Bun built from the same sources with the same configuration");
      return;
    }
    case CompileFailureKind.Build:
      return;
    case CompileFailureKind.Assets: {
      const error = self.value;
      writeAssetError(error, out);
      return;
    }
    case CompileFailureKind.Trim: {
      const error = self.value;
      trimErrorWriteMessage(error, out);
      return;
    }
    case CompileFailureKind.Executable: {
      const error = self.value;
      out.add(compileErrorSlice(error));
      return;
    }
    case CompileFailureKind.Graph: {
      const error = self.value;
      out.addText("failed to create executable: ");
      out.addText(errorName(error));
      return;
    }
    case CompileFailureKind.OverwritesEntryPoint:
      writeOverwrite(requestOrigin, self.outfile.bytes(), letters("an entry point"), out);
      return;
    case CompileFailureKind.OverwritesSource:
      writeOverwrite(requestOrigin, self.outfile.bytes(), letters("part of the program"), out);
      return;
    case CompileFailureKind.FileNotWritten: {
      const { path, error } = self;
      out.addText("failed to write ");
      out.add(path.bytes());
      const formatter = new Formatter();
      error.fmt(formatter);
      out.addShort(0x203an, 2);
      out.addText(formatter.text);
      return;
    }
    case CompileFailureKind.SourceChanged:
      out.add(self.path.bytes());
      out.addText(
        " changed while the build was running, so a source map would show code that the executable doesn't run\nnote: run the build again",
      );
      return;
  }
}

function writeAssetError(error: AssetError, out: Pinned<Buf>): void {
  let x: true | null;
  switch (error.kind) {
    case AssetErrorKind.WorkingDirectoryUnreadable: {
      const error2 = error.value;
      const formatter = new Formatter();
      error2.fmt(formatter);
      out.addText("failed to read the working directory: ");
      out.addText(formatter.text);
      x = true;
      break;
    }
    case AssetErrorKind.Unreadable: {
      const { asset, error: error2 } = error;
      const formatter = new Formatter();
      quote(asset).fmt(formatter);
      const formatter2 = new Formatter();
      error2.fmt(formatter2);
      out.addText("failed to read asset ");
      out.addText(formatter.text);
      out.addShort(0x203an, 2);
      out.addText(formatter2.text);
      x = true;
      break;
    }
    case AssetErrorKind.EmbedsAtEntryPoint: {
      const asset = error.asset;
      const formatter = new Formatter();
      quote(asset).fmt(formatter);
      out.addShort(0x207465737361n, 6);
      out.addText(formatter.text);
      out.addText(" would embed at the same path as the entry point; use a different outfile");
      x = true;
      break;
    }
    case AssetErrorKind.Collides: {
      const { asset, path } = error;
      const formatter = new Formatter();
      quote(asset).fmt(formatter);
      const formatter2 = new Formatter();
      quote(path).fmt(formatter2);
      out.addShort(0x207465737361n, 6);
      out.addText(formatter.text);
      out.addText(" collides with another embedded file at ");
      out.addText(formatter2.text);
      x = true;
      break;
    }
    case AssetErrorKind.NotCollected: {
      const text = error.value;
      out.add(bytesOf(text));
      x = true;
      break;
    }
  }
}

function writeOverwrite(origin: RequestOrigin, outfile: Bytes, role: Bytes, out: Pinned<Buf>): void {
  const option =
    origin === RequestOrigin.CompileCommand || origin === RequestOrigin.BuildFlag ? letters("--outfile") : letters("compile.outfile");
  const all = pinned(new Buf());
  for (const item of [
    letters("the executable would overwrite "),
    outfile,
    letters(", which is "),
    role,
    letters(". Choose another path with "),
    option,
  ] as const) {
    all.add(item);
  }
  out.add(all.bytes());
}

function writeUnavailable(origin: RequestOrigin, out: Pinned<Buf>): void {
  out.addText(origin === RequestOrigin.CompileCommand ? "ahead-of-time compilation" : requestOriginSubject(origin));
  out.addText(" isn't available in this build of Bun");
}

export const enum CompileFailureKind {
  NoCompiler,
  CrossCompilation,
  NoIdentity,
  TemplateUnreadable,
  TemplateIsNotBun,
  TemplateDiffers,
  /** `filesChecked`: 0 where the build ended before it had counted them. */
  Build,
  Assets,
  Trim,
  Executable,
  Graph,
  OverwritesEntryPoint,
  OverwritesSource,
  FileNotWritten,
  SourceChanged,
}
export type CompileFailure =
  | { readonly kind: CompileFailureKind.NoCompiler }
  | { readonly kind: CompileFailureKind.CrossCompilation }
  | { readonly kind: CompileFailureKind.NoIdentity; readonly value: IdentityError }
  | { readonly kind: CompileFailureKind.TemplateUnreadable; readonly error: Pinned<SysErrorError> }
  | { readonly kind: CompileFailureKind.TemplateIsNotBun; readonly path: Pinned<Buf> }
  | { readonly kind: CompileFailureKind.TemplateDiffers; readonly path: Pinned<Buf>; readonly difference: Pinned<Buf> }
  | { readonly kind: CompileFailureKind.Build; readonly filesChecked: u32 }
  | { readonly kind: CompileFailureKind.Assets; readonly value: AssetError }
  | { readonly kind: CompileFailureKind.Trim; readonly value: TrimError }
  | { readonly kind: CompileFailureKind.Executable; readonly value: CompileError }
  | { readonly kind: CompileFailureKind.Graph; readonly value: StandaloneGraphErrorError }
  | { readonly kind: CompileFailureKind.OverwritesEntryPoint; readonly outfile: Pinned<Buf> }
  | { readonly kind: CompileFailureKind.OverwritesSource; readonly outfile: Pinned<Buf> }
  | { readonly kind: CompileFailureKind.FileNotWritten; readonly path: Pinned<Buf>; readonly error: Pinned<SysErrorError> }
  | { readonly kind: CompileFailureKind.SourceChanged; readonly path: Pinned<Buf> };

export class ThrownCompileFailure {
  constructor(readonly error: CompileFailure) {}
}
