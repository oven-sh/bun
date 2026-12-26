// A part of StaticNetwork.cpp. A certificate or a public key is passed as its DER, so none has state here.

static Value encoded(auto encode, auto* object)
{
    uint8_t* der = nullptr;
    int size = encode(object, &der);
    bssl::UniquePtr<uint8_t> owner(der);
    return size > 0 ? Value(copyOf(der, size)) : Value();
}
static Value contentsOf(ncrypto::BIOPointer bio)
{
    BUF_MEM* memory = bio ? static_cast<BUF_MEM*>(bio) : nullptr;
    return memory ? Value(decode({ memory->data, memory->length })) : Value();
}
// As in NodeTLS.cpp, a bundled one has longer lines and no break at its end.
static String pemOf(const uint8_t* der, size_t size, bool isBundled)
{
    size_t line = isBundled ? 72 : 64;
    std::string body(simdutf::base64_length_from_binary_with_lines(size, simdutf::base64_default, line), 0);
    simdutf::binary_to_base64_with_lines(reinterpret_cast<const char*>(der), size, body.data(), line, simdutf::base64_default);
    return decode("-----BEGIN CERTIFICATE-----\n" + body + "\n-----END CERTIFICATE-----" + (isBundled ? "" : "\n"));
}
static Value pemOf(X509* certificate)
{
    auto der = encoded(i2d_X509, certificate);
    auto* bytes = std::get_if<Buffer>(&der.held);
    RELEASE_ASSERT(bytes);
    return pemOf(bytes->span().data(), bytes->size(), false);
}

static List knownAuthorities(std::string kind)
{
    List out;
    STACK_OF(X509)* parsed = nullptr;
    if (kind.starts_with("bundled")) {
        const uint8_t* const* all;
        const size_t* sizes;
        for (size_t n = 0, count = us_bundled_root_certs_der(&all, &sizes); n < count; n++)
            out.push_back(pemOf(all[n], sizes[n], kind == "bundled"));
    } else if (kind == "system") {
        auto& system = us_get_root_system_certs();
        for (size_t n = 0; system.lazy && n < X509_LAZY_CERT_SET_num(system.lazy); n++) {
            auto* der = X509_LAZY_CERT_SET_get0_der(system.lazy, n);
            out.push_back(pemOf(CRYPTO_BUFFER_data(der), CRYPTO_BUFFER_len(der), false));
        }
        parsed = system.parsed;
    } else if (kind == "openssl") {
        for (X509* certificate : us_get_openssl_default_certs())
            out.push_back(pemOf(certificate));
    } else if (auto* extra = us_get_root_extra_cert_instances(); kind == "extra")
        parsed = extra;
    for (size_t n = 0; n < sk_X509_num(parsed); n++)
        out.push_back(pemOf(sk_X509_value(parsed, n)));
    return out;
}
static List authoritySources() { return { Bun__defaultCASources().bundled, Bun__defaultCASources().system }; }
// Undefined if one is malformed.
static Value parseAuthorities(std::string text)
{
    ncrypto::ClearErrorOnReturn clears;
    ERR_clear_error();
    bssl::UniquePtr<BIO> input(BIO_new_mem_buf(text.data(), text.size()));
    List out;
    while (bssl::UniquePtr<X509> certificate { PEM_read_bio_X509(input.get(), nullptr, [](char*, int, int, void*) { return 0; }, nullptr) })
        out.push_back(pemOf(certificate.get()));
    uint32_t error = ERR_peek_last_error();
    return !error || (ERR_GET_LIB(error) == ERR_LIB_PEM && ERR_GET_REASON(error) == PEM_R_NO_START_LINE) ? Value(std::move(out)) : Value();
}

template<typename T> static bssl::UniquePtr<T> parseDER(T* (*parse)(T**, const uint8_t**, long), Bytes der)
{
    const uint8_t* at = der.data();
    return bssl::UniquePtr<T>(parse(nullptr, &at, der.size()));
}
static String nameOfObject(const ASN1_OBJECT* object, bool isNumeric)
{
    char text[256] = "";
    if (int nid = OBJ_obj2nid(object); nid != NID_undef && !isNumeric && OBJ_nid2sn(nid))
        return decode(OBJ_nid2sn(nid));
    OBJ_obj2txt(text, sizeof text, object, 1);
    return decode(text);
}
static List entriesOf(X509_NAME* name)
{
    List out;
    for (int n = 0; n < X509_NAME_entry_count(name); n++) {
        auto* entry = X509_NAME_get_entry(name, n);
        uint8_t* text = nullptr;
        int size = ASN1_STRING_to_UTF8(&text, X509_NAME_ENTRY_get_data(entry));
        if (bssl::UniquePtr<uint8_t> owner(text); size >= 0)
            out.push_back(List { nameOfObject(X509_NAME_ENTRY_get_object(entry), false), decode({ reinterpret_cast<char*>(text), static_cast<size_t>(size) }) });
    }
    return out;
}
static ncrypto::EVPKeyPointer privateKeyOf(Bytes der)
{
    CBS input(der);
    return ncrypto::EVPKeyPointer(EVP_parse_private_key(&input));
}
static Value certificateAsk(Bytes der, std::string what, Bytes other)
{
    ncrypto::ClearErrorOnReturn clears;
    if (what == "raw") {
        auto parsed = ncrypto::X509Pointer::Parse({ der.data(), der.size() });
        return parsed ? encoded(i2d_X509, parsed.value.get()) : Value();
    }
    // Questions come in rows about one certificate.
    static NeverDestroyed<std::pair<Buffer, bssl::UniquePtr<X509>>> latest;
    if (!std::ranges::equal(latest->first, der))
        latest.get() = { copyOf(der.data(), der.size()), parseDER(d2i_X509, der) };
    using View = ncrypto::X509View;
    View view(latest->second.get());
    if (!view)
        return {};
    static constexpr std::pair<const char*, ncrypto::BIOPointer (View::*)() const> texts[] = { { "pem", &View::toPEM }, { "subject", &View::getSubject }, { "issuer", &View::getIssuer },
        { "subjectAltName", &View::getSubjectAltName }, { "infoAccess", &View::getInfoAccess }, { "validFrom", &View::getValidFrom }, { "validTo", &View::getValidTo } };
    for (auto [name, get] : texts) {
        if (what == name)
            return contentsOf((view.*get)());
    }
    if (what == "names")
        return List { entriesOf(X509_get_subject_name(view.get())), entriesOf(X509_get_issuer_name(view.get())) };
    if (what == "ca")
        return view.isCA();
    if (what == "serialNumber") {
        auto serial = view.getSerialNumber();
        return decode({ static_cast<const char*>(serial.get()), serial.size() }).convertToASCIIUppercase();
    }
    if (what == "key")
        return X509_get0_pubkey(view.get()) ? encoded(i2d_PUBKEY, X509_get0_pubkey(view.get())) : Value();
    if (what == "validFromDate" || what == "validToDate") {
        auto seconds = what == "validFromDate" ? view.getValidFromTime() : view.getValidToTime();
        return seconds ? *seconds * 1000.0 : std::numeric_limits<double>::quiet_NaN();
    }
    auto textIfAny = [](const auto& text) { return text ? Value(decode(*text)) : Value(); };
    if (what == "signatureAlgorithm")
        return textIfAny(view.getSignatureAlgorithm());
    if (what == "signatureAlgorithmOid")
        return textIfAny(view.getSignatureAlgorithmOID());
    // The name that matches or false. It is undefined for one that is not valid.
    if (what.starts_with("check")) {
        std::string name(other.begin(), other.end());
        String matched;
        View::CheckMatch result;
        if (what == "checkHost")
            result = view.checkHost(name, 0, &matched);
        else
            result = what == "checkEmail" ? view.checkEmail(name, 0) : view.checkIp(name.c_str(), 0);
        if (result == View::CheckMatch::MATCH)
            return matched.isEmpty() ? decode(name) : matched;
        return result == View::CheckMatch::NO_MATCH ? Value(false) : Value();
    }
    if (what == "isIssuedBy")
        return view.isIssuedBy(View(parseDER(d2i_X509, other).get()));
    if (what == "hasPrivateKey")
        return view.checkPrivateKey(privateKeyOf(other));
    if (what == "isSignedBy")
        return view.checkPublicKey(ncrypto::EVPKeyPointer(parseDER(d2i_PUBKEY, other).release()));
    if (what.starts_with("sha") && EVP_get_digestbyname(what.c_str()))
        return view.getFingerprint(EVP_get_digestbyname(what.c_str())).value_or(String());
    auto usage = view.getKeyUsage();
    List out;
    for (size_t n = 0; n < sk_ASN1_OBJECT_num(usage.get()); n++)
        out.push_back(nameOfObject(sk_ASN1_OBJECT_value(usage.get(), n), true));
    return usage && what == "keyUsage" ? Value(std::move(out)) : Value();
}

static Buffer bytesOfNumber(const BIGNUM* number, size_t size)
{
    Buffer out(std::max<size_t>(size, BN_num_bytes(number)));
    BN_bn2bin_padded(out.mutableSpan().data(), out.size(), number);
    return out;
}
// The type and the bits. Then the modulus and the exponent, or both coordinates, both names of the curve and the point.
static Value publicKeyParts(Bytes der)
{
    ncrypto::ClearErrorOnReturn clears;
    auto key = parseDER(d2i_PUBKEY, der);
    int type = key ? EVP_PKEY_id(key.get()) : 0;
    if (type == EVP_PKEY_ED25519)
        return List { decode("ed25519"), 256 };
    if (auto* rsa = type == EVP_PKEY_RSA ? EVP_PKEY_get0_RSA(key.get()) : nullptr)
        return List { decode("rsa"), RSA_bits(rsa), bytesOfNumber(RSA_get0_n(rsa), 0), bytesOfNumber(RSA_get0_e(rsa), 0) };
    auto* ec = type == EVP_PKEY_EC ? EVP_PKEY_get0_EC_KEY(key.get()) : nullptr;
    bssl::UniquePtr<BIGNUM> x(BN_new()), y(BN_new());
    auto* group = ec ? EC_KEY_get0_group(ec) : nullptr;
    if (!group || !EC_POINT_get_affine_coordinates(group, EC_KEY_get0_public_key(ec), x.get(), y.get(), nullptr))
        return {};
    int size = (EC_GROUP_get_degree(group) + 7) / 8, curve = EC_GROUP_get_curve_name(group);
    return List { decode("ec"), EC_GROUP_order_bits(group), bytesOfNumber(x.get(), size), bytesOfNumber(y.get(), size),
        textOrNothing(OBJ_nid2sn(curve)), textOrNothing(EC_curve_nid2nist(curve)), encoded(i2o_ECPublicKey, ec) };
}
