import { useMemo, useRef, useState, type ReactNode } from "react";
import type { VaultState } from "../engine/types";
import {
  searchHistory,
  searchPatterns,
  type HistorySearchHit,
} from "../history/history-search";
import { caseLabel } from "../engine/case-lifecycle";
import { formatRevisionNumber } from "../engine/vault-service";
import { plural } from "../utils/format";
import { Notice } from "./ui";

/** A short piece of a long note, with every word that is found in it. */
function excerpt(text: string, patterns: RegExp[]) {
  const found = patterns
    .map((pattern) => pattern.exec(text))
    .filter((match) => match !== null)
    .map((match) => [match.index, match.index + match[0].length])
    .sort((a, b) => a[0] - b[0]);
  const spans: number[][] = [];
  for (const [from, to] of found.length ? found : [[0, 0]]) {
    const last = spans.at(-1);
    if (last && to <= last[1]) continue;
    const start = Math.max(0, from - 40);
    const end = Math.max(to, start + (last ? 90 : 140));
    if (last && start <= last[1]) last[1] = end;
    else spans.push([start, end]);
  }
  // Cut only between whole characters: an emoji or an accented letter can be several units long.
  const characters = new Intl.Segmenter().segment(text);
  const pieces = spans.map(([start, end]) => {
    const tail = characters.containing(end - 1);
    return [
      characters.containing(start)?.index ?? 0,
      tail ? tail.index + tail.segment.length : text.length,
    ];
  });
  const body = pieces.map(([start, end]) => text.slice(start, end).trim()).join(" … ");
  return `${pieces[0][0] ? "…" : ""}${body}${pieces.at(-1)![1] < text.length ? "…" : ""}`;
}

function highlight(text: string, patterns: RegExp[]): ReactNode {
  if (!patterns.length) return text;
  const any = new RegExp(`(${patterns.map((pattern) => pattern.source).join("|")})`, "giu");
  return text
    .normalize("NFC")
    .split(any)
    .map((part, index) => (index % 2 ? <mark key={index}>{part}</mark> : part));
}

/** Search what people wrote in this project, and open the version a result belongs to. */
export function HistorySearch({
  state,
  onOpen,
}: {
  state: VaultState;
  onOpen: (hit: HistorySearchHit) => void;
}) {
  const [query, setQuery] = useState("");
  const box = useRef<HTMLInputElement>(null);
  const { hits, notSearched } = useMemo(() => searchHistory(state, query), [state, query]);
  const patterns = useMemo(() => searchPatterns(query), [query]);
  const searching = patterns.length > 0;
  const missed = [
    notSearched.versions.length
      ? `${notSearched.versions.map(formatRevisionNumber).join(", ")} could not be read`
      : "",
    notSearched.unnumberedVersions
      ? `${plural(notSearched.unnumberedVersions, "saved version")} could not be read`
      : "",
    notSearched.cases
      ? `${plural(notSearched.cases, "design case")} could not be read`
      : "",
    notSearched.unfinishedSaves
      ? `${plural(notSearched.unfinishedSaves, "unfinished save")} ${notSearched.unfinishedSaves === 1 ? "is" : "are"} not part of History`
      : "",
  ].filter(Boolean);
  // Said apart from "Not searched": the words of a damaged version may well have been searched.
  const damaged = notSearched.damaged
    ? `${plural(notSearched.damaged, missed.length ? "other record" : "record")} ${notSearched.damaged === 1 ? "is" : "are"} damaged.`
    : "";
  const leftOut = [missed.length ? `Not searched: ${missed.join("; ")}.` : "", damaged]
    .filter(Boolean)
    .join(" ");
  return (
    <div
      className="history-search"
      role="search"
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !query) return;
        event.preventDefault();
        setQuery("");
        box.current?.focus();
      }}
    >
      <label>
        <span>Search versions and notes</span>
        <input
          ref={box}
          className="file-picker-input"
          type="search"
          value={query}
          placeholder="Words from a name, note, reason or case"
          onChange={(event) => setQuery(event.target.value)}
        />
      </label>
      <p className="history-search-status muted small" role="status">
        {!searching
          ? ""
          : hits.length
            ? plural(hits.length, "result")
            : `No match in ${leftOut ? "what could be searched" : "version names, notes, reasons or case names"}.`}
      </p>
      {searching && leftOut ? (
        <Notice type="info">{leftOut} See Settings, under Troubleshooting.</Notice>
      ) : null}
      {searching && hits.length ? (
        <ul className="history-search-results" aria-label="Search results">
          {hits.map((hit) => (
            <li key={hit.key}>
              <button type="button" disabled={!hit.revisionId} onClick={() => onOpen(hit)}>
                <span className="history-search-where">
                  {hit.kind === "case"
                    ? `Design case${hit.hidden ? " · Hidden" : ""} · ${
                        hit.displayNumber === null
                          ? "no version to open"
                          : hit.ownVersion
                            ? `opens ${formatRevisionNumber(hit.displayNumber)}, its latest version`
                            : `opens ${formatRevisionNumber(hit.displayNumber)}, where it starts`
                      }`
                    : `${formatRevisionNumber(hit.displayNumber!)} · ${caseLabel(state, hit.branchId)}`}
                  {hit.damaged ? " · Damaged version" : ""}
                </span>
                <strong>{highlight(hit.title, patterns)}</strong>
                {hit.matches
                  .filter((match) => match.label !== "Version name" && match.label !== "Case name")
                  .map((match, index) => (
                    <span className="history-search-match" key={index}>
                      <span>{match.label}: </span>
                      {highlight(excerpt(match.text, patterns), patterns)}
                    </span>
                  ))}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
