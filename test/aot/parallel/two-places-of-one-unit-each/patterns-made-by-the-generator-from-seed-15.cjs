"use strict";
// Made by tools/generate-patterns-of-all-kinds-of-terms.py, seed 15: 250 patterns from all kinds of terms. What is right is what `bun <file>` prints.
const rows = [
  [
    /-q{1,3}#K*/i,
    JSON.parse(
      '["-#", "--#", "-Q#", "-QQ#KK", "-QQKK", "-QQxKK", "-Qq#kk", "-Qq#kkk", "-Qq#kkx", "-q#KKk", "-q#Kbk", "-q#Kk"]',
    ),
  ],
  [
    /a*e=\b\/\/\w\w?/ims,
    JSON.parse(
      '["Aa=//Z7", "Aaa=//Z7", "AaaE=//-Z", "AaaE=//Z", "AaaE=//ZZ", "Aae=-/Z", "Aae=//Z", "Aae=//Z7", "Aae=/Z", "aaE=//_Z", "aaE=/_Z", "aaE=/a_Z"]',
    ),
  ],
  [
    /e??[^=]{0,2}-K-{1,3}(=??\d){3}/,
    JSON.parse(
      '["-K---=7=71", "-K--=7=71", "-K--b=7=71", ":7-K--=7=1=", ":7-K--=7=1=-", ":7-K--=7=1=7", "e-K-77=1", "e-K-7=1", "e-K-7x=1", "e7-K-1=1=7", "e7K-1=1=7", "e7xK-1=1=7"]',
    ),
  ],
  [
    /(?:(?:b*\bk{0,2}| {0,2}\xe9{2}\b)?ez)k{0,1}(e'?a)|q'#{3}(?:é|(?:\1){0,2}(?:\b=){2})?\d?bK:K|q{0,2}.'K [Kk]{1,3}/,
    JSON.parse(
      '["q###==bK:K", "q###bK:K", "q\'###==7bK:K", "q\'###==bK:K", "q\'###==zbK:K", "q\'###bK:K", "q\'##bK:K", "q\'7##bK:K", "q7###==bK:K", "qb###bK:K"]',
    ),
  ],
  [
    /k[^' >]e{1,3}b'?(?:q|\S{0,2})?(\b([zq]7?.{3})?[ab]|'a{0,1}e{0,1}){0,2}|\u00e9z{2}--?/,
    JSON.parse(
      '["7zz-", "k:eee\':\'aeb", "k:eeeb\':\'aeb", "k:eeez\':\'aeb", "kbebqa", "kbeebqa", "kbzebqa", "zz-", "\\u00e9zz-", "\\u00e9zz--", "\\u00e9zz7-"]',
    ),
  ],
  [
    /\b\w{3}(?:e[^a-z]?| {2}'*? )??a?s?/iu,
    JSON.parse(
      '["Zaa   As", "Zaa  As", "Zaa x As", "_7Ze", "_7e", "_7ze", "__  \'\'\' As", "a__  \'\'\' As", "aa7Ea", "aaEa", "aaaEa", "x__  \'\'\' As"]',
    ),
  ],
  [/=a.a/g, JSON.parse('["=:qa", "=a-a", "=a:", "=a:a", "=a:b", "=aqa", "=axa", "=qa", "a-a", "aa-a", "aaxa", "axa"]')],
  [
    /K+?[0-9]*?k=e={0,1}/m,
    JSON.parse(
      '["K117k=e=", "K77k=e", "K77kae", "K77ke", "KK117k=e=", "KK717k=e=", "KK71ak=e=", "KK71k=e=", "KK:=e", "KK=e", "KKk=e", "Kx117k=e="]',
    ),
  ],
  [
    /-??([^=]|z{3}é+.??|#{1,3}){0,1}z#+?k{3} b{0,2}|(K|.?)(?:\S?|[zq]{3}é{0,1})/g,
    JSON.parse(
      '["-", "--", "-z##kkk ", "-z#kk ", "-z#kkk ", "-z#xkk ", "K-", "xz##kkk ", "z##kkk ", "zz", "zz:", "zzz"]',
    ),
  ],
  [
    /^q{2}7q'*/im,
    JSON.parse(
      '["Q7q", "Qq7\'\'\'", "Qq7Q\'\'\'", "Qq7q", "Qq7q\'", "Qq7q:", "Qq7z\'\'\'", "Qz7q", "qq7q\'\'", "qq7q\'\'\'", "qq7q\'\'-"]',
    ),
  ],
  [
    /^\u00e9?[^' >]{0,1}7(?:(?<=.?z+?)|[\u00e0-\u00ff]+=?s?|7[^a-z])Kk{1,3}(?<=.(?:\b|z{1,3}\/-|s??)??)={1,3}/i,
    JSON.parse(
      '["777KKK=", "777KaKK=", "777KkKK=", "77KKK=", "7KKK=", "7\\u00fcKKK=", "\\u00c97\\u00fc\\u00fc\\u00fc=skkKk=", "\\u00c97\\u00fc\\u00fc\\u00fc=skkKk==", "\\u00c97\\u00fc\\u00fc\\u00fc=skkKkz=", "\\u00c9:7kkKk=", "\\u00c9:7kkak=", "\\u00c9:7kkk="]',
    ),
  ],
  [
    /1a---z{2}[^' >]{3}(\b(?:\1)??|1{3}|é{0,1})/g,
    JSON.parse(
      '["1a---z-:a7", "1a---z:a7", "1a---zz:a7", "1a---zz:b-111", "1a---zz=a7111", "1a---zza-b", "1a--bzz:b-111", "1a--zz:b-111", "1a--zz=a7111", "1a--zza-b", "1ab--zz=a7111"]',
    ),
  ],
  [
    /(?:7*?[^a-z][^' >]*?|1){0,2}kk{0,2}z{0,2}=(e{0,2})/is,
    JSON.parse(
      '["177-=kz7E", "177-=kz=E", "177-=kzE", "1777K77KKK=Ee", "1777K77KKK=e", "1777K77KKK=xe", "1kk=", "1kkK=", "1kka=", "KKKz=e", "KKKz=e7", "KKKz=ee"]',
    ),
  ],
  [
    /b7\w+?|\xe9# ?.*z(e.??|(?!'{1,3})a){2}(?:\1)(?:q{3}[0-9]#)/,
    JSON.parse(
      '["77Z", "7Z", "b7Z", "bZ", "baZ", "\\u00e9# :bazeaaqqq7#", "\\u00e9# :bzeaaqqq7#", "\\u00e9#77zebeqqq1#", "\\u00e9#77zeeeqqq1#", "\\u00e9#77zeeqqq1#"]',
    ),
  ],
  [
    /(?:(?: +?[ab]*|1??K{0,2})b{3}|7{2}((?:\1)q|K\/??)|[^' >]{2}[Kk]??){2}e?--{0,2}(?:\/{3}(b{0,2}1{1,3}.?|(?:\2)??)? |.[Kk]{0,2}b{0,2})(?:\s{0,2}-{1,3})s(((?:\1)q{3})?[a-z0-9-]{1,3})??|-[\u00e0-\u00ff]?'e1|-{2}=1{0,2}(?:k{3}|'(?:a{0,2})?(7\b| {1,3}a)?){0,2}$/g,
    JSON.parse(
      '["   aabbb bbbbe---///1: ---s7-", "   aabbb bbbbe--///1: ---s7-", "   aabbb bbbbe--b///1: ---s7-", "-\\u00fc\'e", "-\\u00fc\'e1", "-\\u00fc\'ex", "77K/   bbbe-:Kk \\t-s", "77K/  bbbe-:Kk \\t-s", "77K/  xbbbe-:Kk \\t-s", "Kbbb=:e-:kKb\\t-s", "Kbbb=:e-bkKb\\t-s", "Kbbb=:e-kKb\\t-s"]',
    ),
  ],
  [/(?:(?:\xe9+?|\b#{1,3})?q)?1{0,2}/i, JSON.parse('["", "-", "1", "11", "1a", "b", "z"]')],
  [/qq7(?<!1=)a/m, JSON.parse('["qq7", "qq7-", "qq7a", "qq7x", "qq7z", "qqa", "qqba"]')],
  [
    /K:(?:b){3}=(?:'+?)?/gmy,
    JSON.parse(
      '["-:bbb=", ":bbb=", "K:bb=", "K:bb=\'", "K:bb=\'\'\'", "K:bbb=", "K:bbb=\'", "K:bbb=\'\'\'", "K:bxb=\'", "K:bxb=\'\'\'"]',
    ),
  ],
  [
    /(q|.{2}e+?)?q:?=\d?1*?/iu,
    JSON.parse(
      '[": EEeQ:=71", ":=", ":EEeQ:=71", ":bEEeQ:=71", "Q:=11", "a:=", "q:=", "q=", "q=1", "q=7", "qQ:=11", "zQ:=11"]',
    ),
  ],
  [
    /[zq]{3}#\/+?Kk |b*?\xe9\/(?<!qe)/g,
    JSON.parse(
      '["bbb/", "bbb:/", "bbb\\u00e9/", "qq#//Kk ", "qqq#//Kk ", "qqq#/Kk ", "qqq#/k ", "qqq#/xk ", "qzz#//Kk ", "qzz#/Kk ", "qzz#:/Kk ", "zqq#//Kk "]',
    ),
  ],
  [/\b[0-9]7\bz* \b$/y, JSON.parse('["17 ", "17z ", "7 ", "77 ", "77- ", "77z ", "7b "]')],
  [
    /(?:.+\/b{3}| ?e)K*-[0-9]-{1,3}={1,3}s[ab]{0,1}=?./,
    JSON.parse(
      '[" /bbbKK-1---==s:a", " /bbbKK-1---==s=a", " /bbbKK-1---==sa", " e-1---==sbq", ":e-1---==sbq", "e-1---==sbq", "e-7--=sa-", "e-7-=sa-", "e-77-=sa-", "xb:/bbbKK-1--=s=x", "xb:/bbbKK-1-=s=x", "xb:/bbbKK-1a-=s=x"]',
    ),
  ],
  [
    /k\u212a-s*[^a-z]/gi,
    JSON.parse(
      '["K-SS ", "Kb-SS ", "Kk-:", "Kk-SS ", "Kk-s:", "Kk-z:", "k\\u212a-Ss7", "k\\u212a-sas:", "k\\u212a-ss:", "k\\u212a-sss:", "k\\u212aSs7", "k\\u212azSs7"]',
    ),
  ],
  [
    /(s+(?!e*)(?:(?:\1)??\/{2}a{0,2}|#(?:\1)| {2}[^' >]\s){0,1}|-([Kk]1{0,1}){0,1}){3}k{0,2}z\b(={1,3} .){1,3}-??-|\/{2}\/z{0,2}(?=--?)7(=\b:|([0-9]q?|s\db|[^=]{3}(?:\1){0,2}\/{3})?b){0,2}z{1,3}[\u00e0-\u00ff]{0,2}/gi,
    JSON.parse(
      '["///Z7:zZ", "///Z7=:zZ", "///Z7a -///Bz", "///Z7b:zZ", "///Za -///Bz", "///Zxa -///Bz", "///Zz7S1BBZza\\u00e9", "///Zz7S1BBZz\\u00e9", "///Zz7S1BBZz\\u00e9\\u00e9", "s#SSsSSz===  = q-", "s:SSsSSz===  = q-", "sSSsSSz===  = q-"]',
    ),
  ],
  [
    /\xe97{2}é\u2502/i,
    JSON.parse(
      '["77\\u00c9\\u2502", "z77\\u00c9\\u2502", "\\u00c9-7\\u00c9\\u2502", "\\u00c977\\u00c9\\u2502", "\\u00c977\\u00e9", "\\u00c977\\u00e9:", "\\u00c977\\u00e9\\u2502", "\\u00c97\\u00c9\\u2502", "\\u00e977\\u00c9\\u2502", "\\u00e97\\u00c9\\u2502"]',
    ),
  ],
  [
    /=\bqe+?[a-z]?b (?:(?:q[^' >]1?|.{0,1}\b\w{3})??\xe9{1,3}| z1{1,3}){2}K{1,3}/g,
    JSON.parse(
      '["=qeb  111 z1KK", "=qeb  a111 z1KK", "=qeb  z111 z1KK", "=qeb \\u00e9\\u00e9\\u00e9\\u00e9KKK", "=qeb \\u00e9\\u00e9\\u00e9\\u00e9bKKK", "=qeb \\u00e9\\u00e9\\u00e9\\u00e9\\u00e9KKK", "=qeeeb  z11 z1K", "=qeekb  a_a\\u00e9\\u00e9qa1\\u00e9\\u00e9", "=qeekb  a_a\\u00e9\\u00e9qa1\\u00e9\\u00e9K", "=qeekb  a_a\\u00e9\\u00e9qa1\\u00e9\\u00e9x", "bqeeeb  z11 z1K", "qeeeb  z11 z1K"]',
    ),
  ],
  [
    /z*=q+?b(?:\/{0,2}(:?(?:\1){2}é|1?)-){2}[^' >]/ms,
    JSON.parse(
      '["z=qqb//\\u00e9--a", "z=qqb//\\u00e9-a", "z=qqb//\\u00e9z-a", "z=qqqb//-//--", "zz=qaqb\\u00e9-\\u00e9\\u00e9\\u00e9-:", "zz=qqb\\u00e9-\\u00e9\\u00e9\\u00e9-:", "zz=qqqb//-//--", "zz=qqqb\\u00e9-\\u00e9\\u00e9\\u00e9-:", "zzz=qqb/-//-=", "zzz=qqb/-//=", "zzz=qqb/-//a="]',
    ),
  ],
  [
    /^#:{3}K(?:(?:z??|\b)?(é{2}(?:\1)??))?a(?:\1){1,3}(#?){3}|[ab]\/z(?:'{1,3}[ab]+?|:{0,2}(?:(?:\1))??|s{0,2}é)K7:+?\w?|a{3}:.'q[a-z]??$/,
    JSON.parse(
      '["#:::K\\u00e9\\u00e9a\\u00e9\\u00e9##", "/zss\\u00e9K7:::7", "/zs\\u00e9K7:", "::::K\\u00e9\\u00e9a\\u00e9\\u00e9##", ":::K\\u00e9\\u00e9a\\u00e9\\u00e9##", "a/zs\\u00e9K7:", "aaa:\'q", "aaa:-\'q", "aaa:7\'q", "b/zss\\u00e9K7:::7", "b/zs\\u00e9K7:", "z/zss\\u00e9K7:::7"]',
    ),
  ],
  [
    /[0-9]\/1(?:\w={3}\b|([0-9]{3}s+\w|e{1,3}\/))\w+?(?:(K?#{0,2})?z?(?:={2}\b'|K??k[zq])?)?/iy,
    JSON.parse(
      '["1/171-s_Za7", "1/1717s_Za7", "1/171s_Za7", "1/1ee/7__", "1/1ee/Z__", "1/1ee/__", "7/1117SSSZa7_", "7/1117SSSZa_", "7/1117SSSZaa_", "7/1Z==7_Zkkq", "7/1Z===_Zkkq", "7/1Z==_Zkkq"]',
    ),
  ],
  [
    /\d-k??#(-{2})?/u,
    JSON.parse('["--k#", "-k#", "-k#--", "1-#", "1-k#", "1-k#--", "1-k--", "1-k:--", "1-z#", "7-k#", ":-k#--"]'),
  ],
  [
    /1{1,3}=s1\b./,
    JSON.parse(
      '["111=1q", "111=b1q", "111=s1q", "111=s1x", "111=sax", "111=sx", "11=s1a", "1=1-", "1=a1-", "1=s1-", "1=s1a", "a1=s1a"]',
    ),
  ],
  [
    /qqz(?:e+[0-9]{1,3}|.\b ?){2}1(?:(?:\d-?\b)?|(?:\b\b){2}[^' >]??\xe9|(?:[^a-z]{1,3}|\S?|=\b\b)[a-z0-9-])(?='[^a-z]{3})|\b'{1,3}=-#K{0,1}\b/msu,
    JSON.parse(
      '["qqz7 e1111:\\u00e9", "qqz7 e71111:\\u00e9", "qqz7 ee1111:\\u00e9", "qqzb ee1117", "qqze77eee7111=a", "qqze77eee711=a", "qqze77eee7:11=a", "qqzee117: 1=z", "qqzeeb117: 1=z", "qqzeee117: 1=z", "qzb ee1117", "qzzb ee1117"]',
    ),
  ],
  [
    /b((?:.q*)|z(?:'={2}|[Kk]{3}(?:\1)?.+)|é?)b(?!.{0,1}).K|\S{0,1}7z{0,2}([ab](?:\S?|[^a-z]){0,1})?[^' >]-(?:\/??q?\d?|(k{1,3}[\u00e0-\u00ff]k{3}|\dK|(?:\2)?.{0,1}é)?[ab]{0,1}(?:\2)|b{1,3}){0,2}[^=]{1,3}\u00e9{0,2}/,
    JSON.parse(
      '["7-7:-a7kk\\u00e9kkkaa7 \\u00e9", "77:-a7kk\\u00e9kkkaa7 \\u00e9", "7a7:-a7kk\\u00e9kkkaa7 \\u00e9", "a7zzaK--/bbb\\u00e9", "a7zzaK--/bb\\u00e9", "a7zzaK--/bzb\\u00e9", "bxqqb7K", "bxqqqb7K", "bxqzqb7K", "bz\'==bK", "bz\'==bxK"]',
    ),
  ],
  [
    /#a??\/{2}[a-z0-9-]a-{0,1}(.([a-z]*?(?:\2)?a|(?:\2){0,2}[zq]|\d{2}[ab]{3}){2}|k){0,2}[0-9]{0,1}/,
    JSON.parse(
      '["#//-a", "#://-a", "#a/-ak7", "#a//-a", "#a//-ak7", "#a//7a-kk1", "#a//a-kk1", "#a//aa-kk1", "#a//xa-kk1", "#a/7-ak7"]',
    ),
  ],
  [
    /\/-K? {1,3}'{0,2}|=?# {1,3}1\/{0,2}\/{2}/g,
    JSON.parse(
      '["# 1-/", "# 1/", "# 1//", "=#   //", "=#   1/", "=#   1//", "=#   1/b", "=#   x//", "=#  1//", "=#  1///", "=#  1://"]',
    ),
  ],
  [
    /[^a-z]##1\/#/i,
    JSON.parse('[" ##/#", " ##1/#", " ##a/#", "##1/#", "7##1/", "7##1/#", "7##1/b", "a##1/#", "b##1/#"]'),
  ],
  [/zk[^a-z]??\b/gu, JSON.parse('["7k", "k", "z", "z-", "z--", "zk", "zk ", "zk-", "zkz"]')],
  [
    /\/[zq]+#*?#[Kk]'?|(k?|q.){3}q(qk)\/[a-z]{0,1}/m,
    JSON.parse(
      '["/q####K", "/q###K", "/q##7#K", "k7qbqqk/e", "kb7qbqqk/e", "kq7qbqqk/e", "kqqk", "kqqk/", "kqqkb", "qqqa7qqk/", "qqqaq7qqk/", "qqqaz7qqk/"]',
    ),
  ],
  [
    /z??={0,2}[\u00e0-\u00ff]{0,2}z?.K{0,2}/,
    JSON.parse(
      '["z-z7", "z==z ", "z==z K", "z==z z", "z==\\u00e9\\u00fcbKK", "z=\\u00e9\\u00fcbKK", "zx=\\u00e9\\u00fcbKK", "zz7", "z\\u00e9z7", "z\\u00e9\\u00e97", "z\\u00e9\\u00e97-", "z\\u00e9\\u00e97K"]',
    ),
  ],
  [
    /e?(e{1,3}[^a-z]{0,2}){2}\u00e9{3}K?[Kk]??q/,
    JSON.parse(
      '["eee-eee\\u00e9\\u00e9\\u00e9KK", "eee-eee\\u00e9\\u00e9\\u00e9KKa", "eee-eee\\u00e9\\u00e9\\u00e9KKq", "eee-e\\u00e9\\u00e9\\u00e9Kkq", "eee7eee7:\\u00e9\\u00e9\\u00e9Kkq", "eee7eee:\\u00e9\\u00e9\\u00e9Kkq", "eee7eeeb:\\u00e9\\u00e9\\u00e9Kkq", "eee:7\\u00e9\\u00e9\\u00e9Kq", "eee:b7\\u00e9\\u00e9\\u00e9Kq", "eee:e7\\u00e9\\u00e9\\u00e9Kq", "eeeee\\u00e9\\u00e9\\u00e9Kkq", "eeee\\u00e9\\u00e9\\u00e9Kkq"]',
    ),
  ],
  [
    /\/[^' >]{0,1}a#?b+[\u00e0-\u00ff] :?|[^a-z]{1,3}(?:a*é{3}.?|[zq][\u00e0-\u00ff]{0,2}|\u00e9k?)kb7??#a??[a-z][a-z0-9-]{2}/is,
    JSON.parse(
      '["  7\\u00c9kkb7#az7", "  7\\u00c9kkb7#az77", "  7\\u00c9kkb7#az7b", "/AbB\\u00e9 ", "/AbbB\\u00e9 ", ":aaA\\u00e9\\u00c9\\u00e9 kB#k7-", ":aaA\\u00e9\\u00c9\\u00e9:kB#k7-", ":aaA\\u00e9\\u00c9\\u00e9kB#k7-", "K::q\\u00e9kb#e1a", "K:q\\u00e9kb#e1a", "K:xq\\u00e9kb#e1a"]',
    ),
  ],
  [
    /.??:e+?\u212a{0,1}(?![^=]'{2})\u2502s/m,
    JSON.parse(
      '["7:eee\\u212a\\u2502s", ":-\\u2502s", ":eee\\u212a\\u2502s", ":e\\u212a\\u2502s", ":e\\u2502s", ":\\u2502s", "ae\\u212a\\u2502s", "e\\u212a\\u2502s", "q:ee:s", "q:ees", "q:ee\\u2502s", "x:eee\\u212a\\u2502s"]',
    ),
  ],
  [
    /11(?!K{0,1}s?)q*e(?:k|[ab]{2}){1,3}((?:(?:\1){1,3}(?:\1)|(?:\1)(?:\1)[ab]|\/))?z{0,2}|\/=+?-.'.??/m,
    JSON.parse(
      '["/=- \'x", "/=- ax", "/=- x", "11ekkaz", "11ekkkz", "11ekkz", "11ekz", "11qekaabb/", "11qekaabb/:", "11qekaabb/z", "1ekz", "b1ekz"]',
    ),
  ],
  [
    /^((?<!.)|\xe9{2}k?)?qb((?:(?:\2)?|(?:\2)?''{0,1})z|(?:\1){3})?[^a-z]e7|  .+?q[a-z]{3}b(?:\2){3}/is,
    JSON.parse(
      '["   aQbaB", "   aQbaaB", "   aQbazB", "  7xQzqkB", "  :7xQzqkB", "  aa-qkqeB", "  x7xQzqkB", " aa-qkqeB", " aaa-qkqeB", "Qb 7", "Qb e7", "Qb x7"]',
    ),
  ],
  [/k{0,2}a'|s*s[a-z0-9-]*?'[Kk]/, JSON.parse('["\'", "a", "a\'", "a:", "sss\'k", "sss7\'k", "ssss\'k", "z\'"]')],
  [
    /:b(?<=(é{0,1}.?'{0,1}| [ab]*?(?:\1){1,3})?)a1*?k{2}[\u00e0-\u00ff]|={0,2}(?:\1){0,2} ?\u00e9{0,2}k? ?\b|(?!a{0,1}\xe9)=(7(s7)|e?[^' >]??)??7[Kk]\d{2}(1)/,
    JSON.parse(
      '["-7K711", "7K711", ":ba11ka\\u00e9", ":ba11kk\\u00e9", ":ba11k\\u00e9", "= \\u00e9k", "=7K711", "=7k-11", "=7k11", "=7k111", "=: \\u00e9k", "== \\u00e9k"]',
    ),
  ],
  [
    /\b\b(?:q\w{1,3}|é[a-z0-9-]{2}s{3}|.\b){0,2}\u2502+?z(?:k([^=](?:\1))?|.??\u017f{0,1}(?:k{3}(?:\1)\u2502|[\u00e0-\u00ff]??={0,2}))?/u,
    JSON.parse(
      '[":z", "z", "\\u00e91asasq\\u2502\\u2502\\u2502z", "\\u00e91assq\\u2502\\u2502\\u2502z", "\\u00e91asssq\\u2502\\u2502\\u2502z", "\\u00e9a7sssq7a\\u2502zk", "\\u00e9a7sssq7\\u2502zk", "\\u00e9a7sssq7\\u2502\\u2502zk", "\\u00e9z-ss-\\u2502\\u2502\\u2502zk7", "\\u00e9z-sss-\\u2502\\u2502\\u2502zk7", "\\u00e9z-szs-\\u2502\\u2502\\u2502zk7", "\\u2502z"]',
    ),
  ],
  [
    /\/(?=[^a-z]{1,3})K.{3}(?:(?:z\u017f)?#{1,3}-?|\u017f{1,3}q{2})?q{3}/gi,
    JSON.parse(
      '["/:-xQqQ", "/::-xQqQ", "/K:-xQqQ", "/Kaaxz\\u017f##-qq", "/Kaaxz\\u017f##-qqQ", "/Kaaxz\\u017f##-qqx", "/Kxx:z\\u017f##-QqQ", "/k- xZ\\u017f##qQQ", "/k-xZ\\u017f##qQQ", "/k-zxZ\\u017f##qQQ", ":Kxx:z\\u017f##-QqQ", "Kxx:z\\u017f##-QqQ"]',
    ),
  ],
  [
    /(?:(?<=\b[zq]*?)\ss?|[0-9]??7{2}|[0-9](?:\b#??|[^a-z]{3}q)?)[zq]{0,2}a-{0,1}z?1q{2}'/m,
    JSON.parse(
      '["\\tsqa1qq", "\\tsqa1qq\'", "\\tsqa1qqb", "\\tzza1qq\'", "1za-z1-q\'", "1za-z1q\'", "1za-z1qq\'", "7a1q\'", "7a1qq\'", "7a1xq\'", "7zza1qq\'", "zza1qq\'"]',
    ),
  ],
  [
    /[ab][Kk]??z:a?/gi,
    JSON.parse('["a:a", "aZ:a", "ak-:A", "ak:A", "akZ:A", "az:a", "bKZ:", "bKZ:A", "bKZ:z", "bZ:a", "bkZ:a", "bzZ:a"]'),
  ],
  [
    /K.{2}\d'./,
    JSON.parse(
      '["-qb1\'q", "K77\' ", "K7a7\' ", "K7x7\' ", "Kbx7\'b", "Kqb1\'q", "Kqq7\'7", "bx7\'b", "qb1\'q", "qq7\'7", "xqq7\'7", "zbx7\'b"]',
    ),
  ],
  [/=-[a-z0-9-]??-/i, JSON.parse('["--", "--a-", "-a-", "=--", "=-1-", "=-a-", "a--", "b--"]')],
  [
    /\bz\bq:{0,1}(?:\Ska*?){0,2}\S?| [^' >]+.sq(?:(?:\b)?|\bq{1,3}[\u00e0-\u00ff]{0,1})(?:(?:\b|b{1,3}\/{0,2}'?|e{1,3}\b7)K?.|q{1,3}(?:7?=?|\b7?[ab]{1,3})?|\d{0,1}1{1,3})/gs,
    JSON.parse(
      '[" 7b:sqq7a", " 7b:sqqb7a", " 7b:sqqq7a", " a--sqqq", " a-7sqqq", " a-sqqq", "zq7aka-k7", "zq:-kaa", "zq:aka-k7", "zq:akaa", "zq:kaa", "zqaka-k7"]',
    ),
  ],
  [
    /(?:-??|s(?:\bKk??)){0,2}:b?k{3}z\xe9\w?e/gi,
    JSON.parse(
      '["-SK:BkkkZ\\u00e9e", ":BkkK7\\u00e9Ze", ":BkkKZ\\u00e9Ze", ":BkkK\\u00e9Ze", ":kkkz\\u00c9E", ":kkkz\\u00e9e", ":kkxz\\u00c9E", ":kkz\\u00c9E", "SK:BkkkZ\\u00e9e", "kkkz\\u00e9e", "zSK:BkkkZ\\u00e9e", "zkkkz\\u00e9e"]',
    ),
  ],
  [
    /\b1+|\w??7#((?!\u00e9?.{3})=*?#|(?:b{2}(?:\1))??(?:[^' >]?|#??[^=])z{1,3})7(?=7{0,2}\b)|[ab]{3}a\/?(\/?1{0,2}1{3}|\b(?:7{0,2}\b)|\w?(e??s)?):{0,2}(([a-z]?\u00e9?)?q?){3}$/,
    JSON.parse(
      '["7#a7", "7#a:7", "7#az7", "a7#==#7", "a7#===#7", "a7#z==#7", "aaba7\\u00e9z", "aaba:\\u00e9z", "aaba\\u00e9z", "baba77::qk\\u00e9q", "bba77::qk\\u00e9q", "bxba77::qk\\u00e9q"]',
    ),
  ],
  [
    /:*?'=+?z{3}a\u212a?\u2502{1,3}[^a-z]??/i,
    JSON.parse(
      '[":\'===ZzZA\\u2502K", ":-:\'=zZza\\u2502\\u2502K", ":7\'===ZzZA\\u2502K", "::\'===ZzZA\\u2502K", "::\'==ZzZa\\u2502\\u2502\\u2502:", "::\'==ZzzA\\u2502a\\u2502 ", "::\'==ZzzA\\u2502\\u2502 ", "::\'==ZzzA\\u2502\\u2502\\u2502 ", "::\'=ZzZa\\u2502\\u2502\\u2502:", "::\'=zZza\\u2502\\u2502K", "::\'a=ZzZa\\u2502\\u2502\\u2502:", ":::\'=zZza\\u2502\\u2502K"]',
    ),
  ],
  [
    / ék.s{0,2}$/gimy,
    JSON.parse(
      '[" :Kq", " Kq", " kqSs", " xkqSs", " \\u00c9kqSs", " \\u00e9K", " \\u00e9K7sS", " \\u00e9K:sS", " \\u00e9Ka", " \\u00e9Kb", " \\u00e9Kq", " \\u00e9KsS"]',
    ),
  ],
  [
    /a{2}(?:q?k{1,3}|k{0,2}(={2}|-a(?:\1){0,2}|(?:\1)??.{2})-*){0,1}1'{2}\s\b/,
    JSON.parse(
      '["a1\'\' ", "aa\'\' ", "aa1\' ", "aa1\'\' ", "aa1-\' ", "aaa\'\' ", "aak==-1\'\' ", "ak==-1\'\' ", "ax1\'\' ", "xak==-1\'\' "]',
    ),
  ],
  [
    /1(?:z*\u212as)a\u2502*[a-z]b{0,2}$/,
    JSON.parse(
      '["1bsa\\u2502\\u2502sb", "1sa\\u2502\\u2502sb", "1zz\\u212aaa\\u2502\\u2502e", "1zz\\u212aa\\u2502\\u2502e", "1zz\\u212asa\\u2502\\u2502e", "1z\\u212asa\\u2502\\u2502", "1z\\u212asa\\u2502\\u2502a", "1z\\u212asa\\u2502\\u2502s", "1\\u212asa:b", "1\\u212asab", "1\\u212asaeb", "1\\u212asa\\u2502\\u2502sb"]',
    ),
  ],
  [
    /e+z{0,1}é{1,3}\w?K?$/my,
    JSON.parse(
      '["eaz\\u00e9\\u00e9\\u00e9a", "eee\\u00e9ZK", "eez\\u00e9ZK", "eez\\u00e9\\u00e9\\u00e9a", "ee\\u00e9ZK", "ez\\u00e97", "ez\\u00e9x7", "ez\\u00e9\\u00e97", "ez\\u00e9\\u00e9\\u00e9a", "e\\u00e9", "x\\u00e9", "\\u00e9"]',
    ),
  ],
  [
    /ea?-7+7s {2}/u,
    JSON.parse('["e-77s  ", "ea-777s ", "ea-777s  ", "ea-777s b", "ea-777s x", "ea-77s  ", "ea-:77s  ", "ex-77s  "]'),
  ],
  [
    /K*?\/K':+?\/?7/u,
    JSON.parse(
      '["/K\'-::/7", "/K\':/7", "/K\'::/7", "/K\':::/7", "/K\':a:/7", "7K\':/7", "K\':/7", "K/K\'::7", "K/K7::7", "K/K::7"]',
    ),
  ],
  [
    /z(q?(?:(?:\1)){2}|\u017f?[^=]{0,1})((?:\2)\u2502{0,1}(?:\/??[0-9]+\d)){0,2}(?:z?[^a-z]{3}|\/?.+)\u017f[Kk]/i,
    JSON.parse(
      '["Z77\\u017fk", "Z7b\\u017fk", "Z7\\u017fk", "ZQZ: \\u017fk", "ZQZ:: \\u017fk", "ZQZ:x \\u017fk", "Z\\u017fK7:SK", "Z\\u017fK7SK", "zq\\u2502117-:\\u017fK", "zq\\u2502117-K\\u017fK", "zq\\u2502117-\\u017fK"]',
    ),
  ],
  [
    /\de(?:7+|[zq]{1,3}qe?)=e?e-??|[Kk]?zz[^=]+zz'q[0-9]/s,
    JSON.parse(
      '["Kzz:zz\'q7", "Kzz:zzq7", "Kzz:zzzq7", "kzz7zz\'q7", "zz -zz\'1", "zz -zz\':1", "zz -zz\'q1", "zz7-zz\'q", "zz7-zz\'q7", "zz7-zz\'qb", "zz7zz\'q7", "zzz7zz\'q7"]',
    ),
  ],
  [/b(?:(?:s\/\s{1,3}|\b|\/\b:{0,1})?|[0-9])/s, JSON.parse('["", "-1", "1", "b", "b-", "b1", "bz"]')],
  [
    /[^a-z]ée\//i,
    JSON.parse(
      '[" :E/", " E/", " \\u00c9E/", "-ae/", "-e/", "-\\u00c9e/", "7\\u00e9E", "7\\u00e9E/", "7\\u00e9Eb", ":\\u00e9/", ":\\u00e9E/", ":\\u00e9b/"]',
    ),
  ],
  [
    /\dk?:'ze{3}(?:.+\S+|é{0,2}')|(?![^=])-\w{0,2}e {0,2}7/is,
    JSON.parse(
      '["-E  ", "-E  7", "-E  a", "1:\'zeEe7:a", "1K:\'zeEe7:a", "1x:\'zeEe7:a", "7:\'zeeE\\u00e9\\u00e9", "7:\'zeeE\\u00e9\\u00e9\'", "7:\'zeeE\\u00e9\\u00e9b", "7K:\'ZeEExx :-a", "7K:\'ZeEExx-:-a", "7K:\'ZeEExx:-a"]',
    ),
  ],
  [
    /(1{1,3}){0,1}e(?:\1){0,2}7\b/,
    JSON.parse('["111e7", "11e117", "11e17", "11e1z7", "11e7", "a11e7", "e", "e7", "eb"]'),
  ],
  [
    /q*?a.*?b{0,2}\d{1,3}:[^a-z]=/gim,
    JSON.parse(
      '["A-BB-1: =", "A-BB11: =", "A-BB1: =", "qQQaxa7Bb171:-=", "qQQaxa7Bb17:-=", "qQQaxa7Bb17x:-=", "qQabqbb1:-=", "qQaqbb1:-=", "qQaqqbb1:-=", "qQqAb777:-=", "qQqAb77:-=", "qQqAbq77:-="]',
    ),
  ],
  [
    /\w1s[^a-z]zq+?(z(?:-?)?b{3})k/,
    JSON.parse(
      '["_1s7aqqz-bbbk", "_1s7qqz-bbbk", "_1s7zqqz-bbbk", "a1s zqq-bbbk", "a1s zqqa-bbbk", "a1s zqqz-bbbk", "a1s-zq7bbbk", "a1s-zqbbbk", "a1s-zqzbbbk", "a1s7zqqz-bbbk", "a1s7zqqzbbbk", "a1s7zqqzxbbbk"]',
    ),
  ],
  [
    /.?s\w+'Ks{0,2}b??[a-z0-9-]|.'(?!e?(?:\S? +?|#?=?\b|s{3}\d??#))[zq]{0,2}#1\d?(7?(é[^' >]{2}|[a-z0-9-]\/{1,3})|a){1,3}/,
    JSON.parse(
      '[" \'z#1aa", " \'z#1aaa", " \'z#1axa", ":sa\'Kb7", ":saa\'Kb7", ":sza\'Kb7", "a\'q#117\\u00e9::", "a:q#117\\u00e9::", "aq#117\\u00e9::", "as\'Kb7", "as_\'Kb7", "asz\'Kb7"]',
    ),
  ],
  [
    /(?:z?[^=]{2}){1,3}[^' >]e1((?::\w+?z?|={1,3})\S+k??|.{1,3}) ?\/|\u00e9(((?:\1){1,3}\/|[Kk])\w{3}|(?=[^' >]{1,3}[Kk]{1,3})(?:(?:\3){0,1}|a(?:\3)?)){0,2}[zq]{0,2}#\w{2}-{0,2}(?:qk?.|={1,3}\/){0,1}|[ab]{0,2}q{2}\/(?:(?:\3)(?!#)|(?:é{1,3}s(?:\1)?|\/?|(?:\3)))e(?:\1)#(?:q\S{3})'{3}/i,
    JSON.parse(
      '["  aE1/", "  aE1b/", "  aE1x/", "\\u00c9q#:aqka", "\\u00c9q#_aqka", "\\u00c9q#aqka", "\\u00e9#Z--Qk7", "\\u00e9#Z-Qk7", "\\u00e9#ZZ-Qk7", "\\u00e9q#aa", "\\u00e9qaa", "\\u00e9qxaa"]',
    ),
  ],
  [
    /\w??K{0,1}(.*\be+?){0,1}[zq]K{0,1}[zq]{0,2}\S{0,1}|(?:.?|(?:(?:\1){0,2}z{1,3}|\/(?:\1){1,3}\s?|1)('??))?[^a-z]?=[^a-z]?Ka|(?:\xe9{1,3}|(?:\1)|[Kk]{3}). k-{1,3}[a-z]??#7??[Kk]e{2}/im,
    JSON.parse(
      '[" K---#kee", "- K---#kee", ": K---#kee", "Z--EqKq:", "Z-EqKq:", "Za-EqKq:", "Zq-", "Zqa-", "Zqq-", "b=-kA", "b=bkA", "b=kA"]',
    ),
  ],
  [
    /z[\u00e0-\u00ff]*qa{2}:{0,2}s/,
    JSON.parse(
      '[":qaa::s", "qaa::s", "qaas", "x\\u00fcqaas", "zqaa::s", "zqaa:s", "zqaaas", "zqaas", "z\\u00fcqaas", "\\u00fcqaas"]',
    ),
  ],
  [/ {0,1}[ab]{2}e/i, JSON.parse('[" 7ae", " ae", " bae", " bbE", "-bbE", "b:E", "bE", "baE", "bbE", "bbe", "be"]')],
  [
    /b+1a(é|7*?){0,2}.{0,2}/g,
    JSON.parse(
      '["b17q", "b1a7", "b1a7b", "b1a7q", "b1a7\\u00e9", "bbb1ab", "bbb1azb", "bbb1a\\u00e9b", "bbb7ab", "bbbab"]',
    ),
  ],
  [
    /q+7 +[^' >]{0,2}b{1,3}7(z\/??)??-??$/i,
    JSON.parse(
      '["7  b:B7z/", "QqQ7  BBb7-", "QqQ7  Bb7-", "QqQ7  zBb7-", "q7  b:B7z/", "qQQ7 bBbb7z", "qQQ7 bBbb7z/", "qQQ7 bBbb7zz", "qqQ7   b:B7", "qqQ7  b:B7", "qqQ7:  b:B7", "x7  b:B7z/"]',
    ),
  ],
  [
    /q[0-9]?aka+?|\/.*?\u00e9-(?:\/{0,2}z\b|bK|z{0,2}e{2})/,
    JSON.parse(
      '["/7b-/z", "/7bx-/z", "/7b\\u00e9-/z", "q1aka", "q1akaa", "q1ka", "q1kaa", "q1zkaa", "qaaaa", "qakaaa", "qazaaa"]',
    ),
  ],
  [
    /\xe9sb.*\b|(\w+?(?:\1)('(?:\1)?1{0,1}|-1e{2}))=?:7 K{0,2}=?/,
    JSON.parse(
      '["7a\':7 ", "7a\':7 =", "7a\':7 x", "Z-1ee=:7 KK", "Z-1ee=:7 KK7", "Z-1ee=:7 KK=", "\\u00e9ab", "\\u00e9ab7q:", "\\u00e9b", "\\u00e9b7q:", "\\u00e9sb", "\\u00e9sb7q:"]',
    ),
  ],
  [
    /\u017f?e? (eb{0,1}(b?(?:\2){3}.*)|\xe9)?k[^a-z]? \b/im,
    JSON.parse(
      '["S \\u00e9kK", "S \\u00e9kK ", "S \\u00e9kKz", "SE k", "SE k ", "SE kb", "Se K ", "Se K7 ", "Se Kx ", "\\u017f E:-K ", "\\u017fb E:-K ", "\\u017fe E:-K "]',
    ),
  ],
  [
    /\d1z{3}(?:[0-9])\s{0,1}(?:1*|[\u00e0-\u00ff].+.{1,3})/,
    JSON.parse(
      '["11zz7\\t1", "11zzz7\\t1", "71zz1 1", "71zzb1 1", "71zzz1\\t\\u00fcba", "71zzz1 1", "71zzz7", "71zzz7\\t", "71zzz7z", "7:zzz1\\t\\u00fcba", "7zzz1\\t\\u00fcba"]',
    ),
  ],
  [
    /[a-z0-9-]\b\d|#b([0-9]k?K*?|(?:(?:\1)[a-z]{1,3}|\b)?(?:(?:\1)=\u2502|[Kk] +?)K){0,2}\u00e9{0,2}.?/,
    JSON.parse('["#b", "#ba", "#b\\u00e9", "-", "-1", "-7", "-x", "1", "7", "77", ":7", "z1"]'),
  ],
  [
    /[^a-z]{0,2}=(?<!\xe9?[zq])(?:[^' >](K\w.{1,3}|k[0-9]*?|\xe9s))[a-z]?zk\//gs,
    JSON.parse(
      '[":-=akz/", ":-=akzk/", ":-=akzx/", "=ak11szk/", "=ak1szk/", "=ak71szk/", "=a\\u00e9sszk/", "=b\\u00e9sszk/", "=\\u00e9sszk/", "K =-KZ7zk/", "K ==KZ7zk/", "K =KZ7zk/"]',
    ),
  ],
  [
    /^ba*?\u00e9\b[^a-z]*[\u00e0-\u00ff]z[Kk]/u,
    JSON.parse(
      '["baa777\\u00fczK", "baa77\\u00fczK", "baa\\u00e9 \\u00fczK", "baa\\u00e977\\u00fczK", "baa\\u00e9:\\u00e9zK", "ba\\u00e9 \\u00fczK", "ba\\u00e9:\\u00e9zK", "bxa\\u00e9 \\u00fczK", "bza\\u00e9:\\u00e9zK", "b\\u00e9\\u00fcK", "b\\u00e9\\u00fcbK", "b\\u00e9\\u00fczK"]',
    ),
  ],
  [
    /^\xe9 [\u00e0-\u00ff]+-[ab]|(?:b{1,3}\S{0,1}'{0,1}|=?|K+-){1,3} ??s{3}a?[a-z0-9-]{3}(?:=.#|7?|-k?).|[^' >]?7é{0,2}b?b{3}#{2}/,
    JSON.parse(
      '["7\\u00e9\\u00e9bbb##", "7\\u00e9\\u00e9bbbb##", "7\\u00e9\\u00e9bbbx##", "bbb- sssza77# ", "bbb- sssza7=7# ", "bbb- sssza7a7# ", "\\u00e9 \\u00e9\\u00fc\\u00e9-", "\\u00e9 \\u00e9\\u00fc\\u00e9-7", "\\u00e9 \\u00e9\\u00fc\\u00e9-b", "\\u00e9 \\u00fc\\u00fc-a", "\\u00e9 \\u00fc\\u00fca", "\\u00e9 \\u00fc\\u00fcxa"]',
    ),
  ],
  [
    /1k{2}7é|K{2}ezs*[^=]{1,3} ?/u,
    JSON.parse(
      '["1:k7\\u00e9", "1k7\\u00e9", "1kk7\\u00e9", ":Kezsss -", "KKezsa-", "KKezsa7-", "KKezsaa-", "KKezsss", "KKezsss -", "KKezsss7", "KKezsssb", "Kezsss -"]',
    ),
  ],
  [
    /b{0,2}7\u00e9+\u2502e7bz?#/g,
    JSON.parse(
      '["7\\u00e9:e7b#", "7\\u00e9e7b#", "7\\u00e9\\u00e9\\u00e9-e7bz#", "7\\u00e9\\u00e9\\u00e9e7bz#", "7\\u00e9\\u00e9\\u00e9\\u2502e7bz#", "7\\u00e9\\u2502e7b#", "b7\\u00e9x\\u00e9\\u2502e7b#", "b7\\u00e9\\u00e9\\u00e9\\u2502e7b#", "b7\\u00e9\\u00e9\\u2502e7b#", "bb7\\u00e9\\u2502e7az#", "bb7\\u00e9\\u2502e7bz#", "bb7\\u00e9\\u2502e7z#"]',
    ),
  ],
  [
    /zq+?.?qe={0,2}(K(?:a?\/{0,2}(?:\1)?)?#){0,2}|\/(?:[^=][^' >]{0,1}1{0,1})?a*?\/[^' >]{0,2}('{3})?-/,
    JSON.parse(
      '["/aa-", "/aa/-", "/aa7-", "zqqq-qe==K#K#", "zqqqbqe==K#K#", "zqqqbqeKa/##", "zqqqbqeKa/#7#", "zqqqbqeKa/#K#", "zqqqqe==K#K#", "zqqqxqK#K#", "zqqqxqeK#K#", "zqqqxqxK#K#"]',
    ),
  ],
  [
    /K=\w\/(?:\b|(\b[Kk]+?\/)(?:#{1,3}(?:\1)(?:\1)|(?:\1){1,3})?){0,1}1/gu,
    JSON.parse(
      '[":=a/1", "=a/1", "K=Z/k/k/k/k/1", "K=Z/k/kak/k/1", "K=Z/k/kk/k/1", "K=_/1", "K=_1", "K=_a1", "K=a/1", "K=a1", "K=a:1"]',
    ),
  ],
  [/ K:\/{0,1}b$/, JSON.parse('[" :b", " K:/b", " K:b", " Kab", " Kb", " x:b", "K:/b", "K:b", "bK:/b", "zK:b"]')],
  [
    /:b(?:(?<!\b-)(?:[0-9]*?)?(?:\u212a*)?|\u017f{3}:{0,2}\b)?.z\u017f{1,3}/im,
    JSON.parse(
      '[":77z\\u017f\\u017f", ":7z\\u017f\\u017f", ":B7z\\u017f\\u017f", ":Bb:S\\u017f\\u017f", ":BbS\\u017f\\u017f", ":BbzS\\u017f\\u017f", ":Bk\\u212aqz\\u017fSS", ":BqZS", ":BqZSS", ":BqZzS", "Bk\\u212aqz\\u017fSS", "bBk\\u212aqz\\u017fSS"]',
    ),
  ],
  [
    /7\S{0,1}[^=]{2}[zq]*s((#e))?/i,
    JSON.parse(
      '["7 :qzS#e", "7 qzS#e", "7 zqzS#e", "77bqqS", "77qqS", "77zqqS", "7a :qqS#e", "7a :qqqS#e", "7a :qqxS#e", "7b:qqzs#E", "b:qqzs#E", "xb:qqzs#E"]',
    ),
  ],
  [
    /[0-9]??q(.*#a{3}|[zq]{0,2}k*.|k\b){0,2}7(\u00e9{0,2}(z|ba??)a?|-??[^' >]?)/g,
    JSON.parse(
      '["1q:7#aaa7-b", "1q:7#aaa:7-b", "1q:7#aaak7-b", "7:k7", "7k7", "7qk7", "qkq#aaa7\\u00e9\\u00e9baa", "qkq#aaa\\u00e9\\u00e9baa", "qq7k #aaa7-", "qqk #aaa7-", "qqzk #aaa7-"]',
    ),
  ],
  [
    /éa{3}-=(q*?(?<=:??')'|:?? ?)??k{3}|'k'=??z{0,2}/m,
    JSON.parse(
      '["\'\'=zz", "\':\'=zz", "\'k\'=z", "\'k\'=zz", "\'k=z", "\'ka=z", "\\u00e9aaa--kkk", "\\u00e9aaa-=kkk", "\\u00e9aaa-=qq\'kkk", "\\u00e9aaa-=qqkkk", "\\u00e9aaa-=qqzkkk", "\\u00e9aaa-kkk"]',
    ),
  ],
  [
    /\d+? \bk'/gu,
    JSON.parse('[" k\'", "17 k\'", "7 k", "7 k\'", "7 kb", "77 k", "77 k\'", "77 k-", "b k\'", "z7 k\'"]'),
  ],
  [
    /K([^=]?[0-9]?[^' >]{0,2}|\b){1,3}:[Kk]=??(?:\1){1,3}|sa. \bq$/giu,
    JSON.parse('["K:K", "K:K:", "K:K=", "KK", "Sa q", "Sa7 q", "Sa: q", "Sab q", "Sab:q", "Sabq"]'),
  ],
  [
    /(\s+?[Kk]|(?:b*){2}){1,3}-{3}aa{1,3}K(((?:\2)?)kk?|[a-z]?s{0,1}(?<!k{1,3}))1{0,2}K{0,1}|s[0-9]{3}.?-q{0,2}|=?#?=7[zq]q.?/,
    JSON.parse(
      '["\\t K---aaaaK11K", "\\t K---aaaaKb11K", "\\t K---aaaaKz11K", "711 -qq", "7qqx", "=7qqx", "a711 -qq", "b7qqx", "s71-", "s711 -qq", "s711-", "s7a1-"]',
    ),
  ],
  [
    /\u00e9{0,1}=.{0,2}[0-9]'[a-z]| b+.?|b\/(a{0,1}b?q){1,3}/gs,
    JSON.parse('[" ", " 7", " b", " bb", " bb:", " bbb", " z", "\\u00e9=a 7\'q", "\\u00e9=a 7-q", "\\u00e9=a 7q"]'),
  ],
  [
    /kk\/(?<!q)(?:-{3}(K{3}\S??|={3}7b|(?:\1)a{0,1}.)?)/gm,
    JSON.parse('[":k/---", "k/---", "kk/--", "kk/---", "kk/---KK", "kk/---KKK", "kk/---aKK", "kx/---"]'),
  ],
  [
    /1q??.{1,3}b(?:-|[zq]|:+'?){1,3}/m,
    JSON.parse(
      '["1 7-bq:::", "1q 7-bq:::", "1q xbz", "1q xz", "1q xzz", "1q7:b-z", "1q:b-z", "1qx:b-z", "1x 7-bq:::", "1xa7b-", "1xa7b--", "1xa7b-:"]',
    ),
  ],
  [
    /-={1,3}k-+-{0,1}(?:([a-z0-9-]=k{0,1})?|\bK|(?<!:{1,3}))k\bk?e/is,
    JSON.parse(
      '["-=--Ke", "-===k----a=kKE", "-===k---a=kKE", "-===k---aa=kKE", "-==K-----=KkE", "-==K----=KkE", "-==K---7-=KkE", "-==k-7ke", "-==k-Kke", "-==k-ke", "-=k--Ke", "-=x--Ke"]',
    ),
  ],
  [
    /\b='{0,1}1-{2}s-{3}/i,
    JSON.parse(
      '["=\'1-----", "=\'1--S---", "=\'1--s---", "=\'1--z---", "=\'1-:S---", "=\'1-S---", "=1--S--", "=1--S---", "=1--S--b", "=1--Sz--"]',
    ),
  ],
  [
    /\s((?: {3})|:+?[0-9]+7){2}(b?b(?:s?|[^a-z]?)?|b[a-z0-9-]{0,1}s{1,3}){0,2}(?:as{0,2}|[zq]{2}(?:\2)?|z[0-9]){0,2}[a-z]{1,3}(.|[^a-z][zq]{1,3}k)|\Sq?(?:(\b|q[zq]{1,3})([0-9]?(?:\1){3}\s{3})){1,3}/gm,
    JSON.parse(
      '["\\t:::177:1777bbbz1zzzkk-zqqk", "\\t:::717   qzaea", "\\t:::717   qzaeaq", "\\t:::717   qzaeax", "-:::177:1777bbbz1zzzkk-zqqk", "1  \\tqqq1\\t\\t ", "71  \\tqqq1\\t\\t ", ":1  \\tqqq1\\t\\t ", ":::177:1777bbbz1zzzkk-zqqk", ":q-zq\\t\\t qq1\\t \\tqzz7  \\t", ":qqzq\\t\\t qq1\\t \\tqzz7  \\t", ":qzq\\t\\t qq1\\t \\tqzz7  \\t"]',
    ),
  ],
  [
    /'?-'+[ab]{0,1}KK{3}b{3}a?/,
    JSON.parse(
      "[\"'''KKKKbbba\", \"'-''KKKKbbb\", \"'-''KKKbbb\", \"'-''KKzKbbb\", \"'KKKKbbba\", \"-'''KKKKbbba\", \"-''aKKKKbbba\", \"-'KKKKbbba\", \"-'aKKKKbbba\", \"-'aaKKKKbbba\", \":'''KKKKbbba\", \"z'KKKKbbba\"]",
    ),
  ],
  [
    /\sek{0,1}\sq{2}7+/gi,
    JSON.parse(
      '["\\tE q77", "\\tE qQ77", "\\tE qz77", "\\te Qq7", "\\te bq7", "\\te q7", "\\tek qQ7", "\\tekqQ7", "\\tekzqQ7", " E\\tQQ7", " E\\tQQ77", " E\\tQQz7"]',
    ),
  ],
  [
    /\d{2}\xe9\b1Kq{2}.{3}:/iu,
    JSON.parse(
      '["17-1kQQ- a:", "171kQQ- a:", "17\\u00c91KQ:a  :", "17\\u00c91KQQa  :", "17\\u00c91KQa  :", "17\\u00c91k7q7q::", "17\\u00c91kQQ- a:", "17\\u00c91kq7q::", "17\\u00c91kqq7q::", "77\\u00e91Kqqa--", "77\\u00e91Kqqa--:"]',
    ),
  ],
  [
    /(([^=]?){0,1}1{3}(?:[^' >]+?|[^=]a+(?:\1)|b{1,3}\/(?:\2){0,2})?|\b)a??[^' >] 7?z/gu,
    JSON.parse(
      '[" z", "- z", "111 aa= 7", "111 aa= 7x", "111 aa= 7z", "7 z", "a ", "a 7", "a z", "a= 7", "a= 7a", "a= 7z"]',
    ),
  ],
  [
    / K|7 z+\d{3}[Kk]/m,
    JSON.parse(
      '[" zz717K", "7 z111", "7 z111a", "7 z111k", "7 z717K", "7 z771K", "7 z77K", "7 z77bK", "7 z7x7K", "7 zz717K", "a zz717K"]',
    ),
  ],
  [
    /K?(?:[\u00e0-\u00ff]?|[zq]\S{2}){2}K\d?sqe*/i,
    JSON.parse(
      '["Kz:7\\u00e9KSq", "kq-:z:-kSq", "kq-:z:-kq", "kq-:z:-kzq", "kz7aq-ak1sQeee", "kz7aq-akbsQeee", "kz7aq-aksQeee", "kz::7sqEeE", "kz::ksqEeE", "kz::sqEeE", "z:7\\u00e9KSq", "zz:7\\u00e9KSq"]',
    ),
  ],
  [
    /[a-z0-9-]*?KK\xe9q[^=]{2}/g,
    JSON.parse(
      '["111KK\\u00e977", "111KK\\u00e9a77", "111KK\\u00e9q77", "1KKbqa7", "1KKqa7", "1KK\\u00e9qa7", "KK:q a", "KKq a", "KK\\u00e9q a", "azKK\\u00e977", "azKK\\u00e9b77", "azKK\\u00e9q77"]',
    ),
  ],
  [
    /k+?s={0,2}\b(?:\b\S*?[ab]??|\w?K{3}k{0,1}){2} é{1,3}[^' >](s?)|'z(?=[zq]{1,3}#)'?\d{2}/gm,
    JSON.parse(
      '["\'z\'7", "\'z\'71", "\'z\'77", "\'z\'7x", "\'z71", ":z\'77", "ks==KKK \\u00e9\\u00e97", "ks==KKKz\\u00e9\\u00e97", "ks==KKK\\u00e9\\u00e97", "xz71", "z\'77", "z71"]',
    ),
  ],
  [
    /=q7q{2}e?|(?:([^' >]|\/?)b{3}é|[^' >]e{1,3}(?!7{0,2}a*?)|(?:z*?[^' >]?={1,3})){0,1}\w? 1?zb??/u,
    JSON.parse(
      '["/b-b\\u00e9a 1z", "/bbb\\u00e9a 1z", "/bb\\u00e9a 1z", "7q7qq", "=q7qq", "=q7qqb", "=q7qqe", "Z 1z", "Z1z", "Zz1z", "q7qq"]',
    ),
  ],
  [
    /-'sk.?|(?:k{1,3}a{2}\xe9{2}|a)?:\bK(?:s| ?é??){1,3}#[^=]|s-(?:(?:.{3}|.??)?)\b=+1a{2}.\b/,
    JSON.parse('["-\'s7b", "-\'sb", "-\'sk", "-\'skb", "--sk", "-bsk", "-sk", "-zsk"]'),
  ],
  [
    /\b( |[Kk]+?)a[^' >]{0,1}[^' >]=-s{0,1}.|ez[0-9]z(?:\1)[a-z]\w{2}/g,
    JSON.parse(
      '[" ab=-sa", " b=-sa", " zb=-sa", "Kka:=-s7", "ez7sZ_", "ez7xsZ_", "ez7zsZ_", "ez7zzaa", "ezzzaa", "kKka:=-s7", "zKka:=-s7"]',
    ),
  ],
  [
    /-{0,1}a*sq.??(?:[^a-z]?|((?:\1)\u00e9+?[^a-z]??|bb(?:\1))|\b7{0,2})1{1,3}|.{3}(q:?|(?!\w{0,2}\xe9?)\s?(?=\u00e9{0,2}))sK(?!7-)(z?1|bs?|\/s{1,3}){1,3}'a?[\u00e0-\u00ff]|(s{1,3}|[Kk])k?/,
    JSON.parse(
      '["ab-qsKbas/s\'\\u00fc", "ab-qsKbbs/s\'\\u00fc", "ab-qsKbs/s\'\\u00fc", "asq7711", "asq77111", "asq771b1", "bk", "k", "kk", "xa-q:sKz1/s\'\\u00fc", "xa-q:sKz1s\'\\u00fc", "xa-q:sKz1zs\'\\u00fc"]',
    ),
  ],
  [/[a-z].{0,1}/iu, JSON.parse('["", "-q", ":", "eq", "q", "q:", "qz", "z"]')],
  [
    /'={0,1}k-{0,2}=??(?:1\b[0-9]{0,1}){0,2}/g,
    JSON.parse(
      '["\'=-", "\'=:-", "\'=k-", "\'=k--", "\'=k-1", "\'=k-=11", "\'=k-=111", "\'=k-=11b", "\'=k-a", "\'=k1", "\'=kz1"]',
    ),
  ],
  [
    /'(?:\b.*?'+|e(?:7\bb|'?\b)é?){1,3}(?:K{0,1}\s{2}\d|[^' >])?\u212a-{0,2}/i,
    JSON.parse(
      "[\"' 7-'''7\\u212a\", \"' 7-'''x\\u212a\", \"' 7-'''\\u212a\", \"'b'E7B\\u212a\", \"'b'E7B\\u212a-\", \"'b'E7B\\u212ax\", \"'q:a''k\", \"'q:a''k-\", \"'q:a''k:\", \"'xb'''\\t 7k-\", \"'xbq'''\\t 7k-\", \"'xbz'''\\t 7k-\"]",
    ),
  ],
  [
    /(?:=*?)eKk?[0-9]/,
    JSON.parse(
      '["-Kk1", "===eKk7", "===ebk7", "===ek7", "==e7", "==eK7", "==ex7", "Kk1", "eKk", "eKk1", "eKk7", "eKkx"]',
    ),
  ],
  [
    /\b\/s(?!\/*)K[a-z]{2}[Kk]/i,
    JSON.parse(
      '["/SKzkk", "/s:qek", "/sKbbk", "/sKbk", "/sKzbk", "/skbk", "/skbsk", "/skbzk", "/skqek", "/sqek", ":SKzkk", "SKzkk"]',
    ),
  ],
  [
    /=+z{3}\w[^a-z]{0,2}.{2}z/g,
    JSON.parse(
      '["=7=zzz7K7qz", "===zzz7K7qz", "===zzz7q-z", "===zzz7q7z", "===zzz7qz", "==zzz7K7qz", "=zzz -qz", "=zzz-qz", "=zzz_-qz", "=zzza -qz", "=zzzx -qz", "=zzzz-qz"]',
    ),
  ],
  [/a*7{1,3}s?/, JSON.parse('["777s", "77s", "7aa7", "a777s", "a77s", "a77xs", "aa7", "aaa7", "x77s", "zaa7"]')],
  [
    /(?:[a-z0-9-]+?){0,2}zz :??'7*K{0,2}/ms,
    JSON.parse(
      '["--zz \'7K", "-7zz \'7K", "-zz \'777K", "-zz \'7K", "71zz :\'K", "71zz :K", "71zz :xK", "a1zz :\'77KK", "a1zz :\'7KK", "a1zz :\'a7KK", "zz \'777K"]',
    ),
  ],
  [
    /[zq]+\/7b(?:\/+?(?:a|[Kk]?:[a-z0-9-]?)'{2}|z{0,1}|\s{0,1}#){0,2}zb[a-z0-9-](?:\/\S?\d{1,3})( {0,1}(?!1s) ?|.'?b{0,2}|[\u00e0-\u00ff](-{0,2}|b)??.{0,2})/gis,
    JSON.parse(
      "[\"q/7B//:a''ZBz-71bb\", \"q/7B//:a''ZBz/71bb\", \"q/7B//:a''ZBz71bb\", \"qz/7bZB1/7'Bb\", \"qz/7bZB1/77'Bb\", \"qz/7bZB1/7x'Bb\", \"zq/7B #///:''zb7/a7717'Bb\", \"zq/7B #//:''zb7/a7717'Bb\", \"zq/7B #/a/:''zb7/a7717'Bb\", \"zzq/7B///:''#7b-/a171qB\", \"zzq/7B///:''#b-/a171qB\", \"zzq/7B///:''#zb-/a171qB\"]",
    ),
  ],
  [/(?<=q{3})[^=]*?/, JSON.parse('["", " ", ":", ":b", "a", "b"]')],
  [
    /(?:s??('|#(?:\1)?| \xe9+?(?:\1)?){2})=*q{3}[a-z0-9-]{0,1}[^a-z](?:é{0,2}|(:{1,3}|[^' >]{0,1}.?b?) {3}){0,1}k/,
    JSON.parse(
      '[" \\u00e9\\u00e9\\u00e9# \\u00e9\\u00e9\\u00e9=qq7::::   k", " \\u00e9\\u00e9\\u00e9# \\u00e9\\u00e9\\u00e9=qqq7::::   k", " \\u00e9\\u00e9\\u00e9# \\u00e9\\u00e9\\u00e9=qxq7::::   k", "###qbq k", "###qq k", "###qqq k", "s \\u00e9\\u00e9\\u00e9\'==qq-a7k", "s \\u00e9\\u00e9\\u00e9\'==qqa7k", "s \\u00e9\\u00e9\\u00e9\'==qqqa7k", "s\'#\'===qqKk", "s\'#\'===qqaKk", "s\'#\'===qqqKk"]',
    ),
  ],
  [
    /(?<=7*?)7=1(s+?){1,3}/g,
    JSON.parse(
      '["71ss", "7=1s", "7=1sa", "7=1sas", "7=1ss", "7=1sss", "7=1ssssssss", "7b1ss", "=1ssssssss", "z=1ssssssss"]',
    ),
  ],
  [
    /^:'.?=?(?:\s(?!\s{1,3})|(?:.+K\/*?|s)?){3}b:{1,3}/g,
    JSON.parse(
      '[":\' 7s b::", ":\' =s b::", ":\' s b::", ":\'=  ::", ":\'=  :::", ":\'=  b::", ":\'=  b:::", ":\'= b b:::", ":\'= s b:::", ":\'a -K//b::", ":\'a -K/b::", ":\'a -Kb/b::"]',
    ),
  ],
  [
    /\u212a?7*?bz+sk/g,
    JSON.parse(
      '["-77bzzsk", "777bzsk", "777bzzzsk", "77bzzsk", "77bzzzsk", "7bzzsk", ":777bzsk", "bzzsk", "xbzzsk", "\\u212a777bzsk", "\\u212a77bzzsk"]',
    ),
  ],
  [
    /.b.{2}qe|s7#7{2}|(:|s{2}){0,2}sKkb{2}'*?#{0,1}/gi,
    JSON.parse(
      '["-7#77", "7#77", ":SKkBb\'\'#", ":SKkBb\'\'\'#", ":SKkBb\'\'z#", "S7#77", "skbb\'\'\'", "skkbb\'\'\'", "skxbb\'\'\'", "sssSSKkbb\'", "sssSSKkbb\'#", "sssSSKkbb\'7"]',
    ),
  ],
  [
    /=k{2}--{2}/i,
    JSON.parse('["=Kk--", "=Kk---", "=Kk--x", "=k---", "=kK---", "=kk--", "=kk---", "=kk--z", "=kk-7-", "=kx---"]'),
  ],
  [
    /\d(?:#{1,3}|([Kk]\d|ak??(?:\1)|'?\S??(?:\1){1,3})?.?)1?((?:-K{1,3}).\b){0,1}/i,
    JSON.parse(
      '["1##1-k7", "1##17k7", "1##1k7", "7", "7-kKK", "7-kKK:", "7-kKKa", "7a", "7b", "7b-k-", "b-k-", "xb-k-"]',
    ),
  ],
  [
    /'\/bkz?/i,
    JSON.parse(
      '["\'/BK", "\'/BK-", "\'/BK7", "\'/BKZ", "\'/BKz", "\'/bK", "\'/bkz", "\'bbkz", "\'bkz", "/bK", ":/bK"]',
    ),
  ],
  [
    /k:* b:e{0,2}/,
    JSON.parse(
      '["::: b:", ":::: b:", "k b:e", "k be", "k:: b:", "k:: b:be", "k:: b:e", "k:: b:ee", "k::: b:", "k:x: b:"]',
    ),
  ],
  [
    /\u00e97[a-z0-9-]{0,1}\s*|:(k|=(?:'{1,3}k{0,2})\b)b{1,3}:-?1*?.??/m,
    JSON.parse(
      '["7\\t \\t", ":=\'\'b:", ":=\'b:", ":=-\'b:", ":kbbb", ":kbbb:", ":kbbba", "x7\\t \\t", "\\u00e97\\t \\t", "\\u00e971", "\\u00e971\\t", "\\u00e971-"]',
    ),
  ],
  [/^:\/\s?/, JSON.parse('["/\\t", "/ ", ":", ":/", ":/\\t", ":/ ", ":a", ":x", "b/\\t", "z/ "]')],
  [
    /b{3}-s?z b(?:\sq?|1??a?)/is,
    JSON.parse(
      '["Bb-Z b1A", "aBb-Z b1A", "bBB-Z 1a", "bBB-Z B1a", "bBB-Z a1a", "bBb-Z b1A", "bb-Sz B ", "bbB-Sz B ", "bbB-z B", "bbBbz B", "bbBz B", "bbx-Sz B "]',
    ),
  ],
  [
    / (?!=? {0,2}).[a-z0-9-]a{0,1}q?(?: ??[ab][^a-z]?|z(?:\b)|\/+?#{1,3})/gs,
    JSON.parse(
      '[" 7-q bK", " 77q bK", " 7q bK", " a- b ", " baaq/#", " q-z", "7baaq/#", "7q-z", "a- b ", "baaq/#", "q-z", "za- b "]',
    ),
  ],
  [
    /\xe9{0,1}[0-9]{1,3}\/(?:[ab]{2}|\/z|z+){0,2}a?'[a-z0-9-]{2}|#? \b  '|a{2}b1k\u00e9[a-z0-9-]*/,
    JSON.parse(
      '["17-ab\'zz", "17/ab\'zz", "17ab\'zz", "aab1-\\u00e9-7", "aab1k:z7", "aab1kz7", "aab1k\\u00e9-7", "aab1k\\u00e9z7", "aab1\\u00e9-7", "\\u00e91/b/za\'1a", "\\u00e91/ba/za\'1a", "\\u00e91/bb/za\'1a"]',
    ),
  ],
  [
    /1-\u00e9'*zk+/gu,
    JSON.parse(
      "[\"1-\\u00e9'''zk\", \"1-\\u00e9'''zk7k\", \"1-\\u00e9'''zkk\", \"1-\\u00e9'''zkkk\", \"1-\\u00e9''7kk\", \"1-\\u00e9''kk\", \"1-\\u00e9''zk\", \"1-\\u00e9''zkk\", \"1-\\u00e9'b'zk\", \"1-\\u00e9'zkk\", \"1z\\u00e9'zkk\", \"1\\u00e9'zkk\"]",
    ),
  ],
  [
    /:a{0,1}\u00e9:[ab]{0,1}|7?-?\/[a-z]K{1,3}[^=]s\d[Kk]/g,
    JSON.parse(
      '["7/eK-s7K", "7/zKK 1k", "7/zKK 71k", "7/zKK s1k", "7eK-s7K", "7xeK-s7K", ":a\\u00e9", ":a\\u00e9:", ":a\\u00e9x", ":b\\u00e9:", ":\\u00e9:"]',
    ),
  ],
  [
    /:([Kk]*[ab][^a-z]+)??=(?:\1)?\u00e9??/i,
    JSON.parse('[":", ":7", ":=", ":=\\u00c9", ":x\\u00c9", ":z", ":\\u00c9", "=", "b="]'),
  ],
  [
    /a-?.:(?:(?:.{1,3}e+?:|#{1,3}a{0,2})){0,2}1{1,3}/g,
    JSON.parse(
      '["a--11", "a--:11", "a--b11", "a-b:#a-7e:11", "a-b:7a-7e:11", "a-b:a-7e:11", "a-q:##a111", "a-q:#a111", "a-q:#aa111", "a:###111", "ab:###111", "az:###111"]',
    ),
  ],
  [
    /z{2}-a?:(?:1{0,2}[a-z0-9-]+?|a.{0,2}=|q)? +?/i,
    JSON.parse(
      '["Zz-:  ", "Zz-:   ", "Zz-::  ", "Zz-A:  ", "Zz-A:   ", "Zz-A: z ", "zZ-:A=  ", "zZ-A:q  ", "zZ-A:q   ", "zZ-A:q a ", "zZ-A=  ", "zZ-zA=  "]',
    ),
  ],
  [
    /1{1,3}1z{0,1}z\xe9=*/,
    JSON.parse(
      '["1111zz===", "1111zzz===", "1111zz\\u00e9===", "1111z\\u00e9:==", "1111z\\u00e9==", "1111z\\u00e9===", "111az\\u00e9==", "111zz\\u00e9==", "111z\\u00e9==", "11z\\u00e9==", "1xz\\u00e9==", "1z\\u00e9=="]',
    ),
  ],
  [
    /1.{0,1}[Kk]??(?:\/{3}é+?|'z+?){0,2}as??|bK?[^a-z]:(?: {2}|.--?|(={0,2})??'{0,1}(?:#.[^' >]|-?)?){0,2}K|k{0,1}7b[\u00e0-\u00ff]{1,3}qz?/g,
    JSON.parse(
      '["b-:  K", "bK :a--", "bK :a--7", "bK :a--K", "bK-:  K", "bK:  K", "bK::  K", "bKK-K", "bKK:K", "bKKK", "bKa:  K", "ba-:  K"]',
    ),
  ],
  [
    /7eé*|(1{0,1}|(?<=K?7))#{3}bq\xe9\/{0,2}\d{2}(?:[a-z0-9-]{2}[0-9]?|[^=])??/g,
    JSON.parse(
      '["1###bq-//7717", "1###bq//7717", "1###bq\\u00e9//7717", "7", "7:", "7e", "7e\\u00e9", "7z", "e\\u00e9"]',
    ),
  ],
  [
    /([zq])#'K*?[^a-z]+\/\Sb{0,1}|z{0,1}1{0,2} (a|q(?:q{3}-.?)[0-9]){1,3}K?\xe9q{3}\u00e9/,
    JSON.parse(
      '[" qqqq-b1\\u00e9qqq\\u00e9", "#\':-/ab", "1 qqqq-b1\\u00e9qqq\\u00e9", "b#\':-/ab", "q#\'KK:- /:b", "q#\'KK:-/:b", "q#\'KK:-a/:b", "z qqqq-1qqqq-1qqqq- 1\\u00e9qqq", "z qqqq-1qqqq-1qqqq- 1\\u00e9qqq7", "z qqqq-1qqqq-1qqqq- 1\\u00e9qqq\\u00e9", "z qqqq-b1\\u00e9qqq\\u00e9", "z#\':-/ab"]',
    ),
  ],
  [
    /=(?:(?:K+|={0,1}#{3}|#*?\b)?\w(e??7??)){2}(?::{1,3}(?<=K{0,2})\s){0,2}:z?((?<!1).??.?)?\b/,
    JSON.parse(
      '["=###a=###7e7:7", "=###aeZe::: ::: :", "=###aebe::: ::: :", "=###aee::: ::: :", "=##a=###7e7:7", "=#:#a=###7e7:7", "=#a7###_e::\\t:::\\t:", "=7a7###_e::\\t:::\\t:", "==###ae77e7:::\\t: :", "==###ae77e7:::\\t: :-", "==###ae77e7:::\\t: :z", "=a7###_e::\\t:::\\t:"]',
    ),
  ],
  [
    /#{1,3}K.+\u00e9{1,3}= ??/,
    JSON.parse(
      '["###K:=", "###K:b=", "###K:\\u00e9=", "##K-\\u00e9\\u00e9=", "##Ka-\\u00e9= ", "#:K-\\u00e9\\u00e9=", "#K-\\u00e9\\u00e9=", "#Ka-\\u00e9= ", "#Kba= ", "#Kbab= ", "#Kba\\u00e9= ", "a#Ka-\\u00e9= "]',
    ),
  ],
  [
    /k{0,2}[a-z0-9-]+?#q{0,2}s\xe9{2}/gis,
    JSON.parse(
      '["#QS\\u00c9\\u00c9", "-a-#QS\\u00e9\\u00e9", "-a-:QS\\u00e9\\u00e9", "-a-QS\\u00e9\\u00e9", "1#QS\\u00c9\\u00c9", "7-#q:S\\u00c9\\u00e9", "7-#qS\\u00c9\\u00e9", "7-#qqS\\u00c9\\u00e9", ":#QS\\u00c9\\u00c9", "kka#s\\u00e9\\u00c9", "kka7s\\u00e9\\u00c9", "kkas\\u00e9\\u00c9"]',
    ),
  ],
  [
    /é.e[Kk]{1,3}'{0,1}K|1-\se{0,2}\/(?:=+?\xe9)?-{3}|a\/=[a-z]{1,3}\b'{0,2}/i,
    JSON.parse(
      '["1-\\t/--", "1-\\t/---", "1-\\t/-b-", "1-\\tE/==\\u00e9---", "1-\\tEE/==\\u00e9---", "1-\\taE/==\\u00e9---", "1-\\te/--", "1-\\te/---", "1-\\te/-z-", "A/-e\'", "A/=e\'", "A/e\'"]',
    ),
  ],
  [/:K '+?/g, JSON.parse("[\": '\", \":7 '\", \":K '\", \":K '''\", \":z '\", \"K '''\", \"xK '''\", \"zK '''\"]")],
  [/(?=(?=b[^=]{3})[zq])#k\b/g, JSON.parse('["#", "#:", "#b", "#k", "#z", "bk", "k"]')],
  [
    /#{3}sz.{2}[^a-z]-=(ks{2}|(?:(?:\1)z){2}a*[\u00e0-\u00ff]{3})\b|k7:e{0,1}/,
    JSON.parse(
      '["###sz7aK-=zz\\u00fc\\u00fc\\u00e9", "###sz7aK=zz\\u00fc\\u00fc\\u00e9", "###sz7aKa=zz\\u00fc\\u00fc\\u00e9", "###szxb7-=zzaa\\u00e9\\u00fc\\u00fc", "###szxb7-zzaa\\u00e9\\u00fc\\u00fc", "###szxb7-zzzaa\\u00e9\\u00fc\\u00fc", "k7:", "k7:e", "k7:x", "k:", "kb:"]',
    ),
  ],
  [
    /(?<!s*?)(?:#=[^=])?:a+sz??z{0,1}((z(?:\1){2})?.?|\s{0,2}-=??){0,1}|\b\b:'ba{1,3}/g,
    JSON.parse(
      '["#=::aaasz", "#=::aasz", "#=::xaasz", "#=b:aasz\\t-=", "#=b:aasz\\t=", "#=b:aasz\\tb=", "\'baa", ":\'7aa", ":\'aa", ":\'baa", "a\'baa"]',
    ),
  ],
  [
    /-z*b.+1[zq]/m,
    JSON.parse(
      '["--bq71z", "-:zb q1q", "-bq71z", "-zb q1q", "-zb1q", "-zb71q", "-zbq1q", "-zbq71z", "-zzb q1q", "-zzz7 1z", "-zzzb7 1z"]',
    ),
  ],
  [
    /'a[ab].+?a1?[ab]|q+.qb.{2}K?/,
    JSON.parse(
      '["\'aaaaa", "\'aab-xaa", "\'ab-xaa", "\'ab7:ab", "\'ab7b:ab", "aaaaa", "baaaaa", "qbqb q", "qqbqb q", "qxbqb q"]',
    ),
  ],
  [
    /\b\/(?:\/|.*? +?(?:\u017f{2}= |'{0,2})?){1,3}=[^a-z]| ::7\u2502|(?:\u2502{1,3}é?[a-z0-9-]{0,2}){0,2}\s{1,3}s(?:(?!\b))(?:\/[Kk] {0,2}|(?:\s??|b={3}|[^' >]?\b)?)K7{1,3}/,
    JSON.parse(
      '["\\t\\t /k K7", "\\t\\t :/k K7", "\\t\\t s/k K7", "// /=", "// /= ", "// /=7", "\\u2502\\u25027\\u2502\\u2502 \\t s/k  K7", "\\u2502\\u25027\\u2502\\u2502 \\t s/k K7", "\\u2502\\u25027\\u2502\\u2502 \\t s/kx K7", "\\u2502\\u2502\\u2502\\u00e9\\t\\ts/K  K7", "\\u2502\\u2502\\u2502\\u00e9\\t-s/K  K7", "\\u2502\\u2502\\u2502\\u00e9\\ts/K  K7"]',
    ),
  ],
  [
    /.?[^a-z]?-.(?:\s+?'+(?!\/??K)| {1,3}#??.{0,2}){3}\S'7{1,3}.??\S{0,2}|és{0,2}. {1,3}:.??'{0,1}|e??q{1,3}'#.\u00e9(?:K\b\b| {1,3}\S?(?:\bea{0,2})?|7:)q/gi,
    JSON.parse(
      '["-x #xq #q a\'77qa:", "-x #xq #q a\'7qa:", "-x #xq #q a\'z7qa:", "qqq\'#b\\u00e97Q", "qqq\'#b\\u00e9Q", "qqq\'#b\\u00e9kQ", "\\u00e9S7   :b\'", "\\u00e9S7  :b\'", "\\u00e9S7:  :b\'", "\\u00e9Sx  :", "\\u00e9Sx  :a", "\\u00e9Sx  :q"]',
    ),
  ],
  [
    /e[a-z0-9-]z7z-?[^a-z]{0,1}|.'7K*?e/,
    JSON.parse(
      '["a\'7KKKe", "a\'7KKae", "a\'7KKe", "b\'7e", "b-7e", "b7e", "e-z7K", "e-z7zK", "x\'7KKe", "x77KKe", "x7KKe"]',
    ),
  ],
  [
    /és.{0,2}17*q?/gi,
    JSON.parse(
      '["\\u00e9S:1Q", "\\u00e9S:Q", "\\u00e9S:aQ", "\\u00e9Sq-177", "\\u00e9Sq-1777", "\\u00e9Sq-1z77", "\\u00e9s a17", "\\u00e9s a177", "\\u00e9s a1z7", "\\u00e9s:1-q", "\\u00e9s:17q", "\\u00e9s:1q"]',
    ),
  ],
  [
    /éa{1,3}b\ws1{0,2}\w{3}s?/,
    JSON.parse(
      '["7aaabZs11_7a", "aaabZs11_7a", "\\u00e9a7s__Zs", "\\u00e9a_s1aaas", "\\u00e9aaab7s17Z", "\\u00e9aaab7s1a7Z", "\\u00e9aaab7s1x7Z", "\\u00e9aaabZs11_7a", "\\u00e9ab7s__Zs", "\\u00e9ab_s1aaas", "\\u00e9ax7s__Zs", "\\u00e9ax_s1aaas"]',
    ),
  ],
  [
    /^[a-z0-9-]*e+?e[ab]{1,3}zK{0,1}q{1,3}=/,
    JSON.parse(
      '["eeazqqq", "eeazqqq=", "eeazqqqx", "eebbq=", "eebq=", "eebzK7qq=", "eebzKqq=", "eebzKqqq=", "eebzq=", "zabebzKq=", "zaebzKq=", "zaeebzKq="]',
    ),
  ],
  [
    /[ab](?:\u2502q?|(?:.\u017f+|\b[^a-z]{0,1}[0-9])?){1,3} \/((e){0,1}\u212a)??|.kK?[a-z]{2}\xe9[0-9]{3}7+/g,
    JSON.parse(
      '["-kKaa\\u00e91717", "-kaa\\u00e91717", "-kzaa\\u00e91717", "a71 /", "a71/", "a71:/", "b71\\u2502 /\\u212a", "b7x\\u2502 /\\u212a", "b7\\u2502 /\\u212a", "bkKqs1777", "bkKqsx1777", "bkKqs\\u00e91777"]',
    ),
  ],
  [
    /.?\/a.?q+\xe9*?/g,
    JSON.parse(
      '["-/-qqq", "-/aqqq", "-/qqq", "/abq\\u00e9\\u00e9\\u00e9", "/aqq\\u00e9\\u00e9\\u00e9", "/aq\\u00e9\\u00e9\\u00e9", "/axqaq\\u00e9", "/axqqq\\u00e9", "/axqq\\u00e9", "/axq\\u00e9", "/axq\\u00e9x", "/axq\\u00e9\\u00e9"]',
    ),
  ],
  [/= ??/i, JSON.parse('["", " ", ":", ": ", "=", "= ", "=7", "z"]')],
  [
    /e\b[^a-z]*?\xe9(-|#[ab]??[0-9]?)s+z?/gi,
    JSON.parse(
      '["E-7\\u00e9#7Ss", "E-7\\u00e9#7SsZ", "E-7\\u00e9#7Ssz", "E7 :\\u00c9-Sz", "E7:\\u00c9-Sz", "E7K7\\u00c9-sSs", "E7Kz\\u00c9-sSs", "E7K\\u00c9-sSs", "E7a:\\u00c9-Sz", "EKK \\u00e9#ssS", "EKK \\u00e9#ssSa", "EKK \\u00e9#ssSz"]',
    ),
  ],
  [
    /-+''?=\xe9{3} *?/gi,
    JSON.parse(
      '["-\'\'=\\u00e9\\u00e9\\u00c9", "-\'\'b\\u00e9\\u00e9\\u00c9", "-\'\'\\u00e9\\u00e9\\u00c9", "--\'\'=\\u00c9\\u00c9\\u00c9   ", "---\'\'=\\u00c9\\u00c9\\u00c9   ", "---\'7=\\u00c9\\u00c9\\u00c9   ", "---\'=\\u00c9\\u00c9\\u00c9   ", "---\'=\\u00c9\\u00e9\\u00c9 ", "---\'a\\u00c9\\u00e9\\u00c9 ", "---\'\\u00c9\\u00e9\\u00c9 "]',
    ),
  ],
  [
    /=:q?k{0,1}((k?\/|(?:\2)(?:\2){3})?z{0,2}|7{0,1}1{2}){1,3}/y,
    JSON.parse(
      '["=:/11", "=:7/11", "=:711", "=:a711", "=:k/11", "=:kazz", "=:kzz", "=:kzzz", "=:q711", "=:qkxz711z", "=:qkz711z", "=:qkzz711z"]',
    ),
  ],
  [
    /\dK(?:7?)??[^a-z]{0,1}b* b|7*?q-(?<= )(?<!(?:e{1,3}-{0,2}[^a-z]{1,3}))[Kk]{1,3}K-[0-9]??([^=]|#{1,3}[\u00e0-\u00ff]?K?|1??){0,2}|b??\/{1,3}k[Kk]{2}\/{1,3}a(?:\S{1,3}7{2}(?<=[a-z]))/m,
    JSON.parse(
      '["//kkk///a-:77", "//kkk//a-:77", "//kkk/z/a-:77", "7K b", "K b", "b///kKk//a-77", "b///kKk//a77", "b///kKk//az77", "b/bkk///a:7777", "b/kk///a:7777", "b/kkk///a:7777"]',
    ),
  ],
  [
    /[^' >]??\/:1#*\/{0,2}[\u00e0-\u00ff]+/,
    JSON.parse(
      '["/:##/\\u00fc", "/:1##/\\u00fc", "/:1##\\u00fc\\u00fc\\u00e9", "/:b##/\\u00fc", ":/1##/\\u00e9", ":/:1###//x\\u00e9\\u00e9", ":/:1###//\\u00e9\\u00e9", ":/:1###//\\u00fc\\u00e9\\u00e9", ":/:1##/\\u00e9", ":/x1##/\\u00e9", ":1##\\u00fc\\u00fc\\u00e9", "a:1##\\u00fc\\u00fc\\u00e9"]',
    ),
  ],
  [
    /.*\s*?:.?'\b /m,
    JSON.parse(
      '["-::\\t :\' ", "-::\\t :7\' ", "-::\\t ::\' ", ":a\' ", "a:a\' ", "b:\' ", "b::\' ", "b:a\' ", "x \\t\\t:q\' ", "x a\\t\\t:q\' ", "x x\\t\\t:q\' "]',
    ),
  ],
  [
    /[\u00e0-\u00ff]*?#??'. *.{0,1}:{2}|[a-z]7z\w:1{1,3}/gi,
    JSON.parse(
      '["7Za:1", ":7Za:1", "s7z711", "s7z7711", "s7z7:11", "z7Z7:11", "z7Z7:111", "z7Z7:171", "z7Za:1", "\\u00fc\\u00fc   -::", "\\u00fc\\u00fc\'   -::", "\\u00fc\\u00fc7   -::"]',
    ),
  ],
  [
    /((?:[zq]?b|-+\xe9)?[a-z0-9-]){2}\/(?:\s+(?:[Kk]?|(?:\1))??#{0,2}|k[0-9]{0,2}.{0,2}){2}\/a{2}(?:(?:[zq]{1,3}.{0,2})?aq{1,3}|(?:\1)|[^a-z]{0,1}[^a-z]{0,2})|#{2}kk{0,1}e{0,1}=??1.{0,2}./,
    JSON.parse(
      '["##k1-:-", "##kk=1::", "##kk=1b::", "##kk=1q::", "#7k1-:-", "#k1-:-", "17/kk1-aa", "17/kk1/aa", "17/kk1aa", "aa/k7 k7x:/aaaq", "aa/k77 k7x:/aaaq"]',
    ),
  ],
  [
    /'?\b-sz.?('+?b:{0,1}|(?!(?:\1){1,3}'{0,2})k?(?:(?:\1){2}|(?:\1){2}7{0,2}K?|=(?:\1){0,2}(?:\1){2})?)|:{0,2}-{0,2}K\S[Kk]?b1(?:.?){0,1}/gs,
    JSON.parse(
      '["\'-sz \'b:", "\'-xz \'b:", "\'-z \'b:", "-s7k", "-sk", "-sza", "-sza-", "-szak", "-szk", "::K7Kb1", ":K7Kb1", "z:K7Kb1"]',
    ),
  ],
  [
    /a\/+? ?'(.{1,3}|((?:\2){2}.{2}|={0,2}é|.?é{2})?=(?::=*|#))7{1,3}:?/iy,
    JSON.parse(
      '["// \'a7a77:", "A// \'a7a77:", "A///\'==\\u00e9=:==7", "A///-==\\u00e9=:==7", "A///==\\u00e9=:==7", "a/\'b-7", "a/\'b-77", "a/\'b-7a", "a//\'=77:", "a//\'=:77:", "z// \'a7a77:"]',
    ),
  ],
  [
    /(?:('{3}'{3})??|7{3}a)q*k'*?((?:[zq]\xe9?(?:\1){1,3}|é|b{1,3})?(?:[Kk]?(?:\2){1,3}){0,1}|((?:\1)[^a-z])??z{1,3}|(?<!z{0,1}:)e{1,3}){1,3}(?:(?:(?:\3){2}|(?:\2)?s)\/{0,1}|:(?:\d1??[a-z])?){2} z|z('|b?)?\S{1,3} e?(.)|#{2}(?:b{3}.{0,1}|[a-z0-9-]{1,3}(?<=q)s{1,3}){0,1}17? ?\/a((?:\5){0,2}\u00e9)#/m,
    JSON.parse(
      '["##1 /a#", "##1 /ab#", "##1 /a\\u00e9#", "##as-s1/a\\u00e9#", "##ass1/a\\u00e9#", "##asss1/a\\u00e9#", "##bb1/a\\u00e9#", "##bbb1/a\\u00e9#", "qqqke/: ", "qqqke/: 7", "qqqke/: z"]',
    ),
  ],
  [
    /7+1(\d|(?:[zq]{0,1})?\w)?a{0,1}'e? {2}$/i,
    JSON.parse(
      '["11\'e  ", "711\'e  ", "71a\' ", "71a\'  ", "71a\' x", "771aA\'  ", "7771\'e  ", "7771A\'e  ", "7771aA\'  ", "7771z\'e  ", ":11\'e  ", ":771aA\'  "]',
    ),
  ],
  [
    /a?\ba#+\/[Kk]*=((?:-{2}a|'[ab]{1,3}\w{2})?[\u00e0-\u00ff]|s[a-z0-9-]{2}b{2})\/|\b[\u00e0-\u00ff]{1,3}\s.{0,2}[^a-z]{0,2}k?(a{0,2}){1,3}/gy,
    JSON.parse(
      '["aa###/k=sza-b/", "aa###/k=szab/", "aa###/k=szabb/", "aa##/Kk7s-zbb/", "aa##/Kk=s-zbb/", "aa##/Kks-zbb/", "\\u00fc\\t:a", "\\u00fc7\\t:a", "\\u00fc\\u00e9\\t:a", "\\u00fc\\u00fc\\u00e9\\taa", "\\u00fc\\u00fc\\u00e9-aa", "\\u00fc\\u00fc\\u00e9aa"]',
    ),
  ],
  [
    /={0,1}(a+k{0,2}|[^=]?1{0,1}')??\xe9.*=\u212a{0,1} [^=]/u,
    JSON.parse(
      '["=\'\\u00e9= :", "=\'\\u00e9a= :", "=1\' b:=\\u212a -", "=1\'b b:=\\u212a -", "=1\'\\u00e9 b:=\\u212a -", "=\\u00e9:\\u212a 7", "=\\u00e9=\\u212a 7", "=\\u00e9\\u212a 7", "\\u00e9a7= 7", "\\u00e9a:= 7", "\\u00e9a= 7"]',
    ),
  ],
  [
    / *[Kk]?\u00e9s{3}s[\u00e0-\u00ff]{0,2}|\u017f[Kk]+(?:#{0,2})\u00e9=?/,
    JSON.parse(
      '["\\u00e9ssss\\u00e9", "\\u00e9ssss\\u00e97", "\\u00e9ssss\\u00e9\\u00e9", "\\u017fKKk\\u00e9=", "\\u017fKk#\\u00e9", "\\u017fKk#\\u00e9=", "\\u017fKk#\\u00e9b", "\\u017fKk\\u00e9=", "\\u017fKzk\\u00e9=", "\\u017fk#\\u00e9", "\\u017fkz\\u00e9", "\\u017fk\\u00e9"]',
    ),
  ],
  [
    /[^a-z]k(.?q|(k*?[0-9]?z|(?:\1)?).{1,3}|s*q?(?:.))?a{0,1}z[^=].('?((?:\1)?(?:\3).??)?\u212a?|\/{1,3}\d)|K{0,2}(?:[^=]?)?\xe9.:{3}[zq]{2}1\b/u,
    JSON.parse(
      '[" kzab/7", " kzab7", " kzab:7", "-kaz //1", "-kaz x//1", "K\\u00e9a:::qz1", "K\\u00e9b:::qq1", "K\\u00e9b::qq1", "K\\u00e9b::zqq1", "z\\u00e9a:::qz1", "\\u00e9a:::qz1"]',
    ),
  ],
  [
    /\/+e{0,1} {3}=|K{1,3}(\/(?:\/*?b{1,3}|q{2}a{0,1}(?:\1)?)){3}s'b/m,
    JSON.parse(
      '["//   ", "//   -", "//   =", "//e   =", "/e   =", "KK//bbb/qq/bbs\'", "KK//bbb/qq/bbs\'-", "KK//bbb/qq/bbs\'b", "KKK/qq/qqa/q/bbbs\'b", "KKK/qq/qqa/qq/bbbs\'b", "KKK/qq/qqa/qz/bbbs\'b", "x/e   ="]',
    ),
  ],
  [
    /^Kss{2}(?<==(?!z+?))1'{0,1}|q?-?#1#{0,1}(?:é{2}(?:-{0,2}'|\b){2}(?:s=){0,1}){3}[ab]/u,
    JSON.parse(
      '["Ksas1", "Kss1", "Ksss1", "Ksss1\'", "bsss1", "q-#1\\u00e9\\u00e9\'\\u00e9\\u00e9\'\\u00e9\\u00e9", "q-#1\\u00e9\\u00e9\'\\u00e9\\u00e9\'\\u00e9\\u00e9a", "q-#1\\u00e9\\u00e9\'\\u00e9\\u00e9\'\\u00e9\\u00e9b", "sss1", "sss1\'", "zsss1\'"]',
    ),
  ],
  [
    /[\u00e0-\u00ff]{2}q=?#*b{2}|\bK[^=](?:(?<=[zq]\b)\b)e[Kk]/,
    JSON.parse(
      '[":ek", "K K", "K bK", "K eK", "K7eK", "K:ek", "KbeK", "KeK", "b:ek", "z\\u00e9qbb", "\\u00e9qbb", "\\u00e9\\u00e9qbb"]',
    ),
  ],
  [/q\b.{0,2}/g, JSON.parse('["", " a", "- a", "7", ":7", "q", "q a", "q7", "x", "z"]')],
  [
    /(:{0,1}1{3}|[\u00e0-\u00ff]*b){1,3}k {3}[^' >]*'1{3}a1{2}/g,
    JSON.parse(
      '[":111:111111k   ba\'111a1", ":111:111111k   ba\'111a1-", ":111:111111k   ba\'111a11", "\\u00e9b\\u00e9\\u00fc\\u00fc7:111k   b=a\'111a11", "\\u00e9b\\u00e9\\u00fc\\u00fc:111k   b=a\'111a11", "\\u00e9b\\u00e9\\u00fc\\u00fcb:111k   b=a\'111a11", "\\u00fc\\u00fcbk   bb\'111a11", "\\u00fc\\u00fcbk   bb\'11:a11", "\\u00fc\\u00fcbk   bb\'11a11", "\\u00fc\\u00fc\\u00fcb:111111   7ab\'111a11", "\\u00fc\\u00fc\\u00fcb:111111:   7ab\'111a11", "\\u00fc\\u00fc\\u00fcb:111111k   7ab\'111a11"]',
    ),
  ],
  [
    /#\/{0,2}(K*q\u017f+){0,2}\u017f1(?:\S{3}[^=][^a-z]){0,2}|=?qa(?:\1){0,2}be\u2502{0,1}\xe9{1,3}/gs,
    JSON.parse(
      '["#//\\u017f1a:-b7--::K", "#//\\u017f1a:-b7-::K", "#//\\u017f1a:-b7a-::K", "#/Kqx\\u017fKq\\u017f\\u017f\\u017f\\u017f1", "#/Kq\\u017fKq\\u017f\\u017f\\u017f\\u017f1", "#/Kq\\u017f\\u017fKq\\u017f\\u017f\\u017f\\u017f1", "#/\\u017f1", "#:\\u017f1", "#\\u017f1", "7abe\\u2502\\u00e9\\u00e9\\u00e9", "abe\\u2502\\u00e9\\u00e9\\u00e9", "qabe\\u2502\\u00e9\\u00e9\\u00e9"]',
    ),
  ],
  [
    /[Kk]=*\/\/#\w/g,
    JSON.parse(
      '["K=7=//#Z", "K==//#Z", "K===//#Z", "k/#_", "k//#_", "k7/#_", "k=//#_", "k==/#a", "k==//#a", "k==/a#a", "ka//#_"]',
    ),
  ],
  [
    /b(?: a{3}=?|1??|[^=]?){2}(q{2}|.{0,1}){0,1}=*\b7(?:[\u00e0-\u00ff]{0,1}b*?){2}/,
    JSON.parse(
      '["b aa= aaa===7bbb\\u00e9", "b aa==7\\u00fcbbb", "b aaa= aaa===7bbb\\u00e9", "b aaa==7\\u00fcbbb", "b aaaqq===7abb\\u00fc", "b aaaqq===7bb\\u00fc", "b aaaqq===7\\u00fcbb\\u00fc", "b aza==7\\u00fcbbb", "ba=7\\u00e9bbb\\u00e9b", "ba=7\\u00e9bb\\u00e9b"]',
    ),
  ],
  [
    /\wk-{2}(\w+?)(?:\w){0,2}1('{0,1}){1,3}.{0,1}(q{0,2})?|[^a-z]1?K*?[ab]q={1,3}/,
    JSON.parse(
      '["71Ka===", "71Kab===", "71Kaq===", "7KKbq==", "7KKbq==-", "7KKbq===", "7bq=", "_k--7-1\'\'\'q", "_k--71\'\'\'q", "_k--7a1\'\'\'q", "bq=", "zbq="]',
    ),
  ],
  [
    /a(?!:(?:\b|.{2}\b\b|'{0,2}[a-z]\b))( {0,2}\/*?[a-z0-9-]|(?:K?|a)?\S)?=K7??[a-z]{3}/,
    JSON.parse(
      '["a/-=Keke", "a/-=Kskk", "a/-Kskk", "a/-zKskk", "a//-=Keke", "a7/-=Keke", "a=K77as", "a=K7as", "a=K7qqa", "a=K7zas", "aK7qqa", "aaK7qqa"]',
    ),
  ],
  [
    /(?<=(?:e{3}|[^=] {0,2}|[Kk]\bk{2}))[\u00e0-\u00ff]{3}-z\xe9??/im,
    JSON.parse(
      '["b\\u00fc\\u00fc-z", "x\\u00e9\\u00fc-z", "\\u00e9-\\u00e9-Z", "\\u00e97\\u00fc-Z", "\\u00e9\\u00e9-Z", "\\u00e9\\u00e9\\u00fc-Z", "\\u00e9\\u00fc-Z", "\\u00e9\\u00fc-z", "\\u00e9\\u00fc\\u00e9-Z", "\\u00fc\\u00e9\\u00fc-z", "\\u00fc\\u00fc-z", "\\u00fc\\u00fc\\u00fc-z"]',
    ),
  ],
  [
    /(?:b\b){1,3}e(?:-?|a?.?){0,2}(?:[^=]{2}[^' >]{2})eb+?/m,
    JSON.parse(
      '["bb:q::7bebbb", "bbaaa=ebb", "bbbaaa=ebb", "bbe -77ab", "bbe -77b", "bbe -77eb", "bbeaaa=ebb", "bbeq::7bebbb", "bbq::7bebbb", "be7aa:ebb", "be7aaebb"]',
    ),
  ],
  [
    /\bk\/#?-? *|\S=b+ [zq]|K(?:é7|=?é{0,2}|s[\u00e0-\u00ff]) '1#{1,3}\w?\u017f?/,
    JSON.parse(
      '["-=b ", "-=b q", "-=b x", "=b z", "K\\u00e9 \'1##a", "K\\u00e9- \'1##a", "K\\u00e97 \'1##a", "a=b z", "b=b z", "k# ", "k/# ", "k7# "]',
    ),
  ],
  [
    /b{0,1}z{0,2}a'\/{2}/,
    JSON.parse(
      '["azza\'//", "b\'//", "b:\'//", "ba\'/", "ba\'//", "ba\'7/", "bzz\'//", "bzza\'//", "bzzx\'//", "zza\'//"]',
    ),
  ],
  [
    /#:1{3}\bKk\w|-\d{0,2}q{0,1} \s{2}:*|\b((?:\1)?k{0,1})1{2}-?/,
    JSON.parse(
      '["#:111Kka", "#:11Kka", "#:11aKka", "-17 \\t ", "-17 \\t :", "-71\\t\\t:", "-71 \\t\\t:", "-71:\\t\\t:", "k1", "k11", "k1a"]',
    ),
  ],
  [
    /Kb{3}-k/gi,
    JSON.parse(
      '["kBb-K", "kBb-k", "kBb7-K", "kBb7-k", "kBbB-", "kBbB-K", "kBbB-k", "kBbB-z", "kBbb-k", "kbBb-k", "kbBbk", "kbBbzk"]',
    ),
  ],
  [
    /k\s*?\d*?k(?:(?:-.{1,3}|[\u00e0-\u00ff]?\b)|.\b-{2}|q.){1,3}/gi,
    JSON.parse(
      '["K \\t\\t1K --", "K \\t1K --", "K b\\t1K --", "K7-K-:xqbqb", "K77K-:xqbqb", "K7K-:xqbqb", "k\\t kx--x--:-", "k\\t kx--x--:--", "k\\t kx--x--:-:", "k\\tk7:", "k\\tk:", "k\\tkq:"]',
    ),
  ],
  [
    /[^a-z]*?\xe9ea\d{2}k*/,
    JSON.parse(
      '["-:\\u00e9e17kk", "-:\\u00e9ea17kk", "-:\\u00e9ex17kk", "-\\u00e9a71", "-\\u00e9ba71", "-\\u00e9ea71", "7-\\u00e9-a77kk", "7-\\u00e9a77kk", "7-\\u00e9ea77kk", "::\\u00e9a77kkk", "::\\u00e9ea77kkk", "::\\u00e9za77kkk"]',
    ),
  ],
  [
    /7?\xe9{1,3}#é+='{2}/,
    JSON.parse(
      '["\\u00e9#\\u00e9=\'", "\\u00e9#\\u00e9=\'\'", "\\u00e9#\\u00e9=-\'", "\\u00e97\\u00e9=\'\'", "\\u00e9\\u00e9#:\\u00e9=\'\'", "\\u00e9\\u00e9#\\u00e9=\'\'", "\\u00e9\\u00e9#\\u00e9\\u00e9=\'\'", "\\u00e9\\u00e9#\\u00e9\\u00e9\\u00e9\'\'", "\\u00e9\\u00e9#\\u00e9\\u00e9\\u00e9=\'\'", "\\u00e9\\u00e9#\\u00e9\\u00e9\\u00e9z\'\'", "\\u00e9\\u00e9=\'\'"]',
    ),
  ],
  [
    /'{1,3}\b.{0,2}.+? {0,1}q{1,3}|=\xe9-?z{1,3}1+?#1|s'#??\u00e9.('{1,3}:?1{3})?$/,
    JSON.parse(
      "[\"''': q\", \"''7xqqxq\", \"'': q\", \"''b: q\", \"'7xqqxq\", \"':x- q\", \"':x- qa\", \"':x- qq\", \"'a7xqqxq\", \"s'\\u00e9:'''11\", \"s'\\u00e9:'''111\", \"s'\\u00e9:'''117\"]",
    ),
  ],
  [
    / s{1,3}(?:-)?:-[0-9]/,
    JSON.parse(
      '[" s-:-1", " s7:-1", " s:-1", " ss--7", " ss-7", " ss:-", " ss:-1", " ss:-7", " ss:-x", "s-:-1", "xs-:-1"]',
    ),
  ],
  [
    /^.(?:.z){0,2}qa*s\b#/iu,
    JSON.parse(
      '[" bZ:zqaAS#", " bZbzqaAS#", " bZzqaAS#", "-ZxzqS#", ":-ZxzqS#", "q:Z-z:aS#", "q:Z-zaS#", "q:Z-zqaS#", "qAS#", "qQAS#", "qaAS#", "x-ZxzqS#"]',
    ),
  ],
  [/s1(?:K?k?.{1,3}|[0-9]{1,3}(?:.\/*?){0,1})?7{3}/i, JSON.parse('["1777", ":1777", "S1777", "s1777", "z1777"]')],
  [
    /q1'[0-9]K|k*q(K??a?|K*.)[a-z0-9-]{0,2}bae{0,2}/is,
    JSON.parse(
      '["1\'7K", "Q\'7k", "Q1\'7K", "Q1\'7k", "Qb\'7k", "kKqKk7BaE", "kqKk7BaE", "kxqKk7BaE", "q1\'1k", "q11k", "q171k", "x1\'7K"]',
    ),
  ],
  [
    /-=.qq?7*?[^=]{3}/m,
    JSON.parse(
      '["-=:q7a:-", "-=qqbbb", "-=qqq777--7", "-=qqq777-7", "-=qqq7777-7", "-=xqq777--7", "-=xqq777-7", "-=xqq777-:7", "=:q7a:-", "=qqbbb", "x=:q7a:-", "x=qqbbb"]',
    ),
  ],
  [
    /#??qa11{2}'q*?/,
    JSON.parse(
      '["#qa11\'qqq", "#qa111\'qqq", "#qa1b1\'qqq", "qa11\'qq", "qa111\'q", "qa111\'q:", "qa111\'qq", "qa111aqq", "qa111qq", "qa1a1\'qq"]',
    ),
  ],
  [
    /((?<=\d?)|[a-z]{3}(?=q{0,1}[\u00e0-\u00ff]{2})\w{0,2}){1,3}'e?[ab]+k\d?/i,
    JSON.parse(
      '["\'ab1", "\'aba1", "\'abk1", "\'eabbk", "\'ebbk", "\'ezbbk", "7ekaasaa_\'bK", "e7z\'aaK", "ekaasaa_\'bK", "ekz\'aaK", "ez\'aaK", "kekaasaa_\'bK"]',
    ),
  ],
  [
    /1e*?=.{0,1}-\/a:??|qq*'b{2}\w?b{0,2}b(?:b{3}#)?-?1?/,
    JSON.parse(
      '["1=--/", "1=--/-", "1=--/a", "1=q--a", "1=q-/a", "1=q-a", "q\'bbabbbbbb#-1", "qq\'b77b-", "qq\'b7b-", "qq\'bb7b-", "qq\'bbabbbbbb#-1", "zq\'bbabbbbbb#-1"]',
    ),
  ],
  [
    /#'{1,3}.{1,3}zK\bk?/,
    JSON.parse(
      "[\"#''':zK\", \"#''--zK\", \"#''--zK-\", \"#''--zKk\", \"#''7z\", \"#''7zK\", \"#''7zb\", \"#''azK\", \"#'azK\", \"#'xazK\", \"''':zK\", \"x''':zK\"]",
    ),
  ],
  [
    / {2}-{3}|z(?<! \s?)zz?:[^a-z]{1,3}/i,
    JSON.parse('["  --", "  ---", "  --z", " ---", ":Zz:::K", "Zz:::K", "b ---", "zZ:7", "zZ:77", "zZ:7x", "zZz:::K"]'),
  ],
  [
    /q1k(?:[^a-z]((?:\1)'+?(?:\1){2}|(?:\1)??|[^=]{3}z{3})'?)??(?:e{0,2}[zq]K|s?){1,3}/i,
    JSON.parse(
      '["Q1k7:7-Zzz\'Eekeezks", "Q1k7:7-Zzz\'Eezkeezks", "Q1kqSs", "Q1kqkSs", "Q1kqzSs", "q17EEzKzK", "q1EEzKzK", "q1KEEzKzK", "q1kS", "qkS", "qzkS"]',
    ),
  ],
  [
    /:{0,2}ss{1,3}\/*?\s??e.|b[^=]+z/iy,
    JSON.parse(
      '["::SsS/// :", "::SsS/// b:", "::SsS/// e:", ":bz", "a z", "b :z", "b b:z", "b x:z", "ba z", "bbz", "bz"]',
    ),
  ],
  [
    /.*e[0-9]+[^' >]{2}#K\S(?:=k{1,3}|\u00e9??)/i,
    JSON.parse(
      '["   E7-#K:=kkk", "   E7-a#K:=kkk", "-bxe17a7#K:", "-bxe717a7#K:", "-bxe:17a7#K:", "177:7#ka\\u00e9", ":x-e771aa#ka", ":x:e771aa#ka", ":xe771aa#ka", "E177:7#ka\\u00e9", "a177:7#ka\\u00e9"]',
    ),
  ],
  [
    /. e\Szb.[0-9](?:1*:{1,3}){0,2}/gi,
    JSON.parse(
      '["- E:Zba7111::::::", "- E:Zba711::::::", "- E:Zba711a::::::", ": e-ZB 711::11:", ":be-ZB 711::11:", ":e-ZB 711::11:", "a E-:b-1", "a E-b-1", "a E-zb-1", "b EaZB 7111:::", "b EaZB 7111::::", "b EaZB 7111a:::"]',
    ),
  ],
  [
    /q{3}'[zq][0-9]a#/m,
    JSON.parse(
      '["qqq\'q7a", "qqq\'q7a#", "qqq\'q7aa", "qqq\'z7#", "qqq\'z7:#", "qqq\'z7a#", "qqq\'z7z#", "qqqbz7a#", "qqqz7a#"]',
    ),
  ],
  [
    /\/{0,2}#K'{2}.*\xe9K/s,
    JSON.parse(
      '["#\'\':7b\\u00e9K", "#:\'\':7b\\u00e9K", "#K\'\'77K", "#K\'\'77zK", "#K\'\'77\\u00e9K", "#K\'\':7b\\u00e9K", "#K\'\'\\u00e9K", "#K\'b\\u00e9K", "#K\'\\u00e9K", "//#K\'\'b\\u00e9K", "//#K\'b\\u00e9K", "//#K:\'b\\u00e9K"]',
    ),
  ],
  [
    /^K*K e?.{2}7+|k{1,3}Ka'( {1,3}\s{0,1}|(?:1?.{3}|.?e{0,1}\u00e9|(?:\1)\b)?|[^' >]{1,3})qz?\xe9{1,3}k/i,
    JSON.parse(
      '["kK:a\'  qz\\u00c9\\u00e9K", "kKA\':7-q\\u00c9\\u00c9\\u00e9k", "kKA\':7=q\\u00c9\\u00c9\\u00e9k", "kKA\':7q\\u00c9\\u00c9\\u00e9k", "kKKKa\'   \\tqz\\u00e9\\u00e9k", "kKKa\'   \\tqz\\u00e9\\u00e9k", "kKa\'  qz\\u00c9\\u00e9K", "kKka\'  qz\\u00c9\\u00e9K", "kKxKa\'   \\tqz\\u00e9\\u00e9k", "kkk :-7", "kkk :-77"]',
    ),
  ],
  [
    /b-?bK{0,1}[^a-z]|={1,3}[zq]{0,2}a+?sk{3}/,
    JSON.parse(
      '["-b7", "7-b7", "===aaaskkk", "===aaskkk", "===aazskkk", "===zq:skkk", "===zqaskkk", "===zqskkk", "b-b7", "b-bK7", "bbK7", "bxbK7"]',
    ),
  ],
  [
    /[a-z0-9-]+?\d*?|1#''{1,3}a?7(((?:\1)?[0-9]{2}7?)?|\S{2}|.{0,2})/gu,
    JSON.parse(
      '["-1", "1#\'\'\'\'a7::", "1#\'\'\'a7::", "1#\'\'-\'a7::", "1#\'\'7", "1#\'7", "1#a\'7", "7-1", "a771", "a7717"]',
    ),
  ],
  [
    /ak.??7z|.{2}ké#?=:\s|k'+[\u00e0-\u00ff]*?(?:\b7{1,3}7{0,1}| {0,1}:a){2}b(?=.{1,3}[zq]{3})b{0,2}/i,
    JSON.parse(
      '[" ak#=:\\t", " akx#=:\\t", " ak\\u00c9#=:\\t", "K\'\'\'777-77B", "K\'\'\'777777B", "K\'\'\'77777B", "K-7Z", "aK-7Z", "aKa7Z", "aa7Z", "aza7Z", "bK-7Z"]',
    ),
  ],
  [
    /#.{1,3}z1\/{2}K*?.|éK.{0,2}/gy,
    JSON.parse(
      '["#-q z1//b", "#-q z1/b", "#-q z1x/b", "#7qz//q", "#7qz1//q", "#7qza//q", "#qz//KKKx", "#qz1//KKKx", "#qzx//KKKx", "K-", "xK-", "\\u00e9K-"]',
    ),
  ],
  [
    /[^=]{3}(?:(?:'?|-\/{0,2})?q|é\u00e9(?:s{3}-{2}e+| [zq]*?\b){2}|[a-z0-9-]{1,3}e={0,2})'#\w\/[zq]ks/,
    JSON.parse(
      '[" :baze\'#/zks", " :baze\'#Z/zks", " :baze\'#a/zks", "- :\\u00e9\\u00e9sss--eesss--e\'#7/qks", "- :\\u00e9\\u00e9sss--eesss-e\'#7/qks", "- :\\u00e9\\u00e9sss--eesssa-e\'#7/qks", "-7-q\'#7/zks", "-7-q\'7/zks", "-7-q\'77/zks", "7:bq\'#7/qk", "7:bq\'#7/qk7", "7:bq\'#7/qks"]',
    ),
  ],
  [
    /\s[0-9]*?[\u00e0-\u00ff]b?|K?([\u00e0-\u00ff]{2}z{0,2}|(?:-)?|:?\/.{2}){2}/iu,
    JSON.parse(
      '["\\t71\\u00e9B", "\\t771\\u00e9B", "\\t7z1\\u00e9B", "-:/bx", ":/7x:/x", ":/7x:/x:", ":/7x:/xb", ":/:7/ 7", "b:/:7/ 7", "k-:/bx", "k:/:7/ 7", "x-:/bx"]',
    ),
  ],
  [
    /7*?b\xe9(?:e{0,1}((?:\1)??(?:\1)?|[ab]??={3}é*?){0,1})e{0,2}\/[^' >]{0,2}(?:#{2}e{0,2}|.)?'{3}|((?:[a-z]?[Kk]{1,3}b{0,1})?k{0,2}-|K??)K-{1,3}zz?\s{2}\//gu,
    JSON.parse(
      '["K---z  /", "K--z  /", "KK--zz\\t\\t/", "KK--zz\\t/", "KK--zz\\t7/", "KKkk-K--zz  /", "KKkk-K--zz /", "KKkk-K--zz- /", "Ka--z  /", "b-e/7a\'\'\'", "be/7a\'\'\'", "b\\u00e9e/7a\'\'\'"]',
    ),
  ],
  [
    /(?<=\u2502{0,1})s=eq(?!((?:\1)??\xe9??(?:\1)?)?)/im,
    JSON.parse('["=eQ", "S=E", "S=E:", "S=EQ", "S=eQ", "a=eQ", "s=-q", "s=Eq", "s=eQ", "s=q", "seQ", "szeQ"]'),
  ],
  [/.?[a-z0-9-]\w+?$/mu, JSON.parse('[" za7", " za77", "1a", "1a7", "1aa7", "7a", "a", "baZ", "baZ7", "baZa"]')],
  [
    /k{0,2}e\d?\xe9(?:zk{0,2}[^a-z]?){3}/u,
    JSON.parse(
      '["k-\\u00e9zkzkzk", "ke7:zkKz:zkk7", "ke7zkKz:zkk7", "ke7\\u00e9zkKz:zkk7", "ke\\u00e9-k-zkk-zkk", "ke\\u00e9k-zkk-zkk", "ke\\u00e9zk-zkk-zkk", "ke\\u00e9zkzkzk", "kke1:zkkzzk", "kke1zkkzzk", "kke1\\u00e9zkkzzk", "k\\u00e9zkzkzk"]',
    ),
  ],
  [
    /#\bK(?=\w+?)[0-9]{2}\u017f{0,1}qka|7{0,2}s7?(K{3}(.|[Kk]{0,1}.{1,3}s|[Kk]{0,1}[^' >])??|\u017f\s?){1,3}a{2}k7ek/,
    JSON.parse(
      '["#17\\u017fqka", "#K17\\u017fqka", "#K77qka", "#K7qka", "#Ka7qka", "#a17\\u017fqka", "77s7-KKaak7ek", "77s7KKKaak7ek", "77s7KKaak7ek", "77s\\u017f\\u017f KKKaak7ek", "77s\\u017f\\u017f KKaak7ek", "77s\\u017f\\u017f KbKaak7ek"]',
    ),
  ],
  [
    /'{3}\/[ab]{3}=[^=]{0,1}|(?:(b{0,1})?|\s??|\/( {0,1}|q??[0-9].?)?[Kk]?)eeq\b(és|(?<!(?:\3){0,1})7|k{2}([a-z0-9-])){0,2}/ms,
    JSON.parse(
      '["\'\'\'-aba=b", "\'\'\'/aba=b", "\'\'\'aba=b", "eaqkk1", "ee", "ee:", "eeq", "eeqkk1", "eeqkkb\\u00e9s", "eeqkkz\\u00e9s", "eeqkk\\u00e9s", "eqkk1"]',
    ),
  ],
  [/s+?\b/is, JSON.parse('["", "S", "b", "s", "s7s", "sS", "sSs", "sb", "ss", "sz"]')],
  [
    /é(?:.*?[a-z]1+?|K{0,2}\S){1,3}[0-9]{1,3}s7(?:.{1,3}|=)b?/g,
    JSON.parse(
      '["ab1q111s7=b", "b1q111s7=b", "\\u00e9- q1az111-qbs11111s7=", "\\u00e9:x:1K:111s7ab", "\\u00e9:x::1K:111s7ab", "\\u00e9:x:e1K:111s7ab", "\\u00e9a- q1az111-qbs11111s7=", "\\u00e9b1111s7=b", "\\u00e9b111bs7=b", "\\u00e9b111s7=b", "\\u00e9b1q111s7=b"]',
    ),
  ],
  [
    /[ab](?: \xe9*\S?|:+){2}#'{1,3}\xe9#?|s=?\xe9{1,3}[^a-z]{3}\xe9(?:q#)??/g,
    JSON.parse(
      '["-::::::#\'\\u00e9#", "::::::#\'\\u00e9#", "a:::::#\'\'#", "a:::::#\'\'7#", "a:::::#\'\'\\u00e9#", "b::::::#\'\\u00e9#", "s-\\u00e97 7\\u00e9", "s\\u00e97 7\\u00e9", "s\\u00e9\\u00e97 7\\u00e9", "s\\u00e9\\u00e9KK7\\u00e9", "s\\u00e9\\u00e9KK:\\u00e9", "s\\u00e9\\u00e9KK\\u00e9"]',
    ),
  ],
  [
    /s(?:[ab]{2}(?:#?)? {2}|'{0,1}e{0,1}){3}b\/a??#+?z?|\/b??\/:(q)??| é77+'{0,2}z\w-\xe9/i,
    JSON.parse(
      '[" 777\'\'Z_-\\u00c9", " z777\'\'Z_-\\u00c9", " \\u00c9777\'\'Z_-\\u00c9", " \\u00e97777\'Z-\\u00c9", " \\u00e97777\'Za-\\u00c9", " \\u00e97777\'Zb-\\u00c9", "/B/:", "/B:", "/Bz:", "Sba#  \'eaa  b/A#", "Sba# \'eaa  b/A#", "Sba#- \'eaa  b/A#"]',
    ),
  ],
  [
    /(?:[a-z0-9-])K{2}[^a-z]{1,3}=?(q{0,1}[^=]?\s{1,3}|[ab]{1,3})?1+?/m,
    JSON.parse(
      '["--KK \\t 1", "-KK \\t 1", "-KKK \\t 1", "KK--=q-  \\t111", "aKK--=q-  \\t111", "aKK-=q  11", "aKK7-=q  11", "aKKx-=q  11", "zK-7-:\\t\\t\\t1", "zK7-:\\t\\t\\t1", "zKK--=q-  \\t111", "zKK7-:\\t\\t\\t1"]',
    ),
  ],
  [
    /ss?'7{1,3}-{3}\/|-b {0,1}|-[a-z0-9-]{3}'=[Kk]+?(?<!\S)/,
    JSON.parse(
      '["-b", ":b", "b", "s\'77---/", "s\'777---/", "s-77---/", "s77---/", "ss\'7---/", "ss\'7--/", "ss\'7--x/"]',
    ),
  ],
  [
    /-{0,2} *?-#(?:7?)z{1,3}|.+z'{0,1}[Kk]K{1,3}'(?:ee|1=){3}$/y,
    JSON.parse(
      '[" qzkKKK\'1=ee1=", " xz7K\'1=eeee", " xzK\'1=eeee", " xzkK\'1=eeee", " zkKKK\'1=ee1=", " zzkKKK\'1=ee1=", "-  -#7xzz", "-  -#7zz", "-  -#7zzz", "- -#z", "- -#za", "- -#zz"]',
    ),
  ],
  [
    /\/+?=-z(?:(\S?:*?-{0,2})?)/gs,
    JSON.parse('["///=-z", "///=-z-", "///=:z-", "///=az", "///=z", "///=z-", "///=zz-", "/=-z", "=-z", "a=-z"]'),
  ],
  [
    /k*?  (?:7*|(?:=?[Kk]{0,2}|z|={0,1})?:e)|a?? (?<!(7?)(?:[0-9]|:{2}-{0,2}|s{1,3}(?:\1){2}={1,3}){0,1})(?:b)# {0,2}={0,1}|zK\/?(7é{1,3}[^a-z]{1,3}|\d.{1,3}.{2}|\w?q{0,2}\w??)((?:\1){0,2}(?=k?)#{2})?a\/?/,
    JSON.parse(
      '["  :e", " b", " b#", " b-", ":kk  777", "k  :e", "kk  777", "kkk  777", "x  :e", "z7q7a", "zK7q7a", "zx7q7a"]',
    ),
  ],
  [
    /s{1,3}( ((?:\1)#+?| *(?:\2)??)?|s(?:\/{0,2}\w{1,3}|s(?:\2)1?)?) a\S??a{0,2}|(.{1,3}|.{3}[a-z0-9-])\d\b(?:[0-9].?){0,1}7k?(?:\1){1,3}|(?<=\/{1,3}:{0,1})q{1,3}q={0,1}k'\s?b{3}\/?/gs,
    JSON.parse(
      '[" # aa", ": # aa", "axaz7", "axaz77", "axaz:7", "qqq=k\'bb/", "qqq=k\'bbb/", "s # aa", "sss a--a", "sss a-a", "sss a-aa"]',
    ),
  ],
  [
    /[a-z]{0,1}[ab]{0,2}=é?s{0,2}a*K[zq](?:\b[a-z]-{3}|(?<!\b))(?<!\b((?:\1){0,1}(?:\1)|(?:\1){3}é{2}|'={3}\b)?)/gu,
    JSON.parse(
      '["a=aaKqk---", "a=baaKqk---", "a=ssaKz---", "a=ssaKzb---", "a=ssaKzz---", "a=\\u00e9aaKqk---", "ba=\\u00e9sKzk--", "ba=\\u00e9sKzk---", "baa7ssKq", "baa=ssKq", "baassKq"]',
    ),
  ],
  [
    /\b(?:[^a-z]+[Kk]?(?:a+?\S{2}1)|\b){2}(?<=\b)/uy,
    JSON.parse(
      '[" K Ka71", " K Ka:71", "7:Kaa:71:  kaaa--1", "7K-a:71 :KKa:-1", "7K-a:71 :KKa::-1", "7K-a:71 :KKaa:-1", "7Kaa:71:  kaaa--1", "7bKaa:71:  kaaa--1", "KKK:71", "KKK::71", "KKKa:71"]',
    ),
  ],
  [
    /s[^=]{0,2}#=\u00e9??\bq(#{2}e{3}|[a-z0-9-]?s)?|s#e+[^=]{0,1}q+?|(?:\1)e\S{2}K{2}::{1,3}/i,
    JSON.parse(
      '["S#eEEqq", "S7b#:\\u00e9qzS", "S7b#=\\u00e9qzS", "S7b#\\u00e9qzS", "S7eEEqq", "SeEEqq", "s#E7q", "sE7q", "sb7#=q", "sb7=q", "sb7b=q", "szE7q"]',
    ),
  ],
  [
    /((?:s{3})?b+.*?){0,2}aeeb{0,1}(?:7?(\u00e9'?){2}|.|(?:(?:\1)ab|[^=])?){1,3}/i,
    JSON.parse(
      '[":BAee", "Aee\\u00e9\\u00c9b\\u00c9\'", "Aee\\u00e9\\u00c9\\u00c9\'", "Aee\\u00e9\\u00c9\\u00c9\\u00c9\'", "BAee", "SSsBbaSsSb-bbxAeEB-", "SSsBbaSsSbBbbxAeEB-", "SSsBbaSsSbbbxAeEB-", "aeEbx", "aebx", "aezbx", "bBAee"]',
    ),
  ],
  [/zqb{0,1}'\//g, JSON.parse('["z\'/", "z-\'/", "zq\'", "zq\'/", "zq\'a", "zq/", "zq:\'/", "zqa/", "zqb\'/"]')],
  [
    /(?:-{0,2}|.??(?:1{3}\bb{1,3}|[a-z0-9-]\b|q{0,1}\w*)|(?:7{1,3}s{0,2}1)?1{1,3}=)\/K{1,3}#{3}={2}-\/{0,2}:{0,1}\xe9{3}/u,
    JSON.parse(
      '["-/K###==-:\\u00e9\\u00e9\\u00e9", "-/K###==7:\\u00e9\\u00e9\\u00e9", "-/K###==:\\u00e9\\u00e9\\u00e9", "-Z/K###==-/:\\u00e9\\u00e9\\u00e9", "-Z/K##==-/:\\u00e9\\u00e9\\u00e9", "-Z/K-##==-/:\\u00e9\\u00e9\\u00e9", "/K###=-/:\\u00e9\\u00e9\\u00e9", "/K###=:-/:\\u00e9\\u00e9\\u00e9", "/K###==-/:\\u00e9\\u00e9\\u00e9", "711=/KKK###==-\\u00e9\\u00e9", "711=/KKK###==-\\u00e9\\u00e9z", "711=/KKK###==-\\u00e9\\u00e9\\u00e9"]',
    ),
  ],
  [
    /\S??-\s \/*?(?!:.)|[ab]{0,1}:é[a-z]?|:{3}a=k\b1'{3}[^' >]/u,
    JSON.parse(
      '["- ", "-  ", "- x", "--\\t //", "--\\t ///", "--\\t a//", ":::a=1\'\'\'b", ":::a=k1\'\'\'b", ":::a=x1\'\'\'b", "b:\\u00e9", "b:\\u00e9b", "b:\\u00e9k"]',
    ),
  ],
  [
    /z.??\xe9[a-z]/,
    JSON.parse(
      '["z :z", "z z", "z \\u00e9z", "z7\\u00e9", "z7\\u00e9b", "z7\\u00e9z", "zb", "zq\\u00e9", "zq\\u00e9a", "zq\\u00e9k", "zzb", "z\\u00e9b"]',
    ),
  ],
];
const wants = process.argv[2] ?? "";
const fillers = JSON.parse('[".", "ab", "e-", "the quick brown fox ", "a:b-z7#q", "Kk\\u00e9s "]'),
  lengths = JSON.parse("[0,1,2,7,8,15,16,17,31,33,40]"),
  tails = JSON.parse("[0,1,16,40]");
let all = 0,
  cells = 0,
  found = 0;
const fold = (h, t) => {
  for (let i = 0; i < t.length; i++) h = (h * 31 + t.charCodeAt(i)) % 1000000007;
  return h;
};
for (let r = 0; r < rows.length; r++) {
  const [pattern, samples] = rows[r];
  let h = 7;
  for (const sample of samples)
    for (const filler of fillers)
      for (const lead of lengths)
        for (const tail of tails) {
          if ((lead * 7 + tail + sample.length + filler.length) % 3 && lead > 2 && tail) continue;
          const textOf = n => {
            let t = "";
            while (t.length < n) t += filler;
            return t.slice(0, n);
          };
          const text = textOf(lead) + sample + textOf(tail);
          for (const subject of [text, "\u2502" + text]) {
            pattern.lastIndex = 0;
            const a = pattern.exec(subject);
            cells++;
            if (a) found++;
            h = fold(h, a ? a.index + ":" + a.join("|") + ":" + pattern.lastIndex : "none");
            pattern.lastIndex = Math.min(lead, 3);
            h = fold(h, String(pattern.test(subject)) + pattern.lastIndex);
            pattern.lastIndex = 0;
            h = fold(h, String(subject.search(pattern)) + subject.replace(pattern, "<>").length);
          }
        }
  all = fold(all, String(h));
  if (wants === "rows") console.log(r + " " + h);
}
console.log("SAID cells " + cells + " found " + found + " digest " + all);
