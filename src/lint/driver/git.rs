//! `--staged` and `--changed` for `bun lint` and `bun fmt`. Both get their list of files from git. `--staged` also
//! reads a file's text from git if the index and the disk differ, and a run that writes puts the new text of such a
//! file back into the index, not on disk.
//!
//! Git runs in the working directory and inherits this process's environment. In a hook, that environment tells git
//! where the index is. These calls start no program that `git diff --name-only` wouldn't start itself: no pager, no
//! external diff, no textconv, no submodule scan, no fetch.

use crate::args::{UsageError, error};
use crate::embedded::Framework;
use crate::run::{Environment, Fatal};
use crate::{fs, paths};
use bun_core::strings;
use bun_sema::resolve::ScriptKind;
use bun_sema::util::{FxHashMap, FxHashSet};
use bun_sema_driver::host::{AlreadyRead, as_read, from_native};
use bun_threading::Guarded;
use std::borrow::Cow;

/// Selects the files to ask git for.
#[derive(Clone, PartialEq, Eq, Debug)]
pub enum Only {
    /// `--staged`
    Staged,
    /// `--changed`, or `--changed=<ref>`.
    Changed(Option<Vec<u8>>),
}

/// One git invocation.
pub struct Command<'c> {
    /// Arguments after `git`.
    pub args: &'c [&'c [u8]],
    /// Written to git's stdin.
    pub input: &'c [u8],
    pub cwd: &'c [u8],
}

impl Command<'_> {
    /// Set on top of this process's environment. Stops a partial clone from fetching the objects it's missing.
    pub const VARIABLES: [(&'static [u8], &'static [u8]); 1] = [(b"GIT_NO_LAZY_FETCH", b"1")];
}

/// Result of a git invocation that ran.
pub struct Finished {
    /// The exit code was 0.
    pub is_ok: bool,
    pub stdout: Vec<u8>,
    pub stderr: Vec<u8>,
}

/// Why git couldn't run.
pub enum NotRun {
    /// `git` isn't in `PATH`.
    NotFound,
    Failed(Vec<u8>),
}

/// `git diff` that prints NUL-terminated paths relative to the repository root, whatever the user's git config says.
const DIFF: [&[u8]; 9] = [
    b"--no-optional-locks",
    b"-c",
    b"diff.relative=false",
    b"diff",
    b"-z",
    b"--no-renames",
    b"--ignore-submodules=all",
    b"--no-ext-diff",
    b"--no-textconv",
];

/// Added, modified or type-changed files. Skips deleted and conflicted ones.
const EXISTING_FILES_FILTER: &[u8] = b"--diff-filter=AMT";

/// Refs to try for the default branch, each with the short name used in error messages.
const DEFAULT_BRANCHES: [(&[u8], &str); 3] = [
    (b"refs/remotes/origin/HEAD", "origin/HEAD"),
    (b"refs/heads/main", "main"),
    (b"refs/heads/master", "master"),
];

impl Only {
    /// Applies one flag. `name` is `staged` or `changed`.
    pub(crate) fn set(
        into: &mut Option<Only>,
        name: &[u8],
        value: Option<&[u8]>,
        is_on: bool,
    ) -> Result<(), UsageError> {
        let only = match name {
            b"staged" => Only::Staged,
            _ => Only::Changed(value.filter(|it| !it.is_empty()).map(<[u8]>::to_vec)),
        };
        match into {
            // `--no-staged`
            _ if !is_on => *into = into.take().filter(|it| *it != only),
            Some(other) if other.flag() != only.flag() => {
                return error(&[b"--staged and --changed cannot be used together"]);
            }
            _ => *into = Some(only),
        }
        Ok(())
    }

    pub(crate) fn flag(&self) -> &'static str {
        match self {
            Only::Staged => "--staged",
            Only::Changed(_) => "--changed",
        }
    }

    /// Error for combining this with `flag`, which makes the run read stdin. There's no file list to filter then.
    pub(crate) fn stdin_conflict_error(&self, flag: &str) -> Vec<u8> {
        format!("{} and {flag} cannot be used together", self.flag()).into_bytes()
    }
}

/// An error that starts with `first`, with git's stderr indented below it.
fn with_git_stderr(first: &str, finished: &Finished) -> Fatal {
    let mut text = first.as_bytes().to_vec();
    for line in strings::split(&finished.stderr, b"\n").map(<[u8]>::trim_ascii_end) {
        if !line.is_empty() {
            text.extend_from_slice(b"\n  ");
            text.extend_from_slice(line);
        }
    }
    Fatal(text)
}

/// Returns the blob `stored`, converted to the line endings a checkout would write. Git can store LF for a file that it
/// checks out with CRLF (`eol=crlf`, `core.autocrlf`). Every other file in the run is read as checked out, so this one
/// has to match. Asking git whether it converts the file costs another call, so this looks at the file at `path` on
/// disk instead: it's converted if every line there ends in CRLF. Also returns whether it was converted.
fn with_checkout_line_endings(path: &[u8], stored: &[u8]) -> (Vec<u8>, bool) {
    let is_converted = !strings::contains_char(stored, b'\r')
        && matches!(fs::link_kind_and_size(path), Some((fs::LinkKind::File, _)))
        && fs::read(path).is_ok_and(|on_disk| {
            let converted = strings::count(&on_disk, b"\r\n");
            converted > 0 && converted == strings::count_char(&on_disk, b'\n')
        });
    let text = match is_converted {
        true => strings::split(stored, b"\n")
            .collect::<Vec<_>>()
            .join(&b"\r\n"[..]),
        false => stored.to_vec(),
    };
    (text, is_converted)
}

/// Returns `text` with LF for every CRLF.
fn with_stored_line_endings(text: &[u8]) -> Vec<u8> {
    strings::split(text, b"\r\n")
        .collect::<Vec<_>>()
        .join(&b"\n"[..])
}

/// Returns the object ID git printed. `None` if git failed or printed anything else.
fn object_id(finished: &Finished) -> Option<&[u8]> {
    let id = finished.stdout.trim_ascii();
    (finished.is_ok && !id.is_empty() && id.iter().all(u8::is_ascii_hexdigit)).then_some(id)
}

/// Git's `convert_is_binary`: true for what `text=auto` and `core.autocrlf` don't take for text.
fn looks_binary_to_git(text: &[u8]) -> bool {
    let (mut printable, mut other) = (0usize, 0usize);
    let mut bytes = text.iter().copied().peekable();
    while let Some(byte) = bytes.next() {
        match byte {
            b'\r' if bytes.next_if_eq(&b'\n').is_none() => return true,
            0 => return true,
            b'\r' | b'\n' => {}
            // Backspace, tab, form feed and escape.
            8 | 9 | 12 | 27 => printable += 1,
            // A final Ctrl-Z doesn't count.
            26 if bytes.peek().is_none() => {}
            0..32 | 127 => other += 1,
            _ => printable += 1,
        }
    }
    (printable >> 7) < other
}

/// What the index has for a file that differs on disk or was deleted there.
struct Staged {
    /// The blob, with the line endings of a checkout.
    text: Vec<u8>,
    /// `text` has CRLF where the blob has LF.
    is_converted: bool,
    /// The mode in the index is 100755, whatever it is on disk.
    is_executable: bool,
    /// Git finds a regular file at the path. It finds none below a directory that was replaced by a symlink.
    is_on_disk: bool,
}

impl Staged {
    /// Returns `new_text` as the blob that `git add` stores for a fully staged file with that text. `None` if that's
    /// the staged blob. `stores_lf` tells whether git stores LF for the CRLF of this file, given whether the staged
    /// blob has CRLF. It's only called if `new_text` has CRLF that reading the blob didn't bring in.
    fn blob_for(
        &self,
        new_text: &[u8],
        stores_lf: impl FnOnce(bool) -> Result<bool, Vec<u8>>,
    ) -> Result<Option<Vec<u8>>, Vec<u8>> {
        let stored = match self.is_converted {
            true => Cow::Owned(with_stored_line_endings(&self.text)),
            false => Cow::Borrowed(&self.text[..]),
        };
        let has_crlf = |text: &[u8]| strings::contains(text, b"\r\n");
        let is_stored_with_lf =
            self.is_converted || (has_crlf(new_text) && stores_lf(has_crlf(&stored))?);
        let new = match is_stored_with_lf {
            true => with_stored_line_endings(new_text),
            false => new_text.to_vec(),
        };
        Ok((new != *stored).then_some(new))
    }
}

/// How `.gitattributes` has git store the line endings of a file.
#[derive(Clone, Copy)]
enum LineEndings {
    /// `text`, or `eol` without `text=auto`: CRLF is stored as LF.
    Lf,
    /// `text=auto`: the same, for what git takes for text.
    LfIfText,
    /// `-text`
    AsIs,
    /// `core.autocrlf` decides.
    Unspecified,
}

/// What `.gitattributes` says about a file.
#[derive(Clone, Copy)]
struct Attributes {
    line_endings: LineEndings,
    /// A `filter` turns the file into what git stores, so the blob isn't the text that a checkout has.
    has_filter: bool,
}

impl Attributes {
    /// The attributes that [`Attributes::new`] takes the values of.
    const NAMES: [&'static [u8]; 4] = [b"text", b"crlf", b"eol", b"filter"];

    /// Git's `convert_attrs`. Each value is as `git check-attr` prints it.
    fn new([text, crlf, eol, filter]: [&[u8]; 4]) -> Attributes {
        let of = |value: &[u8]| match value {
            b"set" | b"input" => Some(LineEndings::Lf),
            b"auto" => Some(LineEndings::LfIfText),
            b"unset" => Some(LineEndings::AsIs),
            _ => None,
        };
        let line_endings = match of(text).or_else(|| of(crlf)) {
            Some(line_endings) => line_endings,
            None if matches!(eol, b"lf" | b"crlf") => LineEndings::Lf,
            None => LineEndings::Unspecified,
        };
        Attributes {
            line_endings,
            has_filter: !matches!(filter, b"unspecified" | b"unset" | b"set"),
        }
    }
}

/// What git said about how it stores the partly staged files. It's asked when the first of them is written.
#[derive(Default)]
struct Storage {
    /// Keyed like [`Files::index_contents`].
    attributes: Option<FxHashMap<Vec<u8>, Attributes>>,
    /// `core.autocrlf` is `true` or `input`. Only asked for a file whose `LineEndings` are `Unspecified`.
    converts_by_default: Option<bool>,
}

/// A new blob for the index entry of the file at `path`, which is relative to the root of the work tree.
struct Blob {
    path: Vec<u8>,
    content: Vec<u8>,
    is_executable: bool,
}

/// Where [`save`] put a text.
#[derive(Clone, Copy)]
pub(crate) enum Saved {
    OnDisk,
    /// Only in the index, because the file on disk has other text: unstaged changes, or none if it was deleted. The
    /// caller changes that text on its own, see [`Files::unstaged_text`].
    InIndex,
}

/// Why a run changed the staged text of a partly staged file and left the file on disk as it was. Each holds what
/// completes "because it ..".
pub(crate) enum OnlyStaged {
    /// The text on disk can't be changed as it is. That's expected of a file that is being edited, so it's a warning.
    Text(Vec<u8>),
    /// Reading or writing failed, or Bun did. An error.
    Failed(Vec<u8>),
}

impl OnlyStaged {
    pub(crate) fn is_error(&self) -> bool {
        matches!(self, OnlyStaged::Failed(_))
    }

    /// For a file that couldn't be read or written, with the reason.
    pub(crate) fn failed(what: &str, why: &[u8]) -> OnlyStaged {
        OnlyStaged::Failed([what.as_bytes(), b": ", why].concat())
    }

    /// For a text that can't be parsed, with the parser's message. `at` is the line and the column.
    pub(crate) fn syntax_error(at: Option<(u32, u32)>, message: &[u8]) -> OnlyStaged {
        let at = at.map_or_else(String::new, |(line, column)| format!(" at {line}:{column}"));
        OnlyStaged::Text([b"has a syntax error", at.as_bytes(), b": ", message].concat())
    }
}

/// The files git listed for `--staged` or `--changed`.
pub(crate) struct Files<'e> {
    only: &'e Only,
    environment: &'e Environment<'e>,
    /// The root of the work tree. It comes from `getcwd`, so it contains no symlinks.
    top: Vec<u8>,
    /// Absolute paths, in `top`.
    listed_paths: FxHashSet<Vec<u8>>,
    /// For `--staged`: index contents of files that differ on disk or were deleted there, keyed by absolute path.
    /// Covers the files in `listed_paths` and, in a run that follows imports, every file they could import.
    index_contents: FxHashMap<Vec<u8>, Staged>,
    /// Files in `listed_paths` that a disk search can't find, because they were deleted after staging or are no longer
    /// regular files.
    not_on_disk: Vec<Vec<u8>>,
    /// What [`Files::finish`] writes to the index.
    new_blobs: Guarded<Vec<Blob>>,
    storage: Guarded<Storage>,
}

impl<'e> Files<'e> {
    #[optimize(size)]
    pub(crate) fn read(
        only: &'e Only,
        environment: &'e Environment<'e>,
        follows_imports: bool,
    ) -> Result<Files<'e>, Fatal> {
        let mut files = Files {
            only,
            environment,
            top: Vec::new(),
            listed_paths: FxHashSet::default(),
            index_contents: FxHashMap::default(),
            not_on_disk: Vec::new(),
            new_blobs: Guarded::new(Vec::new()),
            storage: Guarded::new(Storage::default()),
        };
        let flag = only.flag();
        // `--show-toplevel` is only here to fail where there's no work tree, like inside `.git`. `--show-cdup` is the
        // relative path from here to the root, so it doesn't matter how `cwd` is spelled.
        let found = files.git(&[b"rev-parse", b"--show-toplevel", b"--show-cdup"], b"")?;
        if !found.is_ok {
            let first = format!("{flag} needs a git repository");
            return Err(with_git_stderr(&first, &found));
        }
        let printed = found.stdout.strip_suffix(b"\n").unwrap_or(&found.stdout);
        let up =
            strings::last_index_of_char(printed, b'\n').map_or(printed, |at| &printed[at + 1..]);
        let top = paths::resolve(&environment.cwd, &paths::from_native(up));
        files.top.clone_from(&top);
        match only {
            Only::Staged => {
                files.listed_paths = files.diff(&top, &[b"--cached", EXISTING_FILES_FILTER])?;
                if !files.listed_paths.is_empty() {
                    files.read_index(&top, follows_imports)?;
                }
            }
            Only::Changed(since) => {
                let since = match since {
                    Some(since) => files.commit(since)?,
                    None => files.merge_base_with_default_branch()?,
                };
                files.listed_paths = files.diff(&top, &[EXISTING_FILES_FILTER, &since, b"--"])?;
                let up: &[u8] = if up.is_empty() { b"." } else { up };
                files.listed_paths.extend(files.names(
                    &top,
                    &[
                        b"--literal-pathspecs",
                        b"ls-files",
                        b"--others",
                        b"--exclude-standard",
                        b"--full-name",
                        b"-z",
                        b"--",
                        up,
                    ],
                )?);
            }
        }
        Ok(files)
    }

    fn git(&self, args: &[&[u8]], input: &[u8]) -> Result<Finished, Fatal> {
        let command = Command {
            args,
            input,
            cwd: &self.environment.cwd,
        };
        (self.environment.run_git)(&command).map_err(|why| match why {
            NotRun::NotFound => {
                let flag = self.only.flag();
                Fatal(
                    format!("Cannot find git in PATH\n  {flag} asks git for the files")
                        .into_bytes(),
                )
            }
            NotRun::Failed(why) => Fatal([&b"Cannot run git\n  "[..], &why].concat()),
        })
    }

    /// Runs git and parses its output, which is NUL-terminated paths relative to `top`.
    fn names(&self, top: &[u8], args: &[&[u8]]) -> Result<FxHashSet<Vec<u8>>, Fatal> {
        let finished = self.git(args, b"")?;
        if !finished.is_ok {
            return Err(self.unreadable(&finished));
        }
        let names = strings::split(&finished.stdout, b"\0").filter(|it| !it.is_empty());
        Ok(names.map(|it| paths::join(top, it)).collect())
    }

    fn diff(&self, top: &[u8], args: &[&[u8]]) -> Result<FxHashSet<Vec<u8>>, Fatal> {
        self.names(top, &[&DIFF[..], &[b"--name-only"], args].concat())
    }

    fn unreadable(&self, finished: &Finished) -> Fatal {
        let first = format!("{} cannot read the git repository", self.only.flag());
        with_git_stderr(&first, finished)
    }

    /// Fills in `index_contents`. An index entry that's a symlink doesn't count as a file, whatever it is on disk.
    fn read_index(&mut self, top: &[u8], follows_imports: bool) -> Result<(), Fatal> {
        let finished = self.git(&[&DIFF[..], &[b"--raw", b"--no-abbrev"]].concat(), b"")?;
        if !finished.is_ok {
            return Err(self.unreadable(&finished));
        }
        // Each entry is `:<mode in the index> <mode on disk> <ID in the index> <zeros> <status>`, NUL, the path, NUL.
        let mut parts = strings::split(&finished.stdout, b"\0");
        let (mut not_regular_files, mut blobs_to_read) = (FxHashSet::default(), Vec::new());
        while let Some(entry) = parts.next().filter(|it| !it.is_empty()) {
            let mut fields = strings::split(entry, b" ");
            let (Some(mode), Some(mode_on_disk), Some(id), Some(name)) =
                (fields.next(), fields.next(), fields.next(), parts.next())
            else {
                return Err(self.unreadable(&finished));
            };
            let path = paths::join(top, name);
            // A conflicted file has one entry with a zero mode and a second entry for "our" side. Skip both.
            if !mode.starts_with(b":100") || not_regular_files.contains(&path) {
                self.listed_paths.remove(&path);
                not_regular_files.insert(path);
                continue;
            }
            let can_be_imported = follows_imports
                && (ScriptKind::from_file_name(name).is_some()
                    || name.ends_with(b".json")
                    || Framework::of(name).is_some());
            let is_listed = self.listed_paths.contains(&path);
            if is_listed && !mode_on_disk.starts_with(b"100") {
                self.not_on_disk.push(path.clone());
            }
            if can_be_imported || is_listed {
                let is_on_disk = mode_on_disk.starts_with(b"100");
                blobs_to_read.push((path, id, mode == b":100755", is_on_disk));
            }
        }
        if blobs_to_read.is_empty() {
            return Ok(());
        }
        let ids: Vec<&[u8]> = blobs_to_read.iter().map(|it| it.1).collect();
        let input = [&ids.join(&b'\n')[..], b"\n"].concat();
        let read = self.git(&[b"cat-file", b"--batch"], &input)?;
        let mut rest = &read.stdout[..];
        for (path, id, is_executable, is_on_disk) in blobs_to_read {
            // The output is `<ID> blob <size>`, a line break, the content, a line break. In a partial clone it can be
            // `<ID> missing`.
            let content = strings::split_once_char(rest, b'\n').and_then(|(first, after)| {
                let size = strings::rsplit_once_char(first, b' ')?.1;
                after.split_at_checked(bun_core::fmt::parse_decimal::<usize>(size)?)
            });
            let Some((content, after)) = content.filter(|_| read.is_ok) else {
                let display_path = paths::relative(&self.environment.cwd, &path);
                let (display_path, id) = (bstr::BStr::new(&display_path), bstr::BStr::new(id));
                let first =
                    format!("--staged cannot read what is staged of {display_path} (blob {id})");
                return Err(with_git_stderr(&first, &read));
            };
            let (text, is_converted) = with_checkout_line_endings(&path, content);
            let staged = Staged {
                text,
                is_converted,
                is_executable,
                is_on_disk,
            };
            self.index_contents.insert(path, staged);
            rest = after.get(1..).unwrap_or_default();
        }
        Ok(())
    }

    /// Resolves `revision` to a commit ID. Later git calls only get the ID, because they could parse `revision` as a
    /// flag or a range.
    fn commit(&self, revision: &[u8]) -> Result<Vec<u8>, Fatal> {
        let unknown = || {
            let rest = b"\" is not a branch, tag or commit in this repository";
            Fatal([b"\"", revision, rest].concat())
        };
        if revision.starts_with(b"-") {
            return Err(unknown());
        }
        let name = [revision, b"^{commit}"].concat();
        let found = self.git(&[b"rev-parse", b"--verify", b"--quiet", &name], b"")?;
        object_id(&found).map(<[u8]>::to_vec).ok_or_else(unknown)
    }

    /// Returns the merge base of `HEAD` and the default branch.
    fn merge_base_with_default_branch(&self) -> Result<Vec<u8>, Fatal> {
        for (branch, _) in DEFAULT_BRANCHES {
            if let Some(id) = object_id(&self.git(&[b"merge-base", b"HEAD", branch], b"")?) {
                return Ok(id.to_vec());
            }
        }
        if self.commit(b"HEAD").is_err() {
            return Err(Fatal(
                b"--changed has nothing to compare with, because this repository has no commits\n  Use --staged for the files that you have added".to_vec(),
            ));
        }
        let [first, second, third] = DEFAULT_BRANCHES.map(|it| it.1);
        Err(Fatal(
            format!("--changed cannot find the default branch\n  It tried {first}, {second} and {third}. Name a branch or a commit with --changed=<ref>")
                .into_bytes(),
        ))
    }

    /// Returns `path` (absolute) spelled the way the lists spell it. An argument can reach the work tree through a
    /// symlink: `/tmp/repo/a.js` on macOS, or `$PWD/a.js` in a shell that got here through one. Only the directory is
    /// resolved, because a symlink to a file doesn't count as that file. A path in `top` is used as is, so an ordinary
    /// run resolves nothing.
    fn as_listed<'p>(&self, path: &'p [u8]) -> Cow<'p, [u8]> {
        if paths::inside(&self.top, path).is_some() {
            return Cow::Borrowed(path);
        }
        match fs::real_path(paths::dirname(path)) {
            Some(directory) => Cow::Owned(paths::join(&directory, paths::basename(path))),
            None => Cow::Borrowed(path),
        }
    }

    /// True if git listed the file at `path` (absolute). A symlink doesn't count, even if it points to a file.
    pub(crate) fn has(&self, path: &[u8]) -> bool {
        self.listed_paths.contains(&*self.as_listed(path))
            && matches!(fs::link_kind_and_size(path), Some((fs::LinkKind::File, _)))
    }

    /// Returns the staged files that exist only in the index, not on disk: absolute paths, each with the size of its
    /// text.
    pub(crate) fn not_on_disk(&self) -> impl Iterator<Item = (&[u8], u64)> {
        (self.not_on_disk.iter())
            .filter_map(|path| Some((&path[..], self.index_contents.get(path)?.text.len() as u64)))
    }

    /// True if writing `path` and staging it again would also stage changes the user didn't stage. [`save`] writes
    /// the index entry of such a file instead.
    pub(crate) fn is_partly_staged(&self, path: &[u8]) -> bool {
        self.staged_text(path).is_some()
    }

    /// Returns the text that will be committed for a [partly staged](Files::is_partly_staged) file. The file on disk
    /// differs.
    pub(crate) fn staged_text(&self, path: &[u8]) -> Option<&[u8]> {
        if self.index_contents.is_empty() {
            return None;
        }
        (self.index_contents.get(&*self.as_listed(path))).map(|it| &it.text[..])
    }

    /// Returns the text on disk of the [partly staged](Files::is_partly_staged) file at `path` (absolute). `None` if
    /// git finds no regular file there.
    pub(crate) fn unstaged_text(&self, path: &[u8]) -> Option<bun_sys::Result<Vec<u8>>> {
        let staged = self.index_contents.get(&*self.as_listed(path))?;
        staged.is_on_disk.then(|| fs::read(path))
    }

    /// Keeps `text` as the new staged text of the [partly staged](Files::is_partly_staged) file at `path`, for
    /// [`Files::finish`]. `Err` is the reason it can't be staged.
    fn keep_for_index(&self, path: &[u8], text: &[u8]) -> Result<(), Vec<u8>> {
        let path = self.as_listed(path);
        let staged =
            (self.index_contents.get(&*path)).filter(|_| self.listed_paths.contains(&*path));
        let Some(staged) = staged else {
            return Err(b"it is not staged".to_vec());
        };
        // Where git decides by the content, it leaves the CRLF of a file that has some in the index.
        let stores_lf = |blob_has_crlf: bool| {
            Ok(match self.attributes_of(&path)?.line_endings {
                LineEndings::Lf => true,
                LineEndings::AsIs => false,
                LineEndings::LfIfText => !blob_has_crlf && !looks_binary_to_git(text),
                LineEndings::Unspecified => {
                    !blob_has_crlf && self.converts_by_default()? && !looks_binary_to_git(text)
                }
            })
        };
        let Some(content) = staged.blob_for(text, stores_lf)? else {
            return Ok(());
        };
        if self.attributes_of(&path)?.has_filter {
            return Err(
                b"its staged version cannot be written, because .gitattributes sets a filter for it\n  Stage the rest of the file with git add. Then run this again."
                    .to_vec(),
            );
        }
        self.new_blobs.lock().push(Blob {
            path: paths::relative(&self.top, &path),
            content,
            is_executable: staged.is_executable,
        });
        Ok(())
    }

    /// Returns what `.gitattributes` says about the partly staged file at `path`, spelled [as the lists spell
    /// it](Files::as_listed). `Err` is the reason git didn't say.
    fn attributes_of(&self, path: &[u8]) -> Result<Attributes, Vec<u8>> {
        let mut storage = self.storage.lock();
        if storage.attributes.is_none() {
            storage.attributes = Some(self.read_attributes()?);
        }
        let all = storage.attributes.as_ref();
        (all.and_then(|it| it.get(path).copied()))
            .ok_or_else(|| b"git did not print its attributes".to_vec())
    }

    /// Asks git for the [`Attributes`] of every staged file in `index_contents`, with one call.
    #[optimize(size)]
    fn read_attributes(&self) -> Result<FxHashMap<Vec<u8>, Attributes>, Vec<u8>> {
        let staged: Vec<&Vec<u8>> = (self.index_contents.keys())
            .filter(|it| self.listed_paths.contains(*it))
            .collect();
        let mut input = Vec::new();
        for path in &staged {
            input.extend_from_slice(&paths::relative(&self.environment.cwd, path));
            input.push(0);
        }
        let args = [
            &[&b"check-attr"[..], b"-z", b"--stdin"][..],
            &Attributes::NAMES,
        ]
        .concat();
        let finished = self.git(&args, &input).map_err(|it| it.0)?;
        // For each path, and for each attribute in the order given: the path, the attribute and its value. Each is
        // followed by NUL.
        let mut fields = strings::split(&finished.stdout, b"\0");
        let mut all = FxHashMap::default();
        for path in staged {
            let mut values = [&b""[..]; 4];
            for (value, name) in values.iter_mut().zip(Attributes::NAMES) {
                match (fields.next(), fields.next(), fields.next()) {
                    (Some(_), Some(printed), Some(it)) if finished.is_ok && printed == name => {
                        *value = it;
                    }
                    _ => return Err(with_git_stderr("git check-attr failed", &finished).0),
                }
            }
            all.insert(path.clone(), Attributes::new(values));
        }
        Ok(all)
    }

    /// True if git stores LF for the CRLF of a text file that `.gitattributes` says nothing about.
    fn converts_by_default(&self) -> Result<bool, Vec<u8>> {
        let mut storage = self.storage.lock();
        if let Some(known) = storage.converts_by_default {
            return Ok(known);
        }
        // The exit code is 1 if it isn't set.
        let finished =
            (self.git(&[b"config", b"--get", b"core.autocrlf"], b"")).map_err(|it| it.0)?;
        let value = finished.stdout.trim_ascii();
        let is_off = [&b""[..], b"false", b"no", b"off", b"0"]
            .iter()
            .any(|it| value.eq_ignore_ascii_case(it));
        let converts = finished.is_ok && !is_off;
        storage.converts_by_default = Some(converts);
        Ok(converts)
    }

    /// Converts `index_contents` for code that follows imports, so an imported file is read as it will be committed,
    /// even if it isn't staged itself.
    pub(crate) fn already_read(&self, keeps_byte_order_marks: bool) -> AlreadyRead {
        (self.index_contents.iter())
            .map(|(path, staged)| {
                let text = as_read(path, staged.text.clone(), keeps_byte_order_marks);
                (from_native(path), text)
            })
            .collect()
    }

    /// Message for a run with no files left. `verb` is what the run does to files, like "lint".
    pub(crate) fn no_files_message(&self, verb: &str) -> String {
        match self.only {
            Only::Staged => format!("No staged files to {verb}"),
            Only::Changed(_) => format!("No changed files to {verb}"),
        }
    }

    /// Message for the [partly staged](Files::is_partly_staged) file at `path` (absolute), whose staged text this run
    /// changed while the file on disk keeps its text. `done` is what happened to the staged text, like "formatted".
    pub(crate) fn only_staged_message(&self, path: &[u8], done: &str, why: &OnlyStaged) -> Vec<u8> {
        let (OnlyStaged::Text(why) | OnlyStaged::Failed(why)) = why;
        [
            &paths::relative(&self.environment.cwd, path)[..],
            b": only the staged version was ",
            done.as_bytes(),
            b". The file on disk has unstaged changes and was left as it is, because it ",
            why,
        ]
        .concat()
    }

    /// Puts what this run wrote into the index: the texts that [`save`] kept for it, and `rewritten_files`, which are
    /// absolute paths of files that this run rewrote on disk. Returns the errors to print. One half failing doesn't
    /// stop the other.
    pub(crate) fn finish(&self, rewritten_files: &[Vec<u8>]) -> Vec<Vec<u8>> {
        if *self.only != Only::Staged {
            return Vec::new();
        }
        let results = [self.write_new_blobs(), self.stage(rewritten_files)];
        let errors = results.into_iter().filter_map(Result::err);
        errors.map(|it| it.0).collect()
    }

    /// Stages `rewritten_files` as `git add` does, except that paths are never treated as patterns and there can be
    /// any number of them.
    #[optimize(size)]
    fn stage(&self, rewritten_files: &[Vec<u8>]) -> Result<(), Fatal> {
        let mut input = Vec::new();
        for path in rewritten_files {
            let path = self.as_listed(path);
            // The file on disk isn't what is staged. A hard link to a file that was rewritten gets here.
            if self.index_contents.contains_key(&*path) {
                continue;
            }
            input.extend_from_slice(&paths::relative(&self.environment.cwd, &path));
            input.push(0);
        }
        if input.is_empty() {
            return Ok(());
        }
        let finished = self.git(&[b"update-index", b"-z", b"--stdin"], &input)?;
        match finished.is_ok {
            true => Ok(()),
            false => Err(with_git_stderr(
                "Cannot stage the files that were written\n  Stage them with git add",
                &finished,
            )),
        }
    }

    /// Stores `new_blobs` in the repository and points their index entries at them. Git stores them as they are.
    /// [`Files::keep_for_index`] has made each what `git add` would store.
    #[optimize(size)]
    fn write_new_blobs(&self) -> Result<(), Fatal> {
        let blobs = std::mem::take(&mut *self.new_blobs.lock());
        if blobs.is_empty() {
            return Ok(());
        }
        let failure = |finished: &Finished| {
            let first = "Cannot write the changed staged files to the index\n  The index is unchanged. Run this again";
            with_git_stderr(first, finished)
        };
        let ids = match self.store_at_once(&blobs)? {
            Some(ids) => ids,
            None => self.store_one_by_one(&blobs).map_err(|it| failure(&it))?,
        };
        let mut entries = Vec::new();
        for (blob, id) in blobs.iter().zip(&ids) {
            let mode: &[u8] = match blob.is_executable {
                true => b"100755 ",
                false => b"100644 ",
            };
            entries.extend_from_slice(&[mode, id, b"\t", &blob.path[..], b"\0"].concat());
        }
        let updated = self.git(&[b"update-index", b"-z", b"--index-info"], &entries)?;
        match updated.is_ok {
            true => Ok(()),
            false => Err(failure(&updated)),
        }
    }

    /// Stores `blobs` with one git command, and returns their IDs. `None` if that command failed. Some
    /// distributions package it apart from git.
    #[optimize(size)]
    fn store_at_once(&self, blobs: &[Blob]) -> Result<Option<Vec<Vec<u8>>>, Fatal> {
        let mut stream = Vec::new();
        for (index, blob) in blobs.iter().enumerate() {
            let header = format!("blob\nmark :{}\ndata {}\n", index + 1, blob.content.len());
            stream.extend_from_slice(header.as_bytes());
            stream.extend_from_slice(&blob.content);
            stream.push(b'\n');
        }
        // Asked for at the end, so git prints nothing while it still reads.
        for index in 0..blobs.len() {
            stream.extend_from_slice(format!("get-mark :{}\n", index + 1).as_bytes());
        }
        let stored = self.git(&[b"fast-import", b"--quiet"], &stream)?;
        let ids: Vec<&[u8]> = strings::split(stored.stdout.trim_ascii(), b"\n").collect();
        let is_id = |id: &&[u8]| !id.is_empty() && id.iter().all(u8::is_ascii_hexdigit);
        let is_stored = stored.is_ok && ids.len() == blobs.len() && ids.iter().all(is_id);
        Ok(is_stored.then(|| ids.into_iter().map(<[u8]>::to_vec).collect()))
    }

    /// Stores `blobs` with one git command each, and returns their IDs. `Err` is the command that failed.
    #[optimize(size)]
    fn store_one_by_one(&self, blobs: &[Blob]) -> Result<Vec<Vec<u8>>, Finished> {
        let mut ids = Vec::with_capacity(blobs.len());
        for blob in blobs {
            // Without a path, no filter runs.
            let stored = self.git(&[b"hash-object", b"-w", b"--stdin"], &blob.content);
            let stored = stored.unwrap_or_else(|Fatal(why)| Finished {
                is_ok: false,
                stdout: Vec::new(),
                stderr: why,
            });
            match object_id(&stored) {
                Some(id) => ids.push(id.to_vec()),
                None => return Err(stored),
            }
        }
        Ok(ids)
    }
}

/// Returns the text a run reads for the file at `path` (absolute): the staged text if there is one, otherwise the file
/// on disk.
pub(crate) fn read(only: Option<&Files>, path: &[u8]) -> bun_sys::Result<Vec<u8>> {
    match only.and_then(|it| it.staged_text(path)) {
        Some(text) if text.len() as u64 > bun_lint::fix::MAX_STRING_LENGTH => Err(
            bun_sys::Error::from_code(bun_sys::E::EFBIG, bun_sys::Tag::read),
        ),
        Some(text) => Ok(text.to_vec()),
        None => fs::read(path),
    }
}

/// Writes `text` as the new text of the file at `path` (absolute), which [`read`] returned the old text of. `cwd` is
/// the working directory. `Err` is the reason it wasn't written.
pub(crate) fn save(
    only: Option<&Files>,
    already_written: &fs::WrittenFiles,
    cwd: &[u8],
    path: &[u8],
    text: &[u8],
) -> Result<Saved, Vec<u8>> {
    match only.filter(|it| it.is_partly_staged(path)) {
        Some(only) => only.keep_for_index(path, text).map(|()| Saved::InIndex),
        None => fs::write_atomically(already_written, cwd, path, text).map(|()| Saved::OnDisk),
    }
}
