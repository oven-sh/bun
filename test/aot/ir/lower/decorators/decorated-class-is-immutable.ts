// RUN: link
// CHECK: variable {{*}}name="C" {{*}}flags=[IsImmutable]

declare const d: any;

@d
export class C {}
