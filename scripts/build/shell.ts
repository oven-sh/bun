/**
 * Shell argument quoting for rule commands.
 *
 * A command goes to `/bin/sh -c "<command>"` on unix. On windows it is the
 * program's command line as it stands, or cmd's where a rule says `cmd /c`.
 * Arguments with spaces/metacharacters need quoting to survive that layer.
 *
 * ## Why this is its own file
 *
 * Every module that emits rules needs to quote args. Before this was
 * extracted, we had several slightly-different implementations (source.ts had
 * posix-only, codegen.ts had windows-aware, webkit.ts had posix-only
 * copies). One implementation, consistently applied, prevents the "works on
 * my machine but not CI" class of bug where a path with a space breaks only
 * one rule.
 *
 * ## Quoting rules
 *
 * POSIX (`/bin/sh`):
 *   Single-quote the whole thing. Embedded `'` becomes `'\''` (close quote,
 *   escaped quote, reopen quote). Handles every metachar including `$`, `|`,
 *   backticks, etc.
 *
 * Windows (`cmd /c`):
 *   Double-quote. Embedded `"` becomes `""`. This is cmd's escape convention,
 *   NOT the C argv convention (`\"`). The distinction matters: if the inner
 *   executable parses argv itself (most .exe do), cmd unwraps one layer of
 *   `""` but passes the rest through, so the inner program sees a literal `"`.
 *   Good enough for paths and values; breaks if you need to nest three layers
 *   of quoting (you shouldn't).
 *
 *   Known cmd footguns we DON'T handle: `%VAR%` expansion, `^` escape,
 *   `&`/`|`/`>` redirection. If an argument contains these, double-quoting
 *   protects SOME but not all. In practice our args are paths + flag values;
 *   we'd hit this only with very weird file names. If it happens: switch the
 *   affected rule to invoke via powershell instead of cmd.
 *
 * ## Safe chars (no quoting needed)
 *
 * Letters, digits, and a small set of punctuation that's unambiguous on both
 * platforms. Keeping safe-chars unquoted makes commands readable — you can
 * see `-DFOO=bar` instead of `'-DFOO=bar'`.
 */

/**
 * Quote a single argument for a shell command.
 *
 * @param windows If true, use cmd.exe quoting (`""`). If false, posix (`'`).
 *   It is the host that decides: `cfg.host.os === "windows"`.
 */
export function quote(arg: string, windows: boolean): string {
  // Fast path: safe characters only, no quoting needed. Keeps
  // commands legible for the common case (paths without spaces, flag values).
  // `\` is safe in cmd (not a metachar) — and posix paths never contain
  // it, so including it doesn't affect the posix branch.
  if (/^[A-Za-z0-9_@%+=:,./\\\-]+$/.test(arg)) {
    return arg;
  }
  if (windows) {
    return `"${arg.replace(/"/g, '""')}"`;
  }
  return `'${arg.replace(/'/g, `'\\''`)}'`;
}

/** The inverse of quote(). */
export function unquote(arg: string): string {
  if (arg.startsWith('"')) return arg.slice(1, -1).replaceAll('""', '"');
  if (arg.startsWith("'")) return arg.slice(1, -1).replaceAll(`'\\''`, "'");
  return arg;
}

/**
 * Quote an array of arguments and join with spaces.
 *
 * Convenience for the common "I have argv[] and want a shell command string"
 * case — which is basically every rule args var.
 */
export function quoteArgs(args: string[], windows: boolean): string {
  return args.map(a => quote(a, windows)).join(" ");
}

/**
 * Convert backslashes to forward slashes.
 *
 * Use when a path will be embedded in a sink that interprets `\` as an
 * escape character:
 *
 * - **C/C++ string literal defines**: `-DFOO=\"C:\Users\..\"` puts the path
 *   in a `#define` that becomes a string literal at use site. `\U` →
 *   unicode escape error, `\b`/`\n` → wrong bytes.
 *
 * Windows file APIs accept forward slashes, so this is safe for any path
 * that ends up at CreateFile/fopen. It's NOT safe for paths passed to
 * cmd.exe built-ins (cd, del) — those require backslashes — but we avoid
 * those anyway.
 *
 * No-op on posix paths (no backslashes to replace).
 */
export function slash(path: string): string {
  return path.replace(/\\/g, "/");
}
