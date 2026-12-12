#pragma once
#define signature_AMD_ebx 0x68747541
#define signature_AMD_edx 0x69746e65
#define signature_AMD_ecx 0x444d4163
#define signature_CENTAUR_ebx 0x746e6543
#define signature_CENTAUR_edx 0x48727561
#define signature_CENTAUR_ecx 0x736c7561
#define signature_HYGON_ebx 0x6f677948
#define signature_HYGON_edx 0x6e65476e
#define signature_HYGON_ecx 0x656e6975
#define signature_INTEL_ebx 0x756e6547
#define signature_INTEL_edx 0x49656e69
#define signature_INTEL_ecx 0x6c65746e
#define signature_SHANGHAI_ebx 0x68532020
#define signature_SHANGHAI_edx 0x68676e61
#define signature_SHANGHAI_ecx 0x20206961
#define signature_VIA_ebx 0x20414956
#define signature_VIA_edx 0x20414956
#define signature_VIA_ecx 0x20414956
#define signature_CYRIX_ebx 0x69727943
#define signature_CYRIX_edx 0x736e4978
#define signature_CYRIX_ecx 0x64616574
#define signature_NEXGEN_ebx 0x4778654e
#define signature_NEXGEN_edx 0x72446e65
#define signature_NEXGEN_ecx 0x6e657669
#define signature_NSC_ebx 0x646f6547
#define signature_NSC_edx 0x79622065
#define signature_NSC_ecx 0x43534e20
#define signature_RISE_ebx 0x65736952
#define signature_RISE_edx 0x65736952
#define signature_RISE_ecx 0x65736952
#define signature_SIS_ebx 0x20536953
#define signature_SIS_edx 0x20536953
#define signature_SIS_ecx 0x20536953
#define signature_TM1_ebx 0x6e617254
#define signature_TM1_edx 0x74656d73
#define signature_TM1_ecx 0x55504361
#define signature_TM2_ebx 0x756e6547
#define signature_TM2_edx 0x54656e69
#define signature_TM2_ecx 0x3638784d
#define signature_UMC_ebx 0x20434d55
#define signature_UMC_edx 0x20434d55
#define signature_UMC_ecx 0x20434d55
#define signature_VORTEX_ebx 0x74726f56
#define signature_VORTEX_edx 0x36387865
#define signature_VORTEX_ecx 0x436f5320

#define bit_SSE3 (1 << 0)
#define bit_PCLMUL (1 << 1)
#define bit_PCLMULQDQ (1 << 1)
#define bit_MONITOR (1 << 3)
#define bit_VMX (1 << 5)
#define bit_SSSE3 (1 << 9)
#define bit_FMA (1 << 12)
#define bit_CMPXCHG16B (1 << 13)
#define bit_SSE4_1 (1 << 19)
#define bit_SSE41 (1 << 19)
#define bit_SSE4_2 (1 << 20)
#define bit_SSE42 (1 << 20)
#define bit_MOVBE (1 << 22)
#define bit_POPCNT (1 << 23)
#define bit_AES (1 << 25)
#define bit_AESNI (1 << 25)
#define bit_XSAVE (1 << 26)
#define bit_OSXSAVE (1 << 27)
#define bit_AVX (1 << 28)
#define bit_F16C (1 << 29)
#define bit_RDRND (1 << 30)
#define bit_DTES64 (1 << 2)
#define bit_DSCPL (1 << 4)
#define bit_SMX (1 << 6)
#define bit_EIST (1 << 7)
#define bit_TM2 (1 << 8)
#define bit_CNXTID (1 << 10)
#define bit_xTPR (1 << 14)
#define bit_PDCM (1 << 15)
#define bit_PCID (1 << 17)
#define bit_DCA (1 << 18)
#define bit_x2APIC (1 << 21)
#define bit_TSCDeadline (1 << 24)

#define bit_FPU (1 << 0)
#define bit_VME (1 << 1)
#define bit_DE (1 << 2)
#define bit_PSE (1 << 3)
#define bit_MSR (1 << 5)
#define bit_PAE (1 << 6)
#define bit_MCE (1 << 7)
#define bit_APIC (1 << 9)
#define bit_SEP (1 << 11)
#define bit_MTRR (1 << 12)
#define bit_PGE (1 << 13)
#define bit_MCA (1 << 14)
#define bit_PAT (1 << 16)
#define bit_PSE36 (1 << 17)
#define bit_PSN (1 << 18)
#define bit_DS (1 << 21)
#define bit_ACPI (1 << 22)
#define bit_SS (1 << 27)
#define bit_TM (1 << 29)
#define bit_PBE (1u << 31)
#define bit_TSC (1 << 4)
#define bit_CMPXCHG8B (1 << 8)
#define bit_CX8 (1 << 8)
#define bit_CMOV (1 << 15)
#define bit_CLFSH (1 << 19)
#define bit_MMX (1 << 23)
#define bit_FXSAVE (1 << 24)
#define bit_FXSR (1 << 24)
#define bit_SSE (1 << 25)
#define bit_SSE2 (1 << 26)
#define bit_HTT (1 << 28)

#define bit_FSGSBASE (1 << 0)
#define bit_SGX (1 << 2)
#define bit_BMI (1 << 3)
#define bit_HLE (1 << 4)
#define bit_AVX2 (1 << 5)
#define bit_BMI2 (1 << 8)
#define bit_ENH_MOVSB (1 << 9)
#define bit_INVPCID (1 << 10)
#define bit_RTM (1 << 11)
#define bit_MPX (1 << 14)
#define bit_AVX512F (1 << 16)
#define bit_AVX512DQ (1 << 17)
#define bit_RDSEED (1 << 18)
#define bit_ADX (1 << 19)
#define bit_AVX512IFMA (1 << 21)
#define bit_CLFLUSHOPT (1 << 23)
#define bit_CLWB (1 << 24)
#define bit_SMEP (1 << 7)
#define bit_AVX512PF (1 << 26)
#define bit_AVX512ER (1 << 27)
#define bit_AVX512CD (1 << 28)
#define bit_SHA (1 << 29)
#define bit_AVX512BW (1 << 30)
#define bit_AVX512VL (1u << 31)

#define bit_AVX512VBMI (1 << 1)
#define bit_PREFETCHWT1 (1 << 0)
#define bit_PREFTCHWT1 (1 << 0)
#define bit_PKU (1 << 3)
#define bit_OSPKE (1 << 4)
#define bit_WAITPKG (1 << 5)
#define bit_AVX512VBMI2 (1 << 6)
#define bit_SHSTK (1 << 7)
#define bit_GFNI (1 << 8)
#define bit_VAES (1 << 9)
#define bit_VPCLMULQDQ (1 << 10)
#define bit_AVX512VNNI (1 << 11)
#define bit_AVX512BITALG (1 << 12)
#define bit_AVX512VPOPCNTDQ (1 << 14)
#define bit_RDPID (1 << 22)
#define bit_KL (1 << 23)
#define bit_CLDEMOTE (1 << 25)
#define bit_MOVDIRI (1 << 27)
#define bit_MOVDIR64B (1 << 28)
#define bit_ENQCMD (1 << 29)

#define bit_AVX5124VNNIW (1 << 2)
#define bit_AVX5124FMAPS (1 << 3)
#define bit_UINTR (1 << 5)
#define bit_AVX512VP2INTERSECT (1 << 8)
#define bit_SERIALIZE (1 << 14)
#define bit_TSXLDTRK (1 << 16)
#define bit_PCONFIG (1 << 18)
#define bit_IBT (1 << 20)
#define bit_AMX_BF16 (1 << 22)
#define bit_AMXBF16 (1 << 22)
#define bit_AVX512FP16 (1 << 23)
#define bit_AMX_TILE (1 << 24)
#define bit_AMXTILE (1 << 24)
#define bit_AMX_INT8 (1 << 25)
#define bit_AMXINT8 (1 << 25)

#define bit_SHA512 (1 << 0)
#define bit_SM3 (1 << 1)
#define bit_SM4 (1 << 2)
#define bit_RAOINT (1 << 3)
#define bit_AVXVNNI (1 << 4)
#define bit_AVX512BF16 (1 << 5)
#define bit_CMPCCXADD (1 << 7)
#define bit_AMX_FP16 (1 << 21)
#define bit_AMXFP16 (1 << 21)
#define bit_HRESET (1 << 22)
#define bit_AVXIFMA (1 << 23)
#define bit_MOVRS (1u << 31)

#define bit_AVXVNNIINT8 (1 << 4)
#define bit_AVXNECONVERT (1 << 5)
#define bit_AMX_COMPLEX (1 << 8)
#define bit_AMXCOMPLEX (1 << 8)
#define bit_AVXVNNIINT16 (1 << 10)
#define bit_PREFETCHI (1 << 14)
#define bit_USER_MSR (1 << 15)
#define bit_USERMSR (1 << 15)
#define bit_AVX10 (1 << 19)
#define bit_APX_F (1 << 21)
#define bit_APXF (1 << 21)

#define bit_XSAVEOPT (1 << 0)
#define bit_XSAVEC (1 << 1)
#define bit_XSAVES (1 << 3)
#define bit_PTWRITE (1 << 4)
#define bit_AESKLE (1 << 0)
#define bit_WIDEKL (1 << 2)

#define bit_LAHF_LM (1 << 0)
#define bit_ABM (1 << 5)
#define bit_LZCNT (1 << 5)
#define bit_SSE4a (1 << 6)
#define bit_PRFCHW (1 << 8)
#define bit_XOP (1 << 11)
#define bit_LWP (1 << 15)
#define bit_FMA4 (1 << 16)
#define bit_TBM (1 << 21)
#define bit_MWAITX (1 << 29)

#define bit_MMXEXT (1 << 22)
#define bit_LM (1 << 29)
#define bit_3DNOWP (1 << 30)
#define bit_3DNOW (1u << 31)
#define bit_CLZERO (1 << 0)
#define bit_RDPRU (1 << 4)
#define bit_WBNOINVD (1 << 9)

#define __cpuid_count(leaf, subleaf, a, b, c, d) __asm__ __volatile__("cpuid" : "=a"(a), "=b"(b), "=c"(c), "=d"(d) : "0"(leaf), "2"(subleaf))
#define __cpuid(leaf, a, b, c, d) __cpuid_count(leaf, 0, a, b, c, d)
static __inline__ unsigned __get_cpuid_max(unsigned __leaf, unsigned* __signature)
{
    unsigned __a, __b, __c, __d;
    __cpuid(__leaf, __a, __b, __c, __d);
    if (__signature)
        *__signature = __b;
    return __a;
}
static __inline__ int __get_cpuid_count(unsigned __leaf, unsigned __subleaf, unsigned* __a, unsigned* __b, unsigned* __c, unsigned* __d)
{
    unsigned __most = __get_cpuid_max(__leaf & 0x80000000, 0);
    if (!__most || __most < __leaf)
        return 0;
    __cpuid_count(__leaf, __subleaf, *__a, *__b, *__c, *__d);
    return 1;
}
static __inline__ int __get_cpuid(unsigned __leaf, unsigned* __a, unsigned* __b, unsigned* __c, unsigned* __d) { return __get_cpuid_count(__leaf, 0, __a, __b, __c, __d); }
#ifndef _MSC_VER
static __inline__ void __cpuidex(int __out[4], int __leaf, int __subleaf) { __cpuid_count(__leaf, __subleaf, __out[0], __out[1], __out[2], __out[3]); }
#endif
