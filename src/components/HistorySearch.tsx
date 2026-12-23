import { useMemo, useState, type ReactNode } from "react";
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

/** A short piece of a long note, around the first word found in it. */
function excerpt(text: string, patterns: RegExp[]) {
  const found = patterns
    .map((pattern) => text.search(pattern))
    .filter((index) => index >= 0);
  const start = Math.max(0, (found.length ? Math.min(...found) : 0) - 40);
  const end = start + 140;
  return `${start ? "…" : ""}${text.slice(start, end).trim()}${end < text.length ? "…" : ""}`;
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
  const { hits, notSearched } = useMemo(() => searchHistory(state, query), [state, query]);
  const patterns = useMemo(() => searchPatterns(query), [query]);
  const searching = patterns.length > 0;
  const missed = [
    notSearched.versions.length
      ? `${notSearched.versions.map(formatRevisionNumber).join(", ")} could not be read`
      : "",
    notSearched.cases
      ? `${plural(notSearched.cases, "design case record")} could not be read`
      : "",
    notSearched.unfinishedSaves
      ? `${plural(notSearched.unfinishedSaves, "unfinished save")} ${notSearched.unfinishedSaves === 1 ? "is" : "are"} not part of History`
      : "",
  ].filter(Boolean);
  return (
    <div className="history-search" role="search">
      <label>
        <span>Search versions and notes</span>
        <input
          className="file-picker-input"
          type="search"
          value={query}
          placeholder="Words from a name, note, reason or case"
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Escape" || !query) return;
            event.preventDefault();
            setQuery("");
          }}
        />
      </label>
      <p className="history-search-status muted small" role="status">
        {!searching
          ? ""
          : hits.length
            ? plural(hits.length, "result")
            : `No match in ${missed.length ? "what could be searched" : "version names, notes, reasons or case names"}.`}
      </p>
      {searching && missed.length ? (
        <Notice type="info">
          Not searched: {missed.join("; ")}. See Settings, under Troubleshooting.
        </Notice>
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
