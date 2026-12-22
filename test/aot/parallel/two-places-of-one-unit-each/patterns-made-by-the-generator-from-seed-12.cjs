"use strict";
// Made by tools/generate-patterns-of-all-kinds-of-terms.py, seed 12: 250 patterns from all kinds of terms. What is right is what `bun <file>` prints.
const rows = [
  [
    /K=?[zq]K :|.a's??/g,
    JSON.parse('[":a\'", ":a\'a", ":a\'s", "K=K :", "K=bK :", "K=qK ", "K=qK :", "KaqK :", "KqK :"]'),
  ],
  [
    /b+?=1??\/?-(?<=#)(?<=a?)/m,
    JSON.parse('["b1-", "b71-", "b=1-", "b=1/-", "b=1:-", "bb=/", "bb=/-", "bb=/:", "bbb=1-", "bbb=1/-", "bbb=1a-"]'),
  ],
  [
    /.*(?:(?!kq)|(?!\b7{0,1})|[^=]{0,1}[zq]{2}[0-9]{3}){1,3}  .{1,3}/s,
    JSON.parse(
      '["  -  q", "  -  qb", "  -  qq", "7qz177  ", "7qz177  :", "7qz177  q", "x  :q", "xa  :q", "xqz777qq777  x", "xqz77qq777  x", "xqzx77qq777  x", "xz  :q"]',
    ),
  ],
  [
    /(?:(?!\b\b)a:+|1{0,1})[0-9]{1,3}.{0,1}z+?q{2}[zq]/mu,
    JSON.parse(
      '["1711azqqz", "177:z7qz", "177:zqqz", "177:zqz", "711azqqz", "a:17zzzqqz", "a:1azzzqqz", "a:1zzzqqz", "a::117zzqqq", "a::7117zzqqq", "a:::117zzqqq", "x711azqqz"]',
    ),
  ],
  [
    /\bs\/q*1{1,3} k?/m,
    JSON.parse(
      '["/11 k", ":/11 k", "s/11 k", "s/q-q11 ", "s/q11 ", "s/q11 k", "s/qq11 ", "s/qqq11 ", "s7q11 k", "sbq11 ", "sq11 ", "sq11 k"]',
    ),
  ],
  [
    /.{0,2}1a1[^' >]*?'{3}|7bz+?-?z\/?\b((?:\1)?:{0,1}|((?:\1){0,2}\ba|(?:\1)\s??|(?:\2){0,1}'{1,3}q)?|\S{1,3})?|(?:(?:\bzq|'{0,1}\u00e9{1,3}#{2})|=??.(?:(?:\2)?a{1,3}|\/{1,3} )?|\s{0,2}b{0,2})?\u00e9(s{0,2}b{3}K{0,2}){0,2}b\b\w?(?:-{0,2}\w{0,1}(?:-.s?))?/,
    JSON.parse(
      '["7bZ", "7bzzz", "7bzzzz", "bZ", "\\u00e9bZ", "\\u00e9bb:bZ-x", "\\u00e9bbbZ-x", "\\u00e9bbbbZ-x", "\\u00e9ssbbKb---s", "\\u00e9ssbbbKb---s", "\\u00e9ssbzbKb---s"]',
    ),
  ],
  [
    /z{3}(?:(?=#{0,2})(?:k|\/{0,1}){2}|((?:\1)??).??1?):{0,2}\u00e9{0,2}(?:e{0,2}){2}=*/g,
    JSON.parse(
      '["zbz::e==", "zz::e==", "zzz/\\u00e9\\u00e9e", "zzz::e==", "zzza\\u00e9\\u00e9e", "zzzk:e", "zzzk:e-", "zzzk:e===", "zzzk:ee", "zzzk:ee===", "zzzk:ex===", "zzz\\u00e9\\u00e9e"]',
    ),
  ],
  [
    /\u00e9{3}(?:-{1,3}(?<!.??a{0,1})(\b\w{0,2}|(?:\1).'|[a-z](?:\1)(?:\1){3}){2}|[a-z]??(?::{2})){1,3}/gi,
    JSON.parse(
      "[\"-\\u00c9\\u00c9::---ZZZZx'::\", \"\\u00c9\\u00c9::---ZZZZx'::\", \"\\u00c9\\u00c9\\u00c9::---ZZZZx'::\", \"\\u00c9\\u00c9\\u00e9a::::- ' ' \", \"\\u00c9\\u00c9\\u00e9a::::- ' ' '\", \"\\u00c9\\u00c9\\u00e9a::::- ' ' b\", \"\\u00c9\\u00e9\\u00c9--zz'--z-'q'z-'q':'::\", \"\\u00c9\\u00e9\\u00c9--zz-'--z-'q'z-'q':'::\", \"\\u00c9\\u00e9\\u00c9--zzx'--z-'q'z-'q':'::\", \"\\u00e9\\u00e9\\u00c9--__a________z:::\", \"\\u00e9\\u00e9\\u00c9--__a________z::::\", \"\\u00e9\\u00e9\\u00c9--__a________z:::z\"]",
    ),
  ],
  [
    /z?k={1,3}[^=]+? {0,1}ez{3}|'s{2}#(?<!.{3}.*)/,
    JSON.parse(
      '["\'s#", "\'ss#", "\'sx#", ":k=== ezzz", "ass#", "k=== ezzz", "ss#", "zk=== ezzz", "zk==a  ezzz", "zk==a bezzz", "zk==a ezzz"]',
    ),
  ],
  [
    /k+?(?!\S+?\s)[a-z]{1,3}7b?kK?|'??\s\d{1,3}| b{0,1}\s?z{1,3}1(?: {0,1}e{2}(\xe9|(?:\1))?|(?:a{0,1}:{0,2}[\u00e0-\u00ff])? ){0,2}a/m,
    JSON.parse(
      '["\'\\t717", "\'717", "\'a717", ":kee7kK", "kee7kK", "kkee7kK", "kkk-eq7kK", "kkkeq7kK", "kkkseq7kK", "kkz-k", "kkz7k", "kkzk"]',
    ),
  ],
  [/(?!sb*?)(?:\/??-{0,2}|[0-9][Kk]+)?z?/, JSON.parse('["", "--", "--b", "--z", "-KKz", "1KKz", "KKz", "z"]')],
  [
    /1+?e[a-z]+1{0,1}'(?:e{1,3}-??|z?)?|q[Kk]{1,3}[0-9]?\b(b)??/i,
    JSON.parse(
      '["111ekbe1\'E", "111ekbe1E", "111ekbe1zE", "111es", "111es\'", "111esz", "11Eqkz\'", "11qkz\'", "11zqkz\'", "Q-7B", "Q7B", "QK7B"]',
    ),
  ],
  [
    /(?: *(1{0,2}|[a-z0-9-]+?kq)|[zq](?:e{1,3}1{0,2}|z{0,2})?b??|.?\/?){1,3}q#:{1,3}(?:#{3}){1,3}:[Kk]{3}7|[\u00e0-\u00ff]??(?:(?:\1){0,1}\bs{0,2}){3}k{1,3}\u00e9?.[0-9]?:|e:(?= {1,3}=)qe??/g,
    JSON.parse(
      '["::q", ":q", "e:q", "e:qa", "e:qe", "sska:", "sskxa:", "ssk\\u00e9a:", "\\u00fcaskkkq7:", "\\u00fcskkkq7:", "\\u00fcsskkkq7:"]',
    ),
  ],
  [
    /b+é[^' >]z(\s?){2}(?=[\u00e0-\u00ff]{2})'{1,3}|[a-z].q\/{3}q{3}(?:q):\/*?\/\d/i,
    JSON.parse(
      '["Bb\\u00e9-\'\'", "Bb\\u00e9--\'\'", "Bb\\u00e9-z\'\'", "Bb\\u00e9:Z\\t\'", "Bb\\u00e9:Z\'", "Bb\\u00e9:Z7\'", "aq///QqQQ://1", "aqQ///QqQQ://1", "aqz///QqQQ://1", "bBaZ\\t\'\'", "bBbaZ\\t\'\'", "bB\\u00e9aZ\\t\'\'"]',
    ),
  ],
  [
    /a+?éq-{2}[^=]b*?|\/(7{0,1}){1,3}K\/{0,2}q{2}(a?\/? )1(z?  ?)/m,
    JSON.parse(
      '["/7Kqqa/ 1z ", "/Kqqa/ 1z ", "/bKqqa/ 1z ", "aa\\u00e9q- b", "aa\\u00e9q-- b", "aa\\u00e9q-- bb", "aa\\u00e9q-- xb", "aa\\u00e9qx- b", "a\\u00e9--:", "a\\u00e9q--:", "a\\u00e9z--:"]',
    ),
  ],
  [
    /(?:'{0,2}.{3}7{3}|(?:a?kk)?)?'(?:([ab]\s+?|K?){0,1}7*|K.?)?(s{1,3}(?!k{2})|[Kk]??b{1,3}\d{0,2}|z{1,3}){0,2}qK{1,3}7{2}[^' >]{1,3}/,
    JSON.parse(
      '["\'\': -777\'ssq77b7", "\'\': -777\'ssqK77b7", "\'\': -777\'ssqa77b7", "\'77zzqK777", "\'7zzqK777", "\'x7zzqK777", ":::777\'zz-KK77:a7", ":::777\'zzKK77:a7", ":::777\'zzqKK77:a7", "kk\'b1ssqKK77=", "kk\'bb1ssqKK77=", "kk\'xb1ssqKK77="]',
    ),
  ],
  [/#'(s{2}(?:\1)?){0,1}/, JSON.parse('["#", "#\'", "#\'ss", "#:ss", "#a", "#ss", "\'", "\'ss", "7\'ss", "x\'"]')],
  [
    /[ab]\b:\b=#s?|=(?:#+)\b1 {1,3}|\/{0,1}\b \S{3}ksK/u,
    JSON.parse('["#1  ", ":=#s", "=#1  ", "a#1  ", "a:=#s", "b:#", "b:=#", "b:x#", "x#1  ", "x:=#s"]'),
  ],
  [
    /k:==?=q{3}/g,
    JSON.parse('["k:=:=qqq", "k:===qq", "k:===qq-", "k:===qqq", "k:==qqq", "k:=qqq", "k:x=qqq", "k==qqq"]'),
  ],
  [/=b\d/, JSON.parse('["7b1", ":b1", "=7", "=a7", "=b1", "=b7", "b1", "xb1"]')],
  [
    /[^' >]sK\S{1,3}/u,
    JSON.parse('["-s::", "-sK7", "-sK7:", "-sK::", "-sa::", ":K-", ":sK-", ":xK-", "asK:7", "asK:7:", "asK:7a"]'),
  ],
  [
    /-q ([ab]\Sk*|[\u00e0-\u00ff](?:[Kk]'1*?)?(?:(?:\1){0,2}\d-|a?-{0,2}))((K??e{2})){1,3}|[0-9]{2}(?:[a-z]=|\/{1,3} {1,3}=?){2}s7{0,2}#{0,2}K=?[a-z0-9-]{1,3}$/gu,
    JSON.parse(
      '["-q \\u00fc1-eee", "-q \\u00fc1-eeee", "-q \\u00fc1-ezee", "11// =/  s77K1a", "11// =/ s77K1a", "11// =/a s77K1a", "71//   / =s7##Ka", "71///   / =s7##Ka", "71a=q=s#K:a1", "71a=q=s#K=a1", "71a=q=s#Ka1", "71x//   / =s7##Ka"]',
    ),
  ],
  [
    /([a-z]?|k{2}(?:(?:\1))|'?)?K{3}\/q7z[\u00e0-\u00ff]+(1{0,1}\/?(?:\2){0,2}|(?:\/|e?)?[\u00e0-\u00ff]+1|\u00e9)/i,
    JSON.parse(
      '["KkkKk/Q7z\\u00e9\\u00fc\\u00e91", "KkkKk/Q7z\\u00e9\\u00fc\\u00e971", "KkkKk/Q7z\\u00e9\\u00fc\\u00e9\\u00fc1", "kkk/7Z\\u00fc\\u00e9\\u00fc1", "kkk/Q7Z\\u00fc\\u00e9\\u00fc1", "kkk/Q7z\\u00fc\\u00e9\\u00e9\\u00fc7\\u00fc1", "kkk/Q7z\\u00fc\\u00e9\\u00e9\\u00fc\\u00fc1", "kkk/Q7z\\u00fc\\u00e9\\u00e9\\u00fc\\u00fc\\u00fc1", "kkk/q7Z\\u00fc7\\u00e9", "kkk/q7Z\\u00fc\\u00e9", "kkk/q7Z\\u00fc\\u00fc\\u00e9", "kkk/x7Z\\u00fc\\u00e9\\u00fc1"]',
    ),
  ],
  [
    /1{0,2}\/7[^=]*?|b\bs7{0,1}/i,
    JSON.parse('["/7", "/7:", "/7: ", "/7:b", "/7b", "B7", "BS7", "Bb7", "bs", "bs7", "bsz"]'),
  ],
  [
    /[\u00e0-\u00ff]+(a??k{0,1}|é*)?e7b(\b|K{3}=??a?)?\xe9e{1,3}/,
    JSON.parse(
      '["z\\u00e9e7b\\u00e9e", "\\u00e9ake7:\\u00e9e", "\\u00e9ake7b\\u00e9e", "\\u00e9ake7\\u00e9e", "\\u00e9e7b\\u00e9e", "\\u00e9\\u00fcbe7bKKK=a\\u00e9e", "\\u00e9\\u00fce7bKKK=a\\u00e9e", "\\u00e9\\u00fc\\u00fce7bKKK=a\\u00e9e", "\\u00fce7b\\u00e9ee", "\\u00fce7b\\u00e9eee", "\\u00fce7b\\u00e9eex", "\\u00fc\\u00e9e7b\\u00e9e"]',
    ),
  ],
  [
    /\xe9?kz*[Kk]z7(?:e+?[a-z]{1,3}1)./g,
    JSON.parse(
      '["bkzKz7ees1q", "kzKz7ee7q17", "kzKz7eekq17", "kzKz7eeq17", "kzKz7ees1q", "\\u00e9kk7eesz17", "\\u00e9kkz7eesz17", "\\u00e9kzKz7ees1q", "\\u00e9kzzkz7eb1", "\\u00e9kzzkz7eb1:", "\\u00e9kzzkz7eb1x"]',
    ),
  ],
  [
    /(?![a-z0-9-](?:kz*?)?)[0-9]+?é?.?/g,
    JSON.parse(
      '["1", "11q", "11\\u00e9", "17", "1bq", "1q", "1x", "1\\u00e9", "771", "771:", "771\\u00e9", "b1\\u00e9"]',
    ),
  ],
  [
    /b(?![Kk])#s{0,2}'\s{0,2}|a[^' >]ak*?[Kk]{3}7??é#{3}$/i,
    JSON.parse(
      '["B#sS\'\\t", "BasS\'\\t", "BsS\'\\t", "abakkKkKK\\u00e9##", "abakkKkKK\\u00e9###", "abakkKkKK\\u00e9a##", "b#\'\\t", "b#\'\\t\\t", "b#\'z\\t", "b#S\'", "b7S\'", "bS\'"]',
    ),
  ],
  [
    /Kk-{2}|[^=]*?K{2}b[zq]{0,1}K\b'*?(?:e{1,3}-?[a-z0-9-]?|z?){0,2}/,
    JSON.parse('["K--", "K---", "KKbqK\'e1", "KKbqK\'eb1", "KKbqK\'ee1", "Ka--", "Kk-", "Kk--"]'),
  ],
  [
    /(1{1,3}.?(?:(?:\1)?e+ )|7{2}(?<!e')K{0,1})qK\/*a-{1,3}a?1{3}/,
    JSON.parse(
      '["111ee qKa-a11", "111ee qKa-a11-", "111ee qKa-a111", "77:K//a-a111", "77K//a-a111", "77qK//a-a111", "77qK/a--11", "77qK/a--111", "77qK/a--11x", "77qKa-a111", "77qa-a111", "77qza-a111"]',
    ),
  ],
  [
    /#e1?.{3}'+?/im,
    JSON.parse(
      "[\"#E1 x'''\", \"#E1 xa'''\", \"#E1 xq'''\", \"#e-qq'''\", \"#e1:b''\", \"#e1:b7''\", \"#e1:bb''\", \"#eb7 ''\", \"#eb7 '''\", \"#eb7 '7'\", \"#eqq'''\", \"#eqqq'''\"]",
    ),
  ],
  [
    /[^a-z]+.?=\/{0,1}7{0,2}a{2} (e{0,2}[^a-z]+?|\w{2}(-#{0,1}(?:\1){0,1})?(1{3}.[^=]{2}))/g,
    JSON.parse(
      '["77=/7a ee:KK", "77=/7a- ee:KK", "77=/7aa ee:KK", "7=aa ee:-K", "7aa ee:-K", "7xaa ee:-K", "::=/77aa 77111q b", "::=/7aa 77111q b", "K7=7aa _Z-111b b", "K7K=7aa _Z-111b b", "K7z=7aa _Z-111b b"]',
    ),
  ],
  [
    /7é(q{1,3}|-?(1(?:\2)?)|[0-9]{3}\b(?:'*?|(?:\1){1,3})?){2}#*?é([a-z]?|(?:'{0,2}[0-9]\S{0,1}|(?:\3)|-?a?):{2}){0,1}s{1,3}k{0,2}/,
    JSON.parse(
      '["7\\u00e9-1111-1-1##bskk", "7\\u00e9-1111-1-1##skk", "7\\u00e9-1111-1-1##\\u00e9skk", "7\\u00e9711q###\\u00e9s", "7\\u00e9711qa###\\u00e9s", "7\\u00e9711qq###\\u00e9s", "7\\u00e9717q###\\u00e9askk", "7\\u00e9717qq###\\u00e9askk", "7\\u00e9717xq###\\u00e9askk", "7\\u00e9771q\\u00e97s", "7\\u00e9771q\\u00e9s", "7\\u00e9771q\\u00e9ss"]',
    ),
  ],
  [
    /K??K??eés'.{3}/i,
    JSON.parse(
      '["KE\\u00c9S\'--b", "KE\\u00c9S\'x ", "KE\\u00c9S\'x b", "KE\\u00c9S\'x x", "Kz\\u00c9S\'--b", "K\\u00c9S\'--b", "kE\\u00c9S\'b q", "ka\\u00e9S\'x: ", "ke\\u00e9S\'x: ", "kz\\u00c9S\'b q", "k\\u00c9S\'b q", "k\\u00e9S\'x: "]',
    ),
  ],
  [/':K?[^' >]?$/m, JSON.parse('["\':", "\':K", "\':a", "\'K", "7:a", ":", ":a", "x:", "z:"]')],
  [
    /((?:a+?1-|(?:\1)(?:\1)?|#+? k{1,3})??\xe9)K((=??|[ab]{2}(?:\1)??)?|e{3}={3})[Kk]?/i,
    JSON.parse(
      '["## kkK\\u00e9Ke7E===K", "## kkK\\u00e9KeE===K", "## kkK\\u00e9KeEE===K", "## kkkKaaK", "## kkkxKaaK", "## kkk\\u00c9KaaK", "\\u00c97eEe===", "\\u00c9eEe===", "\\u00c9keEe===", "\\u00e9K", "\\u00e9K-", "\\u00e9Kk"]',
    ),
  ],
  [
    /bk{0,1}[ab]{0,1}7[^=]?|.{1,3} .k(?:((?:\1){3}|\S){2}K){0,2}(b+(K)??=)7?/i,
    JSON.parse(
      '["7:a xKBk=", "7:abxKBk=", "7:axKBk=", ":b :kKbb=", ":b:kKbb=", ":bz:kKbb=", "b", "b7", "b:", "q aK7:KbbBK", "q aK7:KbbBK7", "q aK7:KbbBK="]',
    ),
  ],
  [
    /b+?[\u00e0-\u00ff]??\u00e9=([Kk]{2}K*?(?:(?:\1)={0,2}(?:\1)|7?é{1,3}1)??|\/'{1,3}\/{0,2})/i,
    JSON.parse(
      '["Bbb\\u00e9\\u00e9=kKkkk", "Bbb\\u00e9\\u00e9=kkkk", "Bbb\\u00e9\\u00e9=kzkkk", "bBb\\u00e9=/\'\'/", "bBb\\u00e9=/\'\'//", "bBb\\u00e9=/\'\'x/", "bB\\u00c9=kKkk7\\u00c91", "bB\\u00c9=kKkkK\\u00c91", "bB\\u00c9=kKkk\\u00c91", "b\\u00e9\\u00c9:kk=", "b\\u00e9\\u00c9=kk=", "b\\u00e9\\u00c9kk="]',
    ),
  ],
  [
    /(?:\w|q*((?:\1)?)|1{3}q+?){0,2}[a-z0-9-]{1,3}\xe9.{0,2}se{0,2}s:{1,3}[0-9]??(e[Kk]{1,3}a|\S)/,
    JSON.parse(
      '["7-\\u00e9ses:eKa", "71\\u00e9ses:eKa", "7\\u00e9ses:eKa", "qq111qq1z1\\u00e9:ses::eKa", "qq117qq1z1\\u00e9:ses::eKa", "qq11qq1z1\\u00e9:ses::eKa", "qqZ1-7ss:1eKkKa", "qqZ1-z7ss:1eKkKa", "qqZ1-\\u00e97ss:1eKkKa", "qz7\\u00e9 ses:::1", "qz7\\u00e9 ses:::1a", "qz7\\u00e9 ses:::1z"]',
    ),
  ],
  [
    /((?:(?:\1)|\d(?:\1)(?:\1)|(?:\1){1,3}[ab]+?){2}\w?(q{0,2}|[^=]{0,2}))??(q{1,3}(?<! +z)=?|[zq]{1,3}#{3})eq\s?(?:\u00e9?){1,3}[Kk]|'??e? =(?=[Kk]{1,3}b{1,3})[^=]??\d{1,3}$/,
    JSON.parse(
      '["7abZzzz###eq\\t\\u00e9\\u00e9", "7abZzzz###eq\\t\\u00e9\\u00e9-", "7abZzzz###eq\\t\\u00e9\\u00e9K", "bbbZqqqqeK", "bbbZqqqqeaK", "bbbZqqqqeqK", "bqqxzq###eq\\t\\u00e9\\u00e9k", "bqqzq###eq\\t\\u00e9\\u00e9k", "bqqzzq###eq\\t\\u00e9\\u00e9k", "qqeq\\t\\u00e9k", "qqqeq\\t\\u00e9k", "qqxeq\\t\\u00e9k"]',
    ),
  ],
  [
    /1?kK7*'?a[0-9]?[0-9]??/u,
    JSON.parse('["1kK7a", "1kK7a-", "1kK7a7", "k\'a", "k7a", "k:\'a", "k:7a", "kK\'a", "kK77a", "kK7a", "kKz7a"]'),
  ],
  [
    /bz\/(?<![^' >]*?[^=]{0,2})|1#.*?b?\w/y,
    JSON.parse('["#ba", "1#-qb", "1#-qb7", "1#-qba", "1#ba", ":z/", "bz", "bz/", "bz7", "x#ba", "z/"]'),
  ],
  [/s'{0,2}/u, JSON.parse('["", "7", "s", "s\'", "s\'\'", "s\':", "s7", "sz"]')],
  [
    /-{1,3}aK'?1{0,1}[\u00e0-\u00ff]{2}/g,
    JSON.parse(
      '["---a1\\u00e9\\u00e9", "---a:1\\u00e9\\u00e9", "---aK1\\u00e9\\u00e9", "--aK\'1\\u00e9\\u00fc", "-aK\'1\\u00e9\\u00fc", "-aK\'\\u00fc", "-aK\'\\u00fc:", "-aK\'\\u00fc\\u00fc", "-aK\\u00fc\\u00fc", "aK\\u00fc\\u00fc", "baK\\u00fc\\u00fc", "z-aK\'1\\u00e9\\u00fc"]',
    ),
  ],
  [
    /(?:ks?\d*|[^=]*\b){1,3}(e){0,2}=?[^' >]{2}(a[^' >]{1,3})?s?#/,
    JSON.parse(
      '[" -11eb:#", " -k11eb:#", " -z11eb:#", "7 ee=7=aa:s#", "7 ee===aa:s#", "7 ee==aa:s#", "abb=s", "abb=s#", "abb=sx", "k :e=7=a7s#", "k:e=7=a7s#", "kz:e=7=a7s#"]',
    ),
  ],
  [
    /(?:[Kk]\b)a*?\/e##:(?:#{1,3}[Kk]{3}={0,2}){0,1}/g,
    JSON.parse(
      '["K/##:###kkK==", "K/:##:###kkK==", "K/e##:###kkK==", "Ka/e##:###kKK", "Ka7e##:###kKK", "Kaaa/e##:##kk-=", "Kaaa/e##:##kk=", "Kaaa/e##:##kkk=", "Kae##:###kKK", "kaaa/e##:###-kk==", "kaaa/e##:###kk==", "kaaa/e##:###kkk=="]',
    ),
  ],
  [
    /:[zq]+\/{0,1}7\b={0,2}/iu,
    JSON.parse(
      '["-qz7", ":qz7", ":qzz", ":qzz7", ":qzzz", ":zq/7==", ":zq7==", ":zq:7==", ":zz/7==", ":zzb/7==", ":zzq/7==", "qz7"]',
    ),
  ],
  [
    /k\S+?.{0,1}#k{0,1}\u00e9?\b|(([^a-z]{0,1}7{2}|(?:\2))\/??={1,3}|:*?'?)ee'?/gmu,
    JSON.parse(
      '[":a#\\u00e9", "a#\\u00e9", "e\'", "ee\'", "k:q#", "ka#\\u00e9", "kaaq#", "kaq#", "kaxq#", "kq#", "kzq#", "ze\'"]',
    ),
  ],
  [
    /K?#:\/??((.*?|(?:\1){0,2}).*?(e(?:\1)?? |1|e{0,2}#{0,2}(?:\2))|(?:K1(?:\1)?)?(?:(?:\2)??1s?|(?:\3)q?-|z)|\w?(?:k|(?:\1)\xe9{0,1}|[\u00e0-\u00ff])?){0,2}.{0,1}K(?:z{2}q?|(a?-{3}K{0,2}))?={2}[a-z]/i,
    JSON.parse(
      '["#:/e#aKZ==e", "#:/e#aKZZ==e", "#:/e#aKZz==e", "#:k1ZqK---kk==b", "#:k1ZqK---kk=b", "#:k1ZqK---kk=bb", "K#:k1-Zk1--Ka---==b", "K#:k1-Zk1-Ka---==b", "K#:k1-Zk1-\\u00c9Ka---==b", "k#/k==a", "k#7/k==a", "k#:/k==a"]',
    ),
  ],
  [
    /'{1,3}: \/{0,1}\S{0,2}sb*?.7|zb+ e{0,2}|k\w{0,2}b?a{2}K[^a-z]{2}/i,
    JSON.parse(
      '["AaK-7", "KAK77", "KAaK-7", "KAaK77", "KAzK77", "KZaAK7", "KZaAK7-", "KZaAK77", "aAaK-7", "zB", "zB ", "zBb"]',
    ),
  ],
  [
    /[a-z0-9-]{0,2}k*=?|##1-.?/,
    JSON.parse('["##- ", "##1-", "##1- ", "##7- ", "#1-", "1:kk", "1kk", "1kkk", "7#1-", "k=", "kb=", "kk="]'),
  ],
  [
    /a?=K *?/gm,
    JSON.parse('["=   ", "=K", "=K ", "=K   ", "=Ka", "=a   ", "a=K", "a=K ", "a=K  ", "a=K   ", "a=K  7", "a=Ka"]'),
  ],
  [
    /b(7|:{0,1}\/)??K=={2}:/s,
    JSON.parse('["77K===:", "7K===:", "b7K===", "b7K===:", "b7K===x", "bK==7:", "bK==:", "bK===:", "bKz==:"]'),
  ],
  [
    /aak{2}q{3}e\Sq{1,3}(?:a*?(?:\w{1,3}\xe9{3}|\Sa{0,1})?|[^a-z]{0,2}(?:'{0,2}k-+?|s{1,3})?|[\u00e0-\u00ff](?<!={0,2}))|#'{0,2}aK{1,3}(?:7[0-9]?|(?:#.{0,2}| ??)?\S|=?)-'1$/,
    JSON.parse(
      '["#\'aKK-\'", "#\'aKK-\'1", "#\'aKK-\'a", "#a-\'1", "#a:K:-\'1", "#aK-\'1", "#aK:-\'1", "#aKK:-\'1", "#ab-\'1", "aakkqqe:qqq\\u00fc", "aakkqqqe:qqq\\u00fc", "aakkxqqe:qqq\\u00fc"]',
    ),
  ],
  [
    /[^=]?:[\u00e0-\u00ff](z#?):é??|(7{3}[\u00e0-\u00ff]+? +?|b{0,1}(?<=[ab]{1,3})) {3}.[ab]{0,2}\b/gu,
    JSON.parse(
      '["777\\u00fc\\u00e9    qa", "77b\\u00fc\\u00e9    qa", "77\\u00fc\\u00e9    qa", ":\\u00e9#:", ":\\u00e9x#:", ":\\u00e9z#:", ":\\u00fcz", ":\\u00fcz#:", ":\\u00fcz:", ":\\u00fcza:", ":\\u00fczx"]',
    ),
  ],
  [
    /s*?\b:{1,3}a{0,2}|z:b{2}|a.{1,3}#a(?:q{1,3}[^=]{1,3}){0,2}\b.{3}/im,
    JSON.parse(
      '["-S:", "Aq#-Qqqb-:Qqbb 7x", "Aq#AQqqb-:Qqbb 7x", "Aq#Qqqb-:Qqbb 7x", "S:", "ab:#Aa-x", "ab:7#Aa-x", "ab:b#Aa-x", "sS:", "z:b", "z:b7", "z:bb"]',
    ),
  ],
  [
    /-+7k={0,2}q[0-9]/g,
    JSON.parse(
      '["--7k-7", "--7k7", "--7kq7", "--kq7", "--xkq7", "-7k=q1", "-7kq1", "-7q1", "-7zq1", "77k=q1", "7k=q1"]',
    ),
  ],
  [
    /'\u017f\u2502*\u2502{0,1}b{0,1}:\/{3} {0,2}b?/,
    JSON.parse(
      '["\'\\u017f://", "\'\\u017f:///", "\'\\u017f://z", "\'\\u017fb:///  b", "\'\\u017fb:/// -b", "\'\\u017fb:/// b", "\'\\u017f\\u2502\\u2502:// b", "\'\\u017f\\u2502\\u2502://- b", "\'\\u017f\\u2502\\u2502:///", "\'\\u017f\\u2502\\u2502:/// ", "\'\\u017f\\u2502\\u2502:/// b", "\'\\u017f\\u2502\\u2502:///-"]',
    ),
  ],
  [
    /'#((-{1,3}e*:{0,2})|(?:7*(?:\1).{1,3}))?|((?<=\s{1,3}[a-z0-9-])|\b.[\u00e0-\u00ff])??e1{0,1}[^a-z]?(={3}\/?|z|[^=](?:\S?)\w{0,2})1\/é/g,
    JSON.parse(
      '["#", "\'#", "-1z1/\\u00e9", "1z1/\\u00e9", "e-a1/\\u00e9", "e-ba1/\\u00e9", "e1-z1/", "e1-z1/b", "e1-z1/\\u00e9", "e1z1/\\u00e9", "z#"]',
    ),
  ],
  [
    /(?<!(?:\s[0-9]?\w|z.*?)z+)(?<!b(?:a[a-z0-9-]\b|[0-9]{0,2}q?|\b\b))e#[ab]k(?:(?:b|.??e{0,2}-?)(?:\b|\bk)|[0-9]{0,2}){0,1}|bs??k#7??|K(:[Kk]{1,3}(?:[a-z]1?q??|7|1{0,2}:){2})[zq]?q-[a-z]?e/sy,
    JSON.parse(
      '["K:KK11:7q-e", "K:KKK7q1zq-qe", "K:KKKq1zq-qe", "K:KKKxq1zq-qe", "K:KbK11:7q-e", "K:KkK11:7q-e", "K:kkk1:7zq-ze", "K:kkk:7zq-ze", "K:kkkb:7zq-ze", "bk#", "bsk#", "bzk#"]',
    ),
  ],
  [/qKk??/g, JSON.parse('["7K", "K", "bK", "qK", "qKk", "qKx", "zK"]')],
  [
    /zb{2}(\w{1,3}|(?:é*?|z{1,3}e?(?:\1){0,2}|[^' >])z|s{3})k-*\S/gims,
    JSON.parse(
      '["ZBbaaK--7", "ZBbaaK-7", "ZbB\\u00c9K---", "ZbB\\u00c9ZK---", "ZbB\\u00c9zK---", "z-baak-7", "zBb7-", "zBb7K-", "zBb7a-", "zbaak-7", "zbbaak-7"]',
    ),
  ],
  [
    /-{0,1} -=1{0,2}:/,
    JSON.parse('[" -1:", " -71:", " -=1:", " =1:", " b=1:", "- -1:", "- -=11:", "- -=1:", "- -=1a:", "- -a1:"]'),
  ],
  [
    /=z+ ?b+?sk|kée1(\xe9{0,1}(?=b)\/{1,3})?|[Kk]{0,2}k.(?:\1){1,3}\u00e9\w?s(?:[ab][a-z0-9-][a-z]{0,2}|(?:={1,3}\d{3}\d{0,2}|(?:\1)[^a-z]{0,1}|z)){0,1}/gm,
    JSON.parse(
      '[" \\u00e9as", "Kkk-\\u00e9_sa1e", "k \\u00e9as", "kae1", "ke1", "kk-\\u00e9_sa1e", "kx\\u00e9s==17", "kx\\u00e9s==717", "kx\\u00e9s==x17", "k\\u00e9e1", "xkk-\\u00e9_sa1e", "z \\u00e9as"]',
    ),
  ],
  [
    /[^a-z]{0,2}7{0,1}za ?':|ke:=?[^' >]*|e\S1\b:'?-#{0,1}/,
    JSON.parse(
      '["7-7za \'", "7-7za \':", "e-1-#", "e-1:\'#", "e-1:\'-#", "e-1:-#", "e-1b-#", "e:=:-a", "ke:=:-a", "xe:=:-a"]',
    ),
  ],
  [
    /za(e{0,2}#*s{2}|([^' >]{3}\u00e9*|(?:\2)?b(?:\2))?:?e{0,2})??z\S?|[ab]??q?z(?::{2}b.|(?:-?b?[0-9]?)|'\d{0,2})k#|éz{2}7(?:(?::?)){0,2}={2}/gm,
    JSON.parse(
      '[":ae##ssz7", "aazb7k#", "ae##ssz7", "aqzb7k#", "azb7k#", "bqz-b7#", "bqz-b77#", "bqz-b7k#", "za7a-\\u00e9-:eez", "za7a-\\u00e9:eez", "za7a-\\u00e9\\u00e9:eez", "zae##ssz7"]',
    ),
  ],
  [
    /e*é[Kk]{2}k[^a-z]{3}(b*([a-z0-9-]??[^=]){2}|s{0,2}\/){1,3}(?:s|s|(?:\1){0,2}:?){3}/,
    JSON.parse(
      '["ea\\u00e9KKk :-bza-ss", "ee:KKkK- s/ss/s", "eeKKkK- s/ss/s", "eee\\u00e9KKk :Kbbba:7bbbb-/:ss", "eee\\u00e9KKk :Kbbba:bbbb-/:ss", "eee\\u00e9KKk :Kbbba:bbbbb-/:ss", "ee\\u00e9KKk :-bza-ss", "ee\\u00e9KKkK- s/ss/s", "ee\\u00e9kKk: K/bbb 7sss", "ee\\u00e9kKk: Kabbb 7sss", "ee\\u00e9kKk: Kbbb 7sss", "e\\u00e9KKk :-bza-ss"]',
    ),
  ],
  [
    /se{1,3}\xe9=/i,
    JSON.parse(
      '["S7e\\u00c9=", "SEe\\u00c9=", "SeEE=", "SeEEa=", "SeEE\\u00c9=", "Se\\u00c9=", "sE-=", "sE=", "sE\\u00c9=", "se\\u00c9", "se\\u00c9=", "se\\u00c9a"]',
    ),
  ],
  [
    /z\b:b+qz*?ee/m,
    JSON.parse(
      '[":bqee", "z:b-qee", "z:bbbq7zee", "z:bbbqzae", "z:bbbqze", "z:bbbqzee", "z:bbbqzzee", "z:bbqee", "z:bqee"]',
    ),
  ],
  [/#*K{0,1}|1{0,2}1/g, JSON.parse('["", "###K", "##K", "##zK", "11", "111", ":", "K", "a11"]')],
  [
    /^zaz*?((\d{0,1}.)?|\u00e9=)1?/,
    JSON.parse(
      '["aazz\\u00e9=1", "azz\\u00e9=1", "za", "za1", "za:", "zabz", "zaz", "zazz", "zazz\\u00e9=1", "zxzz", "zzz"]',
    ),
  ],
  [
    /[a-z0-9-]{1,3}z{2}-ée{0,1}e?/s,
    JSON.parse(
      '["-zz-\\u00e9e", "-zzb\\u00e9e", "-zz\\u00e9e", "azz-\\u00e9e", "azz7\\u00e9e", "azz\\u00e9e", "z-z-\\u00e9ee", "z7z:z-\\u00e9", "z7zz-\\u00e9", "z7zzz-\\u00e9", "zz-\\u00e9ee", "zzz-\\u00e9ee"]',
    ),
  ],
  [
    /[^' >]{0,2}s+K\b'.{1,3}1??|\xe9:{0,2}([ab]?7{0,2}\/|b-z??|(?:\1){0,2}'z{1,3})(?:=?=? ?|:?(?:.-?))?-{0,2}/,
    JSON.parse(
      '["-sK\' 1", "-sssK\'-:q", "7:ss7K\'a", "7:ssK\'a", "7:sssK\'a", "=sssK\'-:q", "sK\' 1", "ssK\' 1", "sssK\'-:q", "\\u00e9a77-", "\\u00e9a77/-", "\\u00e9a77a-"]',
    ),
  ],
  [
    /#\u212a[^a-z](?:#??(\b)?(?:7??|\u017f*?))??K(?=\d)\u00e9{0,1}:{0,1}|'z?z\S{0,2}| {0,2}q?(?<=(#\u212a*?)7?)(?:(?:\1){3}(\xe9(?:\1)|(?:\2){1,3}\w??)?b{1,3}|(\u017f[0-9]{0,1}:|\S)?(?:.|1{1,3}#)|s??[^' >]?){0,1}: {0,2}\u00e9/,
    JSON.parse(
      '["#\\u212a:", "#\\u212a:K", "#\\u212a:a", "\'z", "\'z-a", "\'zz", "\'zz-a", "\'zz7", "\'zza", "-z", "z"]',
    ),
  ],
  [
    /kK+(?:(?:\S{3}|\b[a-z0-9-]*?|[a-z0-9-]{3})??[Kk][a-z0-9-]|-?|[a-z0-9-]='{0,2}){1,3}é#{2}/,
    JSON.parse(
      '["kK1=\'\\u00e9##", "kK1zk7\\u00e9#", "kK1zk7\\u00e9##", "kK1zk7\\u00e9#x", "kKK-a=\'-7=\'\'\\u00e9##", "kKK1=\'\\u00e9##", "kKKK-=-\\u00e9##", "kKKK=-\\u00e9##", "kKKKa=\'-7=\'\'\\u00e9##", "kKKKa=-\\u00e9##", "kKKa=\'-7=\'\'\\u00e9##", "kbK1=\'\\u00e9##"]',
    ),
  ],
  [
    /q*?.-(?:\w#?(7?1{1,3})?){3}7k(1*?[0-9]{0,2}|1?(sK?[zq])?){0,1}(?:=?)| ?7{1,3}7/s,
    JSON.parse(
      '[" 77", " 777", " 7a7", "7", "77", "7:", "q:-_#_#111Z7k=", "q:-_#_#11Z7k=", "q:-_#_#1a1Z7k=", "x-Z77177k", "x-Z7717k", "x-Z7717xk"]',
    ),
  ],
  [
    /e{0,2}#z=K*/gi,
    JSON.parse(
      '["#Z=", "#Z=-Kk", "#Z=Kk", "#Z=kKk", "Ee#z=k", "Ee#zk", "Ee#zzk", "e#Z=", "e#z=", "ebz=", "ez=", "x#Z="]',
    ),
  ],
  [/\b#e??/, JSON.parse('["", "#", "#:", "#e", "a", "ae", "e", "x"]')],
  [
    /.[\u00e0-\u00ff]{0,1}#+?[Kk]/i,
    JSON.parse(
      '["7###", "7###K", "7###z", "a\\u00fc##K", "a\\u00fc#K", "a\\u00fcx#K", "b###k", "b##k", "b#x#k", "q\\u00fc##", "q\\u00fc##k", "q\\u00fc##z"]',
    ),
  ],
  [
    /[^a-z][ab]+#(?:[0-9]{0,1}\b|s??[^a-z]{0,1}K)a-(e|1{2}#{3})\/s??/y,
    JSON.parse(
      '[" a#1a-e", " a#1a-e/", " a#1a-e:", " b#:K-11###/", " b#:Ka-11###/", " b#:Kz-11###/", " ba#1a-11###/s", " ba#7a-11###/s", " ba#a-11###/s", "Ka#a-11###/", "Ka#a-11##/", "Ka#a-11##x/"]',
    ),
  ],
  [
    /(\d+K)(?:[0-9](?:(?:\1){1,3}(?:\1)?(?:\1))(?:q+?'{1,3}(?:\1)))?[zq]??q{0,1}z/,
    JSON.parse(
      '["1Kqz", "71K-71K71K71K71Kqq\'\'\'71Kz", "71K171K71K71K71Kqq\'\'\'71Kz", "71K71K71K71K71Kqq\'\'\'71Kz", "77Kz", "7K17K7K7Kq\'\'7Kqz", "7K17KK7Kq\'\'7Kqz", "7Kz", "7aKz", ":Kqz", "Kqz"]',
    ),
  ],
  [
    /a[^' >]{1,3} \/[^' >]{3}/,
    JSON.parse(
      '["a-b: /=:-", "a7 /=-b", "a7/=-b", "a7:/=-b", "a= /b7", "a= /b7-", "aaa /7:", "aaa /b7:", "aaa /z7:", "ab: /=:-", "abb: /=:-"]',
    ),
  ],
  [
    /z\u212a[\u00e0-\u00ff]+?/i,
    JSON.parse(
      '["zk\\u00e9", "zk\\u00e9-\\u00e9", "zk\\u00e9\\u00e9", "zk\\u00e9\\u00fc\\u00e9", "zk\\u00fc", "zk\\u00fcx", "zk\\u00fc\\u00e9", "zz\\u00e9", "z\\u00e9", "z\\u212a-\\u00e9", "z\\u212a\\u00e9", "z\\u212a\\u00e9\\u00e9"]',
    ),
  ],
  [
    /a'{0,2}\/((?:-?e*|K+|q){2}\/{0,1}K){1,3}s/gs,
    JSON.parse(
      '["/qKKK/K-eeeKqKKKs", "a\'\'/KKKK/Ks", "a\'\'KKKK/Ks", "a\'\'bKKKK/Ks", "a\'/KK-eKKK/K", "a\'/KK-eKKK/Ks", "a\'/KK-eKKK/Kz", "a\'/KK/KqK/K", "a\'/KK/KqK/K:", "a\'/KK/KqK/Ks", "a/qKKK/K-eeeKqKKKs", "x/qKKK/K-eeeKqKKKs"]',
    ),
  ],
  [
    /1a{1,3} {2}#*é =*1/,
    JSON.parse(
      '["1aa  ###\\u00e9 =-=1", "1aa  ###\\u00e9 ==1", "1aa  ###\\u00e9 ===1", "1aa  ##\\u00e9 ==1", "1aa  #x\\u00e9 ==1", "1aa  #\\u00e9 ==1", "1aa  #\\u00e9 ==:1", "1aa  #\\u00e9 ===1", "1aa  \\u00e9 =", "1aa  \\u00e9 =-", "1aa  \\u00e9 =1"]',
    ),
  ],
  [
    /:q*?[Kk]+s7/gi,
    JSON.parse(
      '[":Kas7", ":Kks7", ":Ks7", ":QkS7", ":QqKS7", ":QqS7", ":QqaS7", ":qqQkkks", ":qqQkkks7", ":qqQkkks:", "QkS7", "zQkS7"]',
    ),
  ],
  [
    /'[Kk]??s#?z(?!=)/gm,
    JSON.parse('["\'Ks#z", "\'k#z", "\'ks#z", "\'kz#z", "\'s#z", ":s#z", "Ks#z", "s#z", "xKs#z", "xs#z"]'),
  ],
  [
    /[^=]{0,1}1?k??(?:(?:\b|a??\b\S+)?| ((?:\1){0,2}) {1,3})(?:(?:7?a[^=]{2}|={1,3}z{0,2}k{3})|.?((?:\2)s{2}:{1,3})?K?){3}K{0,2}[Kk]/y,
    JSON.parse(
      '["-ka-a a -7 bKk", "-ka-a a -7a bKk", "b1kK==zkkKk", "b1kK==zkkkKk", "b1kK==zkxkKk", "s-::KbKk", "s::KbKk", "ss::7aba:ss::ss::KKK", "ss::7abass::ss::KKK", "ss::KbKk"]',
    ),
  ],
  [
    /[^' >]{1,3}7\sze7{0,1}/g,
    JSON.parse(
      '[":7b7\\tze7", ":7b77ze7", ":7b7ze7", ":a-7\\tze7", ":a7\\tze7", ":ab7\\tze7", "a7 ze7", "ab7 ze7", "az7 ze7", "b7 ze", "b7ze", "b7zze"]',
    ),
  ],
  [
    /(?:[ab]*)7#e1[a-z]*|\d{0,1}a'{0,2}s??k.{1,3}/i,
    JSON.parse(
      '["#E1ak", "-#E1ak", "7#E1ak", "abb7#e1szk", "abb7e1szk", "abb7ze1szk", "b7#e1as", "b77#e1as", "ba7#e1as", "bb7#e1", "bb77#e1", "bbb7#e1"]',
    ),
  ],
  [
    /[a-z0-9-]k{3}e(b[a-z0-9-]{1,3}e+?|((?:\1)|\b)(?: {0,1})??|k+?){1,3}s[a-z0-9-]-[^' >]q?(\b)|.?\d?[^=] /,
    JSON.parse(
      '["-kkkek1-7q", "-kkkekb1-7q", "-kkkeks1-7q", "7 ", "77 ", "a", "a ", "a7 ", "a:", "akk:e s1-=q", "akke s1-=q", "akkke s1-=q"]',
    ),
  ],
  [/#ks\s?/, JSON.parse('["#as", "#ks", "#ks\\t", "#ksx", "#s", "-ks", "ks"]')],
  [
    /\u00e9{0,2}(7+\u00e9*?={0,2}|.{1,3})?q{1,3}'?é{1,3}\xe9??#??|  :(?!(q(?:\1){0,2}(?:\2))( ))/,
    JSON.parse(
      '["  ", "  :", "  b", " :", "bq\'\\u00e9\\u00e9", "q\'\\u00e9\\u00e9", "qq\'\\u00e9\\u00e9", "z :", "\\u00e9a qqq\\u00e9#", "\\u00e9a qqq\\u00e9x#", "\\u00e9a qqq\\u00e9\\u00e9#"]',
    ),
  ],
  [
    /7{3}'[a-z]{2}[Kk]+(?:s ?\u00e9+?)e\b(?:-{3}.)[a-z0-9-]?/giu,
    JSON.parse(
      '["77\'eqkKKS \\u00e9\\u00e9E---:", "777\'akKKS\\u00c9\\u00e9\\u00e9e---a", "777\'aqkKKS\\u00c9\\u00e9\\u00e9e---a", "777\'azkKKS\\u00c9\\u00e9\\u00e9e---a", "777\'eqkKKS \\u00e9\\u00e9E---:", "777\'zbkS \\u00c9\\u00e9e---:", "777\'zeKS\\u00c9\\u00c9\\u00c9----aa", "777\'zeKS\\u00c9\\u00c9\\u00c9---aa", "777\'zeKS\\u00c9\\u00c9\\u00c9e---aa", "7777zbkS \\u00c9\\u00e9e---:", "777zbkS \\u00c9\\u00e9e---:", ":77\'eqkKKS \\u00e9\\u00e9E---:"]',
    ),
  ],
  [
    /.1+#'\/k*|(-K|1?-{0,2}K{2}){1,3}z q{0,2}={1,3}b[0-9]?b[Kk]/s,
    JSON.parse(
      '["-K-KKz ==bbk", "-K-KKz =bbk", "-K-KKz b=bbk", "71#\'/k", "711#\'/k", "7x1#\'/k", "a11#\'/kk", "a11#\'kk", "a11#\'zkk", "q1#\'/k", "q1#/k", "q1#7/k"]',
    ),
  ],
  [
    / qa*é(?:\S{3}\w*?-??)|k{2}.q'b{1,3}/,
    JSON.parse(
      '[" aa\\u00e9:aa", " q77--", " qaa\\u00e9:aa", " qb77--", " q\\u00e977--", " xaa\\u00e9:aa", "k7aq\'b", "kaq\'b", "kkaq\'b", "kkxq\'b", "kkxqb", "kkxqzb"]',
    ),
  ],
  [
    /a*?e?.-(=[a-z]+|.?){0,2}'/,
    JSON.parse(
      '["aa7-", "aa7-\'", "aa7-z", "aa:q-7=e\'", "aae-=za\'", "aae7-=za\'", "aaeq-7=e\'", "aaeq-=za\'", "aaq-", "aaq-\'", "aaq-7=e\'", "aaq-z"]',
    ),
  ],
  [
    /.{2}e ?#??.{0,2}e*/i,
    JSON.parse(
      '["::E e", "::E ea", "::E ee", "bbexbe", "bexbe", "qae#-EE", "qae#-EEe", "qae#-EEz", "qb #::EE", "qbE #::EE", "qba #::EE", "xbexbe"]',
    ),
  ],
  [
    /e[0-9]?? ={3}a?[a-z]bq/g,
    JSON.parse(
      '["e ==-aebq", "e ===aebq", "e ==aebq", "e1 ===bb", "e1 ===bbb", "e1 ===bbq", "e7 ===abbq", "e7 ===aebq", "e7 ===bbq", "e7 ===xbbq", "e77===aebq", "e7===aebq"]',
    ),
  ],
  [
    /b1.+.?'[0-9][a-z]/gs,
    JSON.parse(
      '["1ba\'1s", "a1ba\'1s", "b1 :b\'1e", "b1 :b1e", "b1 :b71e", "b1 b\'1", "b1 b\'1z", "b1:\'1k", "b1::\'1k", "b1ba\'1s", "b1x:\'1k"]',
    ),
  ],
  [
    /b-k1{0,2}[\u00e0-\u00ff]?|b?[Kk]7[a-z0-9-]=*?aeK*?/gims,
    JSON.parse(
      '["BK7-=:Ek", "BK7-=Ek", "BK7-=aEk", "K71aeKK", "K71aeKKK", "K71aeKaK", "b-K\\u00fc", "b-x\\u00fc", "b-\\u00fc", "k777ek", "k77aek", "k77ek"]',
    ),
  ],
  [
    /={3}#b{0,2}([a-z0-9-]z?|(?:\1)k{1,3}K?){1,3}b{0,2}K={0,1}(?:(?=(?:\1)[^=]*)|K[Kk]*|(?:[^=] ):{2}z)??/gim,
    JSON.parse(
      '["==#--KKkKBk", "===#--KKkKBk", "===#7bzZBBk  ::Z", "===#:B1z1k=", "===#B1z1k=", "===#bB1z1k=", "===#bbzZBBk  ::Z", "===#bzZBBk  ::Z", "===#kbk", "===#kbk7", "===#kbk=", "=x=#--KKkKBk"]',
    ),
  ],
  [
    /(?:7{2}){1,3}[^' >]?k(?:\w{0,1}\u00e9*?|\d(?:')s??)s??/,
    JSON.parse(
      '["7777777\'ss", "777777:k", "777777a7\'ss", "777777k7\'ss", "77777:k", "7777k7\'", "777k7\'", "77k7\'", "7b7777:k", "7k7\'", "a777k7\'"]',
    ),
  ],
  [
    /^k??'[zq]*[^a-z]q?.?k{0,2}/i,
    JSON.parse(
      '["\'77kk", "\'q7", "\'q7:", "\'q7a", "\'z:7k", "\'z:k", "\'z:qk", "77kk", "K\'zz:qbK", "K\'zza:qbK", "K\'zzz:qbK", "x77kk"]',
    ),
  ],
  [
    /.z{2}' {3}(?<!(\b=|[a-z0-9-]')z?)1s[\u00e0-\u00ff]+.{0,1}/g,
    JSON.parse(
      '[" zz\'   1s\\u00fc", " zz\'   1x\\u00fc", " zz\'   1\\u00fc", "bzz\'   1s\\u00e9\\u00fc\\u00fc", "bzz\'   1s\\u00e9\\u00fc\\u00fca", "bzz\'   1s\\u00e9\\u00fc\\u00fcq", "qzz\'   1s\\u00e9-", "qzz\'   1s\\u00e9\\u00fc\\u00e9", "qzz\'  1s\\u00e9-", "qzz\'  1s\\u00e9\\u00fc\\u00e9", "qzz\' a 1s\\u00e9-", "qzz\':  1s\\u00e9\\u00fc\\u00e9"]',
    ),
  ],
  [
    /.+?(?:((?:\1){2}[zq]+|(?:\1)[ab]{1,3})|zz{2})?'-(?:a??[^' >]{0,2}'){0,1}q?|#'\w{1,3}z(.?[ab])?z?-??/gsu,
    JSON.parse(
      '[" :x\'-\'", " :x\'-:\'", " :x\'-a\'", "#\'77zz", "#\'77zz-", "#\'77zzz", "#\'Z_z", "#\'Z_z7", "#\'Z_zz", "qqz-z\'-", "qqzz\'-", "qqzzz\'-"]',
    ),
  ],
  [
    /ke??7.{1,3}k'{1,3} */,
    JSON.parse(
      '["7aak\'", "a7aak\'", "k7aak\'", "ke77-k\'\'   ", "ke77-k\'\'\'   ", "ke77-k-\'\'   ", "ke7:k\'\'\' ", "ke7ak\'\'\' ", "ke7k\'\'\' ", "ke7xk\'  ", "ke7xk\'\'  ", "ke7xk:\'  "]',
    ),
  ],
  [
    /(z{0,2}|(?<!.)[\u00e0-\u00ff]{1,3}(?<=[ab]z)){0,2}z(?:[\u00e0-\u00ff]*?[^' >]|(?:k)?(1){2}\/??)?z(?=[0-9]?)(?:[a-z]?K?){2}./gm,
    JSON.parse(
      '["zz7zeK7", "zzqK-Kq", "zzqKKq", "zzqKkKq", "zzzeK7", "zzzzeK7", "z\\u00fc\\u00fc\\u00fc=zsKK-", "z\\u00fc\\u00fc\\u00fcbzsKK-", "z\\u00fc\\u00fc\\u00fczsKK-", "\\u00e9\\u00e9\\u00fc\\u00fczzsKbKx", "\\u00e9\\u00e9\\u00fc\\u00fczzzsKbKx", "\\u00e9\\u00e9\\u00fc\\u00fc\\u00e9zzsKbKx"]',
    ),
  ],
  [
    /\bke\d+?z??(?<!a)k\/?/i,
    JSON.parse(
      '["KE11K", "KE11K/", "KE11K7", "Ke71", "Ke71K", "Ke71a", "kE111Zk", "kE11Zk", "kE7Z/", "kE7Za/", "kE7Zk/", "kEx11Zk"]',
    ),
  ],
  [
    /zkq(?:'s*){0,1}\/sq??ka/,
    JSON.parse(
      '["zk\'sss/sqka", "zkb\'sss/sqka", "zkq\':s/ska", "zkq\'s-s/ska", "zkq\'s/ska", "zkq\'ss/ska", "zkq\'sss/ska", "zkq\'sss/sqka", "zkq/sbka", "zkq/ska", "zkq/sqka"]',
    ),
  ],
  [
    /K(?:(?:k??[zq]?|\xe9*?\b)?:{2}a{0,2}|.{0,2}é+)-(?:e?|\s ??){0,1}[zq]={1,3}/g,
    JSON.parse(
      '["K:7a-q=", "K::a-q=", "K:a-q=", "Kqq\\u00e9\\u00e9\\u00e9-ez===", "K\\u00e9-q==", "K\\u00e9-q===", "K\\u00e9-qa==", "K\\u00e9\\u00e9\\u00e9-z", "K\\u00e9\\u00e9\\u00e9-z:", "K\\u00e9\\u00e9\\u00e9-z=", "bqq\\u00e9\\u00e9\\u00e9-ez===", "qq\\u00e9\\u00e9\\u00e9-ez==="]',
    ),
  ],
  [
    /(=+?z{3}|'\w|.'*)\/ab-/s,
    JSON.parse(
      '["\'a/ab", "\'a/ab-", "\'a/abz", "7\'\'/ab-", "7\'/ab-", "7\'7/ab-", "==zzz/a-", "==zzz/ab-", "==zzz/ax-", "q\'\'/a-", "q\'\'/a--", "q\'\'/ab-"]',
    ),
  ],
  [
    /.?(?=[0-9]?[^=])[a-z0-9-]?(?:q(?:k*){2}.??|(?![ab]+)(?:'?'\b|\b[a-z]{0,1}\xe9{3}).)\b/i,
    JSON.parse(
      '["\'\':", "\':", "-\'\'7", "-\':", "--\'\'7", "-b\'\'7", "7\'\'", "7\'\' ", "7\'\':", "\\u00e9\\u00e9\\u00c9", "\\u00e9\\u00e9\\u00c9-"]',
    ),
  ],
  [
    /b7{0,2}kee\b-|(?:1:){2}7*? qaz+/g,
    JSON.parse(
      '["1:1:7 :az", "1:1:7 az", "1:1:7 qaz", "1:1:7 qazzz", ":1:7 qazzz", "::1:7 qazzz", "b7kee-", "bke-", "bke7-", "bkee-", "bzkee-"]',
    ),
  ],
  [
    /={1,3}(?:z?)z{0,1}((.{1,3}a|[Kk]|q{2}.{1,3}){0,1}(?<=:{0,2})7|b'??)|s7(?:(?!.??).z{0,1}|K.{3}|(?:(?:\2)){0,1}.*?){0,1}.q7k{0,2}(?=Kz{3})/g,
    JSON.parse(
      '["s777kk", "s77:7kk", "s77q7kk", "s7:aq7kk", "s7:q7kk", "s7:xq7kk", "s7Kx-7aq7", "s7Kx7aq7", "s7Kxb7aq7", "s7a7", "s7a77", "s7aq7"]',
    ),
  ],
  [
    /a(?=z{0,1}[a-z]{0,2})=z(?:q)z\u00e9*(?:[a-z]+?e{0,1}\b)?|sb.e#??#s{1,3}/g,
    JSON.parse(
      '["-bbe#ss", "7bqe#s", "bbe#ss", "bqe#s", "sb-e##sss", "sbae##sss", "sbae#sss", "sbaeb#sss", "sbbe#ss", "sbe##sss", "sbqe#s"]',
    ),
  ],
  [
    /.q[0-9]{3}\/b#=??=*?/iu,
    JSON.parse(
      '[" Q11/b#===", " Q111/b#===", " Qz11/b#===", " q177/b#", " q177/b#=", " q177/b#x", ":Q117/#===", ":Q117/B#===", ":Q117/z#===", "bq117/b#==", "bq117ab#==", "bq117b#=="]',
    ),
  ],
  [
    /\xe9e(?!-??)z[zq]+'+?'{3}/i,
    JSON.parse(
      "[\"\\u00c9-Zz'''''\", \"\\u00c9EZz'''''\", \"\\u00c9Ezqq'''''\", \"\\u00c9Ezqq''''''\", \"\\u00c9Ezqq'7''''\", \"\\u00c9Zz'''''\", \"\\u00c9e7q''''\", \"\\u00c9eq''''\", \"\\u00c9ezq''''\", \"\\u00c9ezzz''''\", \"\\u00c9ezzz'''''\", \"\\u00c9ezzz''b''\"]",
    ),
  ],
  [
    /a[zq]{0,2}-+?e?e(?!1?.)k{3}é/im,
    JSON.parse(
      '["A--EkKK\\u00e9", "A--e-kkK\\u00c9", "A--eekkK\\u00c9", "A--ekkK\\u00c9", "A-EkKK\\u00e9", "A-bEkKK\\u00e9", "a-ekkk\\u00c9", "aekkk\\u00c9", "axekkk\\u00c9", "azz---EekKk\\u00e9", "azz---EkKk\\u00e9", "azz---EzkKk\\u00e9"]',
    ),
  ],
  [/7#k*?\/|q\/1?\d?/ms, JSON.parse('["7#", "7#/", "7#a", "7#bk/", "7#k/", "7#kk/", "7ak/", "7k/", "q", "q/", "qb"]')],
  [/Kq(?:\w{1,3}){0,2}$/, JSON.parse('["K", "K7_ZZZ7", "K_ZZZ7", "Ka", "Kq", "Kq_ZZZ7", "Kz", "q", "zq"]')],
  [
    /.:\b:{1,3}1[a-z0-9-]/,
    JSON.parse(
      '["-:::1-", "-::::1-", "7::::17", "::::17", "b::1z", "b:::1z", "bz::1z", "x:::11", "x::::11", "x::::17", "x:z::11"]',
    ),
  ],
  [
    /([^=]* +?){1,3}\/a{0,2}((?:[ab]{0,2}|\/b?)?|1?|#{0,1}s)[zq]7q{0,2}[ab]{0,2}/,
    JSON.parse(
      '["      --  /a/q7", "     --  /a/q7", "   /aasz7qbb", "   7- /a1z7", "   7- a1z7", "   7- aa1z7", "   aasz7qbb", "   xaasz7qbb", "7     --  /a/q7", "a7  /aaq7qq", "a7  /aaq7qqb", "a7  /aaq7qqx"]',
    ),
  ],
  [
    /s{0,1}e1b{3}k{0,2}/gm,
    JSON.parse('["se1bbb", "se1bbb-", "se1bbb:k", "se1bbbk", "se1bbbkk", "se1bbbkx", "se1bbkk"]'),
  ],
  [
    /(?:k{1,3}'+?\b|((?:\1){0,2}(?:\1)q){0,1}){2}:(K?-*?-|\b\xe9( ??)?){0,1}s?\/{0,1}qb{0,2} ??/,
    JSON.parse(
      '["akk\':--qb", "k\':K--sbb ", "k\':K--sqbb ", "k\':K--sxbb ", "kk\'\'\'q:K--s/qb", "kk\':--qb", "kkk\'\'\'q:K--s/qb", "kkk\'kkk\':bq", "kkk\'kkk\':q", "kkk\'kkk\':sq", "qkk\':--qb", "zkk\'\'\'q:K--s/qb"]',
    ),
  ],
  [
    /:{0,2}[Kk]{1,3}ek.{1,3}q?/s,
    JSON.parse(
      '[":KK7kq:q", ":KKekq:q", ":KKkq:q", ":Kek7", ":Kkek7", ":Kzek7", "KKke7", "KKke77", "KKkek7", "kKakax q", "kKekax q", "kKkax q"]',
    ),
  ],
  [
    /'e??(?:\béb{0,2})K-?\/{0,1}|:((?:1{1,3})|\s?? ?=?)\/*?#/g,
    JSON.parse(
      '["\'a\\u00e9bK/", "\'e\\u00e9bK/", "\'\\u00e9bK", "\'\\u00e9bK/", "\'\\u00e9bKx", ":\\t =//#", ":\\t=//#", ":\\ta=//#", ":=/", ":=/#", ":=/z"]',
    ),
  ],
  [
    /aé(?:éK??b)/g,
    JSON.parse(
      '["a:\\u00e9b", "a\\u00e9Kb", "a\\u00e9b", "a\\u00e9bKb", "a\\u00e9\\u00e9", "a\\u00e9\\u00e9K", "a\\u00e9\\u00e9Kb", "a\\u00e9\\u00e9Kx", "a\\u00e9\\u00e9b", "a\\u00e9\\u00e9z"]',
    ),
  ],
  [
    /b#{0,2}qs?z+\//,
    JSON.parse(
      '["aqszz/", "b#qszz/", "b#qz/", "b#qzz", "b#qzz/", "b#qzzz", "b:qszz/", "b:qz/", "bqszz/", "bqz/", "qszz/"]',
    ),
  ],
  [
    /ks{2}1a[^a-z].??|\xe9.+(?!b+)(#{3}e?(?:a?){2}|#{1,3}){0,1}s(s?(?:b{0,1}\S{0,2}\/{2})|\/){0,1}|#{1,3}'K(?:e){0,2}k-/is,
    JSON.parse(
      '["##\'KeK-", "##\'eK-", "##\'xeK-", "Ks1A a", "Kss1A a", "Ksx1A a", "\\u00e97a###SSb7//", "\\u00e97a###aSSb7//", "\\u00e9b###Sb-//", "\\u00e9b###Sb//", "\\u00e9b###Sba//"]',
    ),
  ],
  [
    /\s*?kz[0-9]?= {0,2}/is,
    JSON.parse(
      '["\\t\\t KZ1", "\\t\\t KZ1=", "\\t\\t KZ1x", " K77=", " K7=", " KZ7=", "Kz= ", "Kz=  ", "Kz= z", "k7=  ", "k=  ", "kz=  "]',
    ),
  ],
  [
    /[\u00e0-\u00ff]{0,1}qK{0,2}\w??\b[^=]{0,2}/ms,
    JSON.parse('["q:K", "qK", "qKK", "q_:", "q_:7", "q_:b", "qxK", "\\u00e9K", "\\u00e9qK", "\\u00e9zK"]'),
  ],
  [
    /.q??K{3}[^' >](?<=\/)k.|1ks#?(q{3}s{1,3}|[a-z0-9-]??\b(?!=*?e+?)|\u00e9)?/,
    JSON.parse('["1-s", "1k", "1kb", "1ks", "1s", "a-KKK-k:", "aKK7ka", "aKKK-k:", "aKKK7ka", "aKKz7ka", "aqKKK-k:"]'),
  ],
  [
    /1[a-z]{1,3}-z#(?:K|e{3})|7e[ab](s+?[0-9]{1,3})e(?:(s{2}(?:\1)|s*?)?(?:\2)|'{3}=)/i,
    JSON.parse(
      '["1ae-z#eEE", "1ae-z7eEE", "1ae-zeEE", "7EbSs111e7sSs111SsSs111", "7EbSs111eSsSs111SsSs111", "7EbSs111esSs111SsSs111", "7aasS171E\'\'\'=", "7asS171E\'\'\'=", "7easS171E\'\'\'=", "7ebs77E\'\'\'=", "7ebs7:E\'\'\'=", "7ebs7E\'\'\'="]',
    ),
  ],
  [
    /\u212ak?s1?| b\u00e9??(?:[\u00e0-\u00ff]\w.{3}){0,2}-e{3}(?:q*[a-z]?[zq]{0,2}|\b|[\u00e0-\u00ff]){2} +/,
    JSON.parse(
      '["7s", "s", "\\u212a", "\\u212ak", "\\u212aka", "\\u212aks", "\\u212aks1", "\\u212aks7", "\\u212as", "\\u212az"]',
    ),
  ],
  [
    / .?z[a-z0-9-]{2}1?|#'[\u00e0-\u00ff]{3}\u00e9|(?:(?<!\w.):(?:a{2})?|[0-9]\d*#{0,2}|'+){0,2}(?!\/\/{0,2})aK??b\w.{0,2}$/i,
    JSON.parse(
      '["  zz", "  zz-", " Z-a1", " Z:a1", " Za1", " aa", " xaa", " zaa", "#\'\\u00fc\\u00fcb\\u00e9", "#\'\\u00fc\\u00fc\\u00e9", "#\'\\u00fc\\u00fc\\u00e9\\u00e9"]',
    ),
  ],
  [
    /se\/{3}(?:q+|(?:\b\b\b|-K{0,1})e?)=/i,
    JSON.parse(
      '["Se//-e=", "Se///-e=", "Se/x/-e=", "sE//-=", "sE///-=", "sE///qQq=", "sE///qq=", "sE///qxq=", "sEa//-=", "se///Q=", "se///Qa=", "se///Qq="]',
    ),
  ],
  [
    /\b \u00e9(?=[zq]{0,2}7{0,1})a/,
    JSON.parse('[" \\u00e9", " \\u00e9a", " \\u00e9b", " \\u00e9x", "a\\u00e9a", "x\\u00e9a", "\\u00e9a"]'),
  ],
  [
    /:[0-9]+\s+? {0,2}-1{1,3}(?:.?|-{0,1}s|\u00e9{2}[Kk]{3}\w{0,2})?(\u00e9\/{1,3}(?:.?)?|\xe9{0,2}[a-z])|:\b7.?e??1?(?=:\xe9{1,3})|\S{2}1z{1,3} ?\/a1{3}.{2}/g,
    JSON.parse(
      '["-71zz/a111--", "-71zzz/a111--", "7-e", "771zz/a111 x", "771zz/a111:x", "771zz/a111x", ":7-e", ":77\\t\\t   -1s\\u00e9// ", ":77\\t\\t   -1s\\u00e9/// ", ":77\\t\\t   -1s\\u00e9//b ", "b7-e"]',
    ),
  ],
  [
    /={2}K?1[^=]+?q+/,
    JSON.parse(
      '[":=1b7bqq", "=1b7bqq", "==1a qq", "==1a qqq", "==1a qzq", "==1b7bqq", "==1bqqq", "==:1bqqq", "==K1-7q", "==K1-a7q", "==K1-b7q", "==K1bqqq"]',
    ),
  ],
  [
    /\/{0,2}b#{0,1}\u00e9*?(?<=e[a-z])q(?<=#z)|\/(?:7{3}#{0,2}[\u00e0-\u00ff]{2})aas+?b[ab]??e{3}|(=|s|(?:é[0-9]{1,3})b){0,2}(?:(?:k)[^=]q{1,3}|7)z?\s(?:\b\/?|(s{3})K{0,2}){0,1}[^=]{1,3}/m,
    JSON.parse(
      '["/777##\\u00fc\\u00e9aasssbbeee", "/777#z\\u00fc\\u00e9aasssbbeee", "/777#\\u00fc\\u00e9aas7sbeee", "/777#\\u00fc\\u00e9aassbeee", "/777#\\u00fc\\u00e9aasssbbeee", "/777#\\u00fc\\u00e9aasssbeee", "/777\\u00e9\\u00fcaasssbeee", "/77b\\u00e9\\u00fcaasssbeee", "/77\\u00e9\\u00fcaasssbeee", "=7z --", "=7z--", "=7zb--"]',
    ),
  ],
  [
    /k\/e?=(?:7-|={1,3}é){2}q+/u,
    JSON.parse(
      '["/===\\u00e97-qq", "a/===\\u00e97-qq", "k/=7-==\\u00e9qq", "k/=7==\\u00e97-q", "k/====\\u00e97-q", "k/===\\u00e97-q", "k/===\\u00e97-qq", "k/==b\\u00e97-q", "k/==\\u00e97-q", "k=7-==\\u00e9qq", "ka=7-==\\u00e9qq"]',
    ),
  ],
  [
    /7=\d+?|k+?.\u00e9K-={0,2}.[ab]{0,1}/i,
    JSON.parse(
      '["77", "7=7", "7=77", "7b7", "KKa\\u00c9K-=", "KKa\\u00c9K-=:", "KKa\\u00c9K-=q", "k-\\u00e9K--", "k-\\u00e9K-=-", "k-\\u00e9K-a-"]',
    ),
  ],
  [
    /.# *?\w#\b\w??/m,
    JSON.parse(
      '["7#  #a", "7#  7#a", "7#  z#a", ": _#Z", ":# _#Z", ":x _#Z", "b# #", "b# 7#", "b# z#", "q##", "q#-#", "q#a#"]',
    ),
  ],
  [
    /[Kk]?#:[^' >]{1,3}k[^' >]|z((?:é)?\s([zq]?)|\u00e9{1,3}s{2}){1,3}=+?\s?/gim,
    JSON.parse(
      '["#-:aK=", "#:-K7", "#::aK=", "#:aK=", ":-K7", "K#:-ba:", "K#:-baK:", "K#:-baz:", "z:-K7", "z\\u00e9sS== ", "z\\u00e9sS=== ", "z\\u00e9sS=z= "]',
    ),
  ],
  [
    /#z1{0,2}a*?.{1,3}|ae/,
    JSON.parse('["#-11x ", "#11x ", "#z11x ", "#z1aa 7", "#zb", "#zba", ":z1aa 7", "ae", "e", "xe", "z1aa 7"]'),
  ],
  [
    /[ab]?K?\u212a[Kk]{3}:eb+?/i,
    JSON.parse(
      '["K\\u212aKKK:-b", "K\\u212aKKK:b", "K\\u212aKKK:eb", "ak\\u212akKK:EBB", "ak\\u212akKK:EBBb", "a\\u212aKkk7Ebbb", "a\\u212aKkk:Ebbb", "a\\u212aKkkEbbb", "bk\\u212akkk:EB", "bk\\u212akkkEB", "bk\\u212akkkxEB"]',
    ),
  ],
  [
    /'+? 'a[ab]?|[\u00e0-\u00ff]+?z{0,2}a{3}/,
    JSON.parse(
      '["zaaa", "zzaaa", "\\u00e9zaaa", "\\u00e9\\u00e9aa", "\\u00e9\\u00e9aaa", "\\u00e9\\u00e9axa", "\\u00e9\\u00e9azaaa", "\\u00e9\\u00e9zaaa", "\\u00e9\\u00e9zzaaa", "\\u00fc:aaa", "\\u00fcaaa", "\\u00fczaaa"]',
    ),
  ],
  [
    /[a-z0-9-]=+?as#+?/is,
    JSON.parse(
      '["7==a###", "7==a7###", "7==aS###", "7=as#", "7=as##", "7=as#-", "===aS#", "a===aS#", "z===-s##", "z===aS#", "z===as##", "z===s##"]',
    ),
  ],
  [
    /se{3}e|[a-z]K{0,1}z( {1,3}|(q'*.+):\xe9{0,2}|[^' >]{2}a){3}\w??(?:[0-9]{1,3}1{2}[\u00e0-\u00ff]{0,2})?\/ 1??/,
    JSON.parse(
      '["az :aa-aZ1711\\u00e9/ 1", "az :aa:-aZ1711\\u00e9/ 1", "az :aaa-aZ1711\\u00e9/ 1", "sKz  q:7:\\u00e9\\u00e9   / ", "sKz bq:7:\\u00e9\\u00e9   / ", "sKz q:7:\\u00e9\\u00e9   / ", "se7ee", "seee", "seeee", "szeee"]',
    ),
  ],
  [
    /s{0,1}\/(?:e[Kk]{0,1}.{0,1}){0,1}[zq]+=?z[ab]{0,1}b/s,
    JSON.parse(
      '["-qqqzbb", "/ekzzq=zbb", "/ekzzqxzbb", "/ekzzqzbb", "/qqqzbb", "/zz=zb", "azz=zb", "qqqzbb", "s/ek z-zb", "s/ek z=zb", "s/ek zzb", "zz=zb"]',
    ),
  ],
  [
    /7z.*.{1,3}7 ??ks/,
    JSON.parse(
      '["7::ab7ks", "7:ab7ks", "7z-aq-7ks", "7z7-aq-7ks", "7z:ab7ks", "7zb-aq-7ks", "7zb77 ks", "7zb7q7 ks", "7zb7x7 ks", "7zx-7ks", "7zx7ks", "7zxz7ks"]',
    ),
  ],
  [
    /a{3}-??1k(?:\u00e9*)(k?.??)??7\/?#|\be{0,2}7a1'{0,2}=*?/,
    JSON.parse(
      '["aa1k\\u00e9\\u00e9\\u00e9k7/#", "aaa1k\\u00e97#", "aaa1k\\u00e97/#", "aaa1k\\u00e97x#", "aaa1k\\u00e9\\u00e9k-/#", "aaa1k\\u00e9\\u00e9k/#", "aaa1k\\u00e9\\u00e9k7/#", "aaa1k\\u00e9\\u00e9\\u00e9k7/#", "aba1k\\u00e9\\u00e9\\u00e9k7/#", "ee7a1\'\'==", "ee7a1\'\'===", "ee7a1\'\'x=="]',
    ),
  ],
  [
    /s*.{3}-\w+?(?<!7{3})ek/,
    JSON.parse(
      '[" a-aek", " a:-aek", " ab-aek", "s7 -aaek", "s7a -aaek", "s7b -aaek", "sb7--aek", "sb7-aek", "sb7-baek", "ss-: -ZZZek", "ss: -ZZZek"]',
    ),
  ],
  [
    / +(?:\S+?)s{0,2}[^a-z]{0,1}.{1,3}(?!1{3})(?:[ab]a{0,1}[^' >]{0,2}|\/{1,3}(?:=|.\w{3} |K{2}[0-9]{1,3}e?)(1{0,2}.{2}.??)?)?/i,
    JSON.parse(
      '["   :Sa7ab", "   :Saab", "   :Sabab", "  --SS b", "  a--SS b", "  z--SS b", " 7b", " ::7 -7", " ::7 -:7", " ::7 -x7", "7b", "b7b"]',
    ),
  ],
  [
    /é[^=](:{0,1}|((?:\1){0,2}e?| (?:\1)){2}|[a-z]+?(?:[0-9][zq]?)?=*)[Kk]{0,2}\xe9'?#{2}K|\/:{3}z{1,3}7\b[a-z]{3}/,
    JSON.parse(
      '["/:::zz7aaz", "/:::zz7az", "/:::zz7zaz", "/:::zzz7sqb", "/::zzz7sqb", "/z::zzz7sqb", "\\u00e97Kk\\u00e9\'##K", "\\u00e97e7==\\u00e9##", "\\u00e97e7==\\u00e9##K", "\\u00e97e7==\\u00e9##x", "\\u00e97k\\u00e9\'##K", "\\u00e97xk\\u00e9\'##K"]',
    ),
  ],
  [
    /^[Kk]={1,3}qq([0-9]??|('??(?:\1){0,1}(?:\1)|(?:\2)[ab])\w{0,2}={2}){1,3} [^=]?/,
    JSON.parse(
      '["K===qqZ_==1 -", "K===qqZ_==1-", "K===qqZ_==1:-", "K=qqb==\'b====1 ", "K=qqb==b====1 ", "K=qqb==xb====1 ", "k===qq7__== ", "k===qq7a__== ", "k===qq7x__== ", "k=qqZ=7 ", "k=qqZ=:7 ", "k=qqZ==7 "]',
    ),
  ],
  [
    /\ba{3}b'e(e{2}a{0,1})?|a(?=b#{0,2})-={1,3}b\u00e9|(?:[ab]?a{1,3}|[\u00e0-\u00ff].)(K?={3}| (?<!b)[\u00e0-\u00ff])(.)\S??1?q-/gimu,
    JSON.parse(
      '["A-==:b\\u00e9", "A-===-\\u00e9", "A-===B\\u00e9", "A-===b\\u00e9", "A-===\\u00e9", "A-==b\\u00e9", "a-===B\\u00e9", "a-==B\\u00e9", "a-==xB\\u00e9", "bAA a71Q-", "bAA aa71Q-", "bAA \\u00e9a71Q-"]',
    ),
  ],
  [
    /K q+7+' |.s[^=][a-z]{3}z#??[^' >]('[a-z0-9-]{1,3}\xe9?){3}/iy,
    JSON.parse(
      "[\"-s qaz#-'a-\\u00e9'1z\\u00c9'7-\", \"-s qazZ#-'a-\\u00e9'1z\\u00c9'7-\", \"-s qazx#-'a-\\u00e9'1z\\u00c9'7-\", \"K Q777'\", \"K Q777' \", \"K Q777'x\", \"k qQ' \", \"k qQ7' \", \"k qQx' \", \"qs-ezzz='a\\u00e9'1\\u00c9'7\\u00c9\", \"qs-ezzz='a\\u00e9'7\\u00c9'7\\u00c9\", \"qs-ezzz='a\\u00e9'\\u00c9'7\\u00c9\"]",
    ),
  ],
  [
    /-'(?:(7+?|[ab]{2}|={0,1})? {0,1}|=+|a[Kk])[zq]{0,2}/i,
    JSON.parse(
      '["\'AK", "-\'777 q", "-\'777zq", "-\'77zq", "-\'AK", "-\'a", "-\'ab", "-\'ak", "-\'b77zq", "-777 q", "-7777 q", "7\'AK"]',
    ),
  ],
  [
    /[^' >]?=*?\w{0,1}([0-9]{2}\xe9{1,3})?q{2}[a-z]*?/gi,
    JSON.parse(
      '["-==a77\\u00c9qQs", "===a17\\u00c9\\u00c9\\u00c9QQezs", "===a17\\u00c9\\u00c9\\u00c9Qezs", "===a17\\u00c9\\u00c9\\u00c9aQezs", "==a77\\u00c9qQs", "=Z17\\u00c9\\u00e9Qqa", "=Z17\\u00c9\\u00e9Qqaa", "=Z17\\u00c9\\u00e9Qqax", "b=aqq", "b=aqq7", "b=aqqb", "x==a77\\u00c9qQs"]',
    ),
  ],
  [
    /={3}\w+?s(?:.?se+?){0,1}[^' >]{0,2}é{0,1} q{1,3}[a-z]{0,2}|[a-z]:7?#\s /gy,
    JSON.parse(
      '["==77as=7 qqs", "===77as=7 qqs", "===7_7s7e qqq", "===7_7se qqq", "===7_7sse qqq", "===Z7_s7seea qqq", "===Z7_s7seea- qqq", "=z=77as=7 qqs", "e-7#  ", "e7#  ", "e:7#  "]',
    ),
  ],
  [
    /'(?::{1,3}|(?:1{0,2}[\u00e0-\u00ff]{3}\b)a{0,1}(be+|(?:\1){0,1}K{1,3}b)?)??(\/?|\xe9{2}(?: ?)[\u00e0-\u00ff]{3})\xe9[\u00e0-\u00ff]{0,2}[ab]?(?:z{2}|K'{3}[zq]){0,2}/m,
    JSON.parse(
      '["\'/\\u00e9\\u00e9\\u00e9zz", "\'::\\u00e9\\u00e9\\u00e9:\\u00fc\\u00e9zz", "\'::\\u00e9\\u00e9\\u00e9\\u00fc\\u00e9zz", "\'::\\u00e9\\u00e9\\u00e9\\u00fc\\u00fc\\u00e9zz", "\'\\u00e9\\u00e9 \\u00e9\\u00e9\\u00e9\\u00e9\\u00fc\\u00fcK\'\'\'zaz", "\'\\u00e9\\u00e9 \\u00e9\\u00e9\\u00e9\\u00e9\\u00fc\\u00fcK\'\'\'zz", "\'\\u00e9\\u00e9 \\u00e9\\u00e9\\u00e9\\u00e9\\u00fc\\u00fcK\'\'\'zzz", "\'\\u00e9\\u00e9\\u00e9\\u00fc\\u00fc\\u00e9\\u00e9", "\'\\u00e9\\u00e9\\u00e9\\u00fc\\u00fc\\u00e9\\u00e9x", "\'\\u00e9\\u00e9\\u00e9\\u00fc\\u00fc\\u00e9\\u00e9\\u00e9", "/\\u00e9\\u00e9\\u00e9zz", "x/\\u00e9\\u00e9\\u00e9zz"]',
    ),
  ],
  [
    /a7*qa*#(\w??.|1=??)/,
    JSON.parse(
      '["a777qa#-", "a777qaa#Z-", "a777qaaa#Z-", "a777qzaa#Z-", "a77qa#-", "a7q#1=", "a7qa#1=", "a7qa#7:", "a7qa:#7:", "a7qaa#7:"]',
    ),
  ],
  [
    /[a-z]*?1#((?:(?:\1){0,2}\bb??)|[^a-z]*?a{3}){2}-(q\S?|1{0,1}\b|é?K{2}b){1,3}q'$/gi,
    JSON.parse(
      '["ka1#BB-KkbQ-1Q\'", "ka1#BB-bkbQ-1Q\'", "ka1#BB-kbQ-1Q\'", "q1#:: Aaa:: Aaa-\\u00c9kkBqqq\'", "q1#:: Aaa:: aa-\\u00c9kkBqqq\'", "q1#:: Aaa:: aaa-\\u00c9kkBqqq\'", "sk1#KAaaKAaa-kKBq\'", "sk1#KaaKAaa-kKBq\'", "sk1#KzaaKAaa-kKBq\'", "zsq1#BKKaAa-1\'", "zsq1#BKKaAa-1-\'", "zsq1#BKKaAa-1q\'"]',
    ),
  ],
  [
    /\u00e9k?'(?:[a-z]{1,3}7{0,1}|b{0,2}\S|é{0,2}1*)?-+?e/gs,
    JSON.parse(
      '["\\u00e9\'---e", "\\u00e9\'a--", "\\u00e9\'a--7", "\\u00e9\'a--e", "\\u00e9\'aqz7-e", "\\u00e9---e", "\\u00e9:---e", "\\u00e9k\'---", "\\u00e9k\'---a", "\\u00e9k\'---e", "\\u00e9k\'aqz7-e", "\\u00e9x\'aqz7-e"]',
    ),
  ],
  [
    /#1kb(b*?\w+?'|(?:s{0,2})(?: |q?)){0,2}/gs,
    JSON.parse(
      '["#1k  ", "#1k7  ", "#1kb", "#1kb ", "#1kb  ", "#1kb bbba\'", "#1kb bbbaa\'", "#1kb bbbaz\'", "#1kb-", "#1kbq", "#1kbz"]',
    ),
  ],
  [/=s\b\bq?/, JSON.parse('["=", "=-", "=aq", "=q", "=s", "=sq", "s", "xs", "zs"]')],
  [
    / :+K:+[Kk]{0,2}K(?<='b??)'|'?[Kk]{1,3}b.{0,2}#e{2}(?:(e|-\w7|b{0,2}(?:\1)\/))|b:7{0,2}:1/iu,
    JSON.parse(
      '[" 7::k:Kk\'", " :::k:Kk\'", " ::k:Kk\'", "\'kb#EEb/", "\'kb:#EEb/", "B:7-:1", "B:77:1", "B:7:1", "kkKBba#ee", "kkKBba#ee/", "kkKBba#eex"]',
    ),
  ],
  [
    /7{3}b[a-z]{0,1}(?=s*? +)[a-z0-9-]\/#?e??/gi,
    JSON.parse(
      '["777B7/e", "777b-/", "777bz/#E", "777bz/#e", "777bz/7E", "777bz/E", "77:B7/e", "77B7/e", "77b-/", "77bz/#e", "7a7bz/#e", "7z7b-/"]',
    ),
  ],
  [
    /\b(:+\d{2}K)és1{2}/gi,
    JSON.parse(
      '["::71k\\u00e911", "::71k\\u00e9S11", "::71k\\u00e9x11", ":::11kS11", ":::11kbS11", ":::11k\\u00e9S11", ":::17Ks11", ":::17Kzs11", ":::17K\\u00c9s11", ":::77K\\u00e9s11", ":::7K\\u00e9s11", ":::b7K\\u00e9s11"]',
    ),
  ],
  [
    /\S\b=#[^a-z](?!(?:1|\u2502*?\/{0,2}.){0,1}-{3})k/,
    JSON.parse('["-=#-", "-=#-b", "-=#-k", "-=#7", "-=#7k", "-=#7x", "-=--k", "-=-k", "7=#:k", "7=#k"]'),
  ],
  [
    /k-\/\S?([a-z0-9-]*)?.+?|#\u212a\u212a?|\xe9=(?:\1) ?:/y,
    JSON.parse(
      '["#", "#z", "#\\u212a", "=:", "x=:", "\\u00e9 :", "\\u00e9= :", "\\u00e9=:", "\\u00e9a :", "\\u00e9z :"]',
    ),
  ],
  [
    /(?:K[^a-z]??)?[zq]*?zz??k{0,1}k*:.{0,2}\u212a.|e[\u00e0-\u00ff]7\u017f(?:(?:\u2502{3}\b){2}b):{0,2}(?:(\sK?(?:\1){3}|(?:\1){2}(?:\1))?b?q{1,3}){1,3}/s,
    JSON.parse(
      '["KKzzzk:b\\u212a-", "Kzzzk:b\\u212a-", "Kzzzzk:b\\u212a-", "e\\u00fc7\\u017f\\u2502\\u2502\\u2502\\u2502\\u2502\\u2502b: K7bqqq", "e\\u00fc7\\u017f\\u2502\\u2502\\u2502\\u2502\\u2502\\u2502b: Kbqqq", "e\\u00fc7\\u017f\\u2502\\u2502\\u2502\\u2502\\u2502\\u2502b: Kqbqqq", "qzzkk: \\u212aa", "qzzxzkkk:\\u212a-", "qzzzkkk:\\u212a-", "qzzzzkkk:\\u212a-", "zqzzkk: \\u212aa"]',
    ),
  ],
  [
    /-{0,1}q#-z?\b#{3}/g,
    JSON.parse('["#-z###", "-q#-z##", "-q#-z###", "-q#-zz##", "q#-z##", "q#-z###", "q#-z##7", "q#-z##x", "z#-z###"]'),
  ],
  [
    /b{0,1}q[\u00e0-\u00ff]-(?<! )\/{0,1}/giy,
    JSON.parse(
      '["BQ\\u00e9-", "BQ\\u00e9--", "BQ\\u00e9-/", "Q\\u00fc-/", "q\\u00e9", "q\\u00e9-", "q\\u00e9a", "x\\u00fc-/", "\\u00fc-/"]',
    ),
  ],
  [
    /kz(z??.|((?:\1))s{0,1}|#*?\s??)'?b{3}|.KK((?=(?:\2)?)|s??){2}=a?[^=]?(K){3}/s,
    JSON.parse(
      '["kz#b:b", "kz#bb", "kz#bbb", "kz\'bb", "kz\'bb:", "kz\'bbb", "kz-\'bbb", "kza\'bbb", "kzx\'bb", "kzx\'bbb"]',
    ),
  ],
  [
    /k\u212a(?:(?:z{3}[\u00e0-\u00ff]+?|\b))??|:.{0,2} q{1,3}/s,
    JSON.parse('[": :qq", ": qq", ": qqq", "::qq", ":q qq", ":qq", "aq qq", "k", "kx", "k\\u212a", "q qq"]'),
  ],
  [
    /[0-9](?:[^' >][a-z]??k*|k7|\d):7{2}\/\u00e97??#{2}/m,
    JSON.parse(
      '["1:zkkk:77/\\u00e97#", "1:zkkk:77/\\u00e97##", "1:zkkk:77/\\u00e97:#", "7-7k:77/\\u00e9##", "7-k:77/\\u00e9##", "7-kk:77/\\u00e9##", "77:-7/\\u00e97##", "77:7/\\u00e97##", "77:77/\\u00e97##", "7k7-77/\\u00e9##", "7k777/\\u00e9##", "7k7:77/\\u00e9##"]',
    ),
  ],
  [
    /q*K(?:[^a-z]?.+K?)?\S?z(?:e){3}(?:\s??){0,2}/g,
    JSON.parse(
      '["qK:K:zbee", "qK:K:zee", "qK:K:zeee", "qbqKzeee", "qqK77K7zeee", "qqK7a7K7zeee", "qqK7q7K7zeee", "qqKzeee", "qqqKze:e", "qqqKzee", "qqqKzeee"]',
    ),
  ],
  [
    /\u2502\/(?:.?)?(7)?(7{0,1})?/i,
    JSON.parse('["\\u2502", "\\u2502-", "\\u2502/", "\\u2502/7", "\\u2502/a", "\\u25027"]'),
  ],
  [
    /é* \b((K{0,1}|(?:\1)k{2}'?){0,1}b1?)?\/b?|b=:?\u017f{0,1}-\u212a{0,2}/g,
    JSON.parse(
      '[" ", " /", " :", "b=\\u017f-", "bx\\u017f-", "b\\u017f-", "\\u00e9 /b", "\\u00e9 b1/b", "\\u00e9/b", "\\u00e9:b1/b", "\\u00e9b/b", "\\u00e9b1/b"]',
    ),
  ],
  [
    /e( ?[^=]+?q|q*7{2})??ke(?:(?:(?:\1))[ab]{0,1}[zq]??)?7{1,3}\S{1,3}|s7[a-z]{2}-{0,2}(?:(?=\w)eb{0,1})|\xe9K{1,3}1a./,
    JSON.parse(
      '[":KK1ab", "KK1ab", "eke7:-", "ekea77--7", "ekea777--7", "ke7:-", "s7see", "s7seeb", "s7seez", "zke7:-", "\\u00e9KK1ab"]',
    ),
  ],
  [
    /'\S??e{1,3}K\s+#?/iy,
    JSON.parse(
      '["\'7EK\\t", "\':EK\\t #", "\':EK\\t#", "\':EK\\t:#", "\'eEEk  ", "\'eEEk  #", "\'eEEk  7", "\'eEK\\t", "7EK\\t", ":eEK\\t", "eEK\\t", "z7EK\\t"]',
    ),
  ],
  [
    /kqa*?|\b\u212a[a-z](?:z[^=](?:\b\b){0,1})?-1K??/m,
    JSON.parse(
      '["ka", "kaa", "kqa", "kqaa", "kqaaa", "kqzaa", "qaa", "xqaa", "\\u212aezb-1", "\\u212aezb-1:", "\\u212aezb-1K"]',
    ),
  ],
  [
    /'(?:.{0,1} )?#?k:a{3}\/?|(?!-{1,3}(?::*?[^a-z]?|s{0,2}\b|\w{1,3}k{1,3}))(7{1,3}.?(?::?a[^' >]{0,1})|K?'){1,3}/is,
    JSON.parse(
      '["\'K:Aaa", "\'KAaa", "\'KaAaa", "\'k:Aaa/", "7q:A", "K\'77-7::a", "K\'77A-7::a", "K\'77z-7::a", "bk:Aaa/", "k:Aaa/", "q:A", "xq:A"]',
    ),
  ],
  [
    /k#1[a-z]?' [0-9]??(z*?((?:\2)|[zq]z|\u00e9{0,2}:+(?:\1)){0,1}(?<!(?:\2))|[0-9]{1,3}\/{1,3}|1{3})[^a-z]{0,2}|\/zse':{2}/,
    JSON.parse('["/z7e\'::", "/ze\'::", "/zse\':", "/zse\':7", "/zse\'::", "/zse\'b:", "xzse\'::", "zse\'::"]'),
  ],
  [
    /s{2}=\ba(?:\xe9{2} ?|.?|(.(?:\1){1,3}|(?:\1)?[a-z]{1,3})?(?:k*?)){3}/gi,
    JSON.parse(
      '["sS=ab\\u00c9 ", "sS=a\\u00c9 ", "sS=a\\u00c9\\u00c9 ", "ss-AK\\u00e9\\u00c9", "ss-aakK-", "ss=AK\\u00e9\\u00c9", "ss=A\\u00c9qkqa", "ss=A\\u00c9zqkqa", "ss=A\\u00c9\\u00c9qkqa", "ss=aakK-", "ssAK\\u00e9\\u00c9", "ssaakK-"]',
    ),
  ],
  [
    /\/  [a-z]{0,2}[\u00e0-\u00ff][ab]{0,1}|\w{3}b.+a\u00e9??e{2}|.?'\d(?:(?:\bb|a+?)?){1,3}keb[zq]{0,2}(=|'[zq]{3})/u,
    JSON.parse(
      '["  k\\u00e9", "/  k\\u00e9", "Z77b -xabee", "Z77b -xaee", "Z77b -xa\\u00e9ee", "a  k\\u00e9", "a7_b:xae", "a7_b:xaeb", "a7_b:xaee", "q\'1ebz=", "q\'1kebz=", "q\'1zebz="]',
    ),
  ],
  [
    /[a-z]+e\bk[zq]??.|zb+(?:-{1,3}7{1,3}).??.{2}#1??|K7{2}[\u00e0-\u00ff]{1,3}[a-z0-9-]{1,3}K\//u,
    JSON.parse(
      '["K77\\u00e9-z7K/", "K77\\u00e97z7K/", "K77\\u00e9z7K/", "bbb---7a-#1", "bbbb---7a-#1", "z:ekq-", "zbb--77-q7x#1", "zbb--777q7x#1", "zbb--77q7x#1", "zbbb---7a-#1", "zeekq-", "zekq-"]',
    ),
  ],
  [
    /#{0,2}\d{0,1}\xe9bk(?:1+?:){0,1}/u,
    JSON.parse(
      '["#1\\u00e9bk", "#x\\u00e9bk", "#\\u00e9bk", "1\\u00e9b11:", "1\\u00e9bk11:", "1\\u00e9bx11:", "\\u00e9:k", "\\u00e9b", "\\u00e9b7", "\\u00e9bk", "\\u00e9k"]',
    ),
  ],
  [
    /-(\b|a){3}(b{0,2}k{1,3}|:{0,2}\/+[^' >]{0,2})Ke/g,
    JSON.parse(
      '["-a:://:Ke", "-a::/:Ke", "-a::a/:Ke", "-aaabkkk-e", "-aaabkkkKe", "-aaabkkke", "-abkKe", "-ak-e", "-akKe", "-ake", "-bkKe", "-xbkKe"]',
    ),
  ],
  [
    /z?([zq]{0,2}b??|a{2}#{2}[a-z0-9-]|(?:\1){0,2})[^=]{1,3}= /gsu,
    JSON.parse(
      '[" b=", " b= ", " b=a", "--:= ", "-:= ", "b=", "b= ", "b=:", "z-:= ", "zaa##z -= ", "zaa##z: -= ", "zaa##zb -= "]',
    ),
  ],
  [
    /(?:z+?(?:7{0,2}|.{0,2}\b|\/*?-?\w)?(?<=[a-z0-9-])|(?:\b\S{0,1}|\b-{3}7?)|.??(?!k{3}b?)e){1,3}-??a{0,1}[a-z0-9-]{0,1}(?:\d{0,1}(k{2}(?:\1){0,1}(?:\1)|\xe9{1,3}aé{0,2})?){1,3}/,
    JSON.parse(
      '["---7kk", "--7kk", "be-------aaa", "be-------aaba", "be-------aa\\u00e9a", "z--", "ze--", "zx--", "zz77", "zz7:7", "zz7z7"]',
    ),
  ],
  [/s??:(?<=={0,1}7?) 7?/, JSON.parse('[":", ": ", ": 7", ": z", ":7", ":a7", ":x", "s ", "s7 ", "s: "]')],
  [/q??b+?qq=/, JSON.parse('[":bbbqq=", "bbbqq=", "bbqq=", "bqq=", "qbbbqq", "qbbbqq:", "qbbbqq=", "zbqq="]')],
  [
    /..+?=é{3}\w*?#(?!q?)\u00e9{0,2}[^=]|s\be?ek|sq#. s$/g,
    JSON.parse(
      '["aq=\\u00e9\\u00e9\\u00e9Z_#", "aq=\\u00e9\\u00e9\\u00e9Z_# ", "aq=\\u00e9\\u00e9\\u00e9Z_#-", "ek", "se", "sek", "sez", "sq#: s", "sq#:s", "sq#:xs", "zek"]',
    ),
  ],
  [
    /(.{0,2} *(?<=(?:\1){0,2}e{1,3})){0,2}skb{0,2}\w|-:[zq]{2}-??\/:+?7??|'{0,1}#?q.é[ab]e{1,3}/i,
    JSON.parse(
      '[" x   77SkB_", " x  77SkB_", " x7  77SkB_", "-:qz-/:", "-:qz-/:7", "-:qz-/:z", ":   a:   sK", ":   a:   sKa", ":   a:   sKz", "a   sKbbZ", "a  sKbbZ", "a a sKbbZ"]',
    ),
  ],
  [
    /#+?aqK??\w.|\/\S\b(?:(?=\b):{1,3}(?:a{0,2}\s?)?|[^a-z]\xe9?)|-(?:((?:\1){1,3}|(?:\1)?)){3}([ab]{0,2}[0-9]|(?:\s{1,3}| {0,1}[^' >]{1,3})){1,3}[a-z0-9-]{0,2}qq?:?/gi,
    JSON.parse(
      '["##AQab", "#AQab", "#aq7", "#aq7 ", "#aq7b", "#xAQab", "- :7aa1b-77-qQ:", "- :7aa1b77-qQ:", "- :7aa1ba77-qQ:", "- b17-7Qq", "- b177Qq", "- b17:7Qq"]',
    ),
  ],
  [/#ze?\b/im, JSON.parse('["#", "#Z", "#x", "#z", "#z7", "#zE", ":Z", "Z", "azE", "zE"]')],
  [
    /\bb*' e+|'{1,3}\u00e9?1s\w(?:\s{0,2}|z{1,3}[zq]??)??/,
    JSON.parse(
      '["\' ", "\' b", "\' e", "\' ee", "\'\'\'1sZ\\t", "\'\'\'7sZ\\t", "\'\'\'sZ\\t", "\'17_", "\'1_", "\'1s_", "\'aee", "\'ee"]',
    ),
  ],
  [
    /.{2}s?7 [zq]{0,1}.|a  {0,2}\u00e9q+?(?:#|[zq])#*| \xe9{1,3}z(.{0,2}b??é){1,3}-K{1,3}/u,
    JSON.parse(
      '[" s7 x", " \\u00e9--b\\u00e9a \\u00e9b\\u00e9-KKK", " \\u00e9-b\\u00e9a \\u00e9b\\u00e9-KKK", " \\u00e9qq####", " \\u00e9z-b\\u00e9a \\u00e9b\\u00e9-KKK", " \\u00e9z\\u00e9: b\\u00e9b\\u00e9-:K", " \\u00e9z\\u00e9: b\\u00e9b\\u00e9-K", " \\u00e9z\\u00e9: b\\u00e9b\\u00e9-KK", "a s7 x", "a \\u00e9qq####", "b s7 x", "x \\u00e9qq####"]',
    ),
  ],
  [
    /es:a.#\u212a/gis,
    JSON.parse(
      '["ES:a-#\\u212a", "ES:a-:\\u212a", "ES:a-\\u212a", "eS:A#k", "eS:A:#", "eS:A:#-", "eS:A:#\\u212a", "eS:Ab#k", "eS:Ax#k", "es:A #k", "es:A ak", "es:A k"]',
    ),
  ],
  [
    /#Kez?#{1,3}| :s| 1((?:=K{0,2}:?|s{0,1}){0,1})bz*?/i,
    JSON.parse('[" 1b", " 1bz", " :S", "-:S", "1b", "1bz", ":S", "a1bz", "a:S", "b1b"]'),
  ],
  [
    /7*?[a-z]{3}/i,
    JSON.parse(
      '["777kbk", "777zz", "777zzk", "777zzx", "77bsa", "77esa", "77kbk", "77sa", "7seq", "a77kbk", "bseq", "seq"]',
    ),
  ],
  [
    /(?=([^a-z]??b{0,1}|é=))7.=s?/,
    JSON.parse('[" =", "7 =", "7 =s", "7 =z", "7b", "7b7", "7b=", "7q=", "q=", "x =", "xq="]'),
  ],
  [
    /s+((?:\/{1,3})(\d{3}))?7\bs(?:.={1,3}z|[a-z])[a-z0-9-]{2}\s|-\u00e9{3}e-[zq][^' >]?[a-z0-9-]/gis,
    JSON.parse(
      '["-\\u00c9\\u00c9E-z1", "-\\u00c9\\u00c9zE-z1", "-\\u00c9\\u00c9\\u00e9E-z1", "-\\u00c9\\u00e9ae-z=z", "-\\u00c9\\u00e9e-z=z", "-\\u00c9\\u00e9\\u00e9e-z=z", "S//1777Ssz7\\t", "S//177Ssz7\\t", "S//17b7Ssz7\\t", "s//1117Sqz7\\t", "s/1117Sqz7\\t", "s:/1117Sqz7\\t"]',
    ),
  ],
  [
    /^([zq]?=|:|k){0,2}q(?:\u00e9.??|1+){2}1b:?.(?:(?<!7{3}(?:\1)).{0,1}|'+){0,2}|z\d?(#\b[Kk]|(?:(?:\2)\S){2}|[^' >]{1,3})b??Kb{2}-{0,2}$/su,
    JSON.parse(
      '[":kq\\u00e9x\\u00e9 1b: -\'\'", ":kq\\u00e9x\\u00e9 1b:-\'\'", ":kq\\u00e9x\\u00e9 1b:a-\'\'", "z#:bKbb--", "z#KbKbb--", "z#bKbb--", "z7#KKbb-", "z7#KKbb--", "z7#KKbb-x", "z7bKb-", "z7bKba-", "z7bKbb-"]',
    ),
  ],
  [
    /a*?b\b'{1,3}:z#+?.1/gim,
    JSON.parse(
      '["\'\':Z##71", "A\'\':z#a1", "A7\'\':z#a1", "Ab\'\':z#a1", "B\'\':Z##71", "aaB\':Z# 1", "aaB\':Z## 1", "aaB\':Zz# 1", "b\':Z###-1", "b\':Z###1", "b\':Z###a1", "z\'\':Z##71"]',
    ),
  ],
  [/\/=z??\u00e9\b/gu, JSON.parse('["/=", "/=7", "/=a", "/=b\\u00e9", "/=z", "/=zx", "/=z\\u00e9", "/=\\u00e9"]')],
  [
    /(?:(?<!\b)7?){1,3}[\u00e0-\u00ff]{1,3}[^=]/u,
    JSON.parse(
      '["77\\u00fc\\u00fc", "77\\u00fc\\u00fc7", "77\\u00fc\\u00fcz", "7x\\u00e97", "7\\u00e97", "7\\u00e9a", "7\\u00e9\\u00e97", "a\\u00e9a", "x\\u00e9\\u00e9-", "\\u00e9a", "\\u00e9\\u00e9-", "\\u00fc\\u00e9\\u00e9-"]',
    ),
  ],
  [
    /[a-z0-9-]{3}=#[a-z]?(?:s:{0,1}a{2}){1,3}ka[ab]{2}/g,
    JSON.parse(
      '["111=#s:aakaab", "111=#s:aakab", "111=#s:aakzab", "1z-=#esaas:aasaaaaab", "1z-=#esaas:aasaaaab", "1z-=#esaas:aasaakaab", "z7-=#bsaakaab", "z7-=#saakaab", "z77=#b:aakaaa", "z77=#baakaaa", "z77=#bsaakaaa"]',
    ),
  ],
  [
    /.??q{2}(?:(\S{3}[^a-z]|[\u00e0-\u00ff]{0,2}(?:\1){1,3}|K*?[zq] +)?[\u00e0-\u00ff]{0,2} {1,3}|(?:\1){0,2}){1,3}K{1,3}|[a-z]{0,2}\xe97(?:[^' >]?1{1,3}z|7{2})-s?\xe9'''/gim,
    JSON.parse(
      '["7Qq\\u00e9\\u00e9  \\u00fc  K", "7Qq\\u00e9\\u00e9  \\u00fc :K", "7Qq\\u00e9\\u00e9  \\u00fc K", ":\\u00c97a1Z-S\\u00e9\'\'\'", "s\\u00c97a1Z-\\u00e9\'\'\'", "s\\u00c97a1Z:\\u00e9\'\'\'", "s\\u00c97a1Z\\u00e9\'\'\'", "xQQ\\u00e9  \\u00fc\\u00fc 7k", "xQQ\\u00e9  \\u00fc\\u00fc Kk", "xQQ\\u00e9  \\u00fc\\u00fc k", "z\\u00c97a1Z-S\\u00e9\'\'\'", "\\u00c97a1Z-S\\u00e9\'\'\'"]',
    ),
  ],
  [
    /(?:é{0,2}|(?:'*?\b\b|.)){1,3}as'/gi,
    JSON.parse(
      '[":\\u00c9as\'", "x\\u00c9as\'", "\\u00c9aAS\'", "\\u00c9aaAS\'", "\\u00c9as\'", "\\u00c9\\u00c9aAS\'", "\\u00e9\\u00e9-As\'", "\\u00e9\\u00e97-As\'", "\\u00e9\\u00e9as", "\\u00e9\\u00e9as\'", "\\u00e9\\u00e9asa", "\\u00e9\\u00e9\\u00c9-As\'"]',
    ),
  ],
  [
    /(?<!\d??\u00e9{0,1})b1(?=(?:b.??\b)?)|.{3}'{0,1}K(?:\b\b|(?:k|s\b){0,1}K1??|'\xe9{0,2} ){1,3}/i,
    JSON.parse(
      '["- -K", "---K", "--K", "-: K\'\\u00e9\\u00c9 \'\\u00c9 ", "-: K\'\\u00e9\\u00c9 \'\\u00c9: ", "-: K\'\\u00e9\\u00c9 \'\\u00c9\\u00c9 ", "1", ":1", "B1", "ab7k\' ", "ab7k\'x ", "ab7k\'\\u00c9 "]',
    ),
  ],
  [
    /[\u00e0-\u00ff]?'[^a-z]k\b\/[\u00e0-\u00ff]*?|z{3}(?:s{0,2}\/{0,2}(.+?ze{0,2}|.{2})?)[^=]{3}(?:[zq]s|K?K?q{0,2})?|ea?1a 7{1,3}={0,2}:?/i,
    JSON.parse(
      '["E1A 7", "E1A 77", "E1A 7=", "ea1A 7777:", "ea1A 777:", "ea1A 777=:", "\\u00e9\'7k/\\u00e9\\u00fc", "\\u00e9\'k/\\u00e9\\u00fc", "\\u00e9\'xk/\\u00e9\\u00fc", "\\u00fc\'KK/", "\\u00fc\'KK/7", "\\u00fc\'KK/\\u00e9"]',
    ),
  ],
  [
    /(\S+?-|b?):{3}=(?:\s{3}(?:\/K|'=??)?|7{2}(\d*?[a-z0-9-]{1,3}a|\xe9?|e{1,3}))={1,3}(?:\2)b-{3}|K{2}b\/(?!(?:(?:\2){2}[Kk]\/|(?:\2)?))[zq]?? .?|\/=s$/iu,
    JSON.parse(
      '["/=", "/=S", "/=b", "/=s", ":=S", "=S", "=s", "B:::=\\t\\t =B---", "B:::=\\t\\t-=B---", "B:::=\\t\\t=B---", "z=s"]',
    ),
  ],
  [
    /\w+?(-??b{3}|.+?k)'b{1,3}(?::{0,2}\/)(?:[a-z]{0,2}[ab]{2})  (?:((?:\1)7??\d|[Kk]{0,2}|q)?\S(?:[0-9]|[^' >]??\w[^=]?|[zq]?))/m,
    JSON.parse(
      '["7Zbqk\'b/eaba  qa", "7_-bbb\'bbb:/aa  -", "7_-bbb\'bbb:/aa -", "7_-bbb\'bbb:/aa z-", "7abqk\'b/eaba  qa", "7bqk\'b/eaba  qa", "Z_q-k\'b:/kqb  --Z7", "Z_q-k\'b:/kqba  --Z7", "Z_q-k\'b:/kqbx  --Z7", "__Z7xqk\'b:/bab  q7", "__Z7xqk\'b:/bab  qa7", "__Z7xqk\'b:/bab  qx7"]',
    ),
  ],
  [
    /^z\xe9s\s1*?|7#=a?-{3}b+/g,
    JSON.parse(
      '["7#=a---bb", "7#=a---bbb", "7#=a---bxb", "z\\u00e9\\t", "z\\u00e97\\t", "z\\u00e9s\\t", "z\\u00e9s\\t11", "z\\u00e9s\\t111", "z\\u00e9s\\t11:", "z\\u00e9s 11", "z\\u00e9s 111", "z\\u00e9s 11:"]',
    ),
  ],
  [
    /[\u00e0-\u00ff]{0,2} \s*?7k:+:?.{0,2}|'\wb?7{1,3}'-[0-9]{0,1}#{1,3}|[0-9]{0,1}z {1,3}z[^=]z'b{0,2}k/g,
    JSON.parse(
      '["\'77\'-##", "\'_777\'-#", "\'_777\'-1#", "\'_777\'-a#", "1z  z7z\'bbk", "1z z7z\'bbk", "1z7 z7z\'bbk", "77\'-##", "x77\'-##", "z z7z\'bb", "z z7z\'bbk", "z z7z\'bbx"]',
    ),
  ],
  [
    /[ab]+b[\u00e0-\u00ff]\S{1,3}bé/gm,
    JSON.parse(
      '["abbaab\\u00e9", "abbab\\u00e9", "abb\\u00fcab\\u00e9", "ba\\u00fc:b\\u00e9", "bb--:ab\\u00e9", "bb-:ab\\u00e9", "bbab\\u00e97-b", "bbab\\u00e97-b-", "bbab\\u00e97-b\\u00e9", "bb\\u00fc-:ab\\u00e9", "bb\\u00fc:b\\u00e9", "b\\u00fc:b\\u00e9"]',
    ),
  ],
  [
    /(?:1*-{3}|q??|K??é{1,3}z{1,3}){0,2}[zq]+7=s?K {3}/,
    JSON.parse(
      '["1---qzqq7=sK   ", "1--qzqq7=sK   ", "1-b-qzqq7=sK   ", "11---z7=sK   ", "11--z7=sK   ", "11x--z7=sK   ", "qqz7=sK  ", "qqz7=sK   ", "qqz7=sK  x", "qz7=K   ", "qz7K   ", "qz7aK   "]',
    ),
  ],
  [
    /.+?\bk(7\u2502|=?)\xe9[zq]+-/m,
    JSON.parse(
      '["-qak:\\u00e9q-", "-qak=\\u00e9q-", "-qak\\u00e9q-", "7ak7\\u2502\\u00e9-", "7ak7\\u2502\\u00e97-", "7ak7\\u2502\\u00e9z-", "7k7\\u2502\\u00e9q", "7k7\\u2502\\u00e9q-", "7k7\\u2502\\u00e9qx", "q77k7\\u25027zzz-", "q77k7\\u2502zzz-", "q77k7\\u2502\\u00e9zzz-"]',
    ),
  ],
  [
    /q+?:b+-{1,3}'7((?:\1){1,3} |q{0,2})K|ék'??K7a7q/,
    JSON.parse(
      '["q:bb---\'7 K", "q:bbb\'7qK", "q:bbb-\'7qK", "q:bbb---\'7 K", "q:bbbb\'7qK", "q:bbz---\'7 K", "\\u00e9k\'K7a7q", "\\u00e9k\'Ka7q", "\\u00e9k\'Kaa7q", "\\u00e9kK7a7q", "\\u00e9kaK7a7q"]',
    ),
  ],
  [
    /1(?:[Kk]{0,1}.(?<!7*?)|\d+\w{0,1})??sK[^=]?e{2}|(?:b(?:.|a{1,3}|.)?){3}7bsbe{3}/g,
    JSON.parse(
      '["17Kee", "17sKee", "17zKee", "1sKe", "1sKe7", "1sKee", "baaab7bsbeee", "bbaaab7bsbeee", "bqb:b77bs-eee", "bqb:b77bsbeee", "bqb:b77bseee", "zbaaab7bsbeee"]',
    ),
  ],
  [
    /='#+?  ([Kk]??q{3}|[^=]??|\b(?:.))/imsu,
    JSON.parse(
      '["=\'#  ", "=\'#   ", "=\'#  KqQq", "=\'#  q", "=\'#  z", "=\'# KqQq", "=\'### ", "=\'###  ", "=\'###a ", "=\'#- KqQq", "=\'#b  "]',
    ),
  ],
  [
    /=+?b(?:.+)?[0-9](?<=.{0,2})K\u00e9|z{1,3}[Kk]\u00e9{1,3}={2}|s{2}[0-9]{1,3}zq $/im,
    JSON.parse(
      '["===bb1K", "===bb1K7", "===bb1K\\u00e9", "Zk==", "Zka==", "Zk\\u00e9==", "sS1ZQ", "sS1ZQ ", "sS1ZQa", "zk:\\u00e9\\u00c9==", "zk\\u00c9\\u00e9\\u00c9==", "zk\\u00e9\\u00c9=="]',
    ),
  ],
  [/\Sk??/, JSON.parse('["", "-", "7", "77", "7k", "a"]')],
  [
    /1{1,3}\s*?b{0,1}\w+.?-K{0,1}/g,
    JSON.parse(
      '["1 \\t a -", "1 \\ta -", "1 \\taa -", "11\\t \\tb--K", "11\\t \\tb-K", "11\\t \\tbZ-K", "11 \\taa -K", "11 \\taa-K", "11 \\taax-K", "111ba-", "11ba-", "1x1ba-"]',
    ),
  ],
  [
    /(?!b?(?:\b-b{0,2}|zz\S{0,2})?)zab\/.{3}/gim,
    JSON.parse(
      '["ZAB/-:", "ZAB/:-:", "ZAB/a-:", "ZAb/a-", "ZAb/a7-", "ZAb/aa-", "ZaB/-7x", "ZaB/7x", "ZaB/a7x", "zAb/:-q", "zAb/::q", "zAb/:q"]',
    ),
  ],
  [
    /(?:s(q{3}(?:\1){0,2})(?:\d{3})|[Kk]+|-??)(?=[a-z]?)'éb[^a-z]?(\/?(?!#+)|(?:[^' >][\u00e0-\u00ff][0-9]??|(?:\1){2}b{3}(?:\1)|\xe9??1{3})?((?:\1).|[a-z]{0,2}){2}){1,3}(?:\S|\w?q{0,2}.{3}){0,2}|7?b71{1,3}[a-z0-9-]{0,2}((?:(?:\2)| ?|=.(?:\1)))|e(e(?:[0-9])|[\u00e0-\u00ff]??){0,2}s{0,2}7(?:b[zq]?(?<!b\b)|#{0,2}1{1,3}|.:{0,2}){0,2}/,
    JSON.parse(
      '["-\'b-/", "-\'bb-/", "-\'\\u00e97-qs/ax q", "-\'\\u00e9:7-qs/ax q", "-\'\\u00e9b-/", "-\'\\u00e9b7-qs/ax q", "KK\'\\u00e9b 111abbazk-111s-", "KK\'\\u00e9b 111abbbzk-111s-", "KK\'\\u00e9b 111abbzk-111s-", "b71", "b717", "b71z"]',
    ),
  ],
  [
    /[zq]{0,1}b(?=1+:)z[^' >]?\/*?/iu,
    JSON.parse('["b", "bZ", "ba", "qb", "qb-", "qb///", "qbZ", "qbZ///", "qbb///", "zBz:-/", "zBz:/", "zBz://"]'),
  ],
  [
    /^(1[ab]{2})e':[a-z]{0,2}/i,
    JSON.parse(
      '["1-aE\':e", "17ae\':s", "1a-e\':s", "1aE\':e", "1aaE\':e", "1aae\':s", "1abe\':s", "1ae\':s", "1bb\':z", "1bbE\':z", "1bbb\':z"]',
    ),
  ],
  [/bz{2}zs[0-9]?/, JSON.parse('[":zzzs", "b-zzs", "bazzs", "bzzs", "bzzz7", "bzzz77", "bzzzs", "bzzzs7", "zzzs"]')],
  [
    /1#e{0,1}|=(?:((?:\1)|e{0,1}b{0,2}))?1[a-z]sa?a/i,
    JSON.parse('["1#", "1#7", "1#E", "=1:sa", "=1bsa", "=1sa", "=EB1kA", "=EB1kaA", "=EB1ksA"]'),
  ],
  [
    /q?=\w(?![Kk]) b1??|sb\bb??={2}| aé#/y,
    JSON.parse('[" :\\u00e9#", " a\\u00e9", " a\\u00e9#", " a\\u00e9z", " \\u00e9#"]'),
  ],
  [
    /7{3}((?:7?|[a-z0-9-]{3}\/?):s??|(?:s* {2}|7*[^=]{0,1}|\/{3}K{2}).1|(?:[^' >]??)){0,2}s(?<=\xe9[0-9])(b){3}s\s?$/,
    JSON.parse(
      '["77-777-1sbbbs", "777-777-1sbbbs", "777///KKx1abbbs", "777///KKx1bbbs", "777///KKx1sbbbs", "777s7bbs", "777sbbas", "777sbbbs", "777sbbs", "b77-777-1sbbbs"]',
    ),
  ],
  [/(?<!'*[^=]*?)1??#?\b7(?<=z{1,3})$/m, JSON.parse('["", "#7", "-7", "1#", "1#-", "1#7", "17", "7"]')],
  [
    /-{1,3}-+?[a-z]*?\/[^' >](?:(1{0,1} )([\u00e0-\u00ff]e)|K{0,2}={1,3}k|z{2}[\u00e0-\u00ff]?){1,3}/giu,
    JSON.parse(
      '["------s/bzzK==K", "------sb/bzzK==K", "------sz/bzzK==K", "-----za/b1 \\u00fce", "----eba/-ZZ \\u00e9eK=k", "----za/b1 \\u00fce", "---7-za/b1 \\u00fce", "---eba/-ZZ \\u00e9eK=k", "---zek/aZZ\\u00fc1 \\u00e9E", "---zek/aZ\\u00fc1 \\u00e9E", "---zek/axZ\\u00fc1 \\u00e9E", "--z-eba/-ZZ \\u00e9eK=k"]',
    ),
  ],
  [
    /b ??qa+é(#{0,1}){3}k*[ab]|'-:=.7?/y,
    JSON.parse(
      '[" qaa\\u00e9kkkb", "\'-: 7", "\'-:-", "\'-:- 7", "\'-::-", "\'-:= 7", "\'-:=-", "7 qaa\\u00e9kkkb", "b qaa\\u00e9kkkb", "bqaaa\\u00e9##kkb", "bqaaa\\u00e9##kkkb", "bqaaa\\u00e9##zkkb"]',
    ),
  ],
  [
    /[ab]{0,2} \xe91:(?:q+.7?|(?:q)?\d|q+k)?\s?|'?b{0,1}a??/msy,
    JSON.parse(
      '["", "\'", "\'a", "\'ba", "\'x", "ab \\u00e91:qqq:", "ab \\u00e91bqqq:", "ab \\u00e91qqq:", "ba", "xba"]',
    ),
  ],
  [
    /\u00e9\s+?\u00e9{0,2}q(e*?\u00e9??|#{3}|(?:'{2}|\w{3}k))?k{0,1}\xe9??|az((?!k{0,2})|7{1,3}#)?#{0,2}K\w{3}./i,
    JSON.parse(
      '[" \\u00c9Q\'\'k\\u00e9", ": \\u00c9Q\'\'k\\u00e9", "az##kaZ_-", "az##ka_-", "az##kaz_-", "azk_a-:", "azk_a7:", "azk_a:", "\\u00c9   \\u00e9\\u00e9beeek\\u00c9", "\\u00c9   \\u00e9\\u00e9eeek\\u00c9", "\\u00c9   \\u00e9\\u00e9qeeek\\u00c9", "\\u00c9 \\u00c9Q\'\'k\\u00e9"]',
    ),
  ],
  [
    /kaz{2}a/i,
    JSON.parse('[":AzZA", "AzZA", "KAZA", "KAZZA", "KAaZA", "KAzZA", "KAza", "KAzza", "kaZa", "kaZxa", "kaZza"]'),
  ],
  [
    /(?:q)?7a7s{0,2}/iu,
    JSON.parse('["77A7sS", "7A7sS", "7a7", "7a7Ss", "7aSs", "a7", "q7A7sS", "q7a", "q7a7", "q7a:", "xa7"]'),
  ],
  [
    / q*?(.[^a-z]e|.*?q)?#?'/m,
    JSON.parse(
      '[" bq\'", " q#\'", " q\'", " qbKe#\'", " qq\'", " qx\'", " qx:\'", " qxq\'", "7qbKe#\'", "aq#\'", "q#\'", "qbKe#\'"]',
    ),
  ],
  [
    /sK[ab]*(?:q?'?|b*)\/{3}|b-|k[^' >]?((?:q?.:{0,1})\d?)(7{0,1}(K{2}k{1,3}(?:\3){1,3}){2}){3}'\/{0,1}1/,
    JSON.parse(
      '["kq:1KKkkKKkkKKkk7KKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkKKkkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkk\'/1", "kq:1KKkkKKkkKKkk7KKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKbkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkKKkkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkk\'/1", "kq:1KKkkKKkkKKkk7KKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkKKkkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkk\'/1", "kq:7KKkkKKkkKKkkKKkk7KKkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkKKkkKKkkKKkkKKkkKKkkKKkkKKkKKkkKKkkKKkkKKkkKKkkKKkk7KKkKKkkKKkKKkkKKkkKKkkKKkkKKkkKKkkKKkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkKKkkKKkkKKkkKKkkKKkkKKkkKKkKKkkKKkkKKkkKKkkKKkkKKkkKKkkkKKkKKkkKKkKKkkKKkkKKkkKKkkKKkkKKkkKKkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkKKkkKKkkKKkkKKkkKKkkKKkkKKkKKkkKKkkKKkkKKkkKKkkKKkkKKkKKkkKKkKKkkKKkkKKkkKKkkKKkkKKkkKKkKKkkKKkkKKkkKKkkKKkk7KkkKKkkKKkKKkkKKkkKKkkKKkkKKkkKKkkKKkKKkkKKkkKKkkKKkkKKkkKKkk\'/1", "kq:7KKkkKKkkKKkkKKkk7KKkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkKKkkKKkkKKkkKKkkKKkkKKkkKKkKKkkKKkkKKkkKKkkKKkkKKkk7KKkKKkkKKkKKkkKKkkKKkkKKkkKKkkKKkkKKkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkKKkkKKkkKKkkKKkkKKkkKKkkKKkKKkkKKkkKKkkKKkkKKkkKKkkKKkkkKKkKKkkKKkKKkkKKkkKKkkKKkkKKkkKKkkKKkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkKKkkKKkkKKkkKKkkKKkkKKkkKKkKKkkKKkkKKkkKKkkKKkkKKkkKKkKKkkKKkKKkkKKkkKKkkKKkkKKkkKKkkKKkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkKKkkKKkkKKkkKKkkKKkkKKkkKKkKKkkKKkkKKkkKKkkKKkkKKkk\'/1", "kq:7KKkkKKkkKKkkKKkk7KKkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkKKkkKKkkKKkkKKkkKKkkKKkkKKkKKkkKKkkKKkkKKkkKKkkKKkk7KKkKKkkKKkKKkkKKkkKKkkKKkkKKkkKKkkKKkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkKKkkKKkkKKkkKKkkKKkkKKkkKKkKKkkKKkkKKkkKKkkKKkkKKkkKKkkkKKkKKkkKKkKKkkKKkkKKkkKKkkKKkkKKkkKKkKKkkKKkkKKkkKKkkKKkkKKkkKKkkKKkKKkkKKkkKKkkKKkkKKkkKKkkKKkKKkkKKkkKKkkKKkkKKkkKKkkKKkKKkkKKkKKkkKKkkKKkkKKkkKKkkKKkkKKkKKkkKKkkKKkkKKkkKKkkKkkKKkkKKkKKkkKKkkKKkkKKkkKKkkKKkkKKkKKkkKKkkKKkkKKkkKKkkKKkk\'/1", "sKabb//", "sKabb///", "sKabbz//", "sKbb//", "sKbb///", "sKbb/z/"]',
    ),
  ],
  [/(?![a-z0-9-])#ee/im, JSON.parse('["#-E", "#E", "#EE", "#e", "#eE", "#ee", "#ez", "EE", "ee", "zEE", "zee"]')],
  [
    /[ab]*?(?=s??)..?\b-|\s{1,3} \/=(?:K|\b.|s?)(?:\w??)?7/s,
    JSON.parse(
      '["\\t  /=q", "\\t  /=q7", "    /=:-7", "    /=:7", "    /=:_7", "  /=7", "  /=77", "  /=s7", "b -", "b-", "bb-"]',
    ),
  ],
  [
    /7\w*?z{1,3}ak[^' >]{2}/,
    JSON.parse(
      '["7ZZzzzakb", "7ZZzzzakb-", "7ZZzzzakb=", "7_zak77", "7_zk77", "7_zzk77", "7bzakb7", "7zak-", "7zak--", "7zakb7", "7zzakb7"]',
    ),
  ],
  [
    /((?:(?:\1))?)a[a-z0-9-]*?q.+?(?:e{0,1}=b??|\s{0,2}.?\/?)1?|(?:-[Kk]?)(z{0,2})K7k?(?:'(?:7.{1,3}|.?)??[Kk]|(?:\1)){0,1}|[0-9]?Kk={0,1}[ab]?7{0,2}/g,
    JSON.parse(
      '["-K7zK7", "-KzK7", "-KzzK7", "1Kk7", "Kk7", "Kk=b", "Kk=b-", "Kk=b7", "a77q xe1", "a77q xe71", "a77q xe=1", "zKk7"]',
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
