mod records;
#[cfg(test)]
mod shared;
mod used_features;

#[cfg(test)]
pub(crate) mod testing;
#[cfg(test)]
mod tests;
#[cfg(test)]
#[path = "standalone/engine_stubs.rs"]
mod unlinked_engine;

use core::ffi::c_void;
use core::num::NonZeroUsize;

#[cfg(not(test))]
use bun_aot_interface::engine::shared;
use bun_core::CodeGenerationFromStrings;
use bun_core::ffi::{FfiSlice, zeroed};
use bun_options_types::aot_options::{AotOptions, HeapSize};
use bun_removable_features::{Feature, FeatureSet};

pub use self::records::{Position, builtin_of, feature_of, position_of};
pub use self::shared::{
    EngineModuleId, ExecutableIdentity, RegExpLiteralCreation, RejectedOptionWord, StoredStrings,
    StoredStringsForm, TargetImageForm, classify_regexp_literal, describe_difference_of_runtime,
    describe_regexp_construction_error, describe_regexp_syntax_error, has_compiler,
    image_alignment, read_stored_strings, relocate_image,
};
#[cfg(test)]
use self::tests::{
    fake_apply_option_word as Bun__AOT__applyOptionWord,
    fake_initialize_options as Bun__AOT__initializeOptions,
};
pub use self::used_features::used_features;
use crate::emit::{ExternalBodies, ExternalFunctionBodies, ProgramBytes};
pub use crate::ir::generated::{
    AccessCountRecord, AccessRecord, AllocationRemarkRecord, BuiltinUseRecord, FeatureUseRecord,
    FormBytesRecord, FunctionNameRecord, InlinedStringRecord, InternalErrorRecord,
    LayoutNameRecord, LocaleUseRecord, MissingFunctionRecord, MissingModuleRecord,
    ModuleBytesRecord, ObfuscatedSiteRecord, SharingRemarkRecord, SourceLocation, TextRange,
    TypeOriginRecord, TypeTestRecord, UnseenCodeRecord, UserDiagnosticRecord, Witness,
    WorkerEntryRecord, WorkerStartRecord, WorkerURLStartRecord,
};
use crate::ir::generated::{
    AdmittedCode, CompileAction, CompileOptions, ExcludedCode, ImageForm, OutputOptions,
    ReferenceWidth, ReportSet, ResultSection,
};
use crate::ir::ids::{Id, ModuleId};
use crate::report::{ModuleSource, SourceTexts, engine_reports_for};
use crate::statistics::LimitValues;

#[derive(Copy, Clone)]
pub struct EngineRequest<'a> {
    pub options: &'a AotOptions,
    pub identity: ExecutableIdentity,
    pub image_form: Option<TargetImageForm>,
    pub thread_count: NonZeroUsize,
    pub lists_inlined_strings: bool,
}

#[repr(transparent)]
#[derive(Copy, Clone)]
pub struct EngineOptions {
    record: CompileOptions,
}

bun_core::impl_no_uninit!(EngineOptions);
bun_core::impl_zeroable!(CompileOptions);

fn default_record() -> CompileOptions {
    let mut record: CompileOptions = zeroed();
    Bun__AOT__initializeOptions(&mut record);
    record
}

fn apply_option_word(record: &mut CompileOptions, word: &[u8]) -> Result<(), RejectedOptionWord> {
    let mut sentence = Vec::new();
    loop {
        // SAFETY: the engine reads `word`, reads and writes `record`, and writes at most `sentence.len()` bytes before it returns.
        let length = unsafe {
            Bun__AOT__applyOptionWord(
                &raw mut *record,
                BunAOTBytes::from_slice(word),
                sentence.as_mut_ptr(),
                sentence.len(),
            )
        };
        if length == 0 {
            return Ok(());
        }
        if length == sentence.len() {
            let word = word.to_vec();
            return Err(RejectedOptionWord { word, sentence });
        }
        sentence.resize(length, 0);
    }
}

fn reports_of(options: &AotOptions) -> ReportSet {
    let mut reports = ReportSet::default();
    if options.emits_symbols {
        reports |= ReportSet::SYMBOLS;
    }
    reports |= engine_reports_for(options.explain);
    reports
}

fn fill_record(record: &mut CompileOptions, request: &EngineRequest<'_>) {
    let options = request.options;
    record.executable_identity = request.identity.0;
    match request.image_form {
        Some(TargetImageForm::Absolute) => record.target.image_form = ImageForm::Absolute,
        Some(TargetImageForm::PositionIndependent) => {
            record.target.image_form = ImageForm::PositionIndependent;
        }
        None => {}
    }
    record.target.reference_width = match options.heap {
        HeapSize::Standard => ReferenceWidth::Narrow,
        HeapSize::Huge => ReferenceWidth::Wide,
    };
    record.reports = reports_of(options);
    record.excluded_code |= ExcludedCode::UNLISTED_GLOBALS;
    if request.lists_inlined_strings {
        record.reports |= ReportSet::INLINED_STRINGS;
    }
    record.thread_count = u32::try_from(request.thread_count.get()).unwrap_or(u32::MAX);
    if options.admits_inspector {
        record.admitted_code |= AdmittedCode::INSPECTOR;
    }
    if options.runs_tests {
        record.admitted_code |= AdmittedCode::REPLACED_BUILTINS;
    }
    if options.asks_for_js_threads
        || bun_core::env_var::BUN_DEBUG_TEST_AOT_THREADS.get() == Some(true)
    {
        record.admitted_code |= AdmittedCode::THREADS;
    }
    if !options.omits_builtin_modules {
        record.excluded_code |= ExcludedCode::LIBRARY_TEXT;
    }
    match options.code_generation_from_strings {
        CodeGenerationFromStrings::Allowed => {}
        CodeGenerationFromStrings::DisallowedLikeNode => {
            record.excluded_code |= ExcludedCode::EVALUATED_TEXT;
        }
        CodeGenerationFromStrings::Strict => {
            record.excluded_code |=
                ExcludedCode::EVALUATED_TEXT | ExcludedCode::HOST_EVALUATED_TEXT;
        }
    }
    if !options.embeds_function_source {
        record.excluded_code |= ExcludedCode::FUNCTION_SOURCE;
    }
    if !options.loads_code_from_disk {
        record.excluded_code |= ExcludedCode::CODE_OUTSIDE_IMAGE;
    }
    if options.obfuscates {
        record.output |= OutputOptions::OBFUSCATE;
    }
    if options.keeps_names {
        record.output |= OutputOptions::KEEPS_FUNCTION_NAMES;
    }
    if options.records_order {
        record.output |= OutputOptions::RECORDS_ORDER;
    }
    if options.runs_in_several_realms {
        record.output |= OutputOptions::RUNS_IN_SEVERAL_REALMS;
    }
    let mut removed = FeatureSet::from_features(&options.trim.remove_internal);
    for name in &options.trim.remove {
        removed.union_with(&name.features());
    }
    let is_allowed =
        |feature| (options.trim.allow.iter()).any(|name| name.features().contains(feature));
    if options.omits_foreign_calls || removed.contains(Feature::Ffi) {
        record.excluded_code |= ExcludedCode::FOREIGN_CALLS;
    } else if options.trim.removes_unused && !is_allowed(Feature::Ffi) {
        record.excluded_code |= ExcludedCode::FOREIGN_CALLS_OF_UNSEEN_CODE;
    }
    if options.trim.removes_unused {
        record.excluded_code |= ExcludedCode::FEATURES_NAMED_AT_RUN_TIME;
    }
    fill_feature_bits(&mut record.removed_features, &removed);
    fill_feature_bits(
        &mut record.target.features_retained_by_name,
        &if options.trim.removes_unused {
            FeatureSet::all()
        } else {
            bun_trim::features_retained_by_name()
        },
    );
}

fn fill_feature_bits(bits: &mut [u64; 8], features: &FeatureSet) {
    for feature in features.iter() {
        let index = usize::from(feature.index());
        bits[index / 64] |= 1 << (index % 64);
    }
}

impl EngineOptions {
    pub fn new(request: &EngineRequest<'_>) -> Result<EngineOptions, RejectedOptionWord> {
        let mut record = default_record();
        fill_record(&mut record, request);
        for word in &request.options.option_words {
            apply_option_word(&mut record, word)?;
        }
        Ok(EngineOptions { record })
    }

    pub fn limit_threads(&mut self, count: NonZeroUsize) {
        let count = u32::try_from(count.get()).unwrap_or(u32::MAX);
        self.record.thread_count = self.record.thread_count.min(count);
    }

    pub fn check_only(&mut self) {
        self.record.action = CompileAction::CheckOnly;
    }

    pub fn refuse_code_outside_image(&mut self) {
        self.record.excluded_code |= ExcludedCode::CODE_OUTSIDE_IMAGE;
    }

    pub fn admits_js_threads(&self) -> bool {
        self.record.admitted_code.contains(AdmittedCode::THREADS)
    }

    pub fn admit_js_threads(&mut self) {
        self.record.admitted_code |= AdmittedCode::THREADS;
    }

    /// The record as the engine gets it, to be written behind a program that goes to a file: which code is left out is no part of the
    /// program, and whoever compiles the file again is to compile what this build compiled. The number of threads is left out: it
    /// changes nothing in what is compiled, and builds that differ in it alone write the same file.
    pub fn record_bytes(&self) -> Vec<u8> {
        let mut options = *self;
        options.record.thread_count = 0;
        bun_core::bytes_of(&options).to_vec()
    }

    pub fn makes_image(&self) -> bool {
        self.record.action == CompileAction::Compile
    }

    pub fn limit_values(&self) -> LimitValues {
        LimitValues::for_target(self.record.target.architecture)
    }
}

pub fn check_option_word(
    earlier_words: &[Box<[u8]>],
    word: &[u8],
) -> Result<(), RejectedOptionWord> {
    let mut record = default_record();
    for earlier in earlier_words {
        apply_option_word(&mut record, earlier)?;
    }
    apply_option_word(&mut record, word)
}

pub fn compile(
    program: ProgramBytes,
    options: &EngineOptions,
    texts: &mut SourceTexts,
    order_file: &[u8],
) -> EngineResult {
    let bytes = BunAOTBytes::from_slice(program.as_slice());
    let external_bodies = program
        .external_bodies()
        .map(ExternalBodies::as_engine_argument);
    let mut owner = ProgramOwner {
        program: Some(program),
        drops_on_region_thread: options.record.thread_count > 1,
    };
    // SAFETY: the engine stops reading `bytes` before it calls `release_bytes_of_program`, and `bytes` and the bodies
    // before it calls `release_program` or returns. It calls these two with `owner`, never concurrently, and the other
    // four with `texts`. It calls `release_function_sources` after the other three function source callbacks have
    // returned and after its last read through a pointer from `view_function_source`. It passes `copy_function_source`
    // a buffer of the size that `function_source_size` returned. It keeps none of `external_bodies`, `owner`,
    // `options`, `texts` and `order_file` after it returns, and its result has no other owner. The callbacks can run
    // on other threads: `assert_send` checks the references they take.
    let result = unsafe {
        Bun__AOT__compile(
            bytes,
            external_bodies.as_ref(),
            release_program,
            release_bytes_of_program,
            &mut owner,
            &options.record,
            &REGION_THREADS,
            function_source_size,
            copy_function_source,
            view_function_source,
            release_function_sources,
            texts,
            order_file.into(),
        )
    };
    EngineResult::new(result.expect("Bun__AOT__compile returned null"))
}

struct ProgramOwner {
    program: Option<ProgramBytes>,
    drops_on_region_thread: bool,
}

const fn assert_send<T: Send>() {}

const _: () = assert_send::<(&mut ProgramOwner, &mut SourceTexts, &SourceTexts)>();

extern "C" fn function_source_size(texts: &SourceTexts, module: u32) -> usize {
    texts
        .get(ModuleId::new(module as usize))
        .map_or(0, ModuleSource::function_source_len)
}

/// SAFETY: `destination` has room for the size that `function_source_size` returned.
unsafe extern "C" fn copy_function_source(texts: &SourceTexts, module: u32, destination: *mut u8) {
    let Some(source) = texts.get(ModuleId::new(module as usize)) else {
        return;
    };
    // SAFETY: the caller's promise.
    let destination =
        unsafe { core::slice::from_raw_parts_mut(destination, source.function_source_len()) };
    texts.copy_function_source_to(source, destination);
}

extern "C" fn view_function_source(texts: &SourceTexts, module: u32) -> *const u8 {
    let source = texts.get(ModuleId::new(module as usize));
    let held = source.and_then(|source| texts.held_function_source(source));
    held.map_or(core::ptr::null(), <[u8]>::as_ptr)
}

extern "C" fn release_function_sources(texts: &mut SourceTexts) {
    texts.release_function_sources();
}

extern "C" fn release_program(owner: &mut ProgramOwner) {
    let Some(program) = owner.program.take() else {
        return;
    };
    if owner.drops_on_region_thread {
        bun_sema_driver::drop_on_region_thread(program);
    } else {
        drop(program);
    }
}

extern "C" fn release_bytes_of_program(owner: &mut ProgramOwner) {
    if let Some(program) = &mut owner.program {
        program.free_bytes();
    }
}

pub struct EngineResult {
    _result: OwnedBunAOTResult,
    sections: [BunAOTBytes; ResultSection::COUNT],
}

impl EngineResult {
    fn new(result: OwnedBunAOTResult) -> EngineResult {
        let sections =
            ResultSection::ALL.map(|section| Bun__AOT__resultSection(&result, section.to_wire()));
        EngineResult {
            _result: result,
            sections,
        }
    }

    pub fn image(&self) -> Option<&[u8]> {
        let image = self.elements::<u8>(ResultSection::Image);
        (!image.is_empty()).then_some(image)
    }

    pub fn image_mut_and_symbols(&mut self) -> (Option<&mut [u8]>, &[u8]) {
        let BunAOTBytes { ptr, len } = self.sections[ResultSection::Image as usize];
        // SAFETY: the bytes are memory of the engine's result that may be written, no other section holds any of them, `self` is the
        // only owner of the result, and its exclusive borrow lasts as long as the slice.
        let image =
            (len > 0).then(|| unsafe { core::slice::from_raw_parts_mut(ptr.cast_mut(), len) });
        (image, self.symbols())
    }

    pub fn text(&self, range: TextRange) -> &[u8] {
        let start = range.offset as usize;
        self.elements::<u8>(ResultSection::Text)
            .get(start..start + range.length as usize)
            .unwrap_or(&[])
    }

    pub fn entry_module_ids(&self) -> &[EngineModuleId] {
        self.elements(ResultSection::EntryModuleIds)
    }

    pub fn statistics(&self) -> &[u64] {
        self.elements(ResultSection::Statistics)
    }

    pub fn symbols(&self) -> &[u8] {
        self.elements(ResultSection::Symbols)
    }

    fn elements<T>(&self, section: ResultSection) -> &[T] {
        // SAFETY: `_result` owns the section, and the engine, built from the same schema, wrote the `T` of each caller.
        unsafe { self.sections[section as usize].as_slice() }
    }
}

// SAFETY: nothing but its owner touches the C++ object after `Bun__AOT__compile` returns, and `Bun__AOT__freeResult` may run on any thread.
unsafe impl Send for EngineResult {}
// SAFETY: every accessor that shares `self` only reads.
unsafe impl Sync for EngineResult {}

#[repr(C)]
#[derive(Copy, Clone)]
struct BunAOTBytes {
    ptr: *const u8,
    len: usize,
}

impl BunAOTBytes {
    fn from_slice(bytes: &[u8]) -> BunAOTBytes {
        BunAOTBytes {
            ptr: bytes.as_ptr(),
            len: bytes.len(),
        }
    }

    /// SAFETY: While `self` is borrowed, `ptr` is readable for `len` bytes, aligned for `T`, and holds valid values of `T`.
    unsafe fn as_slice<T>(&self) -> &[T] {
        if self.len == 0 {
            return &[];
        }
        // SAFETY: the caller's promise.
        unsafe { core::slice::from_raw_parts(self.ptr.cast::<T>(), self.len / size_of::<T>()) }
    }
}

bun_opaque::opaque_handle! { struct BunAOTResult; }
bun_opaque::owned_handle! { OwnedBunAOTResult(BunAOTResult) => Bun__AOT__freeResult; }

#[repr(C)]
struct HostThreadPool {
    schedule: unsafe extern "C" fn(run: unsafe extern "C" fn(*mut c_void), argument: *mut c_void),
}

static REGION_THREADS: HostThreadPool = HostThreadPool {
    schedule: bun_sema_driver::run_on_region_thread,
};

unsafe extern "C" {
    #[cfg(not(test))]
    safe fn Bun__AOT__initializeOptions(options: &mut CompileOptions);
    #[cfg(not(test))]
    fn Bun__AOT__applyOptionWord(
        options: *mut CompileOptions,
        word: BunAOTBytes,
        message: *mut u8,
        capacity: usize,
    ) -> usize;
    #[expect(improper_ctypes, reason = "C++ only passes the owners back to Rust")]
    fn Bun__AOT__compile(
        program: BunAOTBytes,
        external_bodies: Option<&ExternalFunctionBodies>,
        release_program: extern "C" fn(&mut ProgramOwner),
        release_bytes_of_program: extern "C" fn(&mut ProgramOwner),
        program_owner: &mut ProgramOwner,
        options: &CompileOptions,
        thread_pool: &'static HostThreadPool,
        function_source_size: extern "C" fn(&SourceTexts, u32) -> usize,
        copy_function_source: unsafe extern "C" fn(&SourceTexts, u32, *mut u8),
        view_function_source: extern "C" fn(&SourceTexts, u32) -> *const u8,
        release_function_sources: extern "C" fn(&mut SourceTexts),
        function_source_owner: &mut SourceTexts,
        order_file: FfiSlice<'_>,
    ) -> Option<OwnedBunAOTResult>;
    safe fn Bun__AOT__resultSection(result: &BunAOTResult, section: u32) -> BunAOTBytes;
    fn Bun__AOT__freeResult(result: *mut BunAOTResult);
}

trait ResultRecord: Copy {
    const SECTION: ResultSection;
}

macro_rules! result_records {
    ($($name:ident: $record:ident = $section:ident,)*) => {
        $(impl ResultRecord for $record {
            const SECTION: ResultSection = ResultSection::$section;
        })*

        impl EngineResult {
            $(pub fn $name(&self) -> &[$record] {
                self.elements($record::SECTION)
            })*
        }
    };
}

result_records! {
    user_diagnostics: UserDiagnosticRecord = UserDiagnostics,
    internal_errors: InternalErrorRecord = InternalErrors,
    unseen_code: UnseenCodeRecord = UnseenCode,
    builtins_used: BuiltinUseRecord = BuiltinsUsed,
    features_used: FeatureUseRecord = FeaturesUsed,
    locales_used: LocaleUseRecord = LocalesUsed,
    worker_entries: WorkerEntryRecord = WorkerEntries,
    worker_starts_without_name: WorkerStartRecord = WorkerStartsWithoutName,
    worker_starts_from_urls: WorkerURLStartRecord = WorkerStartsFromURLs,
    missing_library_functions: MissingFunctionRecord = MissingLibraryFunctions,
    missing_library_modules: MissingModuleRecord = MissingLibraryModules,
    obfuscated_sites: ObfuscatedSiteRecord = ObfuscatedSites,
    bytes_by_module: ModuleBytesRecord = BytesByModule,
    accesses: AccessRecord = Accesses,
    type_origins: TypeOriginRecord = TypeOrigins,
    access_counts: AccessCountRecord = AccessCounts,
    type_tests: TypeTestRecord = TypeTests,
    allocation_remarks: AllocationRemarkRecord = AllocationRemarks,
    sharing_remarks: SharingRemarkRecord = SharingRemarks,
    bytes_by_form: FormBytesRecord = BytesByForm,
    function_names: FunctionNameRecord = FunctionNames,
    layout_names: LayoutNameRecord = LayoutNames,
    inlined_strings: InlinedStringRecord = InlinedStrings,
}
