// Made by tools/from-rust/cc.sh.
import { i64, u64 } from "dough";
import { Wide } from "../rust/wide.ts";

export const L_ABNORMAL_TERMINATION: u8 = 141;
export const L_ABS: u8 = 114;
export const L_ALLOCA: u8 = 117;
export const L_ALLOCA_OF_MICROSOFT: u8 = 138;
export const L_CEIL: u8 = 120;
export const L_CIMAG: u8 = 131;
export const L_CONJ: u8 = 132;
export const L_COPYSIGN: u8 = 129;
export const L_CREAL: u8 = 130;
export const L_EXCEPTION_CODE: u8 = 140;
export const L_EXCEPTION_INFO: u8 = 139;
export const L_FABS: u8 = 115;
export const L_FLOOR: u8 = 119;
export const L_FMA: u8 = 128;
export const L_FMAX: u8 = 126;
export const L_FMIN: u8 = 127;
export const L_LRINT: u8 = 134;
export const L_LROUND: u8 = 135;
export const L_MEMCPY: u8 = 110;
export const L_MEMMOVE: u8 = 111;
export const L_MEMPCPY: u8 = 133;
export const L_MEMSET: u8 = 112;
export const L_NEARBYINT: u8 = 123;
export const L_PLACE_OF_RETURN_ADDRESS: u8 = 137;
export const L_RETURN_ADDRESS: u8 = 136;
export const L_RINT: u8 = 122;
export const L_ROUND: u8 = 125;
export const L_ROUNDEVEN: u8 = 124;
export const L_SETJMP: u8 = 118;
export const L_SQRT: u8 = 116;
export const L_STRLEN: u8 = 113;
export const L_TRUNC: u8 = 121;
export const MADD: u32 = 0x1b000000;
export const MAKE_DETOUR_FOR_OPERAND_RDI: u8 = 7;
export const MAKE_DETOUR_FOR_OPERAND_RSI: u8 = 6;
export const MAKE_DETOUR_FOR_OPERAND_RSP: u8 = 4;
export const MASK0: u8 = 72;
export const MB: u32 = 0x100000;
export const MEANING: u32 = 1792;
export const MEANS_EXTRACT: u32 = 0x300;
export const MEANS_FIRST: u32 = 0x200;
/** In place of the size: which of `floor`, `ceil`, `trunc`, `rint`, `nearbyint`, `roundeven`, `round`, `fmax`, `fmin` and `fma`. */
export const MEANS_FUNCTION: u32 = 0x600;
export const MEANS_INSERT: u32 = 0x400;
export const MEANS_JOIN: u32 = 0x500;
export const MEANS_SPLAT: u32 = 0x100;
export const MEANS_SUM: u32 = 1792;
export const MEMBERS_TO_SEARCH: u32 = 12;
export const MH_OBJECT: u8 = 1;
export const MI: u8 = 4;
export const MINUS: u8 = 40;
export const MMX0: u8 = 64;
export const MOD: u8 = 17;
export const MODEQ: u8 = 57;
export const MODE_OF_CALLS: u8 = 128;
/** In `mode`, beside the number of bytes. */
export const MODE_OF_FLOAT: u8 = 32;
export const MODE_OF_VECTOR: u8 = 64;
/** A larger program is compiled function by function, each at its first call. */
export const MOST_BYTES_COMPILED_AT_ONCE: u64 = 0x100000n;
export const MOST_BYTES_OF_LIST_OF_PARTS: u32 = 0x10000;
export const MOST_BYTES_OF_TEXT: usize = 0x78000000;
export const MOST_DIGITS: usize = 12000;
export const MOST_EXPANSIONS: u32 = 0x4000000;
export const MOST_IDENTIFIERS: usize = 0x800000;
export const MOST_IN_A_ROW: i64 = 8n;
export const MOST_LEVELS: u32 = 200;
export const MOST_LEVELS_OF_OPERANDS: u32 = 20000;
export const MOST_LOOPS_IN_LOOPS: u32 = 100;
export const MOST_NAMES_LOOKED_FOR: usize = 32;
export const MOST_NESTED_EXPANSIONS: u32 = 100;
export const MOST_NESTED_INCLUDES: usize = 200;
export const MOST_NODES: usize = 0x800000;
export const MOST_NODES_OF_WORK: u32 = 10000;
/** Some passes of the back end take more than linear time. */
export const MOST_NODES_OPTIMIZED: u32 = 0x493e0;
export const MOST_NODES_THAT_WAIT: u32 = 0x3d0900;
export const MOST_OPERANDS: usize = 100;
/** Of what the baseline takes. */
export const MOST_OPERANDS_OF_INSN: usize = 7;
export const MOST_PARAMETERS: usize = 7;
export const MOST_REMEMBERED: usize = 0x1000;
export const MOST_ROUNDS: u32 = 1000;
export const MOST_SYMBOLS: usize = 0x1000000;
export const MOST_TEMPLATES_BEING_READ: u32 = 64;
export const MOST_TOKENS: usize = 0x1000000;
export const MOVES_BASE_FIRST: u32 = 0x800000;
export const MOVK: u32 = 0x72800000;
export const MOVN: u32 = 0x12800000;
export const MOVZ: u32 = 0x52800000;
export const MSL: u32 = 4;
export const MUL: u8 = 14;
export const MULEQ: u8 = 55;
export const MULHI: u8 = 27;
export const MUL_O: u32 = 48;
/** Of a definition: all others say the same. */
export const M_ALIKE: u8 = 64;
export const M_BUILTIN: u8 = 3;
export const M_CONTEXT: u8 = 8;
export const M_FN: u8 = 2;
export const M_MAY_ALIAS: u8 = 32;
export const M_NO_ESCAPE: u8 = 16;
export const M_OBJ: u8 = 1;
/** Of a parameter, which has no convention: `const T *restrict`. */
export const M_READ_ONLY: u8 = 1;
export const M_RESTRICT: u8 = 64;
export const M_TAIL: u8 = 128;
export const M_UNDEF: u8 = 0;
export const NAN: u32 = 58;
export const NANS: u32 = 61;
export const NEG: u8 = 29;
/** What is defined within the initializer of an object whose size is yet to be found out. */
export const NESTED: usize = 4;
export const NEVER: u8 = 3;
/** Where a counter starts again. */
export const NEVER_AGAIN: u64 = 0x7ffffff0n;
export const NODES_IN_32_KB: u32 = 8000;
export const NOEXP: u8 = 2;
export const NONE: u8 = 48;
export const NONTEMPORAL_LOAD: u32 = 87;
export const NONTEMPORAL_STORE: u32 = 88;
export const NOP: u8 = 0;
export const NOREG: u8 = 255;
export const NOT_FOR_ARGUMENTS: u64 = 0xffff00000000fe00n;
export const NOT_FOR_BACKEND: u32 = 1344;
export const NOT_SCALED: u32 = 0xfeffffff;
/** Places in a function, beside its entry (0) and the numbers of its loops. */
export const NOWHERE: u32 = 0x7fffff;
export const NO_BASE: u32 = 2;
export const NO_MEMORY: string = "there is not enough memory for the program";
export const NO_OPERATION: u32 = 0xd503201f;
export const NUM: u8 = 2;
export const OBJECT_SIZE: u32 = 23;
export const OFFSETOF: u32 = 7;
/** From the first of these words: vectors of more than 128 bits, 64 bytes apart. */
export const OFFSET_OF_WIDE_VECTORS: i64 = 152n;
/** In the number of a pattern that lies among those of the optimizer. */
export const OF_OPTIMIZER: u32 = 0x40000000;
export const ONCE: u8 = 1;
/** Beside a type: only the lowest bit counts. */
export const ONE_BIT: u8 = 128;
export const OR: u8 = 20;
/** In `c` of a volatile load or store: it acquires or releases. */
export const ORDERED: u32 = 1;
export const OREQ: u8 = 64;
/** No area, but the place from which offsets count. */
export const ORIGIN: usize = 11;
export const OROR: u8 = 53;
export const ORR_REG: u32 = 0x2a000000;
export const OTHER: u8 = 8;
export const OTHERWISE: u8 = 255;
export const P66: u32 = 0x660000;
export const PACK: u8 = 14;
export const PAGE: i32 = 0x1000;
export const PARAM: u8 = 6;
export const PASSED: u8 = 1;
export const PASSED_ON: u32 = 0x302120;
export const PASTE: u8 = 10;
export const PERCENT: u8 = 38;
export const PF2: u32 = 0xf20000;
export const PF3: u32 = 0xf30000;
/** In the `hint` of a variable: it has been declared with the name of a register. */
export const PINNED: u8 = 128;
export const PLACED: u32 = 0x80000000;
export const PLUS: u8 = 39;
/** `a` is a pointer, whose object the result does not leave. */
export const POINTS: u8 = 2;
export const POPCNT: u8 = 35;
export const POSTSET: u8 = 10;
export const PREFETCH: u8 = 61;
export const PREFETCH_: u32 = 21;
export const PREFIX_OF_VEX: u8 = 252;
export const PRESERVES_ALL: u8 = 4;
export const PRESERVES_MOST: u8 = 3;
export const PRESERVES_NONE: u8 = 2;
/** What is infinite stays so, though a part of it may be NaN. */
export const PRODUCT: string =
  "{T v[4]={a,b,c,d},x=a*c-b*d,y=a*d+b*c;if(x!=x&&y!=y){int p[2]={__builtin_isinf(a)|__builtin_isinf(b),__builtin_isinf(c)|__builtin_isinf(d)};if(p[0]|p[1]|__builtin_isinf(a*c)|__builtin_isinf(b*d)|__builtin_isinf(a*d)|__builtin_isinf(b*c)){for(int i=0;i<4;i++)if(p[i/2]||v[i]!=v[i]){T r=__builtin_isinf(v[i]);v[i]=__builtin_signbit(v[i])?-r:r;}x=__builtin_inf()*(v[0]*v[2]-v[1]*v[3]);y=__builtin_inf()*(v[0]*v[3]+v[1]*v[2]);}}z[0]=x;z[1]=y;}";
export const P_COMMUTES: u32 = 8;
/** If the second operand is zero, the result is the first. */
export const P_IGNORES_ZERO: u32 = 128;
/** The program has written it. */
export const P_IS_STATEMENT: u32 = 16;
/** There is no code. */
export const P_KEEPS_BITS: u32 = 32;
export const P_READS: u32 = 1;
export const P_STAYS: u32 = 4;
/** It needs a general register of its own. */
export const P_TAKES_INTEGER: u32 = 64;
export const P_WRITES: u32 = 2;
export const QUEST: u8 = 30;
/** The algorithm of Baudin and Smith, which `float` does not need. `H` is half the largest number, `N` the smallest normal one, and `E` one by the distance from one to the next. */
export const QUOTIENT: string =
  "{T v[4]={a,b,c,d},s=1,r,t,x,y,m=a<0?-a:a,n=b<0?-b:b,p=c<0?-c:c,q=d<0?-d:d;if(sizeof(T)==4){double u=c,w=d,e=u*u+w*w;x=(a*u+b*w)/e;y=(b*u-a*w)/e;}else{if(n>m)m=n;if(q>p)t=a,a=b,b=-t,t=c,c=d,d=-t,p=q;if(m>=H)a/=2,b/=2,s*=2;if(p>=H)c/=2,d/=2,s/=2;if(m<=N*E*2)a*=E*E*2,b*=E*E*2,s/=E*E*2;if(p<=N*E*2)c*=E*E*2,d*=E*E*2,s*=E*E*2;r=d/c;t=c+d*r;if(r>-N&&r<N)x=(a+d*(b/c))/t,y=(b-d*(a/c))/t;else x=b*r!=0||b==0?(a+b*r)/t:a/t+b/t*r,y=a*r!=0||a==0?(b-a*r)/t:b/t-a/t*r;x*=s;y*=s;}if(x!=x&&y!=y){int f[2]={__builtin_isinf(v[0])|__builtin_isinf(v[1]),__builtin_isinf(v[2])|__builtin_isinf(v[3])},i=f[1]*2;if(v[2]==0&&v[3]==0)t=__builtin_signbit(v[2])?-__builtin_inf():__builtin_inf(),x=t*v[0],y=t*v[1];else if(f[0]!=f[1]&&__builtin_isfinite(v[2-i])&&__builtin_isfinite(v[3-i])){for(int k=i;k<i+2;k++)r=__builtin_isinf(v[k]),v[k]=__builtin_signbit(v[k])?-r:r;t=i?0:__builtin_inf();x=t*(v[0]*v[2]+v[1]*v[3]);y=t*(v[1]*v[2]-v[0]*v[3]);}}z[0]=x;z[1]=y;}";
export const Q_CONST: u32 = 1;
export const Q_VOL: u32 = 2;
export const R11: u8 = 11;
export const RAWARG: u8 = 8;
export const RAX: u8 = 0;
export const RB: u8 = 19;
export const RBIT: u32 = 0x5ac00000;
export const RBP: u8 = 5;
export const RBX: u8 = 3;
export const RC: u8 = 21;
export const RCX: u8 = 1;
export const RDX: u8 = 2;
export const REACH_OF_CALL: u32 = 0x8000000;
export const READ: u8 = 2;
/** What the value of a `const` variable adds to `folds`. All else adds one. */
export const READS_CONSTANT: u32 = 0x10000;
export const RELAXED: i64 = 0n;
export const RELEASE: i64 = 3n;
export const RETURN: u32 = 20;
export const RET_LR: u32 = 0xd65f03c0;
export const RIP: u8 = 37;
export const RMW: u8 = 11;
export const ROL: u8 = 25;
export const RP: u8 = 17;
export const R_BRANCH26: u8 = 1;
export const R_NEAR32: u8 = 0;
export const R_OFFSET_IN_PAGE: u8 = 3;
export const R_PAGE21: u8 = 2;
export const SAR: u8 = 24;
export const SBFM: u32 = 0x13000000;
export const SCALED: u32 = 0x1000000;
export const SCALES: u32 = 0x1000;
export const SCRATCH_INTEGER: u8 = 251;
export const SCRATCH_VECTOR: u8 = 250;
export const SDIV_REG: u32 = 0x1ac00c00;
export const SEEN: u64 = 0xffffffffffffn;
export const SELECT: u8 = 48;
export const SEMI: u8 = 22;
export const SEQUENTIALLY_CONSISTENT: i64 = 5n;
export const SETJMP: u32 = 78;
export const SETS_FLAGS: u32 = 0x20000000;
export const SETVAR: u8 = 9;
export const SEXT: u8 = 39;
export const SF_ALIKE: u16 = 0x4000;
export const SF_ALWAYS_INLINE: u16 = 8;
export const SF_HIDDEN: u16 = 0x100;
export const SF_HOT: u16 = 0x2000;
export const SF_INLINE: u16 = 0x1000;
export const SF_INLINE_ONLY: u16 = 128;
export const SF_NOINLINE: u16 = 64;
export const SF_NORETURN: u16 = 2;
export const SF_SAW_EXTERN: u16 = 32;
export const SF_STATIC: u16 = 1;
export const SF_TWICE: u16 = 4;
export const SF_WEAK: u16 = 16;
/** With the one ahead of it, for nothing is written between them. */
export const SHARES_ADDRESS: u8 = 4;
export const SHF_ALLOC: u64 = 2n;
export const SHF_EXECINSTR: u64 = 4n;
export const SHF_TLS: u64 = 0x400n;
export const SHF_WRITE: u64 = 1n;
export const SHIFT_IN_CALL: u32 = 8;
export const SHIFT_IN_FUNCTION: u32 = 25;
/** How many bits of the result callers look at: all, 1, 8 or 16. */
export const SHIFT_OF_RESULT: u32 = 29;
export const SHIFT_OF_SIZE: u32 = 12;
export const SHIFT_OF_TAG: u32 = 3;
export const SHLEQ: u8 = 60;
export const SHN_ABS: u16 = 65521;
export const SHN_COMMON: u16 = 65522;
export const SHN_XINDEX: u16 = 0xffff;
export const SHREQ: u8 = 61;
export const SHT_GROUP: u32 = 17;
export const SHT_NOBITS: u32 = 8;
export const SHT_PROGBITS: u32 = 1;
export const SHT_REL: u32 = 9;
export const SHT_RELA: u32 = 4;
export const SHT_SYMTAB: u32 = 2;
export const SHT_SYMTAB_SHNDX: u32 = 18;
export const SHT_X86_64_UNWIND: u32 = 0x70000001;
export const SHUFFLE: u32 = 90;
export const SHUFFLEVECTOR: u32 = 89;
/** In `c` of a comparison of floating point numbers: NaN raises an exception. */
export const SIGNALS: u32 = 1;
/** What is known of functions that have not been declared: the result, then the parameters. */
export const SIGNATURES: string =
  " abort:v exit:vi _exit:vi _Exit:vi malloc:pz calloc:pzz realloc:ppz free:vp alloca:pz memcpy:pppz memccpy:pppiz mempcpy:pppz memmove:pppz memset:ppiz memcmp:ippz memchr:ppiz bcmp:ippz bcopy:vppz bzero:vpz strlen:zc strnlen:zcz strcpy:ccc stpcpy:ccc strncpy:cccz stpncpy:cccz strlcpy:zccz strlcat:zccz strcat:ccc strncat:cccz strcmp:icc strncmp:iccz strcasecmp:icc strncasecmp:iccz strchr:cci strrchr:cci index:cci rindex:cci strstr:ccc strpbrk:ccc strspn:zcc strcspn:zcc strdup:cc strndup:ccz printf:ic. sprintf:icc. snprintf:iczc. fprintf:ipc. vprintf:icV vsprintf:iccV vsnprintf:iczcV vfprintf:ipcV sscanf:icc. puts:ic putchar:ii fputs:icp fputc:iip fwrite:zpzzp scanf:ic. fscanf:ipc. vscanf:icV vsscanf:iccV vfscanf:ipcV putc:iip putc_unlocked:iip putchar_unlocked:ii fputc_unlocked:iip fputs_unlocked:icp fwrite_unlocked:zpzzp strftime:zczcp aligned_alloc:pzz posix_memalign:ipzz wcslen:zp wcscmp:ipp wcsncmp:ippz wcschr:wpi wmemchr:wpiz wmemcmp:ippz wmemcpy:wppz wmemmove:wppz fork:i execv:icp execvp:icp execve:icpp execl:icc. execlp:icc. execle:icc. abs:ii labs:ll llabs:LL imaxabs:LL ffs:ii isalnum:ii isalpha:ii isascii:ii isblank:ii iscntrl:ii isdigit:ii isgraph:ii islower:ii isprint:ii ispunct:ii isspace:ii isupper:ii isxdigit:ii toascii:ii toupper:ii tolower:ii setjmp:ip longjmp:vpi fegetround:i fesetround:ii feclearexcept:ii feraiseexcept:ii fetestexcept:ii __bun_cc_lock:vp __bun_cc_unlock:vp ";
export const SIGNS: u32 = 0x180;
export const SIZES: u32 = 20;
export const SLASH: u8 = 37;
export const SLOTS: usize = 8;
export const SMADDL: u32 = 0x9b200000;
export const SMALL: u8 = 13;
/** What is special about them. */
export const SOFT: u8 = 255;
export const SOON: u64 = 0x10000n;
export const SP: u8 = 95;
export const SPACE: u8 = 1;
export const SPRESTORE: u8 = 55;
export const SPSAVE: u8 = 54;
export const SQRT: u8 = 32;
export const SSE4_1: Wide = new Wide(0x200n, 0n);
export const ST0: u8 = 40;
export const STANDS_FOR_DISTANCE: u32 = 0x5a3c1e0f;
export const STAR: u8 = 36;
export const STEP: usize = 0x800;
export const STEPS_OF_CHANCE: u8 = 252;
export const STLR: u32 = 0x89ffc00;
export const STLXR: u32 = 0x800fc00;
/** What follows is better skipped than cut into tokens. */
export const STOP: u8 = 32;
export const STORE: u8 = 8;
export const STP_D: u32 = 0x6d000000;
export const STP_Q: u32 = 0xad000000;
export const STP_X: u32 = 0xa9000000;
export const STR: u8 = 4;
/** It may look at the state of the unit for floating point numbers, or change it. */
export const STRICT: Wide = new Wide(0n, 0x1000000000000000n);
export const STRINGIZE: u8 = 11;
export const STT_GNU_IFUNC: u8 = 10;
export const STUBS: usize = 6;
export const SUB: u8 = 13;
export const SUBEQ: u8 = 59;
export const SUBTRACTS_PRODUCT: u32 = 0x8000;
export const SUB_IMM: u32 = 0x51000000;
export const SUB_REG: u32 = 0x4b000000;
export const SWIFT: u8 = 1;
export const SXTW: u32 = 0xc000;
export const SY_AGG: u8 = 4;
export const SY_BUILTIN: u8 = 9;
export const SY_ENUM: u8 = 2;
export const SY_GLOBAL: u8 = 6;
export const SY_REGISTER: u8 = 8;
