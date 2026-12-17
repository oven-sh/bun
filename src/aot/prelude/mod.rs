macro_rules! files {
    ($($name:literal),+ $(,)?) => {
        &[$(($name, || {
            bun_zstd::embed_compressed!(("src/aot/prelude/", $name), include_bytes!($name))
        })),+]
    };
}

pub const FILES: &[(&str, fn() -> &'static [u8])] = files![
    "array-search.ts",
    "array-sort.ts",
    "decorators.ts",
    "import-phases.ts",
    "iterator-consumers.ts",
    "rejected-imports.ts",
    "test-files.ts",
    "thread-copies.ts",
    "threads.ts",
    "written-lists.ts",
];

#[cfg(test)]
mod tests;
