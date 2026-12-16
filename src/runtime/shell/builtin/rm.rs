use core::cell::Cell;
use std::sync::OnceLock;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};

use bun_core::{ZBox, ZStr, strings};
use bun_event_loop::AnyTaskWithExtraContext::MiniTask;
use bun_paths::Path;
use bun_ptr::{AliasableBox, BackRef, RefPtr, VecCellExt as _};
use bun_sys::{E, File, Maybe, dir_iterator};

use crate::node::fs::{
    find_embedded_shell_folder, forget_shell_operand, is_on_disk_at, note_found_on_disk,
};
use crate::shell::builtin::{Arg, BadFlag, Builtin, Kind, split_flags};
use crate::shell::builtins::batch::Batch;
use crate::shell::interpreter::{
    Interpreter, NodeId, ShellInterpreterPtr, ShellTask, WorkPoolTask, names_two_files,
    shell_openat,
};
use crate::shell::yield_::Yield;

const USAGE: &[u8] = b"usage: rm [-f | -i] [-dIPRrvWx] file ...\n       unlink [--] file\n";
const ROOT_RULE: &str = "the root and what is directly in it may not be removed";

#[derive(Clone, Copy, Default)]
pub(crate) struct Opts {
    /// `-f`, `--force` — ignore nonexistent files and arguments, never prompt.
    pub(crate) force: bool,
    /// `-i`, `-I`, `--interactive`
    interactive: bool,
    /// `-r`, `-R`, `--recursive`
    pub(crate) recursive: bool,
    /// `-v`, `--verbose`
    pub(crate) verbose: bool,
    /// `-d`, `--dir` — remove empty directories without `-r`.
    pub(crate) remove_empty_dirs: bool,
}

impl Opts {
    fn parse<'a>(&mut self, flag: &'a [u8]) -> Result<(), BadFlag<'a>> {
        match flag {
            b"--preserve-root" | b"--no-preserve-root" => {}
            b"--recursive" => self.recursive = true,
            b"--verbose" => self.verbose = true,
            b"--dir" => self.remove_empty_dirs = true,
            b"--interactive=never" => self.interactive = false,
            b"--interactive=once" | b"--interactive=always" => self.interactive = true,
            [_, b'-', ..] => return Err(BadFlag::Illegal(b"-")),
            [] => {}
            [_, letters @ ..] => {
                for ch in letters {
                    match ch {
                        b'f' => (self.force, self.interactive) = (true, false),
                        b'r' | b'R' => self.recursive = true,
                        b'v' => self.verbose = true,
                        b'd' => self.remove_empty_dirs = true,
                        b'i' | b'I' => self.interactive = true,
                        _ => return Err(BadFlag::Illegal(letters)),
                    }
                }
            }
        }
        Ok(())
    }
}

pub(crate) fn start(interp: &mut Interpreter, cmd: NodeId, args: &[Arg]) -> Yield {
    note_found_on_disk();
    let (flags, paths) = split_flags(args);
    let mut opts = Opts::default();
    if let Err(flag) = flags.iter().try_for_each(|flag| opts.parse(flag)) {
        return Builtin::fail_flag(interp, cmd, flag);
    }
    if paths.is_empty() {
        return Builtin::fail_usage(interp, cmd, USAGE);
    }
    if opts.interactive {
        return Builtin::fail(interp, cmd, format_args!("\"-i\" is not supported yet"));
    }

    // Check that none of the paths will delete the root.
    let cwd_path = Builtin::shell(interp, cmd).cwd();
    for path in paths {
        let resolved = match bun_paths::is_absolute(path) {
            true => Path::from(path),
            false => Path::join(&[cwd_path, path]),
        };
        // A root, or what is directly in `/`.
        if (Path::resolve(&[resolved.as_bytes()]).dirname()).is_none_or(|parent| parent.len() == 1)
        {
            let resolved = bstr::BStr::new(resolved.as_bytes());
            return Builtin::fail(
                interp,
                cmd,
                format_args!("\"{resolved}\" may not be removed\n"),
            );
        }
    }

    Batch::start(interp, cmd, paths.len());
    let bltn = Builtin::of(interp, cmd);
    let (stop, running) = (BackRef::new(&bltn.stop), BackRef::new(&bltn.running));
    let cwd = Builtin::cwd(interp, cmd);
    for path in paths {
        ShellRmTask::schedule(interp, cmd, opts, path, cwd, stop, running);
    }
    Yield::suspended()
}

fn on_shell_rm_task_done(interp: &mut Interpreter, mut task: Box<ShellRmTask>) -> Yield {
    let cmd = task.cmd;
    let task_err = task.err.get_mut().take();
    let operand = task.operand.as_bytes();
    if let Some(rule) = task.refusal.get() {
        let operand = bstr::BStr::new(operand);
        let err = Kind::Rm.message(format_args!("\"{operand}\": {rule}\n"));
        drop(task);
        return Batch::report(interp, cmd, Some(err), Vec::new());
    }
    let (is_recursive, was_on_disk) = (task.opts.recursive, task.was_on_disk);
    let cwd = Builtin::shell(interp, cmd).cwd();
    let find_folder = || find_embedded_shell_folder(cwd, operand).filter(|_| !is_recursive);
    let task_err = task_err.or_else(find_folder);
    if task_err.is_none() {
        forget_shell_operand(cwd, operand, was_on_disk);
    }
    drop(task);
    let err = task_err.map(|e| Kind::Rm.task_error(&e));
    Batch::report(interp, cmd, err, Vec::new())
}

// ──────────────────────────────────────────────────────────────────────────
// ShellRmTask — per-filepath-arg recursive delete tree
// ──────────────────────────────────────────────────────────────────────────

/// On Windows we allow posix path separators, but `path.join` uses the
/// platform separator: `foo/bar` + `baz` → `foo/bar\baz`. Detect which path
/// separator the user is using and prefer that. If both are used, pick the
/// first one.
#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum JoinStyle {
    Posix,
    Windows,
}

impl JoinStyle {
    fn from_path(p: &[u8]) -> JoinStyle {
        if cfg!(unix) {
            return JoinStyle::Posix;
        }
        let backslash = strings::index_of_char_usize(p, b'\\').unwrap_or(usize::MAX);
        let forwardslash = strings::index_of_char_usize(p, b'/').unwrap_or(usize::MAX);
        if forwardslash <= backslash {
            JoinStyle::Posix
        } else {
            JoinStyle::Windows
        }
    }
}

/// What `unlink` made of a path.
enum Unlinked {
    Done,
    IsDir,
    #[cfg(not(any(target_os = "linux", target_os = "android")))]
    NotEmpty,
}

enum DirTaskKind {
    Root(AliasableBox<ShellRmTask>),
    Child {
        parent: ParentTask,
        task_manager: *const ShellRmTask,
        path: ZBox,
    },
}

/// Shared across threads: only the refcount may be accessed until this is the last ref.
struct ParentTask(RefPtr<DirTask>);

impl DirTaskKind {
    fn task_manager(&self) -> &ShellRmTask {
        match self {
            DirTaskKind::Root(task_manager) => task_manager,
            // SAFETY: the `Root` owns the task and outlives its descendants, each of which owns a ref to its parent.
            DirTaskKind::Child { task_manager, .. } => unsafe { &**task_manager },
        }
    }

    fn path(&self) -> &ZStr {
        match self {
            DirTaskKind::Root(task_manager) => &task_manager.operand,
            DirTaskKind::Child { path, .. } => path,
        }
    }
}

/// One per filepath argument; tracks the cross-thread error state.
pub(crate) struct ShellRmTask {
    pub(crate) cmd: NodeId,
    pub(crate) opts: Opts,
    pub(crate) cwd: bun_sys::Fd,
    operand: ZBox,
    /// [`Builtin::stop`]
    pub(crate) error_signal: BackRef<AtomicBool>,
    /// [`Builtin::running`]: a [`DirTask`] with something to print reports too.
    running: BackRef<AtomicUsize>,
    /// First error hit by any worker thread. Mutex-wrapped so [`handle_err`]
    /// can take `&self` without an interior `&mut` cast.
    pub(crate) err: bun_threading::Guarded<Option<bun_sys::Error>>,
    /// The rule that the operand breaks. As in POSIX, the other operands go on, so it is not an `err`.
    refusal: OnceLock<&'static str>,
    pub(crate) join_style: JoinStyle,
    was_on_disk: bool,
    pub task: ShellTask,
}

/// One per directory in the recursive walk.
#[derive(bun_ptr::ThreadSafeRefCounted)]
pub(crate) struct DirTask {
    /// One ref for itself and one per child. The thread that releases the last one finishes the task.
    ref_count: bun_ptr::ThreadSafeRefCount<Self>,
    /// Taken by `post_run`.
    kind: Option<DirTaskKind>,
    deleted_entries: Cell<Vec<u8>>,
    /// A copy of `ShellTask::interp` for the verbose write, which can run after the [`ShellRmTask`] is freed.
    interp: ShellInterpreterPtr,
    cmd: NodeId,
    /// Intrusive node for the verbose-write bounce-back to the main thread.
    pub(crate) concurrent_task: bun_event_loop::EventLoopTask,
    /// Intrusive node for the thread-pool dispatch.
    pub(crate) work_task: WorkPoolTask,
}

impl ShellRmTask {
    /// Not a `PoolTask`: the `DirTask` tree posts it back, in [`DirTask::post_run`].
    fn schedule(
        interp: &Interpreter,
        cmd: NodeId,
        opts: Opts,
        root_path: &[u8],
        cwd: bun_sys::Fd,
        error_signal: BackRef<AtomicBool>,
        running: BackRef<AtomicUsize>,
    ) {
        let this = AliasableBox::new(ShellRmTask {
            cmd,
            opts,
            cwd,
            operand: ZBox::from_bytes(root_path),
            error_signal,
            running,
            err: bun_threading::Guarded::new(None),
            refusal: OnceLock::new(),
            join_style: JoinStyle::from_path(root_path),
            was_on_disk: !root_path.is_empty() && is_on_disk_at(cwd, root_path),
            task: ShellTask::new(interp),
        });
        DirTask::schedule(DirTaskKind::Root(this), interp.owner(), cmd);
    }

    fn is_stopped(&self) -> bool {
        self.error_signal.load(Ordering::SeqCst)
    }

    /// Spawns a child DirTask for the directory at `path`.
    fn enqueue(&self, parent: &RefPtr<DirTask>, path: ZBox) {
        if self.is_stopped() {
            return;
        }
        let kind = DirTaskKind::Child {
            parent: ParentTask(parent.clone()),
            task_manager: self,
            path,
        };
        DirTask::schedule(kind, self.task.interp, self.cmd);
    }

    fn verbose_deleted(&self, dir_task: &DirTask, path: &[u8]) {
        if !self.opts.verbose {
            return;
        }
        let entries = &dir_task.deleted_entries;
        if entries.len() == 0 {
            self.running.fetch_add(1, Ordering::SeqCst);
        }
        entries.extend_from_slice(path);
        entries.extend_from_slice(b"\n");
    }

    /// `-f` passes over what is not there.
    fn forgive(&self, dir_task: &DirTask, path: &ZStr, e: &bun_sys::Error) -> Maybe<()> {
        if e.get_errno() != E::ENOENT || !self.opts.force {
            return Err(e.with_path(path));
        }
        self.verbose_deleted(dir_task, path);
        Ok(())
    }

    fn join_in_style(&self, parent: &[u8], name: &[u8]) -> Path {
        let mut path = Path::join(&[parent, name]);
        if self.join_style == JoinStyle::Posix {
            bun_paths::to_portable_in_place(path.as_mut_slice());
        }
        path
    }

    /// A relative path is not normalized.
    fn join(parent: &[u8], name: &[u8]) -> ZBox {
        if bun_paths::is_absolute(parent) {
            return Path::join(&[parent, name]).to_zbox();
        }
        let mut path = Path::from(parent);
        path.push(name);
        path.to_zbox()
    }

    fn refuse(&self, rule: &'static str) {
        self.refusal.get_or_init(|| rule);
    }

    fn refuse_dot_or_dot_dot(&self, dir_task: &DirTask, path: &ZStr) -> Maybe<()> {
        // No system unlinks these names. The error tells `-f` whether the parent is there.
        if let Err(e) = bun_sys::unlinkat(self.cwd, path)
            && !matches!(e.get_errno(), E::EISDIR | E::EPERM | E::EINVAL)
        {
            return self.forgive(dir_task, path, &e);
        }
        self.refuse("\".\" and \"..\" may not be removed");
        Ok(())
    }

    /// The walk normalizes paths, but after a symlink `..` is the parent of its target. Windows resolves `..` in the text.
    fn normalizes_to_another_dir(&self, operand: &[u8]) -> bool {
        let is_dot_dot = |path: &&[u8]| bun_paths::basename(path) == b"..";
        let Some(up) = bun_paths::ancestors(operand).find(is_dot_dot) else {
            return false;
        };
        let is_link = |path: &[u8]| {
            bun_sys::lstatat(self.cwd, &Path::from(path))
                .is_ok_and(|stat| bun_sys::S::ISLNK(stat.st_mode as _))
        };
        let mut steps_up = 0usize;
        let has_dot_dot_after_link = bun_paths::ancestors(up).any(|path| {
            match bun_paths::basename(path) {
                b".." => steps_up += 1,
                b"." | b"" => {}
                _ if steps_up == 0 => {}
                _ => {
                    steps_up -= 1;
                    return is_link(path);
                }
            }
            false
        });
        // A filesystem without inode numbers reports `st_ino == 0`.
        let id = |path: Path| {
            let stat = bun_sys::fstatat(self.cwd, &path).ok()?;
            (stat.st_ino != 0).then_some((stat.st_dev, stat.st_ino))
        };
        let has_same_id =
            |path| id(Path::from(path)).is_some_and(|it| id(Path::join(&[path])) == Some(it));
        // Two bind mounts of a directory have one id, but can have different mounts below them.
        let real_path = |path: Path| {
            let flags = bun_sys::O::DIRECTORY | bun_sys::O::RDONLY;
            let dir = File::from_fd(shell_openat(self.cwd, &path, flags, 0).ok()?);
            let mut buf = bun_paths::path_buffer_pool::get();
            Some(bun_sys::get_fd_path(dir.fd(), &mut buf).ok()?.to_vec())
        };
        let is_same_dir = |path| {
            has_same_id(path)
                && real_path(Path::from(path))
                    .is_some_and(|it| real_path(Path::join(&[path])) == Some(it))
        };
        has_dot_dot_after_link && !is_same_dir(up) && !is_same_dir(operand)
    }

    /// What can't be compared is passed over: a sandbox can deny a stat, and a filesystem can lack inode numbers.
    fn is_root(&self, stat: Maybe<bun_sys::Stat>) -> bool {
        let id = |stat: Maybe<bun_sys::Stat>| {
            let stat = stat.ok().filter(|stat| stat.st_ino != 0)?;
            Some((stat.st_dev, stat.st_ino))
        };
        id(stat).is_some_and(|it| id(bun_sys::fstatat(self.cwd, &Path::from(b"/"))) == Some(it))
    }

    /// The rule of [`start`] for an operand whose text hides the root behind a symlink or a bind mount.
    fn is_in_root(&self, operand: &[u8]) -> bool {
        let parent = bun_paths::dirname(operand).filter(|parent| !parent.is_empty());
        self.is_root(bun_sys::fstatat(
            self.cwd,
            &Path::from(parent.unwrap_or(b".")),
        ))
    }

    /// That rule for the opened operand, which can be a bind mount, or a symlink with a trailing slash.
    fn is_root_or_in_root(&self, dir: &File) -> bool {
        self.is_root(bun_sys::fstatat(dir.fd(), &Path::from(b"..")))
            || self.is_root(bun_sys::fstat(dir.fd()))
    }

    /// Removes what takes no walk. `Some` is the directory to walk.
    fn remove_or_open(&self, dir_task: &DirTask, path: &ZStr) -> Maybe<Option<File>> {
        let is_operand = matches!(dir_task.kind(), DirTaskKind::Root(_));
        // NT opens the working directory for an empty name.
        if cfg!(windows) && path.is_empty() {
            let missing = bun_sys::Error::from_code(E::ENOENT, bun_sys::Tag::unlink);
            return self.forgive(dir_task, path, &missing).map(|()| None);
        }
        if names_two_files(path) {
            return Err(bun_sys::Error::from_code(E::EINVAL, bun_sys::Tag::unlink).with_path(path));
        }
        let removes_dirs = self.opts.recursive || self.opts.remove_empty_dirs;
        if is_operand && removes_dirs && matches!(bun_paths::basename(path), b"." | b"..") {
            return self.refuse_dot_or_dot_dot(dir_task, path).map(|()| None);
        }
        if cfg!(unix) && is_operand && self.is_in_root(path) {
            self.refuse(ROOT_RULE);
            return Ok(None);
        }
        if is_operand && let Unlinked::Done = self.remove_entry_file(dir_task, path)? {
            return Ok(None);
        }

        if !self.opts.recursive {
            if self.opts.remove_empty_dirs {
                match bun_sys::rmdirat(self.cwd, path) {
                    Ok(()) => {
                        self.verbose_deleted(dir_task, path);
                        return Ok(None);
                    }
                    Err(e) if e.get_errno() == E::ENOTDIR => {
                        if let Unlinked::Done = self.remove_entry_file(dir_task, path)? {
                            return Ok(None);
                        }
                    }
                    Err(e) => return self.forgive(dir_task, path, &e).map(|()| None),
                }
            }
            return Err(bun_sys::Error::from_code(E::EISDIR, bun_sys::Tag::TODO).with_path(path));
        }

        // Before the open, which fails if another operand has removed the link meanwhile.
        if cfg!(unix) && is_operand && self.normalizes_to_another_dir(path) {
            // An empty directory takes no walk.
            match bun_sys::rmdirat(self.cwd, path) {
                Ok(()) => self.verbose_deleted(dir_task, path),
                Err(e) if e.get_errno() == E::ENOENT => self.forgive(dir_task, path, &e)?,
                Err(_) => self.refuse("\"..\" after a symbolic link is not supported"),
            }
            return Ok(None);
        }

        // The entry was classified as a directory before this open (readdir
        // type, or unlinkat returning EISDIR/EPERM). NOFOLLOW keeps a symlink
        // swapped in between classification and open from redirecting the
        // recursive delete into an unrelated tree (same as Dir::delete_tree).
        let flags = bun_sys::O::DIRECTORY | bun_sys::O::RDONLY | bun_sys::O::NOFOLLOW;
        match shell_openat(self.cwd, path, flags, 0) {
            Ok(fd) => Ok(Some(File::from_fd(fd))),
            Err(e) if e.get_errno() == E::ENOTDIR => {
                self.remove_entry_file(dir_task, path).map(|_| None)
            }
            Err(e) => self.forgive(dir_task, path, &e).map(|()| None),
        }
    }

    /// Returns the directory to remove after its children.
    fn remove_entry(&self, dir_task: &RefPtr<DirTask>) -> Maybe<Option<File>> {
        let path = dir_task.kind().path();
        let Some(dir) = self.remove_or_open(dir_task, path)? else {
            return Ok(None);
        };

        let is_operand = matches!(dir_task.kind(), DirTaskKind::Root(_));
        if cfg!(unix) && is_operand && self.is_root_or_in_root(&dir) {
            self.refuse(ROOT_RULE);
            return Ok(None);
        }

        if self.is_stopped() {
            return Ok(None);
        }

        let mut iterator = dir_iterator::iterate(dir.fd());
        let mut i: usize = 0;
        let loop_result: Maybe<()> = loop {
            let current = match iterator.next() {
                // Another operand has removed the directory.
                Err(e) if e.get_errno() == E::ENOENT && self.opts.force => break Ok(()),
                Err(e) => break Err(e.with_path(path)),
                Ok(None) => break Ok(()),
                Ok(Some(ent)) => ent,
            };
            // TODO this seems bad maybe better to listen to kqueue/epoll event
            if (i & 3) == 0 && self.is_stopped() {
                break Ok(());
            }
            i += 1;
            let name = current.name.slice_u8();
            if current.kind() == bun_sys::EntryKind::Directory {
                self.enqueue(dir_task, Self::join(path, name));
                continue;
            }
            let file_path = self.join_in_style(path, name);
            match self.remove_entry_file(dir_task, &file_path) {
                Ok(Unlinked::Done) => {}
                Ok(_) => self.enqueue(dir_task, file_path.to_zbox()),
                Err(e) => break Err(e),
            }
        };

        if let Err(e) = loop_result {
            self.handle_err(e);
        }
        Ok(Some(dir))
    }

    fn remove_entry_dir(&self, dir_task: &DirTask, dir: File) -> Maybe<()> {
        if self.is_stopped() {
            return Ok(());
        }

        // Close BEFORE deleting on Windows.
        if cfg!(windows) {
            drop(dir);
        }

        let path = dir_task.kind().path();
        match bun_sys::rmdirat(self.cwd, path) {
            Ok(()) => self.verbose_deleted(dir_task, path),
            Err(e) if e.get_errno() == E::ENOENT => self.forgive(dir_task, path, &e)?,
            Err(e) => return Err(e),
        }
        Ok(())
    }

    /// Never returns `IsDir`.
    fn remove_entry_dir_after_children(&self, dir_task: &DirTask) -> Maybe<Unlinked> {
        let path = dir_task.kind().path();
        loop {
            match bun_sys::rmdirat(self.cwd, path) {
                Ok(()) => {
                    self.verbose_deleted(dir_task, path);
                    return Ok(Unlinked::Done);
                }
                Err(e) if e.get_errno() == E::ENOTDIR => {}
                Err(e) => return self.forgive(dir_task, path, &e).map(|()| Unlinked::Done),
            }
            match self.remove_entry_file(dir_task, path)? {
                Unlinked::IsDir => {}
                unlinked => return Ok(unlinked),
            }
        }
    }

    fn remove_entry_file(&self, dir_task: &DirTask, path: &ZStr) -> Maybe<Unlinked> {
        let Err(e) = bun_sys::unlinkat(self.cwd, path) else {
            self.verbose_deleted(dir_task, path);
            return Ok(Unlinked::Done);
        };
        match e.get_errno() {
            E::EISDIR => Ok(Unlinked::IsDir),
            // What these systems say of a directory, and of a file that may not be removed.
            #[cfg(not(any(target_os = "linux", target_os = "android")))]
            E::EPERM => {
                if !self.opts.recursive && !self.opts.remove_empty_dirs {
                    return Ok(Unlinked::IsDir);
                }
                let Err(as_dir) = bun_sys::rmdirat(self.cwd, path) else {
                    self.verbose_deleted(dir_task, path);
                    return Ok(Unlinked::Done);
                };
                match as_dir.get_errno() {
                    E::ENOTEMPTY => Ok(Unlinked::NotEmpty),
                    E::ENOTDIR => Err(e.with_path(path)),
                    _ => Err(as_dir.with_path(path)),
                }
            }
            _ => self.forgive(dir_task, path, &e).map(|()| Unlinked::Done),
        }
    }

    fn handle_err(&self, err: bun_sys::Error) {
        let mut slot = self.err.lock();
        if slot.is_none() {
            *slot = Some(err);
            self.error_signal.store(true, Ordering::SeqCst);
        }
    }
}

// ── DirTask ────────────────────────────────────────────────────────────────

impl DirTask {
    fn schedule(kind: DirTaskKind, interp: ShellInterpreterPtr, cmd: NodeId) {
        let this = RefPtr::new(DirTask {
            ref_count: bun_ptr::ThreadSafeRefCount::init(),
            kind: Some(kind),
            deleted_entries: Cell::default(),
            interp,
            cmd,
            concurrent_task: Default::default(),
            work_task: WorkPoolTask {
                node: Default::default(),
                callback: DirTask::work_pool_callback,
            },
        });
        // SAFETY: the callback reclaims the ref with `from_raw`. See `ParentTask` for the shared parent.
        unsafe {
            bun_threading::work_pool::WorkPool::schedule(&raw mut (*this.into_raw()).work_task)
        };
    }

    fn kind(&self) -> &DirTaskKind {
        self.kind.as_ref().expect("set until post_run")
    }

    unsafe fn work_pool_callback(task: *mut WorkPoolTask) {
        // SAFETY: from `into_raw` in `schedule`.
        let this = unsafe { RefPtr::from_raw(bun_core::from_field_ptr!(DirTask, work_task, task)) };
        let dir = this.kind().task_manager().remove_entry(&this);
        let Some(this) = Self::into_inner(this) else {
            return;
        };
        let result = match dir {
            Ok(Some(dir)) => this.kind().task_manager().remove_entry_dir(&this, dir),
            removed => removed.map(drop),
        };
        this.post_run(result);
    }

    /// `Some` for the last ref, like `Arc::into_inner`.
    fn into_inner(this: RefPtr<Self>) -> Option<Box<Self>> {
        // SAFETY: `RefPtr::new` allocated the task as a `Box`, and this is the last ref.
        Some(unsafe { bun_core::heap::take(this.drop_unless_last()?.into_raw()) })
    }

    fn post_run(mut self: Box<Self>, result: Maybe<()>) {
        let kind = self.kind.take().expect("set until post_run");
        let tm = kind.task_manager();
        if let Err(e) = result {
            tm.handle_err(e);
        }
        // Post first: releasing the parent can finish the root, which drops the poster.
        if !self.deleted_entries.get_mut().is_empty() {
            let poster = tm.task.poster.as_ref().expect("held on the pool");
            poster.post_intrusive(self, |me| &mut me.concurrent_task);
        } else {
            drop(self);
        }

        match kind {
            // The last child to finish deletes the parent directory.
            DirTaskKind::Child { parent, path, .. } => {
                drop(path);
                if let Some(parent) = Self::into_inner(parent.0) {
                    parent.delete_after_waiting_for_children();
                }
            }
            DirTaskKind::Root(tm) => {
                let mut tm = tm.into_box();
                let poster = tm.task.take_poster();
                poster.post_intrusive(tm, |tm| &mut tm.task.concurrent_task);
            }
        }
    }

    fn delete_after_waiting_for_children(self: Box<Self>) {
        let tm = self.kind().task_manager();
        let result = if tm.is_stopped() {
            Ok(Unlinked::Done)
        } else {
            tm.remove_entry_dir_after_children(&self)
        };
        // TODO: this task's own count is never released: no child is the last, and `rm` hangs.
        #[cfg(not(any(target_os = "linux", target_os = "android")))]
        if let Ok(Unlinked::NotEmpty) = result {
            let this = core::mem::ManuallyDrop::new(RefPtr::from(self));
            let kind = this.kind();
            return kind.task_manager().enqueue(&this, kind.path().to_zbox());
        }
        self.post_run(result.map(drop));
    }
}

impl bun_event_loop::BoxedTask for ShellRmTask {
    const TAG: bun_event_loop::TaskTag = bun_event_loop::task_tag::ShellRmTask;
    fn release_unrun(self: Box<Self>) {}
    /// See [`ShellTask`]: a step of a shell script always runs.
    fn context(&self) -> bun_event_loop::ContextId {
        bun_event_loop::ContextId::NONE
    }
}

impl MiniTask for ShellRmTask {
    fn run_from_main_thread(self: Box<Self>) {
        // SAFETY: the interpreter is live (see `ShellTask::interp`), and this runs on its thread.
        let interp = unsafe { self.task.interp.get() };
        interp.resume(|interp| on_shell_rm_task_done(interp, self));
    }
}

impl bun_event_loop::BoxedTask for DirTask {
    const TAG: bun_event_loop::TaskTag = bun_event_loop::task_tag::ShellRmDirTask;
    fn release_unrun(self: Box<Self>) {}
    /// See [`ShellTask`]: a step of a shell script always runs.
    fn context(&self) -> bun_event_loop::ContextId {
        bun_event_loop::ContextId::NONE
    }
}

impl MiniTask for DirTask {
    /// Flush verbose output.
    fn run_from_main_thread(self: Box<Self>) {
        // SAFETY: the interpreter is live (see `DirTask::interp`), and this runs on its thread.
        let interp = unsafe { self.interp.get() };
        interp.resume(|interp| Batch::report(interp, self.cmd, None, self.deleted_entries.take()));
    }
}
