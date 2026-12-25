import type { ReactNode } from "react";
import { formatLatvianDate } from "@/lib/format/dates";
import type { ObjectDetail, SummarySource } from "@/lib/objects/detail";

/** Blank-line-separated text becomes paragraphs; only [n] markers are interpreted. */
function toParagraphs(text: string): string[] {
  return text
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.trim())
    .filter((paragraph) => paragraph.length > 0);
}

function sourceAnchor(n: number): string {
  return `apraksta-avots-${n}`;
}

/** Turns "[2]" into a link to entry 2 of the list, but only when that entry exists. */
function withSourceMarkers(text: string, known: ReadonlySet<number>): ReactNode[] {
  return text.split(/(\[\d+\])/).map((part, index) => {
    const marker = /^\[(\d+)\]$/.exec(part);
    if (!marker || !known.has(Number(marker[1]))) {
      return part;
    }
    return (
      <a key={index} href={`#${sourceAnchor(Number(marker[1]))}`} aria-label={`Avots ${marker[1]}`}>
        {part}
      </a>
    );
  });
}

function SourceItem({ source }: { source: SummarySource }) {
  const accessed = formatLatvianDate(source.accessedOn);
  const details = [source.note, accessed ? `skatīts ${accessed}` : null].filter(Boolean).join("; ");
  return (
    <li id={sourceAnchor(source.n)} value={source.n}>
      {source.url ? (
        <a href={source.url} rel="noopener noreferrer">
          {source.title}
        </a>
      ) : (
        source.title
      )}
      {details ? ` (${details})` : null}
    </li>
  );
}

/** The description, followed by its references as working links. */
export default function ObjectSummarySection({
  object,
}: {
  object: Pick<ObjectDetail, "summaryLv" | "summarySources">;
}) {
  const paragraphs = object.summaryLv ? toParagraphs(object.summaryLv) : [];
  if (paragraphs.length === 0) {
    return null;
  }
  const known = new Set(object.summarySources.map((source) => source.n));

  return (
    <section className="objectSection" aria-labelledby="object-summary">
      <h2 id="object-summary">Apraksts</h2>
      {paragraphs.map((paragraph, index) => (
        <p key={index} className="objectSummaryText">
          {withSourceMarkers(paragraph, known)}
        </p>
      ))}
      {object.summarySources.length > 0 ? (
        <>
          <h3 id="object-summary-sources" className="objectSummarySourcesTitle">
            Apraksta avoti
          </h3>
          <ol className="objectSummarySources" aria-labelledby="object-summary-sources">
            {object.summarySources.map((source) => (
              <SourceItem key={source.n} source={source} />
            ))}
          </ol>
        </>
      ) : null}
    </section>
  );
}
