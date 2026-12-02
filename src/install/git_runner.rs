//! Runs the install's `git` commands as child processes on the install thread's event loop.

use core::cell::Cell;
use core::ffi::CStr;
use core::sync::atomic::Ordering;
use std::ffi::CString;

use bstr::BStr;
use bun_core::fmt::for_terminal;
use bun_core::{CStrList, Output, strings};
use bun_event_loop::EventLoopHandle;
use bun_io::ReaderFlags;
use bun_io::max_buf::Kind;
use bun_io::{BufferedReader, IoEvent, Owner, PollTag, ReadResult};
use bun_paths as Path;
use bun_ptr::{BackRef, JsCell, RefPtr, Unique};
use bun_spawn::SpawnResultExt as _;
use bun_spawn::{ProcessHandle, Rusage, SpawnOptions, Status};
use bun_sys::Fd;

use crate::cache_publish::UnfinishedEntry;
use crate::error::OUT_OF_MEMORY_SIGNAL;
use crate::install::{ExtractData, ExtractDataJson};
use crate::package_manager::directories::CacheDirectory;
use crate::package_manager::{INBOX, THREAD_POOL};
use crate::package_manager_task::{self as Task, Job};
use crate::repository::{GitEnv, Repository, RepositoryExt as _, is_safe_resolved_tag};
use crate::{Error, PackageManager};

impl PackageManager {
    /// Queues a git task; it counts as pending from now on.
    pub(crate) fn enqueue_git_task(&mut self, task: Unique<Task::Task>) {
        debug_assert!(
            !self.options.runtime_auto_install,
            "a git child exits through this thread's event loop"
        );
        self.increment_pending_tasks(1);
        self.git_tasks.push_back(task);
    }

    /// Called from `schedule_tasks`; a finished task does not start the next one itself.
    pub(crate) fn start_git_tasks(&mut self) {
        let max = u32::from(bun_core::get_thread_count());
        while self.running_git_tasks.load(Ordering::Relaxed) < max {
            // The first task works out the environment that every git task shares. No other task
            // starts until that is done.
            if !self.has_git_env() && self.running_git_tasks.load(Ordering::Relaxed) > 0 {
                break;
            }
            let Some(task) = self.git_tasks.pop_front() else {
                break;
            };
            GitSubprocess::start(self, task);
        }
    }

    fn has_git_env(&self) -> bool {
        self.git_env
            .get()
            .as_ref()
            .is_some_and(|env| env.is_settled)
    }
}

/// The command the running child is.
enum Step {
    /// `git` with `GitEnv::CONFIG_QUERY`. The first task runs it before its own commands.
    Config,
    /// `git fetch <url>` in this cached bare repository (clone task).
    Fetch {
        repo: bun_sys::Dir,
        url: Vec<u8>,
        is_retry: bool,
    },
    /// `git clone --bare <url> <tmp>` (clone task). `replaces` is true when the new clone takes
    /// the place of a cached clone that git cannot use.
    Clone { url: Vec<u8>, replaces: bool },
    /// `git log -1 <committish>` (commit task).
    Log,
    /// `git ls-tree -r -z <resolved>` in the bare repository (checkout task). Holds the
    /// `--git-dir=<path>` argument that names that repository.
    ListTree(Vec<u8>),
    /// `git restore --source=<resolved>` from the bare repository into `<tmp>` (checkout task).
    /// Holds the output of the `ListTree` step.
    Checkout(Vec<u8>),
}

/// The filesystem tail of a clone or checkout task; `Task::callback` runs it on a pool worker.
pub(crate) enum Finalize {
    /// The bare repository exists (a cache hit, or `git fetch` refreshed it).
    Repo(Fd),
    /// A fresh bare clone to move into the cache, its URL, and the `replaces` of `Step::Clone`.
    PublishRepo(CacheStaging, Vec<u8>, bool),
    /// A checkout that is already in the cache, and the result of `read_package_json_in` for it.
    CachedCheckout(bun_sys::Dir, bun_sys::Maybe<Vec<u8>>),
    /// A fresh checkout, to strip and move into the cache.
    PublishCheckout(
        CacheStaging,
        /* the output of `git ls-tree -r -z` */ Vec<u8>,
    ),
    Failed {
        staging: Option<CacheStaging>,
        err: Error,
    },
}

impl Finalize {
    /// Completes `task` from its `git_finalize`. Thread-pool side.
    pub(crate) fn run(task: &mut Task::Task) {
        let finalize = task
            .git_finalize
            .take()
            .expect("a clone or checkout task carries its finalize step");
        let log = &mut task.log;
        let result = match (finalize, &mut task.job) {
            (Finalize::Repo(fd), Job::GitClone { repo, .. }) => {
                *repo = fd;
                Ok(())
            }
            (Finalize::PublishRepo(staging, url, replaces), Job::GitClone { request, repo }) => {
                finish_clone(task.id, request, log, staging, &url, replaces)
                    .map(|dir| *repo = dir.into_raw())
            }
            (Finalize::CachedCheckout(dir, json), Job::GitCheckout { request, data }) => {
                read_package_json(request, log, &dir, json).map(|read| *data = Some(read))
            }
            (Finalize::PublishCheckout(staging, tree), Job::GitCheckout { request, data }) => {
                finish_checkout(request, log, staging, &tree).map(|read| *data = Some(read))
            }
            (Finalize::Failed { staging, err }, _) => {
                drop(staging);
                Err(err)
            }
            _ => unreachable!("the finalize step is for another kind of task"),
        };
        task.status = match result {
            Ok(()) => Task::Status::Success,
            Err(_) => Task::Status::Fail,
        };
        task.err = result.err();
    }
}

/// Strips the fresh checkout in `staging`, moves it into the cache, and reads its `package.json`.
fn finish_checkout(
    req: &Task::GitCheckoutRequest,
    log: &mut bun_ast::Log,
    staging: CacheStaging,
    tree: &[u8],
) -> Result<ExtractData, Error> {
    let (name, resolved) = (req.name.slice(), req.resolved.slice());

    let dir = bun_sys::Dir::borrow(&staging.entry.parent()).open_at(staging.entry.name())?;
    let _ = dir.delete_tree(b".git");
    // `.bun-tag` is the cache-hit marker; a checked-in one is replaced.
    let _ = dir.delete_tree(b".bun-tag");
    let prepared = copy_linked_files(&dir, tree)
        .map_err(|err| ("replacing links", err))
        .and_then(|()| strip_node_modules(&dir).map_err(|err| ("cleaning \"node_modules\"", err)))
        .and_then(|()| {
            bun_sys::File::openat(
                dir.fd(),
                bun_core::zstr!(".bun-tag"),
                bun_sys::O::WRONLY
                    | bun_sys::O::CREAT
                    | bun_sys::O::EXCL
                    | if cfg!(windows) {
                        0
                    } else {
                        bun_sys::O::NOFOLLOW
                    },
                0o664,
            )
            .and_then(|f| f.write_all(resolved))
            .map_err(|err| ("writing \".bun-tag\"", err))
        });
    // Windows cannot rename a directory with an open handle inside it.
    drop(dir);
    if let Err((what, err)) = prepared {
        log.add_error_fmt(
            None,
            bun_ast::Loc::EMPTY,
            format_args!(
                "{} for \"{}\" failed: {}",
                what,
                for_terminal(BStr::new(name)),
                BStr::new(err.name())
            ),
        );
        return Err(Error::InstallFailed);
    }

    let folder_name = checkout_folder_name(resolved);
    let package_dir = staging.publish(log, name, &folder_name, &is_usable_checkout)?;
    let json = read_package_json_in(&package_dir);
    read_package_json(req, log, &package_dir, json)
}

/// git was told to check out each symlink as a plain file. This replaces it with a copy of its
/// target, or removes it. Targets are resolved in `tree` (`git ls-tree -r -z`), never on disk.
fn copy_linked_files(checkout: &bun_sys::Dir, tree: &[u8]) -> bun_sys::Maybe<()> {
    use bun_sys::{E, O};
    const LINK: &[u8] = b"120000";

    if !strings::split(tree, b"\0").any(|entry| entry.starts_with(LINK)) {
        return Ok(());
    }
    let mut entries: Vec<(&[u8], &[u8])> = strings::split(tree, b"\0")
        .filter_map(|entry| strings::split_once_char(entry, b'\t'))
        .map(|(head, path)| (path, &head[..head.len().min(LINK.len())]))
        .collect();
    entries.sort_unstable();

    // Read every symlink's target before replacing any, because a symlink can point to another
    // symlink. `None` marks an entry that is not a symlink, or one that git wrote no file for.
    let mut targets: Vec<Option<Vec<u8>>> = Vec::with_capacity(entries.len());
    for &(path, mode) in &entries {
        if mode != LINK || !stays_in_checkout(path) {
            targets.push(None);
            continue;
        }
        let target = checkout
            .open_file(path, O::RDONLY | O::CLOEXEC | O::NOFOLLOW, 0)
            .and_then(|file| file.read_to_end());
        targets.push(match target {
            Ok(target) => Some(target),
            Err(err) if matches!(err.get_errno(), E::ENOENT | E::EISDIR) => None,
            Err(err) => return Err(err),
        });
    }

    let ends = link_ends(&entries, &targets);
    for (link, end) in ends.iter().enumerate() {
        if targets[link].is_none() {
            continue;
        }
        let path = entries[link].0;
        bun_sys::unlinkat(checkout.fd(), &bun_core::ZBox::from_bytes(path))?;
        let LinkEnd::At(Some(end)) = end else {
            continue;
        };
        let Ok(file) = entries.binary_search_by(|(listed, _)| (*listed).cmp(end)) else {
            continue;
        };
        let (from, mode) = entries[file];
        // git itself creates executable and regular files with these modes, before the umask.
        let mode = match mode {
            b"100755" => 0o777,
            b"100644" => 0o666,
            _ => continue,
        };
        if !stays_in_checkout(from) {
            continue;
        }
        let from = match checkout.open_file(from, O::RDONLY | O::CLOEXEC | O::NOFOLLOW, 0) {
            // A listed file can be missing, because `finish_checkout` deletes a checked-in
            // `.bun-tag`.
            Err(err) if err.get_errno() == E::ENOENT => continue,
            from => from?,
        };
        let to = checkout.open_file(path, O::WRONLY | O::CREAT | O::EXCL | O::CLOEXEC, mode)?;
        bun_sys::copy_file(from.handle(), to.handle())?;
    }
    Ok(())
}

/// Returns true if a path from git's listing stays inside the folder that it's opened from. git
/// doesn't write a file for a path that leaves it.
fn stays_in_checkout(path: &[u8]) -> bool {
    if cfg!(windows) {
        return bun_patch::is_safe_patch_path(path);
    }
    !path.is_empty()
        && path[0] != b'/'
        && !strings::contains_char(path, 0)
        && !strings::split(path, b"/").any(|part| part == b"..")
}

enum LinkEnd {
    Unknown,
    /// Being resolved right now. Reaching this link again means that the links form a loop.
    Walking,
    /// The final path, relative to the repository root, with every symlink in it resolved.
    /// `None` if the link leaves the repository or is part of a loop.
    At(Option<Vec<u8>>),
}

/// Works out where each symlink in `entries` finally leads, following links through other links.
/// It uses only the target text in `targets`, never the disk. `entries` must be sorted by path.
fn link_ends(entries: &[(&[u8], &[u8])], targets: &[Option<Vec<u8>>]) -> Vec<LinkEnd> {
    struct Walk<'a> {
        link: usize,
        /// The path resolved so far.
        at: Vec<u8>,
        /// The path components that still have to be resolved, in reverse order, so the next one is
        /// last.
        rest: Vec<&'a [u8]>,
    }
    let walk_of = |link: usize| {
        let path = entries[link].0;
        let mut rest: Vec<&[u8]> = targets[link]
            .as_deref()
            .map(|target| strings::split(target, b"/").collect())
            .unwrap_or_default();
        rest.reverse();
        Walk {
            link,
            at: path[..strings::last_index_of_char(path, b'/').unwrap_or(0)].to_vec(),
            rest,
        }
    };

    let mut ends: Vec<LinkEnd> = targets
        .iter()
        .map(|target| match target {
            Some(target) if target.first() != Some(&b'/') => LinkEnd::Unknown,
            _ => LinkEnd::At(None),
        })
        .collect();
    // An explicit stack instead of recursion, because a chain of links can be arbitrarily long.
    let mut walks: Vec<Walk<'_>> = Vec::new();
    for first in 0..ends.len() {
        if !matches!(ends[first], LinkEnd::Unknown) {
            continue;
        }
        ends[first] = LinkEnd::Walking;
        walks.push(walk_of(first));
        while let Some(walk) = walks.last_mut() {
            let end = match walk.rest.pop() {
                None => Some(core::mem::take(&mut walk.at)),
                Some(b"" | b".") => continue,
                Some(b"..") if walk.at.is_empty() => None,
                Some(b"..") => {
                    let parent = strings::last_index_of_char(&walk.at, b'/').unwrap_or(0);
                    walk.at.truncate(parent);
                    continue;
                }
                Some(part) => {
                    let parent = walk.at.len();
                    if parent > 0 {
                        walk.at.push(b'/');
                    }
                    walk.at.extend_from_slice(part);
                    let Some(next) = entries
                        .binary_search_by(|(listed, _)| (*listed).cmp(&walk.at))
                        .ok()
                        .filter(|&listed| targets[listed].is_some())
                    else {
                        continue;
                    };
                    match &ends[next] {
                        LinkEnd::At(Some(end)) => {
                            walk.at.clone_from(end);
                            continue;
                        }
                        LinkEnd::At(None) | LinkEnd::Walking => None,
                        LinkEnd::Unknown => {
                            // Resolve that link first, then process this component again.
                            walk.at.truncate(parent);
                            walk.rest.push(part);
                            ends[next] = LinkEnd::Walking;
                            walks.push(walk_of(next));
                            continue;
                        }
                    }
                }
            };
            ends[walk.link] = LinkEnd::At(end);
            walks.pop();
        }
    }
    ends
}

/// Removes a checked-in `node_modules`, as npm and pnpm do, unless the package bundles
/// dependencies.
fn strip_node_modules(checkout: &bun_sys::Dir) -> bun_sys::Maybe<()> {
    // Most repositories have no `node_modules`, and this call also removes one that is a file.
    match checkout.delete_file_z(bun_core::zstr!("node_modules")) {
        Ok(()) => return Ok(()),
        Err(err) if err.get_errno() == bun_sys::E::ENOENT => return Ok(()),
        Err(_) => {}
    }
    crate::initialize_mini_store();
    if bundles_dependencies(checkout) {
        return Ok(());
    }
    checkout.delete_tree(b"node_modules")
}

/// The caller must initialize an AST store on this thread first.
pub(crate) fn bundles_dependencies(package_dir: &bun_sys::Dir) -> bool {
    let Ok(contents) = read_package_json_in(package_dir) else {
        return false;
    };
    let source = bun_ast::Source::init_path_string("package.json", &contents[..]);
    crate::bun_json::ParsedJson::parse_package_json(&source, &mut bun_ast::Log::init()).is_ok_and(
        |parsed| {
            let root = &parsed.root;
            // Either `true` or a non-empty list of names. `as_array` returns `None` for `[]`.
            (root.get(b"bundleDependencies"))
                .or_else(|| root.get(b"bundledDependencies"))
                .is_some_and(|field| field.as_bool() == Some(true) || field.as_array().is_some())
        },
    )
}

/// Reads the `package.json` in a package's folder, without following a symlink.
pub(crate) fn read_package_json_in(package_dir: &bun_sys::Dir) -> bun_sys::Maybe<Vec<u8>> {
    use bun_sys::O;
    package_dir
        .open_file(b"package.json", O::RDONLY | O::CLOEXEC | O::NOFOLLOW, 0)?
        .read_to_end()
}

/// `json` is the result of `read_package_json_in(package_dir)`.
fn read_package_json(
    req: &Task::GitCheckoutRequest,
    log: &mut bun_ast::Log,
    package_dir: &bun_sys::Dir,
    json: bun_sys::Maybe<Vec<u8>>,
) -> Result<ExtractData, Error> {
    let name = req.name.slice();
    let (url, resolved): (Box<[u8]>, Box<[u8]>) =
        (req.url.slice().into(), req.resolved.slice().into());

    let json_buf = match json {
        Ok(v) => v,
        Err(err) => {
            if err.get_errno() == bun_sys::E::ENOENT {
                // allow git dependencies without package.json
                return Ok(ExtractData {
                    url,
                    resolved,
                    ..Default::default()
                });
            }
            log.add_error_fmt(
                None,
                bun_ast::Loc::EMPTY,
                format_args!(
                    "\"package.json\" for \"{}\" failed to open: {}",
                    for_terminal(BStr::new(name)),
                    BStr::new(err.name())
                ),
            );
            return Err(Error::InstallFailed);
        }
    };

    let mut json_path = match bun_sys::get_fd_path_owned(package_dir.fd()) {
        Ok(dir_path) => dir_path,
        Err(err) => {
            log.add_error_fmt(
                None,
                bun_ast::Loc::EMPTY,
                format_args!(
                    "\"package.json\" for \"{}\" failed to resolve: {}",
                    for_terminal(BStr::new(name)),
                    BStr::new(err.name())
                ),
            );
            return Err(Error::InstallFailed);
        }
    };
    json_path.push(b"package.json");
    let path = bun_resolver::fs::FileSystem::get()
        .dirname_store()
        .append(&json_path)?;

    Ok(ExtractData {
        url,
        resolved,
        json: Some(ExtractDataJson {
            path: path.into(),
            buf: json_buf,
        }),
        ..Default::default()
    })
}

/// `@G@<resolved>`: the cache folder of a checkout.
fn checkout_folder_name(resolved: &[u8]) -> Vec<u8> {
    let mut buf = [0u8; 512];
    crate::package_manager_real::cached_git_folder_name_print(&mut buf, resolved, None)
        .as_bytes()
        .to_vec()
}

/// A cache folder, built under a temporary name and renamed once complete.
pub(crate) struct CacheStaging {
    entry: UnfinishedEntry,
    /// `<cache dir>/<name of the entry>`
    tmp_path: Vec<u8>,
}

impl CacheStaging {
    fn new(cache_dir: Fd, cache_dir_path: &[u8]) -> Result<Self, Error> {
        let mut tmp_name_buf = [0u8; 64];
        let tmp_name =
            Path::fs::FileSystem::tmpname(b"tmp", &mut tmp_name_buf, bun_core::fast_random())?;
        let tmp_path = bun_paths::Path::resolve(&[cache_dir_path, tmp_name]).to_vec();
        Ok(Self {
            entry: UnfinishedEntry::new(cache_dir, tmp_name),
            tmp_path,
        })
    }

    fn create(&self) -> bun_sys::Maybe<()> {
        bun_sys::Dir::borrow(&self.entry.parent()).make_path(self.entry.name())
    }

    /// Opens `folder_name`, which is either the staging folder renamed into place, or a folder that
    /// already exists and passes `is_complete`.
    fn publish(
        self,
        log: &mut bun_ast::Log,
        name: &[u8],
        folder_name: &[u8],
        is_complete: &dyn Fn(&bun_sys::Dir) -> bool,
    ) -> Result<bun_sys::Dir, Error> {
        let cache_dir = self.entry.parent();
        let folder_name = bun_core::ZBox::from_bytes(folder_name);
        self.entry
            .finish(|staged| staged.publish_and_open(cache_dir, &folder_name, is_complete))
            .map_err(|err| {
                log.add_error_fmt(
                    None,
                    bun_ast::Loc::EMPTY,
                    format_args!(
                        "moving \"{}\" to cache dir failed: {}",
                        for_terminal(BStr::new(name)),
                        err
                    ),
                );
                Error::InstallFailed
            })
    }
}

/// A kernel without memory kills git or one of its helpers, or they say so, partly with `strerror`.
fn git_ran_out_of_memory(step: &Step, status: &Status, stderr: &[u8]) -> bool {
    const NO_MEMORY: [&[u8]; 7] = [
        b"out of memory",
        b"not allocate memory",
        b"to allocate memory",
        b": not enough space",
        b"no buffer space",
        b":malloc failure",
        b"curl_multi_init failed",
    ];
    const NOT_REACHED: [&[u8]; 5] = [
        b" resolve host",
        b" resolve proxy",
        b"failed to connect",
        b"unable to look up",
        b"thread failed to start",
    ];
    // The launcher of Git for Windows, which exits with 1. git exits with 128 after a server's.
    const NOT_LAUNCHED: [&[u8]; 4] = [
        b"not enough memory resources",
        b"insufficient quota",
        b"insufficient system resources",
        b"paging file is too small",
    ];
    // ssh passes on what `upload-pack` prints as it is.
    const FROM_SERVER: [&[u8]; 4] = [
        b"remote error:",
        b" pack-objects",
        b"'pack-objects",
        b"git-pack-objects",
    ];
    const REASON: [&[u8]; 3] = [b"fatal:", b"error:", b"unexpected disconnect"];
    let has_server = matches!(
        step,
        Step::Fetch { url, .. } | Step::Clone { url, .. } if !url.starts_with(b"file://")
    );
    let says = |line: &[u8], any_of: &[&[u8]]| {
        (any_of.iter()).any(|words| strings::contains_case_insensitive_ascii(line, words))
    };
    let is_from_server = |line: &[u8]| {
        strings::index_of(line, b"remote: ").is_some_and(|at| !line[..at].ends_with(b" to "))
            || says(line, &FROM_SERVER)
    };
    let lines = || {
        strings::split(stderr, b"\n")
            // The end of a report of progress from the server, which git pads.
            .flat_map(|line| strings::split(line, b"        \r"))
            .filter(|line| !(has_server && is_from_server(line)))
    };
    let is_killed = || {
        matches!(status, Status::Signaled(9))
            || lines().any(|line| says(line, &[b"died of signal 9"]))
    };
    // All that git has to say if `index-pack` ends without a word.
    let is_helper_killed = || {
        lines()
            .find(|line| says(line, &REASON) || line.starts_with(b"BUG:"))
            .is_some_and(|first| says(first, &[b"invalid index-pack output"]))
    };
    lines().any(|line| says(line, &NO_MEMORY))
        || matches!(status, Status::Exited(exit) if exit.is_out_of_memory()
            || (exit.code == 1 && lines().any(|line| says(line, &NOT_LAUNCHED))))
        || (OUT_OF_MEMORY_SIGNAL == Some(9) && is_killed())
        || ((cfg!(windows) || OUT_OF_MEMORY_SIGNAL == Some(9)) && is_helper_killed())
        || (lines().any(|line| says(line, &NOT_REACHED))
            && crate::error::check_memory_for_socket().is_err())
}

/// `.bun-tag` is written last, so a checkout that has it is complete.
fn is_tagged_checkout(dir: &bun_sys::Dir) -> bool {
    bun_sys::exists_at(dir.fd(), bun_core::zstr!(".bun-tag"))
}

/// Returns true if `read_package_json_in` failed because `package.json` is a symlink. Only older
/// versions of Bun cached such a checkout. It isn't used, and the commit is checked out again.
fn is_link(json: &bun_sys::Maybe<Vec<u8>>) -> bool {
    matches!(json, Err(err) if err.get_errno() == bun_sys::E::ELOOP)
}

fn is_usable_checkout(dir: &bun_sys::Dir) -> bool {
    is_tagged_checkout(dir) && !is_link(&read_package_json_in(dir))
}

/// Returns the forms of `url` to clone from. The last one is tried first, so https before ssh.
fn clone_urls(url: &[u8]) -> Vec<Vec<u8>> {
    let mut urls: Vec<Vec<u8>> = Vec::new();
    urls.extend(Repository::try_ssh(url));
    urls.extend(Repository::try_https(url));
    // Any other `url` is passed to git unchanged, but only if it has a scheme. git would read
    // anything else as a path relative to the project.
    if urls.is_empty() && strings::contains(url, b"://") {
        urls.push(url.to_vec());
    }
    urls
}

/// Builds the whole `config` file of a cached clone. From `old`, the previous `config`, it keeps
/// only the object and ref storage formats, which git needs to read the repository.
fn clone_config(url: &[u8], old: &[u8]) -> Vec<u8> {
    let mut quoted: Vec<u8> = Vec::with_capacity(url.len());
    for &byte in url {
        match byte {
            b'\\' | b'"' => quoted.extend_from_slice(&[b'\\', byte]),
            b'\n' => quoted.extend_from_slice(b"\\n"),
            _ => quoted.push(byte),
        }
    }
    let mut extensions: Vec<u8> = Vec::new();
    for line in [
        b"\tobjectformat = sha256\n".as_slice(),
        b"\trefstorage = reftable\n",
    ] {
        if strings::contains(old, line) {
            extensions.extend_from_slice(line);
        }
    }
    let version: &[u8] = if extensions.is_empty() {
        b"0\n\tbare = true\n"
    } else {
        b"1\n\tbare = true\n[extensions]\n"
    };
    [
        b"[core]\n\trepositoryformatversion = ".as_slice(),
        version,
        &extensions,
        b"[remote \"origin\"]\n\turl = \"",
        &quoted,
        b"\"\n",
    ]
    .concat()
}

/// Reads the clone's `config` file. Returns an empty buffer if it is missing or is a symlink.
fn read_clone_config(repo: &bun_sys::Dir) -> bun_sys::Maybe<Vec<u8>> {
    use bun_sys::{E, O};
    match repo
        .open_file(b"config", O::RDONLY | O::CLOEXEC | O::NOFOLLOW, 0)
        .and_then(|file| file.read_to_end())
    {
        Err(err) if matches!(err.get_errno(), E::ENOENT | E::ELOOP) => Ok(Vec::new()),
        config => config,
    }
}

/// Overwrites the `config` file of the clone in `repo` with the output of `clone_config`.
fn write_clone_config(repo: &bun_sys::Dir, url: &[u8]) -> bun_sys::Maybe<()> {
    use bun_sys::O;
    let old = read_clone_config(repo)?;
    let config = clone_config(url, &old);
    if config == old {
        return Ok(());
    }
    // Write a temporary file and rename it, so another install never reads a half-written `config`.
    let mut tmp_name_buf = [0u8; 64];
    let tmp_name =
        Path::fs::FileSystem::tmpname(b"tmp", &mut tmp_name_buf, bun_core::fast_random())
            .map_err(|_| bun_sys::Error::from_code(bun_sys::E::ENOSPC, bun_sys::Tag::open))?;
    let tmp = bun_sys::Tmpfile::open(repo, tmp_name, O::WRONLY | O::CREAT | O::TRUNC, 0o664)?;
    tmp.file.write_all(&config)?;
    tmp.close().rename_to(repo, bun_core::zstr!("config"))
}

/// Moves the URL that the clone's `config` records to the end of `urls`, so it is tried first.
fn try_last_url_first(repo: &bun_sys::Dir, urls: &mut Vec<Vec<u8>>) {
    let config = read_clone_config(repo).unwrap_or_default();
    let last = urls
        .iter()
        .position(|url| clone_config(url, &config) == config);
    if let Some(last) = last {
        let url = urls.remove(last);
        urls.push(url);
    }
}

/// Returns whether `repo` is a self-contained bare clone. Given the `config` from `clone_config`,
/// git then reads only the refs and objects stored in this folder.
fn is_own_clone(repo: &bun_sys::Dir) -> bool {
    let has = |name: &bun_core::ZStr| bun_sys::exists_at_type(repo.fd(), name).is_ok();
    // git itself requires the first three before it accepts a folder as a repository. `refs` can
    // be missing if the cache was copied by a tool that skips empty folders.
    has(bun_core::zstr!("HEAD"))
        && has(bun_core::zstr!("objects"))
        && has(bun_core::zstr!("refs"))
        && !has(bun_core::zstr!("commondir"))
        && !has(bun_core::zstr!("modules"))
        && !has(bun_core::zstr!("worktrees"))
        && !has(bun_core::zstr!("objects/info/alternates"))
        && !has(bun_core::zstr!("objects/info/http-alternates"))
        && has_no_links(repo)
}

/// Returns whether `dir` contains no symlink at any depth. `dir` must be a handle that has not
/// been listed before, because a listing continues where the previous one on the handle stopped.
fn has_no_links(dir: &bun_sys::Dir) -> bool {
    use bun_sys::{EntryKind, O};
    // The folders still to list, as paths relative to `dir`. This is a work list instead of
    // recursion because folders can be nested arbitrarily deep.
    let mut folders: Vec<Vec<u8>> = vec![Vec::new()];
    while let Some(folder) = folders.pop() {
        let opened = if folder.is_empty() {
            None
        } else {
            match dir.open_at_with(&folder, O::RDONLY | O::CLOEXEC | O::NOFOLLOW) {
                Ok(opened) => Some(opened),
                // Another install's git may be running here, and git removes folders it empties.
                Err(err) if err.get_errno() == bun_sys::E::ENOENT => continue,
                Err(_) => return false,
            }
        };
        let fd = opened.as_ref().unwrap_or(dir).fd();
        let mut entries = bun_sys::iterate_dir(fd);
        loop {
            let entry = match entries.next() {
                Ok(Some(entry)) => entry,
                Ok(None) => break,
                Err(_) => return false,
            };
            let name = entry.name.slice_u8();
            let kind = match entry.kind {
                EntryKind::Unknown => match bun_sys::lstatat(fd, entry.name.as_zstr()) {
                    Ok(stat) => bun_sys::kind_from_mode(stat.st_mode as bun_sys::Mode),
                    Err(_) => return false,
                },
                known => known,
            };
            match kind {
                EntryKind::SymLink => return false,
                EntryKind::Directory if folder.is_empty() => folders.push(name.to_vec()),
                EntryKind::Directory => folders.push([&folder[..], b"/", name].concat()),
                _ => {}
            }
        }
    }
    true
}

/// Moves the clone of `url` from `staging` into the cache. A usable clone that is already in the
/// cache is kept instead, unless `replaces` is set.
fn finish_clone(
    id: Task::Id,
    req: &Task::GitCloneRequest,
    log: &mut bun_ast::Log,
    staging: CacheStaging,
    url: &[u8],
    replaces: bool,
) -> Result<bun_sys::Dir, Error> {
    let name = req.name.slice();
    let repo = staging.publish(log, name, &bare_repo_folder_name(id), &|repo| {
        !replaces && is_own_clone(repo)
    })?;
    if let Err(err) = write_clone_config(&repo, url) {
        log.add_error_fmt(
            None,
            bun_ast::Loc::EMPTY,
            format_args!(
                "writing \"config\" for \"{}\" failed: {}",
                for_terminal(BStr::new(name)),
                BStr::new(err.name())
            ),
        );
        return Err(Error::InstallFailed);
    }
    Ok(repo)
}

/// `<hex(clone task id)>.git`: the cache folder of a bare clone.
pub(crate) fn bare_repo_folder_name(clone_id: Task::Id) -> Vec<u8> {
    format!("{}.git", bun_core::fmt::hex_int_lower::<16>(clone_id.get())).into_bytes()
}

#[derive(bun_ptr::CellRefCounted)]
pub struct GitSubprocess {
    ref_count: Cell<u32>,
    /// Held until `release`.
    owner: Cell<Option<RefPtr<GitSubprocess>>>,
    manager: BackRef<PackageManager, bun_ptr::Mut>,
    /// Ours alone until `release` hands it on.
    task: *mut Task::Task,
    name: Box<[u8]>,
    event_loop: EventLoopHandle,
    cache_dir: &'static CacheDirectory,

    step: JsCell<Step>,
    /// Clone URLs still to try, last first (https before ssh).
    urls: JsCell<Vec<Vec<u8>>>,
    /// Every URL tried so far, each with git's stderr. Printed only after the last URL has failed.
    clone_output: JsCell<Vec<u8>>,
    read_error: JsCell<Option<bun_sys::Error>>,
    /// In any attempt. It counts if the last one fails.
    ran_out_of_memory: Cell<bool>,

    process: JsCell<Option<ProcessHandle>>,
    exit_status: JsCell<Option<Status>>,
    stdout: BufferedReader,
    stderr: BufferedReader,
    remaining_fds: Cell<i8>,
    /// Moves into the task's `Finalize`.
    staging: JsCell<Option<CacheStaging>>,
}

impl Drop for GitSubprocess {
    fn drop(&mut self) {
        self.manager()
            .running_git_tasks
            .fetch_sub(1, Ordering::Relaxed);
    }
}

impl GitSubprocess {
    fn start(manager: &mut PackageManager, task: Unique<Task::Task>) {
        let cache_dir = manager.get_cache_directory();
        let event_loop = manager.event_loop;
        let name = match &task.job {
            Job::GitClone { request, .. } => &request.name,
            Job::GitCommit { request, .. } => &request.name,
            Job::GitCheckout { request, .. } => &request.name,
            _ => unreachable!("not a git task"),
        };
        manager.running_git_tasks.fetch_add(1, Ordering::Relaxed);
        let this = RefPtr::new(GitSubprocess {
            ref_count: Cell::new(1),
            owner: Cell::new(None),
            manager: BackRef::new_mut(manager),
            name: name.slice().into(),
            task: task.into_raw(),
            event_loop,
            cache_dir,
            step: JsCell::new(Step::Config),
            urls: JsCell::new(Vec::new()),
            clone_output: JsCell::new(Vec::new()),
            staging: JsCell::new(None),
            read_error: JsCell::new(None),
            ran_out_of_memory: Cell::new(false),
            process: JsCell::new(None),
            exit_status: JsCell::new(None),
            stdout: BufferedReader::init(),
            stderr: BufferedReader::init(),
            remaining_fds: Cell::new(0),
        });
        for kind in [Kind::Stdout, Kind::Stderr] {
            let owner = Owner::with_kind(PollTag::InstallGit, kind, this.as_ptr().cast());
            // SAFETY: `owner` points to the heap allocation that holds this reader.
            unsafe { this.reader(kind).set_owner(owner) };
        }
        this.owner.set(Some(this.clone()));
        let result = if this.manager().has_git_env() {
            this.begin()
        } else {
            this.manager().git_env.set(Some(GitEnv::new(None)));
            this.step.set(Step::Config);
            this.spawn(GitEnv::CONFIG_QUERY)
        };
        if let Err(err) = result {
            this.fail(err);
        }
    }

    fn begin(self: &RefPtr<Self>) -> Result<(), Error> {
        match self.task().job {
            Job::GitClone { .. } => self.begin_clone(),
            Job::GitCommit { .. } => self.begin_commit(),
            Job::GitCheckout { .. } => self.begin_checkout(),
            _ => unreachable!("not a git task"),
        }
    }

    fn manager(&self) -> &PackageManager {
        self.manager.get()
    }

    /// Call-scoped access to the task; see the field comment.
    #[allow(clippy::mut_from_ref)]
    fn task(&self) -> &mut Task::Task {
        // SAFETY: the task is owned by `preallocated_resolve_tasks` and touched by
        // nothing else while this runner holds it; every borrow here is call-scoped.
        unsafe { &mut *self.task }
    }

    /// A clone or commit lookup that only optional dependencies wait for fails with warnings.
    fn is_required(&self) -> bool {
        let task = self.task();
        matches!(task.job, Job::GitCheckout { .. })
            || self.manager().is_network_task_required(task.id)
    }

    fn log_failure(&self, args: core::fmt::Arguments<'_>) {
        let is_required = self.is_required();
        let log = &mut self.task().log;
        if is_required {
            log.add_error_fmt(None, bun_ast::Loc::EMPTY, args);
        } else {
            log.add_warning_fmt(None, bun_ast::Loc::EMPTY, args);
        }
    }

    fn new_staging(&self) -> Result<Vec<u8>, Error> {
        let staging = CacheStaging::new(self.cache_dir.handle.fd(), &self.cache_dir.path)?;
        let tmp_path = staging.tmp_path.clone();
        self.staging.set(Some(staging));
        Ok(tmp_path)
    }

    // ── clone ───────────────────────────────────────────────────────────────

    fn begin_clone(self: &RefPtr<Self>) -> Result<(), Error> {
        bun_analytics::features::git_dependencies.fetch_add(1, Ordering::Relaxed);
        use bun_sys::{E, O};
        let mut urls = clone_urls(self.task().request_git_clone().url.slice());

        let offline = self.manager().options.offline
            == crate::package_manager_real::options::OfflineMode::Offline;
        let folder_name = bare_repo_folder_name(self.task().id);
        // If anything other than a usable clone has this name, clone again. `publish` replaces it.
        match (self.cache_dir.handle)
            .open_at_with(&folder_name, O::RDONLY | O::CLOEXEC | O::NOFOLLOW)
        {
            Ok(repo) => {
                if !urls.is_empty() && is_own_clone(&repo) {
                    try_last_url_first(&repo, &mut urls);
                    self.urls.set(urls);
                    // `--prefer-offline` still fetches, because a stale clone may not have the
                    // pinned commit.
                    if !offline {
                        return self.fetch_next(repo);
                    }
                    write_clone_config(&repo, self.urls.get().last().expect("is not empty"))?;
                    self.finish_on_pool(Finalize::Repo(repo.into_raw()));
                    return Ok(());
                }
            }
            Err(err) if matches!(err.get_errno(), E::ENOENT | E::ENOTDIR | E::ELOOP) => {}
            Err(err) => return Err(err.into()),
        }
        self.urls.set(urls);
        if offline {
            self.log_failure(format_args!(
                "--offline: git repository for \"{}\" is not in the cache",
                for_terminal(BStr::new(&self.name))
            ));
            return Err(Error::InstallFailed);
        }
        if self.urls.get().is_empty() {
            return Err(Error::RepositoryNotFound);
        }
        self.spawn_clone(false)
    }

    /// Pops the next URL off `urls`, which must not be empty, and records it in `clone_output`.
    fn next_url(&self, command: &str) -> Vec<u8> {
        let url = self
            .urls
            .with_mut(|urls| urls.pop())
            .expect("a clone URL is left");
        let heading = format!("git {} {}\n", command, for_terminal(BStr::new(&url)));
        self.clone_output
            .with_mut(|output| output.extend_from_slice(heading.as_bytes()));
        url
    }

    /// Appends git's stderr for the URL that `next_url` last returned to `clone_output`.
    fn hold_output(&self, stderr: &[u8]) {
        self.clone_output.with_mut(|output| {
            output.extend_from_slice(stderr);
            if output.last() != Some(&b'\n') {
                output.push(b'\n');
            }
        });
    }

    /// `urls` is not empty.
    fn fetch_next(self: &RefPtr<Self>, repo: bun_sys::Dir) -> Result<(), Error> {
        let url = self.next_url("fetch");
        // Each attempt records its URL in `config`, so the URL that works is the one that remains.
        write_clone_config(&repo, &url)?;
        self.spawn_fetch(repo, &url, false)
    }

    /// Builds `--git-dir=<bare clone>`. With `-C` instead, git would search the parent folders for
    /// a repository if this folder turned out not to be one.
    fn git_dir_arg(&self, clone_id: Task::Id) -> Vec<u8> {
        let folder_name = bare_repo_folder_name(clone_id);
        let git_dir = bun_paths::Path::resolve(&[&self.cache_dir.path, &folder_name]);
        [b"--git-dir=", git_dir.as_bytes()].concat()
    }

    fn spawn_fetch(
        self: &RefPtr<Self>,
        repo: bun_sys::Dir,
        url: &[u8],
        is_retry: bool,
    ) -> Result<(), Error> {
        let git_dir = self.git_dir_arg(self.task().id);
        self.step.set(Step::Fetch {
            repo,
            url: url.to_vec(),
            is_retry,
        });
        // `--prune` removes refs that were renamed or deleted upstream.
        self.spawn(&[
            &git_dir,
            b"-c",
            b"core.longpaths=true",
            b"fetch",
            b"--quiet",
            b"--prune",
            b"--no-recurse-submodules",
            b"--",
            url,
            // A glob, unlike a plain `HEAD`, is allowed to match nothing. That matters when
            // the remote's HEAD does not name an existing branch.
            b"+HEAD*:refs/remotes/origin/HEAD*",
            b"+refs/heads/*:refs/heads/*",
            b"+refs/tags/*:refs/tags/*",
        ])
    }

    /// `urls` is not empty.
    fn spawn_clone(self: &RefPtr<Self>, replaces: bool) -> Result<(), Error> {
        let url = self.next_url("clone");
        let tmp_path = self.new_staging()?;
        self.step.set(Step::Clone {
            url: url.clone(),
            replaces,
        });
        self.spawn(&[
            b"clone",
            b"-c",
            b"core.longpaths=true",
            b"--quiet",
            b"--bare",
            b"--template=",
            b"--",
            &url,
            &tmp_path,
        ])
    }

    // ── find commit ─────────────────────────────────────────────────────────

    fn begin_commit(self: &RefPtr<Self>) -> Result<(), Error> {
        let req = self.task().request_git_commit();
        let committish = req.committish.slice().to_vec();
        let git_dir = self.git_dir_arg(req.clone_id);
        self.step.set(Step::Log);
        if committish.is_empty() || committish == b"HEAD" {
            // Prints the first of the two refs that resolves. The fetched `origin/HEAD` comes first
            // because a fetch never updates the clone's own `HEAD`.
            self.spawn(&[
                &git_dir,
                b"log",
                b"--format=%H",
                b"-1",
                b"--no-walk=unsorted",
                b"--ignore-missing",
                b"refs/remotes/origin/HEAD",
                b"HEAD",
            ])
        } else {
            self.spawn(&[
                &git_dir,
                b"log",
                b"--format=%H",
                b"-1",
                b"--end-of-options",
                &committish,
            ])
        }
    }

    // ── checkout ────────────────────────────────────────────────────────────

    fn begin_checkout(self: &RefPtr<Self>) -> Result<(), Error> {
        bun_analytics::features::git_dependencies.fetch_add(1, Ordering::Relaxed);
        let req = self.task().request_git_checkout();
        let repo_dir = req.repo_dir;
        let resolved = req.resolved.slice().to_vec();
        if !is_safe_resolved_tag(&resolved) {
            self.log_failure(format_args!(
                "invalid git commit \"{}\" for \"{}\"",
                bun_core::fmt::escape_control_chars(&resolved),
                for_terminal(BStr::new(&self.name))
            ));
            return Err(Error::InstallFailed);
        }

        match (self.cache_dir.handle).open_at(&checkout_folder_name(&resolved)) {
            Ok(dir) => {
                if is_tagged_checkout(&dir) {
                    let json = read_package_json_in(&dir);
                    if !is_link(&json) {
                        self.finish_on_pool(Finalize::CachedCheckout(dir, json));
                        return Ok(());
                    }
                }
            }
            Err(err) if err.get_errno() == bun_sys::E::ENOENT => {}
            Err(err) => return Err(err.into()),
        }

        let mut repo_path_buf = Path::path_buffer_pool::get();
        let repo_path = bun_sys::get_fd_path(repo_dir, &mut repo_path_buf)?;
        let git_dir = [b"--git-dir=".as_slice(), repo_path].concat();
        self.step.set(Step::ListTree(git_dir.clone()));
        // `is_safe_resolved_tag` rejects a leading `-`, so git cannot read `resolved` as an option.
        self.spawn(&[&git_dir, b"ls-tree", b"-r", b"-z", &resolved])
    }

    /// `tree` is the output of `git ls-tree -r -z`.
    fn spawn_checkout(self: &RefPtr<Self>, git_dir: &[u8], tree: Vec<u8>) -> Result<(), Error> {
        let tmp_path = self.new_staging()?;
        let staging = self.staging.get().as_ref();
        staging.expect("`new_staging` has set it").create()?;
        // `git restore` fails when no path matches, so an empty tree skips it.
        if tree.is_empty() {
            let staging = self.staging.take().expect("`new_staging` has set it");
            self.finish_on_pool(Finalize::PublishCheckout(staging, tree));
            return Ok(());
        }

        // This `git restore` never writes an index file, but it does lock one. Each checkout gets
        // its own index path, so parallel checkouts of one repository do not contend for the lock.
        let index = [b"GIT_INDEX_FILE=".as_slice(), &tmp_path, b".index"].concat();
        let index = CString::new(index).map_err(|_| Error::InvalidCharacter)?;
        let work_tree = [b"--work-tree=".as_slice(), &tmp_path].concat();
        let resolved = self.task().request_git_checkout().resolved.slice();
        let source = [b"--source=".as_slice(), resolved].concat();
        self.step.set(Step::Checkout(tree));
        self.spawn_with(
            &[
                git_dir,
                &work_tree,
                b"-c",
                b"core.longpaths=true",
                // git writes each symlink as a plain file that holds its target, and
                // `copy_linked_files` processes those files afterwards.
                b"-c",
                b"core.symlinks=false",
                b"restore",
                b"--quiet",
                &source,
                b"--worktree",
                b"--",
                b".",
            ],
            Some(index.as_c_str()),
        )
    }

    // ── the child ───────────────────────────────────────────────────────────

    /// Spawns `git <args>` with stdout and stderr captured. On `Ok` the child
    /// may already have exited.
    fn spawn(self: &RefPtr<Self>, args: &[&[u8]]) -> Result<(), Error> {
        self.spawn_with(args, None)
    }

    /// `variable` is an extra `KEY=VALUE` environment entry for this child only.
    fn spawn_with(
        self: &RefPtr<Self>,
        args: &[&[u8]],
        variable: Option<&CStr>,
    ) -> Result<(), Error> {
        crate::error::check_memory()?;
        let env = self.manager().git_env.get().as_ref();
        let env = env.expect("`start` sets the environment before any command");
        let Some(git) = &env.git else {
            self.log_failure(format_args!(
                "\"git\" is not installed (needed for \"{}\")",
                for_terminal(BStr::new(&self.name))
            ));
            return Err(Error::Sys(bun_errno::SystemErrno::ENOENT));
        };
        let mut argv: Vec<CString> = Vec::with_capacity(args.len() + 5);
        argv.push(CString::new(git.as_bytes()).map_err(|_| Error::InvalidCharacter)?);
        // No git command that an install runs executes hooks or recurses into submodules.
        for arg in [
            b"-c".as_slice(),
            concat!("core.hooksPath=", bun_core::null_device!()).as_bytes(),
            b"-c",
            b"submodule.recurse=false",
        ]
        .iter()
        .chain(args)
        {
            argv.push(CString::new(*arg).map_err(|_| Error::InvalidCharacter)?);
        }
        let argv = argv.iter().map(|arg| Some(arg.as_c_str().into()));
        let argv: Vec<_> = argv.chain([None]).collect();
        // Without `variable`, the list ends one place earlier.
        let envp = [env.envp.unterminated(), &[variable.map(Into::into), None]].concat();

        self.read_error.set(None);
        self.exit_status.set(None);
        self.remaining_fds.set(0);

        let spawn_options = SpawnOptions {
            stdin: bun_spawn::Stdio::Ignore,
            stdout: bun_spawn::Stdio::Buffer,
            stderr: bun_spawn::Stdio::Buffer,
            stream: false,
            // The kernel kills the child when bun dies, so no git outlives the install.
            #[cfg(any(target_os = "linux", target_os = "android"))]
            linux_pdeathsig: Some(bun_sys::SignalCode::SIGKILL.0),
            ..Default::default()
        };

        let (argv, env) = (CStrList::new(&argv), Some(CStrList::new(&envp)));
        let mut spawned = bun_spawn::spawn_process(&spawn_options, argv, env)??;
        // `envp` borrows from `git_env`. The exit handler, which may run below, replaces `git_env`
        // after `Step::Config`.
        drop(envp);

        for (reader, pipe, _is_memfd) in [
            (&self.stdout, spawned.stdout.take(), spawned.memfds[1]),
            (&self.stderr, spawned.stderr.take(), spawned.memfds[2]),
        ] {
            let Some(pipe) = pipe else { continue };
            #[cfg(unix)]
            if _is_memfd {
                reader.start_memfd(pipe);
                continue;
            }
            let _ = bun_sys::set_nonblocking(pipe.fd());
            self.remaining_fds.set(self.remaining_fds.get() + 1);
            reader.update_flags(|f| f.insert(ReaderFlags::NONBLOCKING | ReaderFlags::SOCKET));
            let result = reader.start_exclusive_pipe(self.event_loop.as_event_loop_ctx(), pipe)?;
            self.note_read_result(result);
        }

        debug_assert!(self.process.get().is_none());
        let process = spawned.to_process_handle(self.event_loop);
        process.set_exit_owner(self);
        let mut rusage = bun_core::ffi::zeroed();
        match process.watch_or_exit(&mut rusage) {
            Some(exit) => exit.dispatch(&rusage),
            None => self.process.set(Some(process)),
        }
        Ok(())
    }

    /// The child has exited and both readers are done; ready for the next `spawn`.
    fn reset_polls(&self) {
        debug_assert!(self.remaining_fds.get() == 0);
        self.process.set(None);
        self.stdout.reset();
        self.stderr.reset();
    }

    fn on_process_exit(self: &RefPtr<Self>, status: Status, _: &Rusage) {
        self.exit_status.set(Some(status));
        self.maybe_finished();
    }

    fn reader(&self, kind: Kind) -> &BufferedReader {
        match kind {
            Kind::Stdout => &self.stdout,
            Kind::Stderr => &self.stderr,
        }
    }

    pub fn on_io(self: &RefPtr<Self>, kind: Kind, event: IoEvent) {
        let event_loop = self.event_loop.as_event_loop_ctx();
        if self.note_read_result(self.reader(kind).read(event_loop, Some(event))) {
            self.maybe_finished();
        }
    }

    /// `true` if the reader has ended.
    fn note_read_result(&self, result: ReadResult) -> bool {
        match result {
            ReadResult::Pending => return false,
            ReadResult::Done => {}
            ReadResult::Err(err) => self.read_error.with_mut(|e| _ = e.get_or_insert(err)),
        }
        debug_assert!(self.remaining_fds.get() > 0);
        self.remaining_fds.set(self.remaining_fds.get() - 1);
        true
    }

    #[inline(never)]
    fn maybe_finished(self: &RefPtr<Self>) {
        bun_removable_features::removable_definition!(Install, Self::maybe_finished);
        if self.remaining_fds.get() != 0 {
            return;
        }
        let Some(status) = self.exit_status.take() else {
            return;
        };
        let stdout = self.stdout.take_final_buffer();
        let stderr = self.stderr.take_final_buffer();
        self.on_command_exit(&status, &stdout, &stderr);
    }

    /// The child has exited and its output is collected.
    fn on_command_exit(self: &RefPtr<Self>, status: &Status, stdout: &[u8], stderr: &[u8]) {
        let ok = matches!(status, Status::Exited(exit) if exit.code == 0)
            && self.read_error.get().is_none();
        let step = self.step.replace(Step::Config);
        if !ok && git_ran_out_of_memory(&step, status, stderr) {
            self.ran_out_of_memory.set(true);
            if !matches!(step, Step::Fetch { .. } | Step::Clone { .. }) {
                self.report_failure(status, stderr);
                return self.fail(bun_errno::SystemErrno::ENOMEM.into());
            }
        }
        if let Err(err) = crate::error::check_memory() {
            return self.fail(err.into());
        }
        // "remote: Repository not found." / "fatal: repository '<url>' does not exist"
        let not_found = !ok
            && matches!(step, Step::Clone { .. })
            && ((strings::contains(stderr, b"remote:")
                && strings::contains(stderr, b"not")
                && strings::contains(stderr, b"found"))
                || strings::contains(stderr, b"does not exist"));
        // `git fetch` exits with 1 when another install updated a ref first. A second fetch finds
        // that ref already up to date, so it has nothing to write.
        let lost_a_ref = matches!(
            step,
            Step::Fetch {
                is_retry: false,
                ..
            }
        ) && matches!(status, Status::Exited(exit) if exit.code == 1);
        // `Fetch` and `Clone` report later, because they hold on to git's output until the last URL
        // has failed.
        if !ok && matches!(step, Step::Log | Step::ListTree(_) | Step::Checkout(_)) {
            self.report_failure(status, stderr);
        }
        let name = for_terminal(BStr::new(&self.name));
        match step {
            Step::Config => {
                // Exit code 1 means that neither setting is configured. Any other failure is
                // treated the same way.
                let configured: &[u8] = if ok { stdout } else { b"" };
                let env = GitEnv::new(Some(configured));
                self.manager().git_env.set(Some(env));
                self.reset_polls();
                if let Err(err) = self.begin() {
                    self.fail(err);
                }
            }
            Step::Fetch { repo, url, .. } => {
                if ok {
                    self.finish_on_pool(Finalize::Repo(repo.into_raw()));
                    return;
                }
                self.reset_polls();
                if !lost_a_ref {
                    self.hold_output(stderr);
                }
                // git exits with 128 when it cannot reach the remote. Any other code, or an error
                // message that names the clone's own folder, means the cached clone is damaged.
                let is_damaged = matches!(status, Status::Exited(exit) if !matches!(exit.code, 0 | 128))
                    || strings::contains(stderr, &bare_repo_folder_name(self.task().id));
                let next = if lost_a_ref {
                    self.spawn_fetch(repo, &url, true)
                } else if is_damaged {
                    drop(repo);
                    self.urls.with_mut(|urls| urls.push(url));
                    self.spawn_clone(true)
                } else if !self.urls.get().is_empty() {
                    self.fetch_next(repo)
                } else {
                    self.report_failure(status, &self.clone_output.take());
                    self.log_failure(format_args!("\"git fetch\" for \"{}\" failed", name));
                    Err(Error::InstallFailed)
                };
                if let Err(err) = next {
                    self.fail(err);
                }
            }
            Step::Clone { url, replaces } => {
                if ok {
                    let staging = self.staging.take().expect("clone has a staging folder");
                    self.finish_on_pool(Finalize::PublishRepo(staging, url, replaces));
                    return;
                }
                self.hold_output(stderr);
                if !self.urls.get().is_empty() {
                    // Try the next URL form (ssh after https), even after "not found": hosts also
                    // say that about a private repository that the login cannot access.
                    self.staging.set(None);
                    self.reset_polls();
                    if let Err(err) = self.spawn_clone(replaces) {
                        self.fail(err);
                    }
                } else {
                    self.report_failure(status, &self.clone_output.take());
                    self.log_failure(format_args!("\"git clone\" for \"{}\" failed", name));
                    self.fail(if not_found {
                        Error::RepositoryNotFound
                    } else {
                        Error::InstallFailed
                    });
                }
            }
            Step::Log => {
                let commit = strings::trim(stdout, b" \t\r\n");
                // With `--ignore-missing`, git prints nothing and exits with 0 if no HEAD resolves.
                self.finish_commit((ok && !commit.is_empty()).then(|| commit.to_vec()));
            }
            Step::ListTree(git_dir) => {
                if ok {
                    self.reset_polls();
                    if let Err(err) = self.spawn_checkout(&git_dir, stdout.to_vec()) {
                        self.fail(err);
                    }
                } else {
                    self.log_failure(format_args!("\"git ls-tree\" for \"{}\" failed", name));
                    self.fail(Error::InstallFailed);
                }
            }
            Step::Checkout(tree) => {
                if ok {
                    let staging = self.staging.take().expect("checkout has a staging folder");
                    self.finish_on_pool(Finalize::PublishCheckout(staging, tree));
                } else {
                    // An older git prints "git: 'restore' is not a git command."
                    if strings::contains(stderr, b"'restore'") {
                        bun_core::note!("git dependencies need git 2.24 or newer");
                    }
                    self.log_failure(format_args!("\"git restore\" for \"{}\" failed", name));
                    self.fail(Error::InstallFailed);
                }
            }
        }
    }

    /// Mirrors git's stderr and termination kind, which name the cause.
    fn report_failure(&self, status: &Status, stderr: &[u8]) {
        let is_required = self.is_required();
        // `--silent` drops warnings.
        if !is_required && self.manager().options.log_level.is_silent() {
            return;
        }
        let cause = match (status, self.read_error.take()) {
            (_, Some(err)) => format!("reading the output of git failed: {err}"),
            (Status::Exited(exit), None) => format!("git failed with exit code {}", exit.code),
            (Status::Signaled(sig), None) => format!("git failed with signal {sig}"),
            (Status::Err(err), None) => format!("spawning git failed: {err}"),
            (Status::Running, None) => "git failed with unknown status".to_owned(),
        };
        if is_required {
            bun_core::err_generic!("{}", cause);
        } else {
            bun_core::warn!("{}", cause);
        }
        if !stderr.is_empty() {
            let ew = Output::error_writer();
            let _ = ew.print(format_args!(
                "{}",
                bun_core::fmt::EscapeControlCharsMultiline(bun_core::fmt::redacted(BStr::new(
                    stderr
                )))
            ));
            if stderr.last() != Some(&b'\n') {
                let _ = ew.write_all(b"\n");
            }
        }
        Output::flush();
    }

    /// Fails the task with `err`.
    fn fail(&self, err: Error) {
        if self.ran_out_of_memory.get() {
            bun_sys::note_out_of_memory(bun_sys::Tag::waitpid);
        }
        if matches!(self.task().job, Job::GitCommit { .. }) {
            self.finish_commit(None);
        } else {
            let staging = self.staging.take();
            self.finish_on_pool(Finalize::Failed { staging, err });
        }
    }

    /// Drops the owning ref: the process handle and readers are torn down on
    /// this (the event loop's) thread, and the git slot is free again.
    fn release(&self) -> Unique<Task::Task> {
        let task = self.task;
        drop(self.owner.take().expect("git runner finished twice"));
        // SAFETY: the one that `start` got, and this line is reached once.
        unsafe { Unique::from_raw(task) }
    }

    /// Hands a clone or checkout task to the thread pool for `finalize`.
    /// `Task::callback` pushes the task onto `resolve_tasks`.
    fn finish_on_pool(&self, finalize: Finalize) {
        let mut task = self.release();
        debug_assert!(!matches!(task.job, Job::GitCommit { .. }));
        task.git_finalize = Some(finalize);
        THREAD_POOL.schedule(task.into_batch());
    }

    /// Hands the finished commit lookup to `resolve_tasks`.
    fn finish_commit(&self, found: Option<Vec<u8>>) {
        let mut task = self.release();
        let Job::GitCommit { sha, .. } = &mut task.job else {
            unreachable!("not a commit task");
        };
        match found {
            Some(found) => {
                *sha = found;
                task.status = Task::Status::Success;
            }
            None => task.status = Task::Status::Fail,
        }
        INBOX.resolve_tasks.push(task);
        INBOX.wake();
    }
}

bun_spawn::link_impl_ProcessExit! {
    InstallGit for GitSubprocess => |this| {
        // SAFETY: `this` is the live runner installed via `set_exit_owner`.
        on_process_exit(status, rusage) =>
            RefPtr::init_ref(this).on_process_exit(status, rusage),
    }
}
