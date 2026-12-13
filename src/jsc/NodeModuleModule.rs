use crate::{
    self as jsc, JSArray, JSGlobalObject, JSValue, JsResult, StringJsc, Strong,
    VirtualMachineRef as VirtualMachine,
};
use bun_ast::Loader;
use bun_bundler::options::{DEFAULT_LOADERS, ImportSuffix};
use bun_core::{String as BunString, strings};
use bun_options_types::LoaderExt as _;
use bun_options_types::schema::api;

// `bun.schema.api.Loader` — bindgen-emitted schema enum.
// Mirrored as a transparent `u8` because the schema enum is *open*
// and the FFI caller may hand us discriminants outside
// the closed Rust `api::Loader` set; transmuting an unknown tag would be UB.
#[repr(transparent)]
#[derive(Copy, Clone, Eq, PartialEq, Debug)]
pub(crate) struct ApiLoader(pub u8);
impl ApiLoader {
    /// `_none = 254`.
    const NONE: Self = Self(api::Loader::_none as u8);
    const FILE: Self = Self(api::Loader::file as u8);

    /// Reconstruct the closed schema enum. Only valid when `self != NONE` is
    /// already established and the C++ caller honoured the `BunLoaderType`
    /// contract (headers-handwritten.h keeps the discriminants in sync).
    fn to_schema(self) -> api::Loader {
        debug_assert_ne!(self, Self::NONE);
        // C++ caller passes a valid `BunLoaderType` discriminant per
        // headers-handwritten.h; `from_raw` maps unknowns to `_none`.
        api::Loader::from_raw(self.0)
    }
}

// The C++ caller (NodeModuleModule.cpp
// `jsFunctionFindPath`) does the CallFrame → (BunString, JSArray*) extraction itself and
// invokes this with the coerced args directly — there is no CallFrame here.
#[unsafe(no_mangle)]
extern "C" fn NodeModuleModule__findPath(
    global: &JSGlobalObject,
    request_bun_str: &BunString,
    paths_maybe: Option<&JSArray>,
) -> JSValue {
    jsc::host_fn::to_js_host_call(global, || find_path(global, request_bun_str, paths_maybe))
}

// https://github.com/nodejs/node/blob/40ef9d541ed79470977f90eb445c291b95ab75a0/lib/internal/modules/cjs/loader.js#L666
fn find_path(
    global: &JSGlobalObject,
    request_bun_str: &BunString,
    paths_maybe: Option<&JSArray>,
) -> JsResult<JSValue> {
    let request_slice = request_bun_str.to_utf8();
    let request = request_slice.slice();

    let absolute_request = bun_paths::is_absolute(request);
    if !absolute_request && paths_maybe.is_none() {
        return Ok(JSValue::FALSE);
    }

    // for each path
    let found = if let Some(paths) = paths_maybe {
        'found: {
            let mut iter = paths.iterator(global)?;
            while let Some(path) = iter.next()? {
                let cur_path = BunString::from_js(path, global)?;

                if let Some(found) = find_path_inner(request_bun_str, &cur_path, global)? {
                    break 'found Some(found);
                }
            }

            break 'found None;
        }
    } else {
        find_path_inner(request_bun_str, &BunString::EMPTY, global)?
    };

    if let Some(str) = found {
        return str.into_js(global);
    }

    Ok(JSValue::FALSE)
}

fn find_path_inner(
    request: &BunString,
    cur_path: &BunString,
    global: &JSGlobalObject,
) -> JsResult<Option<BunString>> {
    Ok(VirtualMachine::resolve_maybe_needs_trailing_slash::<true>(
        global,
        request,
        cur_path,
        None,
        crate::virtual_machine::ResolveMode::RequireResolve,
    )?
    .ok())
}

pub(crate) fn stat(path: &[u8]) -> i32 {
    // Node passes the path to `uv_fs_stat` as a C string, which ends at the first NUL.
    let path = bun_core::slice_to_nul(path);
    // PERF: `exists_at_type`
    // takes a `&ZStr`, so we copy into a NUL-terminated heap buffer here.
    let zpath = bun_core::ZBox::from_bytes(path);
    match bun_sys::exists_at_type(bun_sys::Fd::cwd(), &zpath) {
        Ok(bun_sys::ExistsAtType::File) => 0, // Returns 0 for files.
        Ok(bun_sys::ExistsAtType::Directory) => 1, // Returns 1 for directories.
        Err(_) => -1, // Returns a negative integer for any other kind of strings.
    }
}

pub enum CustomLoader {
    Loader(Loader),
    Custom(Strong),
}

impl Default for CustomLoader {
    /// Placeholder for `StringArrayHashMap::get_or_put` — overwritten
    /// immediately when `!found_existing`.
    fn default() -> Self {
        CustomLoader::Loader(Loader::default())
    }
}

fn on_require_extension_modify(
    global: &JSGlobalObject,
    str: &[u8],
    loader: ApiLoader,
    value: JSValue,
) -> Result<(), bun_alloc::AllocError> {
    let vm = global.bun_vm();
    let is_built_in = DEFAULT_LOADERS.get(str).is_some();

    vm.commonjs_custom_extensions.with_mut(|extensions| {
        let gop = extensions.get_or_put(str)?;
        if !gop.found_existing {
            // The map boxed the key on insert.
            if is_built_in {
                vm.has_mutated_built_in_extensions.update(|n| n + 1);
            }

            *gop.value_ptr = if loader != ApiLoader::NONE {
                CustomLoader::Loader(Loader::from_api(loader.to_schema()))
            } else {
                CustomLoader::Custom(Strong::create(value, global))
            };
        } else if loader != ApiLoader::NONE {
            // Replacing with a built-in loader: drop any held Strong via assignment.
            *gop.value_ptr = CustomLoader::Loader(Loader::from_api(loader.to_schema()));
        } else {
            match gop.value_ptr {
                CustomLoader::Loader(_) => {
                    *gop.value_ptr = CustomLoader::Custom(Strong::create(value, global));
                }
                CustomLoader::Custom(strong) => strong.set(global, value),
            }
        }
        Ok::<_, bun_alloc::AllocError>(())
    })?;

    tell_resolver_the_extensions(vm);
    Ok(())
}

fn on_require_extension_modify_non_function(
    global: &JSGlobalObject,
    str: &[u8],
) -> Result<(), bun_alloc::AllocError> {
    let vm = global.bun_vm();
    let is_built_in = DEFAULT_LOADERS.get(str).is_some();

    if let Some(prev) = (vm.commonjs_custom_extensions).with_mut(|it| it.fetch_swap_remove(str)) {
        // `prev.key: Box<[u8]>` — freed on drop.
        if is_built_in {
            vm.has_mutated_built_in_extensions.update(|n| n - 1);
        }
        // `prev.value` drops here, releasing any held `Strong`.
        drop(prev);
    }

    tell_resolver_the_extensions(vm);
    Ok(())
}

pub(crate) fn forget_require_extensions(vm: &VirtualMachine) {
    drop(vm.commonjs_custom_extensions.take());
    vm.has_mutated_built_in_extensions.set(0);
    tell_resolver_the_extensions(vm);
}

fn tell_resolver_the_extensions(vm: &VirtualMachine) {
    let extensions = vm.commonjs_custom_extensions.get().keys().into();
    (vm.transpiler).with_mut(|t| t.resolver.opts.extra_cjs_extensions = extensions);
}

pub fn find_longest_registered_extension<'a>(
    vm: &'a VirtualMachine,
    filename: &[u8],
) -> Option<&'a CustomLoader> {
    let basename = bun_paths::basename(filename);
    let mut next: usize = 0;
    while let Some(i) = strings::index_of_char_pos(basename, b'.', next) {
        next = i + 1;
        if i == 0 {
            continue;
        }
        let ext = &basename[i..];
        if let Some(value) = vm.commonjs_custom_extensions.get().get(ext) {
            return Some(value);
        }
    }
    None
}

/// `NONE` if the result is that of the file's own loader, `FILE` if a function of the program loads the file.
/// `--isolate=modules` keeps the entries of finished files, so they decide nothing there.
#[unsafe(no_mangle)]
extern "C" fn NodeModuleModule__loaderForRequire(
    global: &JSGlobalObject,
    filename: &BunString,
    called: ApiLoader,
) -> ApiLoader {
    let vm = global.bun_vm();
    if vm.test_isolation_state.shares_global.get()
        || (called == ApiLoader::NONE && vm.commonjs_custom_extensions.get().len() == 0)
    {
        return ApiLoader::NONE;
    }
    let filename = filename.to_utf8();
    let filename = filename.slice();
    let query = strings::index_of_char_usize(filename, b'?').unwrap_or(filename.len());
    let (path, query) = filename.split_at(query);
    let extension = bun_paths::extension(path);
    let own = (vm.transpiler.get().options.loaders.get(extension).copied())
        .or_else(|| Loader::from_string(extension));
    let own = (ImportSuffix::find(query, own).map(ImportSuffix::loader)).or(own);
    let chosen = if called != ApiLoader::NONE {
        Loader::from_api(called.to_schema())
    } else {
        // As `transpile_file`.
        let entry = if vm.has_mutated_built_in_extensions.get() > 0 {
            find_longest_registered_extension(vm, filename)
        } else if own.is_none() {
            find_longest_registered_extension(vm, path)
        } else {
            None
        };
        match entry {
            None => return ApiLoader::NONE,
            Some(CustomLoader::Custom(_)) => return ApiLoader::FILE,
            Some(CustomLoader::Loader(loader)) => *loader,
        }
    };
    match (chosen, own) {
        (Loader::Js, Some(Loader::Js | Loader::Jsx)) | (Loader::Ts, Some(Loader::Ts) | None) => {
            ApiLoader::NONE
        }
        _ => ApiLoader(chosen.to_api() as u8),
    }
}

#[unsafe(no_mangle)]
extern "C" fn NodeModuleModule__onRequireExtensionModify(
    global: &JSGlobalObject,
    str: &BunString,
    loader: ApiLoader,
    value: JSValue,
) {
    let str_slice = str.to_utf8();
    if on_require_extension_modify(global, str_slice.slice(), loader, value).is_err() {
        bun_core::out_of_memory();
    }
}

#[unsafe(no_mangle)]
extern "C" fn NodeModuleModule__onRequireExtensionModifyNonFunction(
    global: &JSGlobalObject,
    str: &BunString,
) {
    let str_slice = str.to_utf8();
    if on_require_extension_modify_non_function(global, str_slice.slice()).is_err() {
        bun_core::out_of_memory();
    }
}
