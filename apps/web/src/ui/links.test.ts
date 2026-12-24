import { describe, expect, test } from "bun:test";

import { linksIn, type WordsLink } from "./links";

const HERE = "https://ahand.in";
const links = (text: string) => linksIn(text, HERE).filter((part): part is WordsLink => typeof part !== "string");
const texts = (text: string) => linksIn(text, HERE).map((part) => (typeof part === "string" ? part : `[${part.text}]`)).join("");

describe("links in a person's words", () => {
  test("an address written out with http or https is a link, shown as written, and the words round it stay", () => {
    expect(linksIn("Try https://gigbot.example/start and tell me.", HERE)).toEqual(["Try ", { text: "https://gigbot.example/start", href: "https://gigbot.example/start", own: false }, " and tell me."]);
    expect(links("http://plain.example")).toEqual([{ text: "http://plain.example", href: "http://plain.example/", own: false }]);
    expect(texts("two: https://a.example/x, then (https://b.example/y).")).toBe("two: [https://a.example/x], then ([https://b.example/y]).");
  });

  test("what the sentence puts after an address is the sentence's, and a bracket opened inside the address is the address's", () => {
    expect(links("See https://en.wikipedia.org/wiki/Hand_(disambiguation).")[0]!.text).toBe("https://en.wikipedia.org/wiki/Hand_(disambiguation)");
    expect(links("(see https://a.example/path)")[0]!.text).toBe("https://a.example/path");
    expect(links("«https://a.example/x?y=1»!")[0]!.text).toBe("https://a.example/x?y=1");
    expect(links("https://a.example/x...")[0]!.text).toBe("https://a.example/x");
  });

  test("an apostrophe inside an address is the address's, and one that starts an ending or closes a quote is not", () => {
    expect(texts("See https://en.wikipedia.org/wiki/Schindler's_List and https://a.example/dogs'_home/x.")).toBe("See [https://en.wikipedia.org/wiki/Schindler's_List] and [https://a.example/dogs'_home/x].");
    expect(texts("https://a.example's page, https://a.example/notes's end, https://a.example/7'yi")).toBe("[https://a.example]'s page, [https://a.example/notes]'s end, [https://a.example/7]'yi");
    expect(texts("['https://a.example/x','https://b.example/y']")).toBe("['[https://a.example/x]','[https://b.example/y]']");
  });

  test("the marks of Markdown round an address are not the address's", () => {
    expect(texts("**https://a.example/x** and *https://a.example*, **https://a.example/y**.")).toBe("**[https://a.example/x]** and *[https://a.example]*, **[https://a.example/y]**.");
    expect(texts("[https://a.example/x](https://a.example/x) [notes](https://b.example/y)")).toBe("[[https://a.example/x]]([https://a.example/x]) [notes]([https://b.example/y])");
    expect(links("https://a.example/a*b")[0]!.text).toBe("https://a.example/a*b");
  });

  test("a message of many thousand closing marks is read at once, not in seconds", () => {
    for (const marks of [")", "]", "}", ".)", "()", "*", "'a", "]("]) {
      const text = `https://a.example/x${marks.repeat(30_000 / marks.length)}`;
      expect(linksIn(text, HERE).map((part) => (typeof part === "string" ? part : part.text)).join("") === text, marks).toBe(true);
    }
    expect(texts("(a https://a.example/x_(y)). [https://a.example/z[1]], {https://a.example/{id}}")).toBe("(a [https://a.example/x_(y)]). [[https://a.example/z[1]]], {[https://a.example/{id}]}");
    // A host of many thousand characters the words run on from, which is no host.
    for (const run of ["a—", "aб"]) expect(linksIn(`https://${run.repeat(25_000)}.x`, HERE)).toHaveLength(1);
    // Counted anew at each mark, one such message took five seconds and more; counted once, a few milliseconds.
  }, 2_000);

  test("nothing else is a link: other schemes, bare domains, mail, a word for a host", () => {
    for (const text of ["javascript:alert(1)", "data:text/html,<b>x</b>", "ahand.in/h/7", "www.example.com", "mailto:a@b.example", "ftp://files.example/x", "file:///etc/passwd", "https://localhost/x", "https://intranet/x", "https://", "HTTPS:/one-slash.example"]) expect(links(text), text).toEqual([]);
    expect(linksIn("javascript:https://x.example", HERE)).toEqual(["javascript:", { text: "https://x.example", href: "https://x.example/", own: false }]);
  });

  test("an address that shows one place and leads to another is no link at all", () => {
    for (const text of [
      "https://ahand.in@evil.example/claim", // a name before the host
      "https://ahand.in:pass@evil.example/",
      "https://@evil.example/",
      "https://ahand.in\\@evil.example/", // a backslash browsers read as a slash
      "https://evil.example\\.ahand.in/",
      "https://ahand.in\u200b.evil.example/", // a zero-width space inside
      "https://ahand.in/\u202egnp.exe", // a direction override inside
      "https://aha\u00adnd.in/", // a soft hyphen inside
      "https://ahand.in/\u0000x",
    ])
      expect(links(text), JSON.stringify(text)).toEqual([]);
  });

  test("the host shown is the host the browser goes to: look-alike letters as punycode, numbers as the browser reads them", () => {
    // Cyrillic а, р and е in "apple".
    const fake = links("https://\u0430\u0440\u0440l\u0435.com/login")[0]!;
    expect(fake.text).toMatch(/^https:\/\/xn--[a-z0-9-]+\.com\/login$/);
    expect(fake.text).not.toMatch(/[^\x00-\x7f]/);
    expect(fake.href).toBe(fake.text);
    expect(links("https://пример.рф/путь")[0]!.text).toBe("https://xn--e1afmkfd.xn--p1ai/путь");
    // A number in another notation is shown as the address it is.
    expect(links("http://0x7f.0.0.1/admin")[0]!.text).toBe("http://127.0.0.1/admin");
    expect(links("https://2130706433/")[0]!.text).toBe("https://127.0.0.1/");
    expect(links("https://Example.COM:443/A")[0]!.text).toBe("https://example.com/A");
    // Only the case differs: left as written.
    expect(links("https://GitHub.com/x")[0]!.text).toBe("https://GitHub.com/x");
    expect(links("HTTPS://a.example/")[0]!.text).toBe("https://a.example/");
  });

  test("an address of this site is its own, and its link is the path alone, with what follows #", () => {
    expect(links("https://ahand.in/h/7#k7-xyz")).toEqual([{ text: "https://ahand.in/h/7#k7-xyz", href: "/h/7#k7-xyz", own: true }]);
    expect(links("https://ahand.in")).toEqual([{ text: "https://ahand.in", href: "/", own: true }]);
    // Another host of the same name, or the same name on http, is another site.
    expect(links("https://www.ahand.in/x")[0]!.own).toBe(false);
    expect(links("http://ahand.in/x")[0]!.own).toBe(false);
    expect(links("https://ahand.in.evil.example/x")[0]!).toEqual({ text: "https://ahand.in.evil.example/x", href: "https://ahand.in.evil.example/x", own: false });
  });

  test("an address of this site whose path a browser would read as another host is no link", () => {
    for (const text of ["https://ahand.in//evil.example/log-in", "https://ahand.in/.//evil.example/claim", "https://ahand.in/x/..//evil.example/", "https://ahand.in///evil.example"]) expect(linksIn(text, HERE), text).toEqual([text]);
    // Two slashes further on, or at another site, lead where they are shown to.
    expect(links("https://ahand.in/h//7")[0]!.href).toBe("/h//7");
    expect(links("https://a.example//b.example/x")[0]!.href).toBe("https://a.example//b.example/x");
  });

  test("words written straight after an address stay words: a link ends at their first stop, bracket or quote", () => {
    expect(texts("解决了，写在https://notes.example。密码是七二三。 详情见https://notes.example/fix，谢谢")).toBe("解决了，写在[https://notes.example]。密码是七二三。 详情见[https://notes.example/fix]，谢谢");
    expect(texts("「https://a.example/x」です、https://b.example/y（済）")).toBe("「[https://a.example/x]」です、[https://b.example/y]（済）");
    expect(texts("“https://a.example/x”很好 https://a.example/y……谢谢 https://a.example/z؟")).toBe("“[https://a.example/x]”很好 [https://a.example/y]……谢谢 [https://a.example/z]؟");
    // Letters of another script inside a path are the path's.
    expect(texts("https://ja.wikipedia.org/wiki/日本_(曖昧さ回避)")).toBe("[https://ja.wikipedia.org/wiki/日本_(曖昧さ回避)]");
  });

  test("a host the words run on from is no link, and the words stay as written; a host in another script is still one", () => {
    for (const text of ["記事はhttps://a.exampleです", "https://a.example에서 봤어요", "https://a.example—спасибо", "https://a.example的密码是abc.de/x", "https://a.exampleпароль"]) expect(linksIn(text, HERE), text).toEqual([text]);
    expect(links("https://例え.テスト/x")[0]!.text).toBe("https://xn--r8jz45g.xn--zckzah/x");
    expect(links("https://münchen.example/x")[0]!.text).toBe("https://xn--mnchen-3ya.example/x");
    expect(links("https://a.vermögensberater/x")[0]!.text).toBe("https://a.xn--vermgensberater-ctb/x");
  });

  test("a file of this site is no screen of the app: its address is a link out, whole", () => {
    for (const path of ["/exit.html", "/ahand.html", "/paper/ahand-whitepaper-0.1-en.pdf", "/exit.html?x=1#y"]) expect(links(`${HERE}${path}`)).toEqual([{ text: `${HERE}${path}`, href: `${HERE}${path}`, own: false }]);
    // A dot after the path is no file's.
    expect(links("https://ahand.in/4?d=a.b#k.l")[0]!.href).toBe("/4?d=a.b#k.l");
  });

  test("words with no address in them come back whole", () => {
    expect(linksIn("Café Lumen, two minutes from the station.", HERE)).toEqual(["Café Lumen, two minutes from the station."]);
    expect(linksIn("", HERE)).toEqual([]);
  });
});
