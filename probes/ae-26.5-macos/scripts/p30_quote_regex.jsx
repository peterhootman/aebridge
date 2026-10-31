#include "evidence.jsx"
// p30_quote_regex: AEB.quote skips its character loop when a regex says a string needs no escape, so a character the regex misses would
// go into the export raw. This asks the regex about every code unit below 0x1000, the ends of the BMP and the two line separators, alone
// and inside a string, and compares every answer with the rule. Touches no comp. Run with `aeb probe run p30_quote_regex`, alone.
(function () {
  PROBE.begin("p30_quote_regex");
  try {
    $.evalFile(new File(PROBE.dataDir + "/../../../runtime/lib/aeb-stringify.jsx"));
    var re = AEB.QUOTE_NEEDS_ESCAPE, codes = [], c, i, ch, want, wrong = [], checked = 0, q, pad = "";
    PROBE.add("source", String(re));
    for (i = 0; i < 0x1000; i++) codes.push(i);
    codes.push(0x2028, 0x2029, 0xd800, 0xdbff, 0xdc00, 0xdfff, 0xfeff, 0xfffd, 0xffff);
    for (i = 0; i < 250; i++) pad += "a";
    for (i = 0; i < codes.length; i++) {
      c = codes[i];
      ch = String.fromCharCode(c);
      want = c < 0x20 || c > 0x7e || c === 0x22 || c === 0x5c;
      checked += 3;
      if (re.test(ch) !== want) wrong.push([c, "alone"]);
      if (re.test("ab" + ch + "cd") !== want) wrong.push([c, "inside"]);
      if (re.test(pad + ch) !== want) wrong.push([c, "end"]);
    }
    PROBE.add("checked", checked);
    PROBE.add("wrong", wrong.slice(0, 40));
    PROBE.add("wrong_count", wrong.length);
    q = [AEB.quote("plain name"), AEB.quote("a\"b\\c"), AEB.quote("tab\there"), AEB.quote("caf" + String.fromCharCode(0xe9)), AEB.quote(String.fromCharCode(0x7f))];
    PROBE.add("samples", q);
  } catch (e) { PROBE.err("main", e); }
  PROBE.end();
})();
