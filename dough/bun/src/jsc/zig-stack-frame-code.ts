"use on demand";

export type ZigStackFrameCode = u8;

export const ZIG_STACK_FRAME_CODE_NONE: ZigStackFrameCode = 0;

/** 🏃 */
export const ZIG_STACK_FRAME_CODE_EVAL: ZigStackFrameCode = 1;

/** λ */
export const ZIG_STACK_FRAME_CODE_FUNCTION: ZigStackFrameCode = 3;

/** 🌎 */
export const ZIG_STACK_FRAME_CODE_GLOBAL: ZigStackFrameCode = 4;

/** ⚙️ */
export const ZIG_STACK_FRAME_CODE_WASM: ZigStackFrameCode = 5;

/** 👷 */
export const ZIG_STACK_FRAME_CODE_CONSTRUCTOR: ZigStackFrameCode = 6;
