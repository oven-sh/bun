use crate::lockfile::package::PackageColumns as _;

use bstr::BStr;
use std::borrow::Cow;

use bun_ast::{Loc, Log, Range, Source};
use bun_core::ZBox;
use bun_core::ZStr;
use bun_core::bytes_at;
use bun_core::{Global, Output};
use bun_patch::SkipReason;
use bun_paths as path;
use bun_resolver::fs::FileSystem;
use bun_semver::String as SemverString;
use bun_sys::{self as sys, Fd};
use bun_threading::thread_pool::Task as ThreadPoolTask;
use bun_threading::work_pool::OwnedTask;

use crate::cache_publish::StagedEntry;
use crate::package_install::{BUN_TAG, PATCHED_TAG_SUFFIX, write_bun_tag};
use crate::package_manager::{self, INBOX};
use crate::resolution::{Resolution, Tag as ResolutionTag};
use crate::{DependencyID, PackageID, PackageManager, lockfile::Package};

// The directory handle on `ApplyPatch` is a *borrowed view* of the
// process-wide cache directory descriptor. Store the raw `Fd`
// so the task's drop never closes a descriptor it doesn't own. Use
// `Dir::borrow(&fd)` where a `&Dir` is needed.

pub struct PatchTask {
    pub(crate) tempdir: &'static TemporaryDirectory,
    pub(crate) project_dir: &'static [u8],
    pub(crate) callback: Callback,
    pub(crate) task: ThreadPoolTask,
    pub(crate) pre: bool,
    pub(crate) next: bun_threading::Link<PatchTask>,
}

bun_threading::intrusive_work_task!(PatchTask, task);

bun_core::intrusive_field!(PatchTask, next: bun_threading::Link<Self>);

pub enum Callback {
    CalcHash(CalcPatchHash),
    Apply(ApplyPatch),
}

impl Callback {
    /// Panics if the active variant is not `Apply`.
    #[inline]
    pub(crate) fn apply_mut(&mut self) -> &mut ApplyPatch {
        match self {
            Callback::Apply(a) => a,
            _ => unreachable!("PatchTask.callback is not .apply"),
        }
    }
}

pub struct CalcPatchHash {
    pub(crate) patchfile_path: Box<[u8]>,
    pub(crate) name_and_version_hash: u64,

    pub(crate) state: Option<EnqueueAfterState>,

    pub(crate) result: Option<u64>,
    pub(crate) not_found: bool,

    pub(crate) logger: Log,
}

/// Only created for npm packages.
pub struct EnqueueAfterState {
    pub(crate) pkg_id: PackageID,
    pub(crate) dependency_id: DependencyID,
}

pub struct ApplyPatch {
    pub(crate) pkg_id: PackageID,
    pub(crate) patch_hash: u64,

    pub(crate) patchfilepath: Box<[u8]>,
    pub(crate) pkgname: SemverString,
    resolution_tag: ResolutionTag,

    /// Borrowed view of the process-wide cache directory fd (see comment at top of file).
    pub(crate) cache_dir: Fd,
    pub(crate) cache_dir_subpath: ZBox,
    pub(crate) cache_dir_subpath_without_patch_hash: ZBox,

    /// this is non-null if this was called before a Task, for example extracting
    pub(crate) task_id: Option<TaskId>,
    pub(crate) install_context: Option<InstallContext>,
    // dependency_id: ?struct = null,
    pub(crate) logger: Log,
}

pub struct InstallContext {
    pub(crate) dependency_id: DependencyID,
    pub(crate) tree_id: crate::lockfile::tree::Id,
    pub(crate) path: Vec<u8>,
}

/// A relative path in `patchedDependencies` is resolved against the project directory.
fn resolve_patchfile_path(project_dir: &[u8], patchfile_path: &[u8]) -> path::Path {
    let resolve = |spelling: &[u8]| match path::is_absolute(spelling) {
        true => path::Path::join(&[spelling]),
        false => path::Path::join(&[project_dir, spelling]),
    };
    let as_written = resolve(patchfile_path);
    match path::from_portable(patchfile_path) {
        Cow::Owned(converted) if !sys::exists_z(&as_written) => resolve(&converted),
        _ => as_written,
    }
}

/// Returns `None` after logging a parse error. `log` copies the lines it quotes from `source`, so
/// `log` may outlive `source`.
pub(crate) fn parse_patch_source<'a>(
    source: &'a Source<'a>,
    log: &Log,
) -> Option<bun_patch::PatchFile<'a>> {
    let at = |offset: usize| Range {
        loc: Loc {
            start: i32::try_from(offset).unwrap_or(i32::MAX),
        },
        len: 0,
    };
    let patchfile = match bun_patch::parse_patch_file(&source.contents) {
        Ok(patchfile) => patchfile,
        Err(e) => {
            log.add_range_error_fmt(
                Some(source),
                at(e.offset),
                format_args!("failed to parse patchfile: {}", e.err),
            );
            return None;
        }
    };
    for section in &patchfile.skipped {
        let subject = match section.path.map(bun_core::fmt::escape_control_chars) {
            Some(path) => path.to_string(),
            None => "non-patch text".to_owned(),
        };
        log.add_range_warning_fmt_with_notes(
            Some(source),
            at(section.offset),
            Box::new([bun_ast::range_data(
                None,
                Range::NONE,
                "recreate the patch with bun patch, or delete these lines",
            )]),
            format_args!(
                "skipping {}: {}",
                subject,
                if section.reason == SkipReason::BinaryContent {
                    "binary file, content not in patch"
                } else {
                    "no applicable changes"
                },
            ),
        );
    }
    Some(patchfile)
}

/// The first 8 bytes of the patch file's SHA-1, used in the patched package's cache folder name.
pub(crate) fn hash_patch(contents: &[u8]) -> u64 {
    let mut hasher = bun_sha_hmac::sha::hashers::SHA1::init();
    hasher.update(contents);
    let mut digest = [0u8; bun_sha_hmac::sha::hashers::SHA1::DIGEST];
    hasher.r#final(&mut digest);
    u64::from_le_bytes(bytes_at(&digest, 0))
}

/// Exits before any linker runs when a patch file is missing, because the patched package in
/// node_modules may hold the only remaining copy of those changes.
#[cold]
fn crash_on_missing_patch(
    manager: &mut PackageManager,
    patch: &CalcPatchHash,
    log_level: LogLevel,
) -> Result<(), crate::Error> {
    // A `bun patch --commit` of another package still writes its patch file before the exit.
    // Otherwise that patch could be lost too.
    let committed = package_manager::patch_package::write_pending_patch(manager)?;
    if committed.is_some() {
        package_manager::package_json_write_back::flush(manager);
    }
    if log_level != LogLevel::Silent {
        bun_core::pretty_errorln!(
            "<r><red>error<r>: patch file not found: '{}'",
            bun_core::fmt::escape_control_chars(&patch.patchfile_path),
        );
        let keys = crate::update_transitive::patched_dependency_keys(manager);
        if let Some(key) = keys.iter().find(|key| {
            bun_semver::string::Builder::string_hash(key) == patch.name_and_version_hash
        }) {
            bun_core::pretty_errorln!(
                "\nTo recreate it from the patched package in node_modules, run:\n\n  <cyan>bun patch --commit {}<r>\n\nTo install without the patch, remove \"{}\" from \"patchedDependencies\" in package.json",
                bun_core::fmt::escape_control_chars(key),
                bun_core::fmt::escape_control_chars(key),
            );
        }
        if let Some(committed) = committed {
            bun_core::note!(
                "wrote {}, install did not run",
                bun_core::fmt::escape_control_chars(committed.as_bytes()),
            );
        }
    }
    Global::crash();
}

impl OwnedTask for PatchTask {
    fn run(mut self: Box<Self>) {
        // There are no early returns in the body, so the ordering
        // (body → push → wake) is inlined below.
        match &mut self.callback {
            Callback::CalcHash(calc_hash) => {
                calc_hash.result = Self::calc_hash(calc_hash, self.project_dir);
            }
            Callback::Apply(_) => {
                self.apply();
            }
        }
        INBOX.patch_tasks.push(self);
        INBOX.wake();
    }
}

impl PatchTask {
    pub(crate) fn run_from_main_thread(
        &mut self,
        manager: &mut PackageManager,
        log_level: LogLevel,
    ) -> Result<(), crate::Error> {
        let result = match &mut self.callback {
            Callback::CalcHash(calc_hash) => {
                Self::run_from_main_thread_calc_hash(calc_hash, manager, log_level)
            }
            Callback::Apply(apply) => {
                Self::run_from_main_thread_apply(apply);
                Ok(())
            }
        };
        if self.pre {
            let _ = manager
                .pending_pre_calc_hashes
                .fetch_sub(1, core::sync::atomic::Ordering::Relaxed);
        }
        result
    }

    fn run_from_main_thread_apply(apply: &mut ApplyPatch) {
        if apply.logger.has_errors() {
            Output::err_generic(
                "failed to apply patchfile ({})",
                format_args!("{}", BStr::new(&apply.patchfilepath)),
            );
        }
        let _ = apply.logger.print(Output::error_writer());
    }

    fn run_from_main_thread_calc_hash(
        calc_hash: &mut CalcPatchHash,
        manager: &mut PackageManager,
        log_level: LogLevel,
    ) -> Result<(), crate::Error> {
        // TODO only works for npm package
        // need to switch on version.tag and handle each case appropriately
        match calc_hash.result {
            Some(hash) => {
                if let Some(patched) = manager
                    .lockfile
                    .patched_dependencies
                    .get_mut(&calc_hash.name_and_version_hash)
                {
                    patched.set_patchfile_hash(Some(hash));
                } else {
                    panic!("No entry for patched dependency, this is a bug in Bun.");
                }
            }
            None if calc_hash.not_found => {
                crash_on_missing_patch(manager, calc_hash, log_level)?;
            }
            None => {
                if log_level != LogLevel::Silent {
                    if calc_hash.logger.has_errors() {
                        let _ = calc_hash.logger.print(Output::error_writer());
                    } else {
                        Output::err_generic(
                            bun_core::pretty_str!(
                                stderr,
                                "Failed to calculate hash for patch <b>{}<r>"
                            ),
                            format_args!("{}", BStr::new(&calc_hash.patchfile_path)),
                        );
                    }
                }
                Global::crash();
            }
        }

        if let Some(state) = &calc_hash.state {
            let pkg_id = state.pkg_id;
            let dep_id = state.dependency_id;

            let pkg: Package = *manager.lockfile.packages.get(pkg_id.index());
            let pkg_meta_id = pkg.meta.id;
            let pkg_name = pkg.name;
            let name_and_version_hash = calc_hash.name_and_version_hash;
            let dep_behavior = manager.lockfile.buffers.dependencies[dep_id].behavior;

            let mut out_name_and_version_hash: Option<u64> = None;
            let mut out_patchfile_hash: Option<u64> = None;
            manager.set_preinstall_state(pkg_meta_id, PreinstallState::Unknown);
            match manager.determine_preinstall_state(
                &pkg,
                dep_behavior,
                &mut out_name_and_version_hash,
                &mut out_patchfile_hash,
            ) {
                // `--lockfile-only` downloads no tarball, whether or not the package has a patch.
                PreinstallState::Extract
                    if !(manager.options.do_).contains(
                        crate::package_manager_real::options::Do::PREFETCH_RESOLVED_TARBALLS,
                    ) => {}
                PreinstallState::Extract => {
                    let task_id = TaskId::for_npm_package(
                        manager.lockfile.str(&pkg_name),
                        pkg.resolution.npm().version,
                    );
                    debug_assert!(!manager.network_dedupe_map.contains_key(&task_id));

                    let requirement = dep_behavior.requirement();
                    let network_task = match package_manager::generate_network_task_for_tarball(
                        manager,
                        task_id,
                        None,
                        requirement,
                        crate::package_manager_task::Subject::Package {
                            id: pkg_id,
                            reached_by: dep_id,
                        },
                        &pkg,
                    ) {
                        // --offline and not cached: already reported / skipped; nothing to patch
                        Err(crate::network_task::ForTarballError::Offline) => return Ok(()),
                        other => other?.unwrap_or_else(|| unreachable!()),
                    };
                    if manager.get_preinstall_state(pkg_meta_id) == PreinstallState::Extract {
                        manager.set_preinstall_state(pkg_meta_id, PreinstallState::Extracting);
                        package_manager::enqueue_network_task(manager, network_task);
                    }
                }
                PreinstallState::ApplyPatch => {
                    let patch_task = PatchTask::new_apply_patch_hash(
                        manager,
                        pkg_meta_id,
                        out_patchfile_hash.unwrap(),
                        name_and_version_hash,
                    );
                    if manager.get_preinstall_state(pkg_meta_id) == PreinstallState::ApplyPatch {
                        manager.set_preinstall_state(pkg_meta_id, PreinstallState::ApplyingPatch);
                        package_manager::enqueue_patch_task(manager, patch_task);
                    }
                }
                _ => {}
            }
        }
        Ok(())
    }

    // 1. Parse patch file
    // 2. Create temp dir to do all the modifications
    // 3. Copy un-patched pkg into temp dir
    // 4. Apply patches to pkg in temp dir
    // 5. Add bun tag for patch hash
    // 6. rename() newly patched pkg to cache
    pub(crate) fn apply(&mut self) {
        let Callback::Apply(patch) = &mut self.callback else {
            unreachable!()
        };
        let log = &mut patch.logger;

        let dir = self.project_dir;
        let patchfile_path = &patch.patchfilepath;

        // 1. Parse the patch file
        let absolute_patchfile_path: &ZStr = &resolve_patchfile_path(dir, patchfile_path);
        // TODO: can the patch file be anything other than utf-8?

        let patchfile_txt =
            match sys::File::read_from(Fd::cwd(), absolute_patchfile_path.as_bytes()) {
                sys::Result::Ok(txt) => txt,
                sys::Result::Err(e) => {
                    log.add_sys_error(&e, format_args!("failed to read patchfile"));
                    return;
                }
            };
        let source = Source::init_path_string_owned(&patchfile_path[..], patchfile_txt);
        let Some(patchfile) = parse_patch_source(&source, log) else {
            return;
        };

        // 2. Create temp dir to do all the modifications
        let mut tmpname_buf = [0u8; 1024];
        let tempdir_name =
            match FileSystem::tmpname(b"tmp", &mut tmpname_buf, bun_core::fast_random()) {
                Ok(name) => name,
                // max len is 1+16+1+8+3, well below 1024
                Err(_no_space_left) => unreachable!(),
            };

        let system_tmpdir = self.tempdir.handle.fd();
        let staging = StagedEntry::new(system_tmpdir, tempdir_name);

        // 3. copy the unpatched files into temp dir
        let unpatched: &ZStr = patch.cache_dir_subpath_without_patch_hash.as_zstr();
        let mut files = PackageFiles {
            cache_dir: patch.cache_dir,
            cache_dir_path: &self.tempdir.cache.path,
            cache_dir_subpath: unpatched,
            #[cfg(windows)]
            destination_dir_path: &self.tempdir.path,
            destination_dir_subpath: tempdir_name,
        };
        let copied = files.install(
            crate::package_install::Staging::Off,
            true,
            sys::Dir::borrow(&system_tmpdir),
            InstallMethod::Copyfile,
            patch.resolution_tag,
            None,
        );

        match copied.report() {
            InstallResult::Success => {}
            InstallResult::Failure(reason) => {
                log.add_error_fmt_opts(
                    format_args!(
                        "{} while executing step: {}",
                        reason.err.name(),
                        BStr::new(reason.step.name())
                    ),
                    Default::default(),
                );
                return;
            }
        }

        {
            let patch_pkg_dir = match sys::openat(
                system_tmpdir,
                tempdir_name,
                sys::O::RDONLY | sys::O::DIRECTORY,
                0,
            ) {
                sys::Result::Ok(fd) => sys::Dir::from_fd(fd),
                sys::Result::Err(e) => {
                    log.add_sys_error(
                        &e,
                        format_args!(
                            "failed to open the temporary folder to apply the patch to {}",
                            bun_core::fmt::for_terminal(BStr::new(unpatched.as_bytes()))
                        ),
                    );
                    return;
                }
            };

            let unpatched_tag = sys::File::read_from(&patch_pkg_dir, BUN_TAG);

            // 4. apply patch
            if let Err(e) = patchfile.apply(patch_pkg_dir.fd()) {
                log.add_error_fmt_opts(
                    format_args!("failed to apply the patch file: {}", e),
                    Default::default(),
                );
                return;
            }

            // 5. Add bun tag
            let mut buntagbuf = crate::BuntagHashBuf::default();
            let len = crate::buntaghashbuf_make(&mut buntagbuf, patch.patch_hash).len();
            let buntag_zstr = ZStr::from_buf(&buntagbuf, len);
            let tagged = match unpatched_tag {
                Ok(mut tag) => {
                    if matches!(
                        patch.resolution_tag,
                        crate::ResolutionTag::Npm | crate::ResolutionTag::Github
                    ) {
                        tag.extend_from_slice(PATCHED_TAG_SUFFIX);
                    }
                    // In place, because Windows cannot delete a file that a virus scanner has open.
                    let flags = sys::O::WRONLY | sys::O::TRUNC | sys::O::NOFOLLOW | sys::O::CLOEXEC;
                    let name = path::Path::from(BUN_TAG);
                    match sys::File::openat(patch_pkg_dir.fd(), &name, flags, 0) {
                        Ok(file) => file.write_all(&tag),
                        Err(_) => write_bun_tag(&patch_pkg_dir, &name, &tag),
                    }
                }
                Err(_) => patch_pkg_dir.delete_tree(BUN_TAG),
            };
            if let Err(e) =
                tagged.and_then(|()| sys::File::write_file(&patch_pkg_dir, buntag_zstr, b""))
            {
                log.add_error_fmt_opts(
                    format_args!(
                        "failed to write the patch marker file: {}",
                        e.with_path(buntag_zstr.as_bytes())
                    ),
                    Default::default(),
                );
                return;
            }
        }

        // 6. Rename it into the cache directory. The name includes the hash of the patch, so a
        //    folder that's already there is a cache hit.
        let cache_dir_subpath_z: &ZStr = patch.cache_dir_subpath.as_zstr();
        if let Err(mut e) = staging.publish(patch.cache_dir, cache_dir_subpath_z, &|_| true) {
            e.err = e.err.with_path(cache_dir_subpath_z.as_bytes());
            log.add_error_fmt_opts(
                format_args!(
                    "failed to move the patched package into the cache directory: {}",
                    e
                ),
                Default::default(),
            );
        }
    }

    fn calc_hash(calc_hash: &mut CalcPatchHash, dir: &[u8]) -> Option<u64> {
        if calc_hash.result.is_some() {
            return calc_hash.result;
        }
        let log = &mut calc_hash.logger;

        let patchfile_path = &calc_hash.patchfile_path;

        // parse the patch file
        let absolute_patchfile_path: &ZStr = &resolve_patchfile_path(dir, patchfile_path);

        let stat: sys::Stat = match sys::stat(absolute_patchfile_path) {
            sys::Result::Err(e) => {
                if e.get_errno() == sys::Errno::ENOENT {
                    calc_hash.not_found = true;
                    return None;
                }
                log.add_error_fmt(
                    None,
                    Loc::EMPTY,
                    format_args!("failed to read patch file: {}", e),
                );
                return None;
            }
            sys::Result::Ok(s) => s,
        };
        let size: u64 = u64::try_from(stat.st_size).expect("int cast");
        if size == 0 {
            bun_ast::add_error_pretty!(
                log,
                None,
                Loc::EMPTY,
                "patchfile <b>{}<r> is empty, please restore or delete it.",
                bun_core::fmt::escape_control_chars(absolute_patchfile_path.as_bytes()),
            );
            return None;
        }

        let file = match sys::File::open(absolute_patchfile_path, sys::O::RDONLY, 0) {
            sys::Result::Err(e) => {
                log.add_error_fmt(
                    None,
                    Loc::EMPTY,
                    format_args!("failed to open patch file: {}", e),
                );
                return None;
            }
            sys::Result::Ok(f) => f,
        };

        match file.read_to_end() {
            sys::Result::Ok(contents) => Some(hash_patch(&contents)),
            sys::Result::Err(e) => {
                log.add_error_fmt(
                    None,
                    Loc::EMPTY,
                    format_args!(
                        "failed to read from patch file: {} ({})",
                        e,
                        bun_core::fmt::escape_control_chars(absolute_patchfile_path.as_bytes())
                    ),
                );
                None
            }
        }
    }

    pub(crate) fn new_calc_patch_hash(
        manager: &mut PackageManager,
        name_and_version_hash: u64,
        state: Option<EnqueueAfterState>,
    ) -> Box<PatchTask> {
        let patchdep = manager
            .lockfile
            .patched_dependencies
            .get(&name_and_version_hash)
            .unwrap_or_else(|| panic!("This is a bug"));
        let patchfile_path: Box<[u8]> =
            Box::from(patchdep.path.slice(&manager.lockfile.buffers.string_bytes));

        let result = (manager.pending_patch_commit).patch_hash(name_and_version_hash);
        let tempdir = manager.get_temporary_directory();
        Box::new(PatchTask {
            tempdir,
            callback: Callback::CalcHash(CalcPatchHash {
                state,
                patchfile_path,
                name_and_version_hash,
                result,
                not_found: false,
                logger: Log::init(),
            }),
            project_dir: FileSystem::get().top_level_dir(),
            task: ThreadPoolTask::default(),
            pre: false,
            next: bun_threading::Link::new(),
        })
    }

    pub(crate) fn new_apply_patch_hash(
        pkg_manager: &mut PackageManager,
        pkg_id: PackageID,
        patch_hash: u64,
        name_and_version_hash: u64,
    ) -> Box<PatchTask> {
        let pkg_name = pkg_manager.lockfile.packages.items_name()[pkg_id];

        // Borrowck — `compute_cache_dir_and_subpath` borrows `&mut PackageManager`
        // while `pkg_name.slice(..)` and `resolution` borrow `pkg_manager.lockfile` immutably.
        // Clone the slice/resolution out first.
        let pkg_name_slice = pkg_name
            .slice(&pkg_manager.lockfile.buffers.string_bytes)
            .to_vec();
        // `Resolution` and `Integrity` are `Copy`; copy out so the lockfile borrow ends
        // before `compute_cache_dir_and_subpath` reborrows `pkg_manager` mutably.
        let resolution_clone: Resolution = pkg_manager.lockfile.packages.items_resolution()[pkg_id];
        let integrity = pkg_manager.lockfile.packages.items_meta()[pkg_id].integrity;

        let mut folder_path_buf = bun_paths::path_buffer_pool::get();
        let stuff = package_manager::compute_cache_dir_and_subpath(
            pkg_manager,
            &pkg_name_slice,
            &resolution_clone,
            &integrity,
            &mut folder_path_buf,
            Some(patch_hash),
        );

        let patchfilepath: Box<[u8]> = Box::from(
            pkg_manager
                .lockfile
                .patched_dependencies
                .get(&name_and_version_hash)
                .unwrap()
                .path
                .slice(&pkg_manager.lockfile.buffers.string_bytes),
        );

        let cache_dir_subpath = ZBox::from_bytes(stuff.cache_dir_subpath.as_bytes());
        let cache_dir_subpath_without_patch_hash =
            package_manager::directories::unpatched_folder_name(pkg_manager, pkg_id);
        let cache_dir = stuff.cache_dir;

        let tempdir = pkg_manager.get_temporary_directory();
        Box::new(PatchTask {
            tempdir,
            callback: Callback::Apply(ApplyPatch {
                pkg_id,
                patch_hash,
                cache_dir,
                patchfilepath,
                pkgname: pkg_name,
                resolution_tag: resolution_clone.tag,
                logger: Log::init(),
                cache_dir_subpath,
                cache_dir_subpath_without_patch_hash,
                task_id: None,
                install_context: None,
            }),
            project_dir: FileSystem::get().top_level_dir(),
            task: ThreadPoolTask::default(),
            pre: false,
            next: bun_threading::Link::new(),
        })
    }
}

use crate::PreinstallState;
use crate::package_install::{InstallResult, Method as InstallMethod, PackageFiles};
use crate::package_manager::Options::LogLevel;
use crate::package_manager::directories::TemporaryDirectory;
use crate::package_manager_task::Id as TaskId;
