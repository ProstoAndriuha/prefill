const app = require("node:module").createRequire(require.resolve("../prefill-notes/apps/notes-web/package.json"));
const { zipSync, strToU8 } = app("fflate");
const { PDFDocument, StandardFonts, rgb } = app("pdf-lib");
const story = [
  "The station stands where the river narrows. At low water a line of old pilings appears, each one leaning a little farther toward the sea.",
  "A tidal channel shifts with each change in discharge. To chart it just once is to mistake a moment for a permanent feature of the coast.",
  "We came down the path before sunrise with the sounding pole and a roll of tracing paper. At the foot of the steps the last of the outgoing tide had gathered the eelgrass into long ribbons.",
  "The wind dropped. On the far bank the reeds stood upright again and a heron stepped from the shallows. Someone on the bridge called out the time.",
  "By noon the marks on our map were beginning to make sense. What looked like a single channel in winter was now two narrow passages with a pale island between them.",
  "Each survey starts from the same brass pin in the wall of the boat shed. From there a tape runs out to a second point on the shingle, just above the reach of an ordinary tide.",
  "A pencil mark at the waterline, a measurement and a time. Over the next four hours our little column of figures grew long enough to tell the story of the morning.",
];
function novel(name, { fixed = false, rtl = false } = {}) {
  const headings = rtl ? ["المصب", "المد والجزر", "ملاحظات"] : ["The estuary", "Reading the tide", "Field observations"];
  const chapters = headings.map(
    (h, i) =>
      '<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><link rel="stylesheet" href="style.css"/><meta name="viewport" content="width=720,height=960"/></head><body dir="' +
      (rtl ? "rtl" : "ltr") +
      '">' +
      (fixed
        ? '<div class="poster"><p>FIELD PLATE　/　0' +
          (i + 1) +
          "</p><h1>" +
          h +
          "</h1><p>" +
          story[i] +
          '</p><div class="chart">01　 Low water<br/>02　 Salt marsh<br/>03　 High water</div></div>'
        : "<h1>" +
          h +
          "</h1>" +
          (rtl
            ? "<p>عند الفجر عاد البحر إلى الشاطئ. وقفنا نراقب حركة الأمواج ونرسم خط الماء على الخريطة.</p>".repeat(18)
            : story
                .map(
                  (t, n) =>
                    '<p class="' +
                    (n === 0 ? "lead" : "body") +
                    '">' +
                    t +
                    (n === 0 ? '<a epub:type="noteref" href="#note"><sup>1</sup></a>' : "") +
                    "</p>",
                )
                .join("") +
              '<table><tr><th>Station</th><th>Depth</th></tr><tr><td>North bank</td><td>3.8 m</td></tr></table><aside id="note">1. The first pilings date from the winter survey of 1912.</aside>')) +
      '<img src="https://example.invalid/tracker.png"/><script>throw Error("untrusted")</script></body></html>',
  );
  const files = {
    mimetype: "application/epub+zip",
    "META-INF/container.xml": '<container><rootfiles><rootfile full-path="OEBPS/content.opf"/></rootfiles></container>',
    "OEBPS/content.opf":
      '<package xmlns:dc="http://purl.org/dc/elements/1.1/"><metadata><dc:title>' +
      name +
      "</dc:title><dc:creator>June Reyes</dc:creator><dc:language>" +
      (rtl ? "ar" : "en") +
      "</dc:language>" +
      (fixed ? '<meta property="rendition:layout">pre-paginated</meta>' : "") +
      '</metadata><manifest><item id="nav" properties="nav" href="nav.xhtml"/>' +
      chapters.map((_, n) => '<item href="c' + n + '.xhtml" id="ch' + n + '"/>').join("") +
      '</manifest><spine page-progression-direction="' +
      (rtl ? "rtl" : "ltr") +
      '">' +
      chapters.map((_, n) => '<itemref idref="ch' + n + '"/>').join("") +
      "</spine></package>",
    "OEBPS/nav.xhtml":
      "<html><body><nav>" + headings.map((h, n) => '<a href="c' + n + '.xhtml">' + h + "</a>").join("") + "</nav></body></html>",
    "OEBPS/style.css":
      ".lead {font-style:italic;font-size:1.16em} h1{letter-spacing:.04em;font-size:2em}.body{text-indent:1.5em} .poster{position:absolute;top:0;left:0;width:720px;height:960px;background-color:#a9d2cb;color:#163e46;padding:65px;font-family:Georgia;font-size:26px}.poster h1{font-size:72px;line-height:1.05;margin:60px 0}.chart{position:absolute;top:560px;left:65px;background-color:#163e46;color:white;width:590px;padding:46px;line-height:2} p{background-image:url(https://example.invalid/test)}",
  };
  chapters.forEach((c, i) => (files["OEBPS/c" + i + ".xhtml"] = c));
  return {
    name: name + ".epub",
    mimeType: "application/epub+zip",
    buffer: Buffer.from(zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)])))),
  };
}
async function paper(count = 12) {
  const doc = await PDFDocument.create(),
    serif = await doc.embedFont(StandardFonts.TimesRoman),
    sans = await doc.embedFont(StandardFonts.Helvetica);
  doc.setTitle("Coastal Atlas");
  doc.setAuthor("Field Survey Office");
  for (let i = 0; i < count; i++) {
    const p = doc.addPage([540, 720]);
    const ink = rgb(0.08, 0.22, 0.25),
      aqua = rgb(0.73, 0.86, 0.83);
    p.drawRectangle({ x: 0, y: 0, width: 540, height: 720, color: rgb(0.98, 0.97, 0.94) });
    if (i !== 1) {
      p.drawText(
        "FIELD SURVEY OFFICE      /      COASTAL ATLAS                                                    " +
          String(i + 1).padStart(2, "0"),
        { x: 45, y: 675, size: 9, font: sans, color: ink },
      );
      p.drawText(i ? "Channel sections" : "The tidal basin", { x: 45, y: 593, size: 39, font: serif, color: ink });
      p.drawText("Water depth and the movement of sediment along the eastern shore.", {
        x: 46,
        y: 558,
        size: 14,
        font: serif,
        color: ink,
      });
      p.drawText(story[2] + " " + story[3], { x: 46, y: 201, size: 13, lineHeight: 19, maxWidth: 446, font: serif, color: ink });
    }
    p.drawRectangle({ x: 45, y: 250, width: 450, height: 260, color: aqua });
    for (let j = 0; j < 24; j++)
      for (let k = 0; k < 45; k++) {
        const y = (n) => 267 + j * 9 + Math.sin(n / 5 + j / 7) * 15 + Math.sin(n / 9) * 10;
        p.drawLine({
          start: { x: 45 + k * 10, y: y(k) },
          end: { x: 55 + k * 10, y: y(k + 1) },
          thickness: j % 6 === 0 ? 1.2 : 0.36,
          color: ink,
        });
      }
  }
  return { name: "Coastal Atlas.pdf", mimeType: "application/pdf", buffer: Buffer.from(await doc.save()) };
}
module.exports = { novel, paper };
