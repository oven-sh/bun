"use on demand";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, bytesOf, isText } from "../../../rust/bytes.ts";
import { caught, failsWith, failureOf, orNull, unreachable } from "../../../rust/core.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { pinned } from "../../../rust/vec.ts";
import { bitOf, i64, letters } from "dough";
import { IS_MAC } from "../../bun-core/env.ts";
import {
  BUN_INSTALL,
  FPATH,
  HOME,
  IS_BUN_AUTO_UPDATE,
  PATH,
  SHELL,
  XDG_CONFIG_HOME,
  XDG_DATA_HOME,
  ZDOTDIR,
} from "../../bun-core/env-var.ts";
import { bufPrintInfallible } from "../../bun-core/fmt.ts";
import { Destination, errGeneric, printErrorln, printTintedTo, printTo } from "../../bun-core/output.ts";
import { contains, split } from "../../bun-core/string/immutable.ts";
import { type Fd, argv as bunCoreUtilArgv, argvGet, argvIter, argvLen, fdStdout, zBoxAsZstr, zBoxFromBytes } from "../../bun-core/util.ts";
import { SystemErrno } from "../../errno/linux-errno.ts";
import { Shell, shellFromEnv } from "../../install/index.ts";
import { exit } from "../../model/core.ts";
import { flush } from "../../model/core/output.ts";
import { selfExePath } from "../../model/core/util.ts";
import { borrow } from "../../model/sys/file.ts";
import { isAbsolute } from "../../paths/index.ts";
import { GenericPath } from "../../paths/path.ts";
import type { HeapBackend } from "../../paths/path-backend.ts";
import { pathBufferPoolGet } from "../../paths/path-buffer-pool.ts";
import { shellCompletions } from "./shell-completions.ts";
import { ThrownRuntimeErrorError, errorFromSysErrorError, viaError } from "../error.ts";
import { Dir } from "../../sys/dir.ts";
import { ThrownSysErrorError } from "../../sys/error.ts";
import { File } from "../../sys/file.ts";
import { OPEN_FLAGS_READ_WRITE, getcwd, isatty, mkdir, openDirAbsolute, openFileAbsoluteZ, symlink } from "../../sys/index.ts";
import { which } from "../../which/index.ts";

const INSTALL_COMPLETIONS_COMMAND_BUNX_NAME: string = ((): string => {
  if (IS_MAC) return "bunx-debug";
  return "bunx";
})();

function installCompletionsCommandInstallBunxSymlink(cwd: Bytes): void {
  // don't install it if it's already there
  if (which(PATH.get() ?? cwd, cwd, bytesOf(INSTALL_COMPLETIONS_COMMAND_BUNX_NAME)) !== null) return;
  // first try installing the symlink into the same directory as the bun executable
  const exe = viaError(() => selfExePath());
  const linkPath = pinned(GenericPath.fromU8(exe));
  linkPath.setBasename(bytesOf(INSTALL_COMPLETIONS_COMMAND_BUNX_NAME));
  if (!(failureOf(() => symlink(exe, linkPath.asSlice()), ThrownSysErrorError) instanceof ThrownSysErrorError)) return;
  const all: Lasting<[Bytes | null, string][]> = [
    [BUN_INSTALL.get(), "bin"],
    [HOME.get(), ".bun/bin"],
    [HOME.get(), ".local/bin"],
  ];
  for (const [dir, binDir] of all) {
    if (dir === null) continue;
    linkPath.setHeapBackend(dir);
    linkPath.writeFmt(`/${binDir}/${INSTALL_COMPLETIONS_COMMAND_BUNX_NAME}`);
    // otherwise...give up?
    const result = failureOf(() => symlink(exe, linkPath.asSlice()), ThrownSysErrorError);
    if (!(result instanceof ThrownSysErrorError)) return;
  }
}

/** fish makes `<config>/fish/completions` on demand. Without the parent (no fish) nothing is made. */
function installCompletionsCommandOpenFishUserCompletions(completionsDir: Bytes): Fd | null {
  const result: Fd | null = orNull(() => openDirAbsolute(completionsDir), ThrownSysErrorError);
  if (result !== null) return result;
  const f = (): Fd | null => {
    if (failsWith(() => mkdir(zBoxAsZstr(zBoxFromBytes(completionsDir)), 493), ThrownSysErrorError)) return null;
    return orNull(() => openDirAbsolute(completionsDir), ThrownSysErrorError);
  };
  return f();
}

function installCompletionsCommandPrintPowershellCompletionsUnsupported(): void {
  errGeneric("PowerShell completions are not yet written for Bun.", [""]);
  printErrorln("See https://github.com/oven-sh/bun/issues/8939");
}

/** Exits, unless the write fails on something else than a closed pipe. */
function installCompletionsCommandWriteAndExit(stdout: Fd, completions: Bytes): void {
  let result: true | ThrownSysErrorError;
  try {
    borrow(stdout).writeAll(completions);
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    result = e;
  }
  if (result instanceof ThrownSysErrorError) {
    const err = result.error;
    if (err.getErrno() !== SystemErrno.EPIPE) throw new ThrownRuntimeErrorError(errorFromSysErrorError(err));
  }
  exit(0);
}

export function installCompletionsCommandExec(): void {
  "use tool";
  // Fail silently on auto-update.
  const failExitCode = bitOf(!(IS_BUN_AUTO_UPDATE.get() ?? false));
  const cwdBuf = pinned(pathBufferPoolGet());
  try {
    const stdout = fdStdout();
    const platformGet2 = SHELL.get();
    const shell = platformGet2 !== null ? shellFromEnv(platformGet2) : Shell.Unknown;
    const result = caught((): usize => getcwd(cwdBuf.buf), ThrownSysErrorError);
    if (result instanceof ThrownSysErrorError) {
      // don't fail on this if we don't actually need to
      if (failExitCode === 1 && !isatty(stdout)) {
        const completions = shellCompletions(shell);
        if (completions.length !== 0) {
          installCompletionsCommandWriteAndExit(stdout, completions);
          return;
        }
      }
      printTintedTo(Destination.Stderr, c => `${c.r}${c.red}error${c.r}: Could not get current working directory\n`);
      exit(failExitCode);
    }
    const len = result;
    const cwdLen: usize = len;
    const cwd: Bytes = cwdBuf.buf.subarray(0, cwdLen);
    failureOf(() => installCompletionsCommandInstallBunxSymlink(cwd), ThrownRuntimeErrorError);
    let filename: Bytes;
    switch (shell) {
      case Shell.Unknown:
        errGeneric("Unknown or unsupported shell", [""]);
        printTintedTo(Destination.Stderr, c => `${c.blue}note${c.r}${c.d}:${c.r} Set $SHELL to zsh, fish, or bash\n`);
        printTintedTo(Destination.Stderr, c => `${c.blue}note${c.r}${c.d}:${c.r} To manually output completions, run 'bun getcompletes'\n`);
        exit(failExitCode);
      case Shell.Pwsh:
        installCompletionsCommandPrintPowershellCompletionsUnsupported();
        exit(failExitCode);
      case Shell.Fish:
        filename = letters("bun.fish");
        break;
      case Shell.Zsh:
        filename = letters("_bun");
        break;
      default:
        filename = letters("bun.completion.bash");
        break;
    }
    if (!(IS_BUN_AUTO_UPDATE.get() ?? false) && !isatty(stdout)) {
      installCompletionsCommandWriteAndExit(stdout, shellCompletions(shell));
      return;
    }
    let resolved: Pinned<GenericPath<Pinned<HeapBackend>>>;
    let completionsDir: Bytes;
    let fd: Fd;
    block: {
      const argv = bunCoreUtilArgv();
      const iterator = argvIter(argv);
      let count = 0;
      for (let arg = iterator.next(); arg !== null; arg = iterator.next()) {
        const i = count++;
        if (isText(arg, "completions")) {
          if (argvLen(argv) > i + 1) {
            const input = argvGet(argv, i + 1)!;
            if (!isAbsolute(input)) {
              resolved = GenericPath.resolve([cwd, input]);
              completionsDir = resolved.asSlice();
            } else {
              completionsDir = input;
            }
            if (!isAbsolute(completionsDir)) {
              const p = completionsDir;
              printTintedTo(Destination.Stderr, c => `${c.r}${c.red}error:${c.r} ${asUtf8(p)} is a relative path\n`);
              printTintedTo(Destination.Stderr, c => `${c.blue}note${c.r}${c.d}:${c.r} Pass an absolute path\n`);
              exit(failExitCode);
            }
            let d: Fd | ThrownSysErrorError;
            try {
              d = openDirAbsolute(completionsDir);
            } catch (e) {
              if (!(e instanceof ThrownSysErrorError)) throw e;
              d = e;
            }
            if (!(d instanceof ThrownSysErrorError)) {
              fd = d;
              break block;
            }
            const err = d.error;
            const all = err.getName();
            const p = completionsDir;
            printTintedTo(Destination.Stderr, c => `${c.r}${c.red}error:${c.r} could not open ${asUtf8(p)}: ${asUtf8(all)}\n`);
            exit(failExitCode);
          }
          break;
        }
      }
      switch (shell as Shell) {
        case Shell.Fish: {
          const all: Lasting<[Bytes | null, Bytes, boolean][]> = [
            [XDG_CONFIG_HOME.get(), letters("./fish/completions"), true],
            [XDG_DATA_HOME.get(), letters("./fish/completions"), false],
            [HOME.get(), letters("./.config/fish/completions"), true],
          ];
          for (const [base, dir, isConfig] of all) {
            if (base === null) continue;
            resolved = GenericPath.resolve([cwd, base, dir]);
            completionsDir = resolved.asSlice();
            let opened: Fd | null;
            if (isConfig) {
              opened = installCompletionsCommandOpenFishUserCompletions(completionsDir);
            } else {
              try {
                opened = openDirAbsolute(completionsDir);
              } catch (e) {
                if (!(e instanceof ThrownSysErrorError)) throw e;
                opened = null;
              }
            }
            if (opened !== null) {
              fd = opened;
              break block;
            }
          }
          // homebrew fish
          completionsDir = letters("/etc/fish/completions");
          let d: Fd | ThrownSysErrorError;
          try {
            d = openDirAbsolute(completionsDir);
          } catch (e) {
            if (!(e instanceof ThrownSysErrorError)) throw e;
            d = e;
          }
          if (!(d instanceof ThrownSysErrorError)) {
            fd = d;
            break block;
          }
          break;
        }
        case Shell.Zsh: {
          const fpath = FPATH.get();
          if (fpath !== null) {
            const iterator = split(fpath, letters(" "));
            for (;;) {
              const dir = iterator.iteratorNext();
              if (dir === null) break;
              completionsDir = dir;
              const d = caught(() => openDirAbsolute(dir), ThrownSysErrorError);
              if (!(d instanceof ThrownSysErrorError)) {
                fd = d;
                break block;
              }
            }
          }
          const dataDir = XDG_DATA_HOME.get();
          if (dataDir !== null) {
            resolved = GenericPath.resolve([cwd, dataDir, letters("zsh-completions")]);
            completionsDir = resolved.asSlice();
            let d: Fd | ThrownSysErrorError;
            try {
              d = openDirAbsolute(completionsDir);
            } catch (e) {
              if (!(e instanceof ThrownSysErrorError)) throw e;
              d = e;
            }
            if (!(d instanceof ThrownSysErrorError)) {
              fd = d;
              break block;
            }
          }
          const homeDir = BUN_INSTALL.get();
          if (homeDir !== null) {
            completionsDir = homeDir;
            const d = caught((): Fd => openDirAbsolute(homeDir), ThrownSysErrorError);
            if (!(d instanceof ThrownSysErrorError)) {
              fd = d;
              break block;
            }
          }
          const homeDir2 = HOME.get();
          if (homeDir2 !== null) {
            const all: Lasting<Bytes[]> = [letters("./.oh-my-zsh/completions"), letters("./.bun")];
            for (const dir of all) {
              resolved = GenericPath.resolve([cwd, homeDir2, dir]);
              completionsDir = resolved.asSlice();
              let d: Fd | ThrownSysErrorError;
              try {
                d = openDirAbsolute(completionsDir);
              } catch (e) {
                if (!(e instanceof ThrownSysErrorError)) throw e;
                d = e;
              }
              if (!(d instanceof ThrownSysErrorError)) {
                fd = d;
                break block;
              }
            }
          }
          const all: Lasting<Bytes[]> = [DIRS_TO_TRY[0], DIRS_TO_TRY[1], DIRS_TO_TRY[2], DIRS_TO_TRY[3]];
          for (const dir of all) {
            completionsDir = dir;
            const d = caught((): Fd => openDirAbsolute(dir), ThrownSysErrorError);
            if (!(d instanceof ThrownSysErrorError)) {
              fd = d;
              break block;
            }
          }
          break;
        }
        case Shell.Bash: {
          const all: Lasting<[Bytes | null, Bytes][]> = [
            [XDG_DATA_HOME.get(), letters("./bash-completion/completions")],
            [XDG_CONFIG_HOME.get(), letters("./bash-completion/completions")],
            [HOME.get(), letters("./.oh-my-bash/custom/completions")],
            [HOME.get(), letters("./.bash_completion.d")],
          ];
          for (const [base, dir] of all) {
            if (base === null) continue;
            resolved = GenericPath.resolve([cwd, base, dir]);
            completionsDir = resolved.asSlice();
            let d: Fd | ThrownSysErrorError;
            try {
              d = openDirAbsolute(completionsDir);
            } catch (e) {
              if (!(e instanceof ThrownSysErrorError)) throw e;
              d = e;
            }
            if (!(d instanceof ThrownSysErrorError)) {
              fd = d;
              break block;
            }
          }
          const bytess: Lasting<Bytes[]> = [DIRS_TO_TRY_1[0], DIRS_TO_TRY_1[1]];
          for (const dir of bytess) {
            completionsDir = dir;
            const d = caught((): Fd => openDirAbsolute(dir), ThrownSysErrorError);
            if (!(d instanceof ThrownSysErrorError)) {
              fd = d;
              break block;
            }
          }
          break;
        }
        default:
          unreachable();
      }
      printTintedTo(Destination.Stderr, c => `${c.r}${c.red}error:${c.r} Could not find a directory to install completions in.\n`);
      if ((shell as Shell) === Shell.Zsh) {
        printTo(
          Destination.Stderr,
          `\nzsh tip: one of the directories in $fpath might work. If you use oh-my-zsh, run mkdir $HOME/.oh-my-zsh/completions and then bun completions again.\n`,
        );
      }
      printTo(
        Destination.Stderr,
        `Pipe the completions to a file:\n   bun completions > /to/a/file\n\nOr pass a directory:\n   bun completions /my/completions/dir\n`,
      );
      exit(failExitCode);
    }
    const outputDir = Dir.fromFd(fd);
    let outputDirLives = true;
    try {
      let file: Pinned<File> | ThrownSysErrorError;
      try {
        file = File.create(outputDir, filename, true);
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        file = e;
      }
      if (file instanceof ThrownSysErrorError) {
        const err = file.error;
        const all = err.getName();
        const p = filename;
        printTintedTo(Destination.Stderr, c => `${c.r}${c.red}error:${c.r} Could not open ${asUtf8(p)} for writing: ${asUtf8(all)}\n`);
        exit(failExitCode);
      }
      const outputFile = file;
      using outputFile2: Pinned<File> = outputFile;
      const result = failureOf(() => outputFile.writeAll(shellCompletions(shell)), ThrownSysErrorError);
      if (result instanceof ThrownSysErrorError) {
        const err = result.error;
        const all = err.getName();
        const p = filename;
        printTintedTo(Destination.Stderr, c => `${c.r}${c.red}error:${c.r} Could not write to ${asUtf8(p)}: ${asUtf8(all)}\n`);
        exit(failExitCode);
      }
      outputDirLives = false;
      outputDir.drop();
      // Check if they need to load the zsh completions file into their .zshrc
      if ((shell as Shell) === Shell.Zsh) {
        const self = pinned(GenericPath.join([completionsDir, filename]));
        const completionsPath = self.asSlice();
        let needsToTellThemToAddCompletionsFile: boolean;
        block2: {
          let dotZshrc2: Pinned<File>;
          block3: {
            // https://zsh.sourceforge.io/Intro/intro_3.html
            const all: Lasting<[Bytes | null, Bytes][]> = [
              [ZDOTDIR.get(), letters("/.zshrc")],
              [HOME.get(), letters("/.zshrc")],
              [HOME.get(), letters("/.zshenv")],
            ];
            for (const [dir, name] of all) {
              if (dir === null) continue;
              const zshrcFilepath = pinned(GenericPath.fromU8(dir));
              zshrcFilepath.extendFromSlice(name);
              const result = caught(
                (): Pinned<File> => openFileAbsoluteZ(zshrcFilepath.asSlice(), OPEN_FLAGS_READ_WRITE),
                ThrownSysErrorError,
              );
              if (!(result instanceof ThrownSysErrorError)) {
                dotZshrc2 = result;
                break block3;
              }
            }
            needsToTellThemToAddCompletionsFile = true;
            break block2;
          }
          using dotZshrc: Pinned<File> = dotZshrc2;
          // Sometimes stat() says the file is 0 bytes, so read at least 64 KB.
          let endPos: usize | ThrownSysErrorError;
          try {
            endPos = dotZshrc2.getEndPos();
          } catch (e) {
            if (!(e instanceof ThrownSysErrorError)) throw e;
            endPos = e;
          }
          if (!!(endPos instanceof ThrownSysErrorError)) {
            needsToTellThemToAddCompletionsFile = true;
            break block2;
          }
          const inputSize = Math.max(endPos, 0x10000);
          const buf = pinned(Buf.filled(inputSize + completionsPath.length * 4 + 96, 0));
          let read: usize | ThrownSysErrorError;
          try {
            read = dotZshrc2.preadAll(buf.bytes(), 0n);
          } catch (e) {
            if (!(e instanceof ThrownSysErrorError)) throw e;
            read = e;
          }
          if (!!(read instanceof ThrownSysErrorError)) {
            needsToTellThemToAddCompletionsFile = true;
            break block2;
          }
          const contents = buf.room.subarray(0, read);
          // Do they possibly have it in the file already?
          if (
            contains(contents, completionsPath) ||
            contains(contents, letters("# bun completions")) ||
            contains(contents, letters("/.bun/_bun"))
          ) {
            needsToTellThemToAddCompletionsFile = false;
            break block2;
          }
          // Okay, we need to add it
          // We need to add it to the end of the file
          const remaining = buf.room.subarray(read, buf.length);
          const extra = bufPrintInfallible(
            remaining,
            `\n# bun completions\n[ -s "${asUtf8(completionsPath)}" ] && source "${asUtf8(completionsPath)}"\n`,
          );
          let result3: true | ThrownSysErrorError;
          try {
            dotZshrc2.pwriteAll(extra, i64(read));
            result3 = true;
          } catch (e) {
            if (!(e instanceof ThrownSysErrorError)) throw e;
            result3 = e;
          }
          if (result3 instanceof ThrownSysErrorError) {
            needsToTellThemToAddCompletionsFile = true;
            break block2;
          }
          printTintedTo(Destination.Stderr, c => `${c.r}${c.d}Enabled loading bun's completions in .zshrc${c.r}\n`);
          needsToTellThemToAddCompletionsFile = false;
          break block2;
        }
        if (needsToTellThemToAddCompletionsFile) {
          const p2 = completionsPath;
          printTintedTo(
            Destination.Stderr,
            c =>
              `${c.r}To enable completions, add this to your .zshrc:\n      ${c.b}[ -s "${asUtf8(completionsPath)}" ] && source "${asUtf8(p2)}"\n`,
          );
        }
      }
      const p = completionsDir;
      const p2 = filename;
      printTintedTo(Destination.Stderr, c => `${c.r}${c.d}Installed completions to ${asUtf8(p)}/${asUtf8(p2)}${c.r}\n`);
      flush();
      return;
    } finally {
      if (outputDirLives) outputDir.drop();
    }
  } finally {
    cwdBuf.drop();
  }
  unreachable();
}

const DIRS_TO_TRY: [Bytes, Bytes, Bytes, Bytes] = [
  letters("/usr/local/share/zsh/site-functions"),
  letters("/usr/local/share/zsh/completions"),
  letters("/opt/homebrew/share/zsh/completions"),
  letters("/opt/homebrew/share/zsh/site-functions"),
];

const DIRS_TO_TRY_1: [Bytes, Bytes] = [
  letters("/opt/homebrew/share/bash-completion/completions/"),
  letters("/opt/local/share/bash-completion/completions/"),
];
