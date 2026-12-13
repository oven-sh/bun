#![feature(core_io_borrowed_buf)]

mod cases;
mod compress;
mod decompress;
#[path = "../lane_kernels.rs"]
mod lane_kernels;
mod support;

use support::uncounted;
