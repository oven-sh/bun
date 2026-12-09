"use on demand";
"use among threads";
import { Vec, pinned } from "../../../rust/vec.ts";
import { isArm64, u64 } from "dough";
import { limitIdValue } from "../ir/limits.ts";
import { Architecture, LIMIT_ID_ALL, LimitId } from "../../codegen/aot-schema-interface.ts";
import { QUERY_LIMIT_ALL, QueryLimit, type QueryLimits } from "../../sema/check/aot/answers.ts";

const LIMIT_ID_ALL_AT_HAND: Inline<Lasting<LimitId[]>, 44> = LIMIT_ID_ALL.slice();
const HOST_ARCHITECTURE: Architecture = isArm64() ? Architecture.ARM64 : (Architecture.X86_64 as Architecture);

export class LimitValues implements Value {
  constructor(readonly values: Inline<Lasting<u64[]>, 44>) {}

  static forTarget(architecture: Architecture): Pinned<LimitValues> {
    const all = pinned(new Vec<u64>());
    all.reserve(44);
    for (let i = 0; i < 44; i++) all.push(limitIdValue(LIMIT_ID_ALL_AT_HAND[i], architecture));
    return new LimitValues(all.all().slice());
  }

  static forHost(): Pinned<LimitValues> {
    return LimitValues.forTarget(HOST_ARCHITECTURE);
  }

  get(this: Pinned<LimitValues>, limit: LimitId): u64 {
    return this.values[limit];
  }

  forQueries(this: Pinned<LimitValues>): QueryLimits {
    return [
      this.get(limitOfQueries(QUERY_LIMIT_ALL[0])),
      this.get(limitOfQueries(QUERY_LIMIT_ALL[1])),
      this.get(limitOfQueries(QUERY_LIMIT_ALL[2])),
      this.get(limitOfQueries(QUERY_LIMIT_ALL[3])),
    ];
  }
}

function limitOfQueries(limit: QueryLimit): LimitId {
  "use inline";
  switch (limit) {
    case QueryLimit.ConstructorParentsFollowed:
      return LimitId.MaxConstructorParentsFollowed;
    case QueryLimit.FunctionsGivenThis:
      return LimitId.MaxFunctionsGivenThis;
    case QueryLimit.TermsReadForProduct:
      return LimitId.MaxTermsReadForProduct;
    default:
      return LimitId.MaxDeclaredSignatureDepth;
  }
}
