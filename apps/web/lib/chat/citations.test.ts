import { describe, expect, it } from "vitest";
import { docCitationNumber, linkDocCitations } from "./citations";

const docs = [
  { n: 1, filename: "Report.pdf", page: 3 },
  { n: 2, filename: "Report.pdf", page: 4 },
  { n: 3, filename: "notes.md", page: null },
];

describe("linkDocCitations", () => {
  it("links a citation to the passage from that page", () => {
    expect(linkDocCitations("Revenue grew [Doc: Report.pdf, p.4].", docs)).toBe(
      "Revenue grew [Report.pdf · p.4](#doc-2).",
    );
    expect(linkDocCitations("See [Doc: report.pdf, page 3]", docs)).toBe("See [report.pdf · p.3](#doc-1)");
    expect(linkDocCitations("[Doc: notes.md]", docs)).toBe("[notes.md](#doc-3)");
    expect(linkDocCitations("[Doc: my_notes.md]", [{ n: 1, filename: "my_notes.md", page: null }])).toBe(
      "[my\\_notes.md](#doc-1)",
    );
  });

  it("leaves unknown files, unseen pages and code alone", () => {
    expect(linkDocCitations("[Doc: other.pdf, p.1]", docs)).toBe("[Doc: other.pdf, p.1]");
    expect(linkDocCitations("[Doc: Report.pdf, p.9]", docs)).toBe("[Doc: Report.pdf, p.9]");
    expect(linkDocCitations("`[Doc: Report.pdf, p.3]`", docs)).toBe("`[Doc: Report.pdf, p.3]`");
    expect(linkDocCitations("[Doc: Report.pdf, p.3]", [])).toBe("[Doc: Report.pdf, p.3]");
  });

  it("parses the anchor back", () => {
    expect(docCitationNumber("#doc-2")).toBe(2);
    expect(docCitationNumber("#src-2")).toBeNull();
    expect(docCitationNumber(undefined)).toBeNull();
  });
});
