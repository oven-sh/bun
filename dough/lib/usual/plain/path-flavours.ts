"use dough";
import * as all from "node:path/posix";
import * as other from "node:path/win32";

export const posix = all, win32 = other;
posix.posix = win32.posix = posix;
posix.win32 = win32.win32 = win32;
