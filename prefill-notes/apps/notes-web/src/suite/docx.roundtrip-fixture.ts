export function roundTripDocument(dataUri: string) {
  return {
    type: "doc",
    content: [
      {
        type: "heading",
        attrs: { level: 2, borderBottom: "1px solid #2563eb", spaceBefore: "10pt", spaceAfter: "4pt" },
        content: [{
          type: "text",
          text: "Summary",
          marks: [{
            type: "docTextFormat",
            attrs: {
              fontFamily: "Georgia",
              fontSize: "10.5pt",
              color: "#1f2937",
              backgroundColor: "#ffff00",
              textTransform: "uppercase",
            },
          }],
        }],
      },
      {
        type: "paragraph",
        attrs: {
          lineHeight: "1.5",
          spaceBefore: "6pt",
          spaceAfter: "4pt",
          indentLeft: "24pt",
          firstLineIndent: "-12pt",
          backgroundColor: "#f3f4f6",
          tabSplit: true,
        },
        content: [
          { type: "text", text: "Staff Engineer", marks: [{ type: "bold" }, { type: "superscript" }] },
          { type: "tabStop", attrs: { align: "right" } },
          { type: "text", text: "2023–2026", marks: [{ type: "subscript" }] },
        ],
      },
      {
        type: "taskList",
        content: [
          { type: "taskItem", attrs: { checked: true }, content: [{ type: "paragraph", content: [{ type: "text", text: "Done task" }] }] },
          { type: "taskItem", attrs: { checked: false }, content: [{ type: "paragraph", content: [{ type: "text", text: "Open task" }] }] },
        ],
      },
      {
        type: "docImage",
        attrs: { src: dataUri, alt: "Tiny badge", width: 120, align: "center" },
      },
      { type: "pageBreak" },
      {
        type: "table",
        attrs: { borderStyle: "none" },
        content: [
          {
            type: "tableRow",
            content: [
              {
                type: "tableCell",
                attrs: { colwidth: [200], rowspan: 2, backgroundColor: "#eef2ff", verticalAlign: "middle" },
                content: [{ type: "paragraph", content: [{ type: "text", text: "Left" }] }],
              },
              {
                type: "tableCell",
                attrs: { colwidth: [400], colspan: 1 },
                content: [{ type: "paragraph", content: [{ type: "text", text: "Top Right" }] }],
              },
            ],
          },
          {
            type: "tableRow",
            content: [
              {
                type: "tableCell",
                attrs: { colwidth: [400] },
                content: [{ type: "paragraph", content: [{ type: "text", text: "Bottom Right" }] }],
              },
            ],
          },
        ],
      },
    ],
  };

}
