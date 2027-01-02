//! What `static_tier/natives/StaticModules.cpp` needs of Bun's resolver and of its parser of `.env` files.

use bun_resolve_builtins::{Alias, Cfg};

/// # Safety
/// `name` points to `length` bytes.
#[unsafe(no_mangle)]
unsafe extern "C" fn Bun__StaticTier__isHardcodedModule(name: *const u8, length: usize) -> bool {
    // SAFETY: the caller's promise.
    let name = unsafe { core::slice::from_raw_parts(name, length) };
    Alias::has(name, bun_ast::Target::Bun, Cfg::default())
}

/// Gives `add` each name and then its value, as `util.parseEnv` finds them.
///
/// # Safety
/// `text` points to `length` bytes.
#[unsafe(no_mangle)]
unsafe extern "C" fn Bun__StaticTier__parseEnv(
    text: *const u8,
    length: usize,
    list: *mut core::ffi::c_void,
    add: extern "C" fn(*mut core::ffi::c_void, *const u8, usize),
) {
    let mut loader = bun_dotenv::env_loader::Loader::init();
    // SAFETY: the caller's promise.
    loader.load_from_string::<true, false>(unsafe { core::slice::from_raw_parts(text, length) });
    for (name, entry) in loader.map.map.iter() {
        add(list, name.as_ptr(), name.len());
        add(list, entry.value.as_ptr(), entry.value.len());
    }
}
