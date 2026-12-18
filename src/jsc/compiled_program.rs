use core::ffi::c_void;
use core::sync::atomic::Ordering;
use std::collections::BTreeSet;

use bun_aot::ir::generated::{AdmittedCode, ImageVerdict};
#[cfg(bun_locked_environment)]
use bun_core::CStrRef;
use bun_core::ffi::FfiSlice;
use bun_exe_format::identity::{HostDescription, IdentityError, find_process_identity};
use bun_options_types::standalone_path::is_bun_standalone_file_path;
use bun_resolver::StandaloneModuleGraph;
use bun_resolver::compiled_program::{CompiledEntryPoint, CompiledProgram, compare_source_paths};

use crate::virtual_machine::standalone_module_graph;
use crate::{JSGlobalObject, JSValue};

#[used]
#[cfg_attr(target_vendor = "apple", unsafe(link_section = "__TEXT,__bun_aot"))]
#[cfg_attr(windows, unsafe(link_section = ".bunaot"))]
#[cfg_attr(
    not(any(target_vendor = "apple", windows)),
    unsafe(link_section = ".bun_aot")
)]
static HOST_DESCRIPTION: HostDescription = HostDescription::new(bun_core::env::GIT_SHA);

#[repr(C)]
struct Bytes {
    ptr: *const u8,
    len: usize,
}

type PathCallback<'a> = dyn FnMut(&[u8]) -> bool + 'a;
type CountedFileCallback<'a> = dyn FnMut(&[u8], &[u64]) + 'a;
type FirstLoadCallback<'a> = dyn FnMut(&[u8], bool) + 'a;

#[repr(C)]
struct ImageFileArgument {
    descriptor: isize,
    offset: i64,
}

unsafe extern "C" {
    fn Bun__AOT__useImage(
        image: FfiSlice<'static>,
        file_or_null: *const ImageFileArgument,
        identity: *const u8,
    ) -> u32;
    safe fn Bun__AOT__admittedCode(image: FfiSlice<'_>, admitted: &mut u32) -> bool;
    safe fn Bun__AOT__admitsUnknownJavaScript(image: FfiSlice<'_>) -> bool;
    safe fn Bun__AOT__loadsCodeOutsideImage(image: FfiSlice<'_>) -> bool;
    /// Not `safe fn`: past the header check it reads a C++ `bool` from the bytes unvalidated.
    fn Bun__AOT__omitsFunctionSource(image: FfiSlice<'_>) -> bool;
    fn Bun__AOT__useNoImageOnThisThread(specifier: FfiSlice<'_>) -> bool;
    safe fn Bun__AOT__recordWorkerRunFromSource(global: &JSGlobalObject, path: &bun_core::String);
    safe fn Bun__AOT__imageCode() -> Bytes;
    safe fn Bun__AOT__takePagesForTablesOfFirstThread();
    safe fn Bun__isCompiledProgramFile(path: &bun_core::String) -> bool;
    safe fn Bun__isCompiledProgramFileInSomeForm(path: &bun_core::String) -> bool;
    safe fn Bun__AOT__willReevaluateEntryPoint(global: &JSGlobalObject, path: &bun_core::String);
    safe fn Bun__AOT__willRunPreloads(global: &JSGlobalObject);
    safe fn Bun__AOT__didRunPreloads(global: &JSGlobalObject);
    safe fn Bun__AOT__mayHoldPathStartingWith(start: FfiSlice<'_>) -> bool;
    safe fn Bun__AOT__isLeftToCodeOutsideImage(
        specifier: &bun_core::String,
        directory_of_importer: &bun_core::String,
    ) -> bool;
    safe fn Bun__AOT__entryPointIsCommonJS(global: &JSGlobalObject) -> bool;
    #[expect(improper_ctypes, reason = "C++ only passes `context` back to `each`")]
    fn Bun__AOT__forEachFilePathStartingWith(
        start: FfiSlice<'_>,
        context: &mut &mut PathCallback<'_>,
        each: extern "C" fn(&mut &mut PathCallback<'_>, FfiSlice<'_>) -> bool,
    );
    #[expect(improper_ctypes, reason = "C++ only passes `context` back to `each`")]
    fn Bun__AOT__forEachCountedFile(
        vm: &crate::VM,
        context: &mut &mut CountedFileCallback<'_>,
        each: extern "C" fn(&mut &mut CountedFileCallback<'_>, FfiSlice<'_>, FfiSlice<'_, u64>),
    );
    #[expect(improper_ctypes, reason = "C++ only passes `context` back to `each`")]
    fn Bun__AOT__forEachFirstLoad(
        vm: &crate::VM,
        context: &mut &mut FirstLoadCallback<'_>,
        each: extern "C" fn(&mut &mut FirstLoadCallback<'_>, FfiSlice<'_>, bool),
    );
    safe fn Bun__AOT__noteFirstLoadInEarlierProcess(
        global: &JSGlobalObject,
        path: FfiSlice<'_>,
        was_synchronous: bool,
    );
    safe fn Bun__AOT__errorIfCodeOutsideImageIsRefused(
        global: &JSGlobalObject,
        code: crate::ErrCode,
        path: &bun_core::String,
    ) -> JSValue;
    safe fn Bun__AOT__errorIfCompiledFileChangedOutOfSight(
        global: &JSGlobalObject,
        code: crate::ErrCode,
        path: &bun_core::String,
    ) -> JSValue;
    safe fn Bun__AOT__errorIfHostObjectOutsideImageIsRefused(
        global: &JSGlobalObject,
        code: crate::ErrCode,
        path: &bun_core::String,
    ) -> JSValue;
    safe fn Bun__AOT__letsTestRunLoadAddon(
        global: &JSGlobalObject,
        path: &bun_core::String,
    ) -> bool;
}

#[cfg(bun_locked_environment)]
unsafe extern "C" {
    /// ZigGlobalObject.cpp
    safe fn Bun__isOptionThatCompiledCodeDoesNotTake(entry: CStrRef<'_>) -> bool;
}

/// The program that this thread runs.
pub fn compiled_program() -> Option<&'static CompiledProgram> {
    if bun_core::runs_no_compiled_program() {
        return None;
    }
    program_of_executable()
}

pub(crate) fn program_of_executable() -> Option<&'static CompiledProgram> {
    standalone_module_graph()?.compiled_program()
}

pub fn runs_in_place() -> bool {
    compiled_program().is_some_and(|program| program.preserves_source_paths)
}

/// BunCompiledModules.cpp
#[unsafe(no_mangle)]
pub extern "C" fn Bun__compiledProgramRunsInPlace() -> bool {
    runs_in_place()
}

#[unsafe(no_mangle)]
pub extern "C" fn Bun__compiledProgramNamesPlugin() -> bool {
    compiled_program().is_some_and(|program| program.names_plugin)
}

#[unsafe(no_mangle)]
pub extern "C" fn Bun__AOT__resolveWithPlugins(
    global: &JSGlobalObject,
    name: &bun_core::String,
    importer: &bun_core::String,
    found: &mut bun_core::String,
) -> u8 {
    use crate::virtual_machine::{ResolveMode, VirtualMachine};
    const DECLINED: u8 = 0;
    const ANSWERED: u8 = 1;
    const THROWN: u8 = 2;
    let mut query_of_answer = bun_core::String::EMPTY;
    let answer = VirtualMachine::resolve_with_on_resolve::<true>(
        global,
        name,
        importer,
        Some(&mut query_of_answer),
        ResolveMode::Esm,
        false,
    );
    let answer = match answer {
        Ok(None) => return DECLINED,
        Ok(Some(Ok(answer))) => answer,
        _ => return THROWN,
    };
    let mut query_of_found = bun_core::String::EMPTY;
    let Some(found_without_plugins) = bun_removable_features::call_removable!(
        FileResolution,
        ReturnDefault,
        find_without_plugins,
        global,
        name,
        importer,
        &mut query_of_found,
    ) else {
        return ANSWERED;
    };
    *found = bun_core::String::clone_utf8(found_without_plugins.to_utf8().slice());
    if found_without_plugins.eql(&answer) && query_of_found.eql(&query_of_answer) {
        return DECLINED;
    }
    ANSWERED
}

#[inline(never)]
fn find_without_plugins(
    global: &JSGlobalObject,
    name: &bun_core::String,
    importer: &bun_core::String,
    query: &mut bun_core::String,
) -> Option<bun_core::String> {
    use crate::virtual_machine::{ResolveMode, VirtualMachine};
    unsafe extern "C" {
        safe fn Bun__AOT__setPluginsSilent(are_silent: bool);
    }
    let transpiler = global.bun_vm().transpiler.as_ptr();
    // SAFETY: nothing else holds the resolver's options here.
    let options = unsafe { &mut (*transpiler).resolver.opts };
    let installs = core::mem::replace(
        &mut options.global_cache,
        bun_resolver::GlobalCache::disable,
    );
    Bun__AOT__setPluginsSilent(true);
    let found = VirtualMachine::resolve_maybe_needs_trailing_slash::<true>(
        global,
        name,
        importer,
        Some(query),
        ResolveMode::Esm,
    );
    Bun__AOT__setPluginsSilent(false);
    // SAFETY: as above.
    unsafe { (*transpiler).resolver.opts.global_cache = installs };
    match found {
        Ok(Ok(found)) => Some(found),
        _ => None,
    }
}

#[unsafe(no_mangle)]
pub extern "C" fn Bun__AOT__resolveWithoutPlugins(
    global: &JSGlobalObject,
    name: &bun_core::String,
    importer: &bun_core::String,
) -> bun_core::String {
    let mut query = bun_core::String::EMPTY;
    match bun_removable_features::call_removable!(
        FileResolution,
        ReturnDefault,
        find_without_plugins,
        global,
        name,
        importer,
        &mut query,
    ) {
        Some(found) => bun_core::String::clone_utf8(found.to_utf8().slice()),
        None => bun_core::String::DEAD,
    }
}

/// BunCompiledModules.cpp. `Dead`: the image is not asked.
#[unsafe(no_mangle)]
pub extern "C" fn Bun__AOT__pathOfForm(
    path: &bun_core::String,
    type_attribute: &bun_core::String,
    is_form_without_attributes: &mut bool,
) -> bun_core::String {
    let (path, type_attribute) = (path.to_utf8(), type_attribute.to_utf8());
    let given = compiled_program().map_or(&b""[..], |it| it.loaders_given_to_build());
    match bun_aot::module_keys::places_of_form(path.slice(), type_attribute.slice(), given) {
        Some(places) => {
            *is_form_without_attributes = places.is_form_without_attributes;
            bun_core::String::clone_utf8(&places.path_of_form)
        }
        None => bun_core::String::DEAD,
    }
}

/// BunCompiledModules.cpp. `Dead`: the default loader for the path does not parse data.
#[unsafe(no_mangle)]
pub extern "C" fn Bun__AOT__pathOfDefaultForm(path: &bun_core::String) -> bun_core::String {
    match bun_aot::module_keys::path_of_default_form(path.to_utf8().slice()) {
        Some(path_of_form) => bun_core::String::clone_utf8(&path_of_form),
        None => bun_core::String::DEAD,
    }
}

// HOST_EXPORT(Bun__AOT__computeFileStamp, c)
pub fn compute_file_stamp(path: &[u8]) -> u64 {
    let stat = |file: &[u8]| bun_sys::stat(&bun_core::ZBox::from_bytes(file)).ok();
    // What an import attribute makes of a file is written when the file is. The build stamps it so: src/aot/compile/link_stage.rs.
    let stat_file_of_form = || stat(bun_aot::module_keys::path_without_form(path)?);
    let Some(stat) = stat(path).or_else(stat_file_of_form) else {
        return 0;
    };
    let stat = bun_sys::PosixStat::init(&stat);
    bun_aot::module_keys::stamp_of_file(stat.mtim.sec, stat.mtim.nsec, stat.size)
}

/// BunCompiledModules.cpp. `require` looks in `require.cache` for a Node.js module that is named without `node:`, under the name as it is written.
/// The path of the module that such a name finds. `Dead`: it is no such name.
#[unsafe(no_mangle)]
pub extern "C" fn Bun__AOT__nodeModuleNamedWithoutPrefix(
    name: &bun_core::String,
) -> bun_core::String {
    let name = name.to_utf8();
    let alias =
        bun_resolve_builtins::Alias::get(name.slice(), bun_ast::Target::Bun, Default::default());
    match alias.map(|alias| alias.path.as_bytes()) {
        Some(path) if path.starts_with(b"node:") && path != name.slice() => {
            bun_core::String::clone_utf8(path)
        }
        _ => bun_core::String::DEAD,
    }
}

/// The path under which the executable knows `path`, a file of the machine that built it, as `__filename` and `require.resolve` name it.
fn find_path_in_executable(path: &[u8]) -> Option<Vec<u8>> {
    let graph = standalone_module_graph()?;
    let public_root = graph.base_public_path_with_default_suffix();
    graph
        .compiled_program()?
        .public_path_of_source(public_root, path)
}

/// BunCompiledModules.cpp. `find_path_in_executable`. `Dead`: it is no such path.
#[unsafe(no_mangle)]
pub extern "C" fn Bun__AOT__pathInExecutable(path: &bun_core::String) -> bun_core::String {
    match find_path_in_executable(path.to_utf8().slice()) {
        Some(path) => bun_core::String::clone_utf8(&path),
        None => bun_core::String::DEAD,
    }
}

fn image_of(program: &CompiledProgram) -> FfiSlice<'_> {
    FfiSlice::new(program.image)
}

/// Answers before `use_image` has run. `None`: `use_image` refuses the image.
pub fn admitted_code_of(program: &CompiledProgram) -> Option<AdmittedCode> {
    let mut admitted = 0u32;
    let has_header = Bun__AOT__admittedCode(image_of(program), &mut admitted);
    has_header.then(|| AdmittedCode::from_wire(admitted).unwrap_or_default())
}

/// Whether the compiler allowed for script and machine code that it did not see.
pub fn admits_unknown_javascript(program: &CompiledProgram) -> bool {
    Bun__AOT__admitsUnknownJavaScript(image_of(program))
}

/// Whether the program itself loads files with code that the build has not seen.
pub fn loads_code_outside_image(program: &CompiledProgram) -> bool {
    Bun__AOT__loadsCodeOutsideImage(image_of(program))
}

/// Whether the program was built with `--no-compile-function-source`.
pub fn omits_function_source(program: &CompiledProgram) -> bool {
    // SAFETY: an image whose header passes the check was written by the compiler, with 0 or 1 in that `bool`.
    unsafe { Bun__AOT__omitsFunctionSource(image_of(program)) }
}

/// Whether this executable can run a module of Bun's library that the program does not use.
pub fn can_load_unused_library_modules() -> bool {
    if !bun_removable_features::RuntimeRequirement::WholeRuntime.is_available() {
        return false;
    }
    let Some((program, admitted)) =
        compiled_program().and_then(|program| Some((program, admitted_code_of(program)?)))
    else {
        return true;
    };
    admitted.contains(AdmittedCode::INSPECTOR) && !omits_function_source(program)
}

pub fn find_entry_point_by_source_path(path: &[u8]) -> Option<&'static CompiledEntryPoint> {
    program_of_executable()?.entry_point_by_source_path(path)
}

pub fn find_entry_point_by_module_path(path: &[u8]) -> Option<&'static CompiledEntryPoint> {
    program_of_executable()?.entry_point_by_module_path(path)
}

/// In an executable that loads code from disk: `path` names a file of the executable at which no Worker starts. Whoever holds a path could start any file otherwise.
pub fn refuses_start_of_worker_at(path: &[u8]) -> bool {
    program_of_executable().is_some_and(|program| {
        program.allows_code_from_disk
            && !program.preserves_source_paths
            && program.entry_point_by_module_path(path).is_none()
    }) && is_compiled_module(path)
}

pub fn module_key(entry: &'static CompiledEntryPoint) -> &'static [u8] {
    standalone_module_graph().map_or(entry.source_path, |graph| module_key_in(graph, entry))
}

pub fn entry_module_key<'a>(path: &'a [u8]) -> &'a [u8] {
    standalone_module_graph().map_or(path, |graph| entry_module_key_in(graph, path))
}

/// The key of the module that a program names by the name of a file of the executable. `None`: another module lies at that path, and the resolver finds it. The file of an entry point `part.cjs` is called `part.js`.
pub(crate) fn key_of_named_file(name: &'static [u8]) -> Option<&'static [u8]> {
    let key = entry_module_key(name);
    let is_other_module =
        || compiled_program().is_some_and(|program| program.holds_module_at(name));
    (compare_source_paths(key, name).is_eq() || !is_other_module()).then_some(key)
}

fn module_key_in(
    graph: &'static dyn StandaloneModuleGraph,
    entry: &'static CompiledEntryPoint,
) -> &'static [u8] {
    let program = graph.compiled_program();
    match program.is_some_and(|program| program.preserves_source_paths) {
        true => entry.source_path,
        false => entry.module_path,
    }
}

fn entry_module_key_in<'a>(graph: &'static dyn StandaloneModuleGraph, path: &'a [u8]) -> &'a [u8] {
    let entry = if is_bun_standalone_file_path(path) {
        graph.compiled_entry_point(path)
    } else {
        let program = graph.compiled_program();
        program.and_then(|program| program.entry_point_by_source_path(path))
    };
    match entry {
        Some(entry) => module_key_in(graph, entry),
        None => path,
    }
}

/// `bun test --rerun-each`: the next load of the test file runs its body again, over what it imports as that stands.
pub fn will_run_entry_point_again(global: &JSGlobalObject, key: &[u8]) {
    if compiled_program().is_some() {
        Bun__AOT__willReevaluateEntryPoint(global, &bun_core::StringView::from_bytes(key));
    }
}

/// `bun test --preload`, round the preloads and round each hook that one of them has registered: what runs between the two calls comes back for the next test file
/// where a test file resets the modules.
pub fn will_run_preloads(global: &JSGlobalObject) {
    if compiled_program().is_some() {
        Bun__AOT__willRunPreloads(global);
    }
}

pub fn did_run_preloads(global: &JSGlobalObject) {
    if compiled_program().is_some() {
        Bun__AOT__didRunPreloads(global);
    }
}

pub fn is_compiled_module(path: &[u8]) -> bool {
    compiled_program().is_some()
        && Bun__isCompiledProgramFile(&bun_core::StringView::from_bytes(path))
}

/// Whether `source_url` is a path relative to the build folder, as stack traces of an executable print it.
/// No such file exists at run time.
pub fn is_build_relative_path(source_url: &[u8]) -> bool {
    compiled_program().is_some_and(|program| !program.preserves_source_paths)
        && !bun_paths::is_absolute(source_url)
        && ![&b"data:"[..], b"blob:", b"file:"]
            .iter()
            .any(|scheme| source_url.starts_with(scheme))
}

/// On a thread that runs apart from the compiled program: an entry point of that program, of which the graph holds no text.
pub fn is_entry_point_beside_thread(path: &[u8]) -> bool {
    bun_core::runs_no_compiled_program()
        && (find_entry_point_by_module_path(path).is_some()
            || find_entry_point_by_source_path(path).is_some())
}

// On Windows the path of a compiled module has backslashes, and the resolver joins the path of a file of the executable with forward slashes.
fn with_separators_of_image(path: &[u8]) -> std::borrow::Cow<'_, [u8]> {
    bun_paths::to_native(path)
}

fn may_hold_module_path_starting_with(start: &[u8]) -> bool {
    let start = with_separators_of_image(start);
    Bun__AOT__mayHoldPathStartingWith(FfiSlice::new(&start))
        || compiled_program().is_some_and(|it| it.holds_refused_data_starting_with(&start))
}

fn is_left_to_code_outside_image(specifier: &[u8], directory_of_importer: &[u8]) -> bool {
    let directory = with_separators_of_image(directory_of_importer);
    Bun__AOT__isLeftToCodeOutsideImage(
        &bun_core::StringView::from_bytes(specifier),
        &bun_core::StringView::from_bytes(&directory),
    )
}

/// The resolver keeps what it answers for as long as the process lives, so each path is copied once.
fn find_module_path(path: &[u8]) -> Option<&'static [u8]> {
    static PATHS: bun_threading::Guarded<BTreeSet<&'static [u8]>> =
        bun_threading::Guarded::new(BTreeSet::new());
    let path = &with_separators_of_image(path)[..];
    // The attributes of the import say which form of the file is asked for, and the resolver does not see them.
    if !Bun__isCompiledProgramFileInSomeForm(&bun_core::StringView::from_bytes(path))
        && compiled_program().is_none_or(|it| it.find_refused_data(path).is_none())
    {
        return None;
    }
    let mut paths = PATHS.lock();
    if let Some(&kept) = paths.get(path) {
        return Some(kept);
    }
    let kept: &'static [u8] = Box::leak(Box::from(path));
    paths.insert(kept);
    Some(kept)
}

fn for_each_module_path_starting_with(start: &[u8], mut each: &mut PathCallback<'_>) {
    extern "C" fn call(each: &mut &mut PathCallback<'_>, path: FfiSlice<'_>) -> bool {
        each(path.as_slice())
    }
    // SAFETY: the call stores neither `start` nor `each`.
    unsafe { Bun__AOT__forEachFilePathStartingWith(FfiSlice::new(start), &mut each, call) };
}

/// The files that have run in a program built for `bun test --aot --coverage`: what the build said of each, and how often its places ran, by
/// the build's numbers. A place past the end has not run.
pub fn for_each_counted_file(global: &JSGlobalObject, mut each: &mut CountedFileCallback<'_>) {
    extern "C" fn call(
        each: &mut &mut CountedFileCallback<'_>,
        description: FfiSlice<'_>,
        counts: FfiSlice<'_, u64>,
    ) {
        each(description.as_slice(), counts.as_slice())
    }
    if compiled_program().is_none() {
        return;
    }
    // SAFETY: the VM is that of this thread, and the call does not store `each`.
    unsafe { Bun__AOT__forEachCountedFile(global.vm(), &mut each, call) };
}

/// `Bun__AOT__isLoadedSynchronously`: the first load of a CommonJS file decides for every realm of the process, as the text that
/// `bun test --isolate` keeps does. The files that have been asked about, in this process or in one that handed them on.
pub fn for_each_first_load(global: &JSGlobalObject, mut each: &mut FirstLoadCallback<'_>) {
    extern "C" fn call(
        each: &mut &mut FirstLoadCallback<'_>,
        path: FfiSlice<'_>,
        was_synchronous: bool,
    ) {
        each(path.as_slice(), was_synchronous)
    }
    if compiled_program().is_none() {
        return;
    }
    // SAFETY: the VM is that of this thread, and the call does not store `each`.
    unsafe { Bun__AOT__forEachFirstLoad(global.vm(), &mut each, call) };
}

/// What `for_each_first_load` named in the process that ran the test files before those of this one.
pub fn note_first_load_in_earlier_process(
    global: &JSGlobalObject,
    path: &[u8],
    was_synchronous: bool,
) {
    if compiled_program().is_none() {
        return;
    }
    Bun__AOT__noteFirstLoadInEarlierProcess(global, FfiSlice::new(path), was_synchronous);
}

/// `path` names JavaScript, TypeScript, WebAssembly or a native addon that is not compiled into the executable.
pub fn error_if_code_outside_image_is_refused(
    global: &JSGlobalObject,
    code: crate::ErrCode,
    path: &bun_core::String,
) -> Option<JSValue> {
    compiled_program()?;
    let error = Bun__AOT__errorIfCodeOutsideImageIsRefused(global, code, path);
    (!error.is_empty()).then_some(error)
}

/// `bun test --aot`: a test has written the compiled file at `path` anew before its first load, by a path that the build could not read.
pub fn error_if_compiled_file_changed_out_of_sight(
    global: &JSGlobalObject,
    code: crate::ErrCode,
    path: &bun_core::String,
) -> Option<JSValue> {
    compiled_program()?;
    let error = Bun__AOT__errorIfCompiledFileChangedOutOfSight(global, code, path);
    (!error.is_empty()).then_some(error)
}

/// `bun test --aot`: the addon at `path` was not compiled with the program. It loads, and the run lists it when it ends.
pub fn lets_test_run_load_addon(global: &JSGlobalObject, path: &bun_core::String) -> bool {
    compiled_program().is_some() && Bun__AOT__letsTestRunLoadAddon(global, path)
}

/// The executable holds a file at `path`: what `import path from "./addon.node" with { type: "file" }` answers, or a name of `Bun.embeddedFiles` below the root.
pub fn is_file_in_executable(path: &bun_core::String) -> bool {
    let path = path.to_utf8();
    let path = path.slice();
    let path = bun_core::strings::split(path, b"?").next().unwrap_or(path);
    is_bun_standalone_file_path(path)
        && standalone_module_graph()
            .is_some_and(|graph| graph.find_assume_standalone_path(path).is_some())
}

/// The WebAssembly file at `path` is part of the program: embedded, or compiled where it lies, with or without `type: "wasm"`.
pub fn has_web_assembly_file(path: &bun_core::String) -> bool {
    if !runs_in_place() {
        return is_file_in_executable(path);
    }
    let path = path.to_utf8();
    let with_type = bun_aot::module_keys::path_of_form(path.slice(), bun_ast::Loader::Wasm);
    is_compiled_module(&with_type) || path.ends_with(b".wasm") && is_compiled_module(path.slice())
}

/// BunCompiledModules.cpp. `is_file_in_executable`.
#[unsafe(no_mangle)]
pub extern "C" fn Bun__AOT__isFileInExecutable(path: &bun_core::String) -> bool {
    is_file_in_executable(path)
}

pub(crate) fn refuses_code_at(global: &JSGlobalObject, path: &[u8]) -> bool {
    let path = bun_core::StringView::from_bytes(path);
    error_if_code_outside_image_is_refused(global, crate::ErrCode::ERR_MODULE_NOT_FOUND, &path)
        .is_some()
}

/// `path` names a file that loads as a database or a page.
pub fn error_if_host_object_outside_image_is_refused(
    global: &JSGlobalObject,
    code: crate::ErrCode,
    path: &bun_core::String,
) -> Option<JSValue> {
    compiled_program()?;
    let error = Bun__AOT__errorIfHostObjectOutsideImageIsRefused(global, code, path);
    (!error.is_empty()).then_some(error)
}

pub fn entry_point_is_commonjs(global: &JSGlobalObject) -> bool {
    compiled_program().is_some() && Bun__AOT__entryPointIsCommonJS(global)
}

#[cfg(target_os = "linux")]
mod write_execute {
    use bun_sys::linux::{PrctlOp, prctl};

    const PR_MDWE_REFUSE_EXEC_GAIN: libc::c_ulong = 1;
    #[cfg(not(bun_hardened))]
    const PR_MDWE_NO_INHERIT: libc::c_ulong = 2;

    static IS_FILTERED: core::sync::atomic::AtomicBool = core::sync::atomic::AtomicBool::new(false);

    #[cfg(bun_hardened)]
    pub(super) enum Failure {
        Failed {
            call: &'static str,
            errno: bun_errno::SystemErrno,
        },
        NotInForce {
            call: &'static str,
        },
    }

    /// What a check of the file can tell the two kinds of hardened build apart by.
    #[cfg(all(bun_hardened, not(bun_starts_without_mdwe)))]
    #[used]
    #[unsafe(no_mangle)]
    static Bun__startsOnlyWhereWriteExecuteMemoryIsDenied: [u8; 58] =
        *b"hardened start: the kernel must deny write-execute memory\0";
    #[cfg(all(bun_hardened, bun_starts_without_mdwe))]
    #[used]
    #[unsafe(no_mangle)]
    static Bun__startsWhereWriteExecuteMemoryCannotBeDenied: [u8; 58] =
        *b"hardened start: a kernel without PR_SET_MDWE is accepted \0";

    #[cfg(bun_locked_environment)]
    #[used]
    #[unsafe(no_mangle)]
    static Bun__readsFewEnvironmentVariables: [u8; 59] =
        *b"hardened environment: what only tests set is never read   \0";
    #[cfg(all(bun_hardened, not(bun_locked_environment)))]
    #[used]
    #[unsafe(no_mangle)]
    static Bun__readsEveryEnvironmentVariable: [u8; 59] =
        *b"hardened environment: every variable is read, as for tests\0";

    #[cfg(not(bun_refuses_execute_only_start))]
    #[used]
    #[unsafe(no_mangle)]
    pub(super) static Bun__startsWhereItsFileCannotBeRead: [u8; 76] =
        *b"execute-only start: where its file cannot be read, the loaded code is moved\0";
    #[cfg(bun_refuses_execute_only_start)]
    #[used]
    #[unsafe(no_mangle)]
    pub(super) static Bun__startsOnlyWhereItsFileCanBeRead: [u8; 76] =
        *b"execute-only start: where its file cannot be read, it does not start       \0";

    #[cfg(bun_hardened)]
    fn last_errno() -> bun_errno::SystemErrno {
        bun_errno::from_errno(bun_sys::last_errno())
    }

    fn is_denied_by_the_kernel() -> bool {
        let bits = prctl(PrctlOp::GET_MDWE, 0);
        bits > 0 && bits as libc::c_ulong & PR_MDWE_REFUSE_EXEC_GAIN != 0
    }

    pub(super) fn is_denied() -> bool {
        IS_FILTERED.load(core::sync::atomic::Ordering::Relaxed) || is_denied_by_the_kernel()
    }

    #[cfg(bun_hardened)]
    fn executable_segments() -> Vec<core::ops::Range<u64>> {
        unsafe extern "C" fn collect(
            info: *mut libc::dl_phdr_info,
            _size: libc::size_t,
            found: *mut libc::c_void,
        ) -> libc::c_int {
            // SAFETY: the loader hands over a valid record, and `found` is the vector below.
            let (info, found) =
                unsafe { (&*info, &mut *found.cast::<Vec<core::ops::Range<u64>>>()) };
            if info.dlpi_phdr.is_null() {
                return 0;
            }
            // SAFETY: the record says how many program headers lie there.
            let headers = unsafe {
                core::slice::from_raw_parts(info.dlpi_phdr, usize::from(info.dlpi_phnum))
            };
            for header in headers {
                if header.p_type == libc::PT_LOAD && header.p_flags & libc::PF_X != 0 {
                    let start = info.dlpi_addr.wrapping_add(header.p_vaddr);
                    found.push(start..start.wrapping_add(header.p_memsz));
                }
            }
            0
        }
        let mut found: Vec<core::ops::Range<u64>> = Vec::new();
        // SAFETY: `collect` only reads what it is given and writes `found`, which outlives the call.
        unsafe { libc::dl_iterate_phdr(Some(collect), (&raw mut found).cast()) };
        found
    }

    #[cfg(bun_hardened)]
    fn gain_no_new_privileges() -> Result<(), Failure> {
        let call = "prctl(PR_SET_NO_NEW_PRIVS)";
        let set = prctl(PrctlOp::SET_NO_NEW_PRIVS, 1);
        let errno = last_errno();
        match (prctl(PrctlOp::GET_NO_NEW_PRIVS, 0) == 1, set) {
            (true, _) => Ok(()),
            (false, 0) => Err(Failure::NotInForce { call }),
            (false, _) => Err(Failure::Failed { call, errno }),
        }
    }

    #[cfg(bun_hardened)]
    fn install(
        program: &[bun_exe_format::executable_memory_filter::Instruction],
    ) -> Result<(), Failure> {
        const SET_MODE_FILTER: libc::c_ulong = 1;
        const ALL_THREADS: libc::c_ulong = 1;
        let filter = libc::sock_fprog {
            len: program.len() as libc::c_ushort,
            filter: program.as_ptr().cast_mut().cast(),
        };
        // SAFETY: the kernel copies the program, which has the layout of `sock_filter`, before the call returns.
        let answer = unsafe {
            libc::syscall(
                libc::SYS_seccomp,
                SET_MODE_FILTER,
                ALL_THREADS,
                &raw const filter,
            )
        };
        let errno = match answer {
            0 => return Ok(()),
            -1 => last_errno(),
            // The id of a thread that could not take the filter.
            _ => bun_errno::SystemErrno::ESRCH,
        };
        let call = "seccomp(SECCOMP_SET_MODE_FILTER)";
        Err(Failure::Failed { call, errno })
    }

    /// A started program inherits the filter. Without address randomization its loader runs where this process's own does.
    #[cfg(bun_hardened)]
    fn has_fixed_addresses() -> bool {
        // Some seccomp filters kill a process that calls personality().
        let Ok(text) = bun_sys::File::read_from(bun_sys::Fd::cwd(), b"/proc/self/personality")
        else {
            return stack_ends_where_user_space_ends();
        };
        core::str::from_utf8(&text)
            .ok()
            .and_then(|text| u32::from_str_radix(text.trim(), 16).ok())
            .is_some_and(|personality| personality & libc::ADDR_NO_RANDOMIZE as u32 != 0)
    }

    /// Without address randomization the stack ends where user space does. Its last word is empty, and the path of the
    /// executable lies in front of that.
    #[cfg(bun_hardened)]
    fn stack_ends_where_user_space_ends() -> bool {
        // SAFETY: the call takes and returns integers only.
        let path = unsafe { libc::getauxval(libc::AT_EXECFN) } as *const core::ffi::c_char;
        if path.is_null() {
            return false;
        }
        // SAFETY: the kernel puts a string that ends with a NUL there, and it lives as long as the process.
        let path = unsafe { core::ffi::CStr::from_ptr(path) };
        let end =
            path.as_ptr() as usize + path.to_bytes_with_nul().len() + core::mem::size_of::<usize>();
        if cfg!(target_arch = "x86_64") {
            end == (1 << 47) - 4096
        } else {
            end.is_power_of_two()
        }
    }

    /// What is loaded at its first use, which the filter would refuse.
    #[cfg(all(bun_hardened, target_env = "gnu"))]
    fn load_libraries_early() {
        use bun_exe_format::executable_memory_filter::name_services;
        use bun_removable_features::{Feature, is_removed};
        let load = |name: &core::ffi::CStr| {
            // SAFETY: `name` ends with a NUL and outlives the call.
            unsafe { libc::dlopen(name.as_ptr(), libc::RTLD_NOW) };
        };
        // SAFETY: it returns a string that ends with a NUL and lives as long as the process.
        let version = unsafe { core::ffi::CStr::from_ptr(libc::gnu_get_libc_version()) };
        let mut version = bun_core::strings::split(version.to_bytes(), b".")
            .map(|part| core::str::from_utf8(part).ok()?.parse::<u32>().ok());
        let version = (version.next().flatten(), version.next().flatten());
        // glibc 2.34 moved libutil, librt and the services `files` and `dns` into libc.so.6.
        let is_merged = version >= (Some(2), Some(34));
        if !is_merged && !is_removed(Feature::Terminal) {
            load(c"libutil.so.1");
        }
        if !is_merged && !is_removed(Feature::WebView) {
            load(c"librt.so.1");
        }
        let configuration =
            bun_sys::File::read_from(bun_sys::Fd::cwd(), b"/etc/nsswitch.conf").unwrap_or_default();
        let databases: [&[u8]; 5] = [b"hosts", b"passwd", b"group", b"initgroups", b"services"];
        for service in name_services(&configuration, &databases) {
            if is_merged && (service == b"files" || service == b"dns") {
                continue;
            }
            let name = [b"libnss_", service, b".so.2"].concat();
            if let Ok(name) = std::ffi::CString::new(name) {
                load(&name);
            }
        }
    }

    #[cfg(bun_hardened)]
    pub(super) fn refuse_new_executable_memory(
        image_code: core::ops::Range<u64>,
    ) -> Result<(), Failure> {
        use bun_exe_format::executable_memory_filter::{Libraries, program};
        use bun_removable_features::{Feature, is_removed};
        let loads_no_library = [
            Feature::Ffi,
            Feature::NativeAddons,
            Feature::SqliteExtensions,
            Feature::Secrets,
        ]
        .into_iter()
        .all(is_removed);
        let libraries = match loads_no_library && !has_fixed_addresses() {
            true => Libraries::AreNeverLoaded,
            false => Libraries::MayBeLoaded,
        };
        #[cfg(target_env = "gnu")]
        if libraries == Libraries::AreNeverLoaded {
            load_libraries_early();
        }
        let mut code_of_this_process = executable_segments();
        code_of_this_process.push(image_code);
        let program = program(&code_of_this_process, libraries);
        install(&program)?;
        IS_FILTERED.store(true, core::sync::atomic::Ordering::Relaxed);
        Ok(())
    }

    /// Rosetta, FEX and QEMU write the machine code they run to memory of this process. The kernel names its own architecture.
    #[cfg(not(bun_hardened))]
    fn is_emulated() -> bool {
        cfg!(target_arch = "x86_64")
            && bun_sys::File::read_from(bun_sys::Fd::cwd(), b"/proc/sys/kernel/arch")
                .is_ok_and(|arch| !arch.is_empty() && !arch.starts_with(b"x86_64"))
    }

    /// Kernels before 6.7 reject `PR_MDWE_NO_INHERIT`, and child processes may need a JIT.
    #[cfg(not(bun_hardened))]
    pub(super) fn deny() {
        if is_denied_by_the_kernel() || is_emulated() {
            return;
        }
        let bits = PR_MDWE_REFUSE_EXEC_GAIN | PR_MDWE_NO_INHERIT;
        prctl(PrctlOp::SET_MDWE, bits);
    }

    /// Child processes inherit it. Whoever started this process may have set it already.
    #[cfg(bun_hardened)]
    pub(super) fn deny() -> Result<(), Failure> {
        #[cfg(not(bun_starts_without_mdwe))]
        core::hint::black_box(&raw const Bun__startsOnlyWhereWriteExecuteMemoryIsDenied);
        #[cfg(bun_starts_without_mdwe)]
        core::hint::black_box(&raw const Bun__startsWhereWriteExecuteMemoryCannotBeDenied);
        #[cfg(bun_locked_environment)]
        core::hint::black_box(&raw const Bun__readsFewEnvironmentVariables);
        #[cfg(not(bun_locked_environment))]
        core::hint::black_box(&raw const Bun__readsEveryEnvironmentVariable);
        gain_no_new_privileges()?;
        if is_denied_by_the_kernel() {
            return Ok(());
        }
        let call = "prctl(PR_SET_MDWE), which Linux has since 6.3,";
        let set = prctl(PrctlOp::SET_MDWE, PR_MDWE_REFUSE_EXEC_GAIN);
        let errno = last_errno();
        if is_denied_by_the_kernel() {
            return Ok(());
        }
        if set == 0 {
            return Err(Failure::NotInForce { call });
        }
        if cfg!(bun_starts_without_mdwe) && errno == bun_errno::SystemErrno::EINVAL {
            return Ok(());
        }
        Err(Failure::Failed { call, errno })
    }
}

#[cfg(not(target_os = "linux"))]
mod write_execute {
    pub(super) fn is_denied() -> bool {
        false
    }

    pub(super) fn deny() {}
}

pub fn is_write_execute_memory_denied() -> bool {
    write_execute::is_denied()
}

#[cfg(bun_hardened)]
pub fn deny_write_execute_memory() {
    if let Err(failure) = write_execute::deny() {
        exit_with(&sentence_of_failure(failure));
    }
}

/// Each of the three tables is the one that keeps the variable from being read.
#[cfg(bun_locked_environment)]
fn is_never_read(entry: CStrRef<'_>, name: &[u8]) -> bool {
    // The allocator compares names without regard to case.
    if name
        .get(..9)
        .is_some_and(|prefix| prefix.eq_ignore_ascii_case(b"mimalloc_"))
    {
        return !bun_alloc::mimalloc::mi_is_read_from_environment(name);
    }
    bun_core::is_never_read(name) || Bun__isOptionThatCompiledCodeDoesNotTake(entry)
}

#[cfg(bun_locked_environment)]
fn sentence_of_variables_never_read(names: &[&[u8]]) -> Option<String> {
    let (last, others) = names.split_last()?;
    let mut list = others.join(&b", "[..]);
    if !others.is_empty() {
        list.extend_from_slice(b" and ");
    }
    list.extend_from_slice(last);
    Some(format!(
        "the environment sets {}, which this build of Bun never reads",
        bstr::BStr::new(&list)
    ))
}

/// A setting that would be ignored is not lost without a word. By its name alone: so is one with an empty value.
#[cfg(bun_locked_environment)]
pub fn refuse_variables_that_are_never_read() {
    // SAFETY: at startup, and nothing here changes the environment.
    let names: Vec<&[u8]> = unsafe { bun_sys::environ() }
        .iter()
        .filter_map(|&entry| {
            let bytes = entry.to_cstr().to_bytes();
            let end = bun_core::strings::index_of_char_usize(bytes, b'=').unwrap_or(bytes.len());
            let name = &bytes[..end];
            is_never_read(entry, name).then_some(name)
        })
        .collect();
    if let Some(sentence) = sentence_of_variables_never_read(&names) {
        exit_with(&sentence);
    }
}

static IDENTITY: std::sync::OnceLock<[u8; 16]> = std::sync::OnceLock::new();

/// A VM that this thread creates from here on runs the program of the image.
fn use_image_on_this_thread(program: &'static CompiledProgram) {
    bun_core::debug::note_compiled_code();
    let identity = IDENTITY.get().expect("the main thread has found it");
    let file = program.backing_file.as_ref().map(|file| ImageFileArgument {
        descriptor: file.descriptor,
        offset: file.offset,
    });
    // SAFETY: the image is part of the `'static` graph, which stays mapped (its code may move and
    // leave zeros behind). `file` and `identity` outlive the call.
    let raw_verdict = unsafe {
        Bun__AOT__useImage(
            image_of(program),
            file.as_ref().map_or(core::ptr::null(), core::ptr::from_ref),
            identity.as_ptr(),
        )
    };
    let verdict = ImageVerdict::from_wire(raw_verdict).unwrap_or(ImageVerdict::Unsupported);
    if let Some(sentence) = sentence_of(verdict) {
        exit_with(sentence);
    }
}

/// Whether a Worker that starts from text runs it apart from the compiled program. That takes the interpreter, the transpiler and the
/// text of Bun's own modules. Where the program itself loads code that no build has seen, such a Worker is one more realm of the program.
pub(crate) fn runs_worker_of_text_apart() -> bool {
    program_of_executable()
        .is_some_and(|program| can_run_worker_apart(program) && !loads_code_outside_image(program))
}

fn can_run_worker_apart(program: &CompiledProgram) -> bool {
    let admits_inspector = admitted_code_of(program)
        .is_some_and(|admitted| admitted.contains(AdmittedCode::INSPECTOR));
    !admits_inspector
        && bun_removable_features::can_run_uncompiled_code()
        && bun_core::code_generation_from_strings_by_flags()
            != bun_core::CodeGenerationFromStrings::Strict
}

/// Whether a Worker that starts from a file on disk runs it apart from the compiled program. Also where the program itself loads code that no build has seen:
/// as a realm of the program the file is refused every file of the image that is no entry point.
pub(crate) fn runs_worker_from_disk_apart() -> bool {
    program_of_executable()
        .is_some_and(|program| program.allows_code_from_disk && can_run_worker_apart(program))
}

/// BunCompiledModules.cpp. `path` is the text that the Worker of this thread starts from, and only what `--trim` removed keeps it from running: see `runs_worker_of_text_apart`.
#[unsafe(no_mangle)]
pub extern "C" fn Bun__AOT__isWorkerTextRefusedByTrimming(
    global: &JSGlobalObject,
    path: &bun_core::String,
) -> bool {
    let vm = global.bun_vm();
    vm.worker_ref().is_some()
        && vm.main() == Some(path.to_utf8().slice())
        && !bun_removable_features::can_run_uncompiled_code()
}

/// BunCompiledModules.cpp. The entry point, and in a test run the test file that the runner has started last.
#[unsafe(no_mangle)]
pub extern "C" fn Bun__AOT__isMainModule(global: &JSGlobalObject, path: &bun_core::String) -> bool {
    let Some(main) = global.bun_vm().main() else {
        return false;
    };
    let path = path.to_utf8();
    // `Bun.main = require.resolve("./other.cjs")`
    main == path.slice() || find_path_in_executable(main).is_some_and(|main| main == path.slice())
}

/// BunCompiledModules.cpp
#[unsafe(no_mangle)]
pub extern "C" fn Bun__AOT__isLoadedSynchronously(
    global: &JSGlobalObject,
    path: &bun_core::String,
) -> bool {
    let vm = global.bun_vm();
    vm.is_test_entry_point(path)
        || !vm.transpiler_store.enabled.get()
        || crate::node_compile_cache::is_enabled()
}

/// Called by BunCompiledModules.cpp. Sets `Resolver::resolves_for_code_from_disk` and returns its previous value.
#[unsafe(no_mangle)]
pub extern "C" fn Bun__AOT__setResolvesForCodeFromDisk(
    global: &JSGlobalObject,
    value: bool,
) -> bool {
    let transpiler = &global.bun_vm().transpiler;
    if !value && transpiler.get_if_made().is_none() {
        return false;
    }
    // An executable that allows no code from the disk doesn't come here.
    bun_removable_features::removable_body!(FileResolution, ReturnDefault, {
        transpiler
            .with_mut(|t| core::mem::replace(&mut t.resolver.resolves_for_code_from_disk, value))
    })
}

/// BunCompiledModules.cpp
#[unsafe(no_mangle)]
pub extern "C" fn Bun__AOT__allowsCodeFromDisk() -> bool {
    program_of_executable().is_some_and(|program| program.allows_code_from_disk)
}

unsafe extern "C" {
    /// False: there is no room. `pages` may stay null.
    safe fn Bun__AOT__tryReservePagesForNewThread(
        pages: &mut *mut c_void,
        threads_are_ending: bool,
    ) -> bool;
    fn Bun__AOT__releasePagesForNewThread(pages: *mut c_void);
    fn Bun__AOT__adoptPagesForNewThread(pages: *mut c_void);
    safe fn Bun__AOT__releaseUnusedPagesOfThread();
    safe fn Bun__AOT__didStartThread();
}

/// The address space for the tables of a thread that has not started. Null if it needs none.
pub(crate) struct ReservedPages(*mut c_void);

// SAFETY: it is address space that nothing uses before a thread adopts it.
unsafe impl Send for ReservedPages {}

impl ReservedPages {
    pub(crate) fn try_new(threads_are_ending: bool) -> Option<Self> {
        let mut pages = core::ptr::null_mut();
        Bun__AOT__tryReservePagesForNewThread(&mut pages, threads_are_ending).then(|| Self(pages))
    }

    pub(crate) fn is_empty(&self) -> bool {
        self.0.is_null()
    }

    pub(crate) fn adopt(self) -> PagesOfThread {
        // SAFETY: what was reserved, which `self` gives up.
        unsafe { Bun__AOT__adoptPagesForNewThread(core::mem::ManuallyDrop::new(self).0) };
        PagesOfThread(core::marker::PhantomData)
    }
}

impl Drop for ReservedPages {
    fn drop(&mut self) {
        // SAFETY: as in `adopt`.
        unsafe { Bun__AOT__releasePagesForNewThread(self.0) };
    }
}

/// What the current thread has not used of the pages that it adopted.
#[must_use]
pub(crate) struct PagesOfThread(core::marker::PhantomData<*const ()>);

impl Drop for PagesOfThread {
    fn drop(&mut self) {
        Bun__AOT__releaseUnusedPagesOfThread();
        did_start_thread();
    }
}

pub(crate) fn did_start_thread() {
    Bun__AOT__didStartThread();
}

pub(crate) fn record_worker_run_from_source(global: &JSGlobalObject, path: &[u8]) {
    Bun__AOT__recordWorkerRunFromSource(global, &bun_core::String::clone_utf8(path));
}

/// On the thread of a Worker that starts from text, before its VM is created. Nothing where this Bun runs nothing but compiled code.
pub(crate) fn use_no_image_on_this_thread(specifier: &[u8]) {
    // SAFETY: the only caller, `WebWorker::run`, calls this before the thread has a VM.
    if unsafe { Bun__AOT__useNoImageOnThisThread(FfiSlice::new(specifier)) } {
        bun_core::run_no_compiled_program_on_this_thread();
    }
}

pub(crate) fn use_image(graph: &'static bun_standalone_graph::Graph) {
    static ONCE: std::sync::Once = std::sync::Once::new();
    let Some(program) = graph.compiled_program() else {
        return;
    };
    ONCE.call_once(|| {
        // Keeps the linker from dropping it.
        core::hint::black_box(&raw const HOST_DESCRIPTION);
        #[cfg(all(target_os = "linux", not(bun_refuses_execute_only_start)))]
        core::hint::black_box(&raw const write_execute::Bun__startsWhereItsFileCannotBeRead);
        #[cfg(all(target_os = "linux", bun_refuses_execute_only_start))]
        core::hint::black_box(&raw const write_execute::Bun__startsOnlyWhereItsFileCanBeRead);
        #[cfg(bun_hardened)]
        if program.backing_file.is_some() {
            exit_with(
                "this build of Bun only runs compiled code that is part of the executable itself",
            );
        }
        #[cfg(bun_hardened)]
        deny_write_execute_memory();
        #[cfg(bun_locked_environment)]
        refuse_variables_that_are_never_read();
        bun_resolve_builtins::seal_internals();
        #[cfg(not(bun_locked_environment))]
        let is_verbose = settings_for_debugging::set_verbose();
        let identity = match find_process_identity() {
            Ok(identity) => identity,
            Err(error) => exit_with(identity_error_sentence(error)),
        };
        let _ = IDENTITY.set(identity);
        bun_crash_handler::keep_own_segments();
        use_image_on_this_thread(program);
        #[cfg(windows)]
        if program.backing_file.is_some() {
            add_unwind_rows(Bun__AOT__imageCode());
        }
        Bun__AOT__takePagesForTablesOfFirstThread();
        #[cfg(not(bun_hardened))]
        write_execute::deny();
        #[cfg(bun_hardened)]
        {
            let code = Bun__AOT__imageCode();
            let code = code.ptr as u64..code.ptr as u64 + code.len as u64;
            if let Err(failure) = write_execute::refuse_new_executable_memory(code) {
                exit_with(&sentence_of_failure(failure));
            }
        }
        program.set_module_lookup(find_module_path);
        program.set_test_of_path_starts(may_hold_module_path_starting_with);
        program.set_module_listing(for_each_module_path_starting_with);
        program.set_test_of_names_left_outside(is_left_to_code_outside_image);
        bun_crash_handler::report_aborts();
        #[cfg(not(bun_locked_environment))]
        if is_verbose {
            settings_for_debugging::print_image_summary(program.image.len());
        }
        #[cfg(not(bun_locked_environment))]
        settings_for_debugging::record_order();
        bun_analytics::features::aot.fetch_add(1, Ordering::Relaxed);
    });
}

/// What `bun_exe_format::pe_unwind` writes into an executable, for code that is mapped from a file.
/// Without it Windows ends the process before the crash handler runs where a DLL faults under that code.
#[cfg(windows)]
#[cold]
fn add_unwind_rows(code: Bytes) {
    use bun_exe_format::image::Architecture;
    use bun_exe_format::pe_unwind::CodeUnwinding;
    use bun_sys::windows::kernel32::{
        MEM_COMMIT, MEM_RESERVE, MEMORY_BASIC_INFORMATION, PAGE_READONLY, PAGE_READWRITE,
        RtlAddFunctionTable, VirtualAlloc, VirtualProtect, VirtualQuery,
    };

    const GRANULARITY: usize = 64 * 1024;

    let Ok(code_size) = u32::try_from(code.len) else {
        return;
    };
    let unwinding = CodeUnwinding {
        architecture: if cfg!(target_arch = "aarch64") {
            Architecture::Aarch64
        } else {
            Architecture::X86_64
        },
        code_size,
    };
    let records = unwinding.records();
    let size = records.len() + unwinding.size_of_rows();

    // A row has 32 bits for the way from the code to its record.
    let start = code.ptr.addr();
    let mut place = (start + code.len).next_multiple_of(GRANULARITY);
    while let Ok(way_to_records) = u32::try_from(place - start) {
        let address = core::ptr::without_provenance_mut(place);
        let kind = MEM_RESERVE | MEM_COMMIT;
        // SAFETY: the call fails where anything lies at `address`.
        let table = unsafe { VirtualAlloc(address, size, kind, PAGE_READWRITE) };
        if !table.is_null() {
            // SAFETY: the `size` bytes are new, writable and never freed.
            let bytes = unsafe { core::slice::from_raw_parts_mut(table.cast::<u8>(), size) };
            let (place_of_records, rows) = bytes.split_at_mut(records.len());
            place_of_records.copy_from_slice(&records);
            rows.copy_from_slice(&unwinding.rows(0, way_to_records));
            let (rows, count) = (rows.as_mut_ptr().cast(), unwinding.row_count());
            // SAFETY: the rows are aligned, as the records are whole words, and stay with their records.
            unsafe { RtlAddFunctionTable(rows, count, start as u64) };
            // SAFETY: nothing writes to the table from here on.
            unsafe { VirtualProtect(table, size, PAGE_READONLY, &mut 0) };
            return;
        }
        let mut region = core::mem::MaybeUninit::<MEMORY_BASIC_INFORMATION>::uninit();
        // SAFETY: `region` has the size that is passed, and a call that succeeds fills it.
        let region = unsafe {
            if VirtualQuery(address, region.as_mut_ptr(), size_of_val(&region)) == 0 {
                return;
            }
            region.assume_init()
        };
        place = (region.BaseAddress.addr() + region.RegionSize).next_multiple_of(GRANULARITY);
    }
}

/// What the BUN_AOT_ variables ask for.
#[cfg(not(bun_locked_environment))]
mod settings_for_debugging {
    use super::Bun__AOT__imageCode;

    unsafe extern "C" {
        safe fn Bun__AOT__setVerbose(is_verbose: bool);
        fn Bun__AOT__startOrderRecording(path: *const core::ffi::c_char) -> super::Bytes;
        safe fn Bun__AOT__recordsOrder() -> bool;
        safe fn Bun__StaticTier__newOrderFile() -> *const core::ffi::c_char;
    }

    pub(super) fn image_summary(
        image_size: usize,
        code_size: usize,
        code_address: usize,
    ) -> String {
        format!("[aot] image: {image_size} bytes, {code_size} of code at {code_address:#x}")
    }

    pub(super) fn print_image_summary(image_size: usize) {
        let code = Bun__AOT__imageCode();
        bun_core::Output::print_errorln(image_summary(image_size, code.len, code.ptr as usize));
        bun_core::Output::flush();
    }

    pub(super) fn record_order() {
        if !Bun__AOT__recordsOrder() {
            return;
        }
        let beside_profile = Bun__StaticTier__newOrderFile();
        if !beside_profile.is_null() {
            // SAFETY: it ends with a NUL and is never freed. A static program runs on without an order.
            unsafe { Bun__AOT__startOrderRecording(beside_profile) };
            return;
        }
        let Some(path) = bun_core::env_var::BUN_AOT_ORDER_OUT.get_not_empty() else {
            return;
        };
        let pid = std::process::id().to_string();
        let path = bun_core::strings::replace_owned(path, b"%p", pid.as_bytes());
        let Ok(path) = std::ffi::CString::new(path) else {
            return;
        };
        // SAFETY: `path` ends with a NUL and outlives the call. The sentence is a literal.
        let failure = unsafe { Bun__AOT__startOrderRecording(path.as_ptr()) };
        if failure.len != 0 {
            // SAFETY: as above.
            let sentence = unsafe { core::slice::from_raw_parts(failure.ptr, failure.len) };
            bun_core::Output::err_generic(
                "BUN_AOT_ORDER_OUT: nothing is recorded: {}",
                (bstr::BStr::new(sentence),),
            );
            bun_core::Output::flush();
        }
    }

    pub(super) fn set_verbose() -> bool {
        let is_verbose = bun_core::env_var::BUN_AOT_VERBOSE.get().unwrap_or(false);
        Bun__AOT__setVerbose(is_verbose);
        is_verbose
    }
}

pub(crate) fn finish_order_recording() {
    unsafe extern "C" {
        safe fn Bun__AOT__finishOrderRecording();
    }
    Bun__AOT__finishOrderRecording();
}

pub fn identity_error_sentence(error: IdentityError) -> &'static str {
    match error {
        IdentityError::NoBuildId => "this executable has no build id",
        IdentityError::UnrecognizedExecutable => "unrecognized executable format",
        IdentityError::Malformed => "malformed executable headers",
    }
}

#[rustfmt::skip]
fn sentence_of(verdict: ImageVerdict) -> Option<&'static str> {
    Some(match verdict {
        ImageVerdict::Accepted => return None,
        ImageVerdict::Unsupported => "this build of Bun doesn't support ahead-of-time compiled code",
        ImageVerdict::CompiledCodeDisabled => "compiled code is disabled (BUN_JSC_useAOT=0)",
        ImageVerdict::NotAnImage => "the file is corrupt (bad header)",
        ImageVerdict::Truncated => "the file is truncated. Copy or download it again",
        ImageVerdict::Misaligned => "the code isn't page-aligned. Something modified the executable after it was built",
        ImageVerdict::LowPagesAccessible => "it needs the lowest pages of the address space to be unmapped, and this system maps them or doesn't let a program ask",
        ImageVerdict::NoCode => "it contains no code",
        ImageVerdict::CannotMapCode => "its code could not be mapped as executable memory",
        ImageVerdict::NeedsCellCage => "it needs a reserved address range for the JavaScript heap, and this process doesn't have one. Rebuild with --aot-huge-heap to remove the heap limit",
        ImageVerdict::OptionsConflict => "it was built with different engine options than this process uses. Unset any BUN_JSC_* environment variables, or rebuild",
        ImageVerdict::MalformedTables => "the file is corrupt (bad tables)",
        ImageVerdict::StampMismatch => "the compiler that built it doesn't match the runtime in this executable. Rebuild it",
        ImageVerdict::IdentityMismatch => "it was built for a different build of Bun than the one in this executable. Rebuild it",
        #[cfg(not(bun_refuses_execute_only_start))]
        ImageVerdict::CodeAtFixedAddress => "its code can't be placed at a random address here, and it doesn't run at a fixed one. The system refuses to map the file as executable memory and to move the loaded code with mremap",
        #[cfg(bun_refuses_execute_only_start)]
        ImageVerdict::CodeAtFixedAddress => "its code can't be placed at a random address here, and it doesn't run at a fixed one. The system refuses to map the file as executable memory",
        ImageVerdict::OutsideItsSegments => "its header names code or data outside the segments the executable loads them in. Something modified the executable after it was built",
        ImageVerdict::CannotReadExecutable => "the executable's own file can't be opened for reading, and this build of Bun doesn't run without that",
    })
}

#[cfg(bun_hardened)]
fn sentence_of_failure(failure: write_execute::Failure) -> String {
    use write_execute::Failure::{Failed, NotInForce};
    let what_happened = match failure {
        Failed { call, errno } => format!("{call} failed with {errno}"),
        NotInForce { call } => format!("{call} succeeded and is not in force"),
    };
    format!("{what_happened}, and this build of Bun doesn't run without it")
}

fn exit_with(sentence: &str) -> ! {
    bun_core::Output::err_generic("can't run this executable's compiled code: {}", (sentence,));
    bun_core::Output::flush();
    bun_core::Global::exit(1)
}

#[cfg(test)]
mod tests {
    use super::settings_for_debugging::image_summary;
    use super::*;

    const SOURCE_PATH: &[u8] = b"/project/app.ts";
    const GRAPH_NAME: &[u8] = if cfg!(windows) {
        b"B:/~BUN/root/app.js"
    } else {
        b"/$bunfs/root/app.js"
    };
    const MODULE_PATH: &[u8] = if cfg!(windows) {
        b"B:/~BUN/root/app.ts"
    } else {
        b"/$bunfs/root/app.ts"
    };
    const UNKNOWN_GRAPH_NAME: &[u8] = if cfg!(windows) {
        b"B:/~BUN/root/other.js"
    } else {
        b"/$bunfs/root/other.js"
    };

    struct FakeGraph {
        program: Option<CompiledProgram>,
    }

    impl StandaloneModuleGraph for FakeGraph {
        fn find_assume_standalone_path(&self, _name: &[u8]) -> Option<&'static [u8]> {
            None
        }
        fn base_public_path_with_default_suffix(&self) -> &'static [u8] {
            b""
        }
        fn compiled_program(&self) -> Option<&CompiledProgram> {
            self.program.as_ref()
        }
        fn compiled_entry_point(&self, name: &[u8]) -> Option<&CompiledEntryPoint> {
            let program = self.program.as_ref()?;
            (name == GRAPH_NAME || name == MODULE_PATH).then(|| &program.entry_points[0])
        }
    }

    fn graph_of(program: Option<CompiledProgram>) -> &'static dyn StandaloneModuleGraph {
        Box::leak(Box::new(FakeGraph { program }))
    }

    fn graph_with_entry_point(preserves_source_paths: bool) -> &'static dyn StandaloneModuleGraph {
        let entry_point = CompiledEntryPoint {
            file_index: 0,
            module_id: 7,
            source_path: SOURCE_PATH,
            module_path: MODULE_PATH,
        };
        graph_of(Some(CompiledProgram::new(
            b"image",
            None,
            Box::new([entry_point]),
            Box::new([0]),
            preserves_source_paths,
        )))
    }

    #[test]
    fn module_key_is_module_path() {
        let graph = graph_with_entry_point(false);
        assert_eq!(entry_module_key_in(graph, GRAPH_NAME), MODULE_PATH);
        assert_eq!(entry_module_key_in(graph, MODULE_PATH), MODULE_PATH);
        assert_eq!(entry_module_key_in(graph, SOURCE_PATH), MODULE_PATH);
    }

    #[test]
    fn module_key_in_place_is_source_path() {
        let graph = graph_with_entry_point(true);
        assert_eq!(entry_module_key_in(graph, GRAPH_NAME), SOURCE_PATH);
        assert_eq!(entry_module_key_in(graph, SOURCE_PATH), SOURCE_PATH);
    }

    #[test]
    fn unknown_path_is_unchanged() {
        for graph in [graph_with_entry_point(false), graph_with_entry_point(true)] {
            assert_eq!(
                entry_module_key_in(graph, UNKNOWN_GRAPH_NAME),
                UNKNOWN_GRAPH_NAME
            );
            assert_eq!(
                entry_module_key_in(graph, b"/project/other.ts"),
                b"/project/other.ts"
            );
        }
    }

    #[test]
    fn graph_without_compiled_program_changes_nothing() {
        let graph = graph_of(None);
        assert_eq!(entry_module_key_in(graph, GRAPH_NAME), GRAPH_NAME);
        assert_eq!(entry_module_key_in(graph, SOURCE_PATH), SOURCE_PATH);
    }

    #[test]
    fn image_summary_has_sizes_and_code_address() {
        assert_eq!(
            image_summary(81920, 16384, 0x1234_c000),
            "[aot] image: 81920 bytes, 16384 of code at 0x1234c000"
        );
    }

    #[test]
    fn rejection_sentences_are_distinct() {
        let mut sentences = Vec::new();
        for raw in 0..ImageVerdict::COUNT as u32 {
            let verdict = ImageVerdict::from_wire(raw).unwrap();
            let sentence = sentence_of(verdict);
            assert_eq!(sentence.is_none(), verdict == ImageVerdict::Accepted);
            sentences.extend(sentence);
        }
        assert_eq!(sentences.len(), ImageVerdict::COUNT - 1);
        sentences.sort_unstable();
        sentences.dedup();
        assert_eq!(sentences.len(), ImageVerdict::COUNT - 1);
    }
}
