#![feature(core_io_borrowed_buf)]

mod cases;
mod compress;
mod decompress;
mod lane_kernels;
mod support;

use support::uncounted;
