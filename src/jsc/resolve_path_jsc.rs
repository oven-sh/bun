use bun_core::String as BunString;

pub(crate) fn resolve_in_working_directory(input: &BunString) -> BunString {
    let str = input.to_utf8();

    // The cwd is the FileSystem singleton's top_level_dir (resolver_jsc.rs
    // uses the same backing storage).
    let cwd: &[u8] = bun_core::working_directory_in_executable()
        .unwrap_or_else(|| bun_paths::fs::FileSystem::instance().top_level_dir());

    let mut path = bun_paths::Path::resolve(&[cwd, str.slice()]);
    path.copy_trailing_sep_from(str.slice());
    BunString::clone_utf8(&path)
}
