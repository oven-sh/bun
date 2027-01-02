//! The flags of Node.js that change how modules load, and the realm that they run in. Set while the command line is parsed.

use core::sync::atomic::{AtomicBool, AtomicU8, Ordering};
use std::sync::OnceLock;

/// `RequireModule` in `NodeRequireModule.h`.
#[repr(u8)]
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum RequireModule {
    Default,
    /// `--require-module`: refuses what Node.js refuses.
    LikeNode,
    /// `--no-require-module`
    Disabled,
}

#[unsafe(no_mangle)]
static Bun__Node__RequireModule: AtomicU8 = AtomicU8::new(RequireModule::Default as u8);

impl RequireModule {
    pub fn set(self) {
        Bun__Node__RequireModule.store(self as u8, Ordering::Relaxed);
    }

    pub fn is_set(self) -> bool {
        Bun__Node__RequireModule.load(Ordering::Relaxed) == self as u8
    }
}

/// `--trace-require-module`: 1 is `all`, 2 is `no-node-modules`.
#[unsafe(no_mangle)]
pub static Bun__Node__TraceRequireModule: AtomicU8 = AtomicU8::new(0);

#[unsafe(no_mangle)]
pub static Bun__Node__PrintRequiredTLA: AtomicBool = AtomicBool::new(false);

/// `--input-type`
#[derive(Clone, Copy)]
pub struct InputType {
    pub system: InputSystem,
    pub language: InputLanguage,
}

#[derive(Clone, Copy)]
pub enum InputSystem {
    CommonJs,
    Esm,
}

#[derive(Clone, Copy)]
pub enum InputLanguage {
    JavaScript,
    TypeScript,
}

pub static INPUT_TYPE: OnceLock<InputType> = OnceLock::new();

/// The absolute path of `--experimental-package-map`.
pub static PACKAGE_MAP: OnceLock<Box<[u8]>> = OnceLock::new();

/// `--disable-proto`: 1 is `delete`, 2 is `throw`.
#[unsafe(no_mangle)]
pub static Bun__Node__DisableProto: AtomicU8 = AtomicU8::new(0);

#[unsafe(no_mangle)]
pub static Bun__Node__ExperimentalShadowRealm: AtomicBool = AtomicBool::new(false);

#[unsafe(no_mangle)]
pub static Bun__Node__Jitless: AtomicBool = AtomicBool::new(false);
#[unsafe(no_mangle)]
pub static Bun__Node__ProcessTimeout: AtomicBool = AtomicBool::new(false);

pub static PRESERVE_SYMLINKS_MAIN: AtomicBool = AtomicBool::new(false);

/// The flag alone, not `BUN_FEATURE_FLAG_INTERNAL_FOR_TESTING`.
#[unsafe(export_name = "Bun__Node__ExposeInternals")]
pub static EXPOSE_INTERNALS: AtomicBool = AtomicBool::new(false);

/// `--require` or `--import`
pub static HAS_PRELOAD: AtomicBool = AtomicBool::new(false);

pub static ENTRY_URL: AtomicBool = AtomicBool::new(false);

/// As `node`, without `--no-global-search-paths`.
pub static GLOBAL_SEARCH_PATHS: AtomicBool = AtomicBool::new(false);

/// As `node`, without `--no-experimental-detect-module`.
pub static DETECT_MODULE: AtomicBool = AtomicBool::new(false);

#[inline]
pub fn detects_module() -> bool {
    DETECT_MODULE.load(Ordering::Relaxed)
}

/// The executable was started as `node`. Set before the command line is parsed.
#[unsafe(export_name = "Bun__pretendsToBeNode")]
pub static PRETEND_TO_BE_NODE: AtomicBool = AtomicBool::new(false);

#[inline]
pub fn pretends_to_be_node() -> bool {
    PRETEND_TO_BE_NODE.load(Ordering::Relaxed)
}

/// `node --no-strip-types`
#[unsafe(export_name = "Bun__Node__NoStripTypes")]
pub static NO_STRIP_TYPES: AtomicBool = AtomicBool::new(false);

pub static NO_EXTRA_INFO_ON_FATAL_EXCEPTION: AtomicBool = AtomicBool::new(false);

pub static FROZEN_INTRINSICS: AtomicBool = AtomicBool::new(false);

/// `Storage`, `localStorage` and `sessionStorage` are globals.
pub static WEB_STORAGE: AtomicBool = AtomicBool::new(false);
pub static HAS_LOCAL_STORAGE_FILE: AtomicBool = AtomicBool::new(false);
