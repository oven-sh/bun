//! What tests in JavaScript cannot bring about or see: archives of many gigabytes, how often the source is read, memory that is refused.
#![feature(allocator_ext)]

mod build;
mod compress;
mod contents;
mod deflate64;
mod directory;
mod encryption;
mod end;
mod errors;
mod kernels;
#[path = "../../zlib/tests/lane_kernels.rs"]
mod lane_kernels;
mod local;
mod metadata;
#[path = "../../parsers/native_test_shims.rs"]
mod native_test_shims;
mod refusals;
mod writer;

use refusals::uncounted;
