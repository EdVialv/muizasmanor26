import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { toSummarySources } from "@/lib/objects/detail";
import ObjectSummarySection from "./ObjectSummarySection";

const sources = toSummarySources([
  { n: 2, title: "LĢIA Vietvārdu datubāze", url: null, accessed_on: null, note: null },
  {
    n: 1,
    title: "Vikipēdija – Medne",
    url: "https://lv.wikipedia.org/wiki/Medne",
    accessed_on: "2026-12-14",
    note: null,
  },
]);

describe("ObjectSummarySection", () => {
  it("lists references as links in number order, below the text", () => {
    render(
      <ObjectSummarySection
        object={{ summaryLv: "Pirmā rindkopa [1].\n\nOtrā [9].", summarySources: sources }}
      />,
    );
    const items = within(screen.getByRole("list")).getAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(within(items[0]!).getByRole("link", { name: "Vikipēdija – Medne" })).toHaveAttribute(
      "href",
      "https://lv.wikipedia.org/wiki/Medne",
    );
    expect(items[0]).toHaveTextContent("skatīts");
    expect(within(items[1]!).queryByRole("link")).toBeNull();
  });

  it("links a marker to its entry and leaves an unknown marker as text", () => {
    render(
      <ObjectSummarySection
        object={{ summaryLv: "Teksts [1] un [9].", summarySources: sources }}
      />,
    );
    expect(screen.getByRole("link", { name: "Avots 1" })).toHaveAttribute(
      "href",
      "#apraksta-avots-1",
    );
    expect(screen.queryByRole("link", { name: "Avots 9" })).toBeNull();
  });

  it("renders nothing without a summary", () => {
    const { container } = render(
      <ObjectSummarySection object={{ summaryLv: null, summarySources: sources }} />,
    );
    expect(container).toBeEmptyDOMElement();
  });
});

describe("toSummarySources", () => {
  it("drops malformed entries and unsafe links", () => {
    expect(toSummarySources("nav saraksts")).toEqual([]);
    expect(
      toSummarySources([
        null,
        { n: 0, title: "nulle" },
        { n: 1, title: " " },
        { n: 2, title: "Slikta saite", url: "javascript:alert(1)" },
      ]),
    ).toEqual([{ n: 2, title: "Slikta saite", url: null, accessedOn: null, note: null }]);
  });
});
