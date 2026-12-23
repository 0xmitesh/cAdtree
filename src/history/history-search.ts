import type { ReconstructedRevision, VaultState } from '../engine/types';
import { caseLifecycle } from '../engine/case-lifecycle';

/**
 * Plain text search over what people wrote in one project: version names, notes and
 * reasons, and design case names. It reads only the loaded records: no files, no
 * index on disk, no writes.
 */

export interface SearchMatch {
  /** The on-screen name of the field the words were found in. */
  label: string;
  text: string;
}

export interface HistorySearchHit {
  kind: 'version' | 'case';
  key: string;
  branchId: string;
  /** The version the result opens; null for a design case with no version to show. */
  revisionId: string | null;
  displayNumber: number | null;
  /** For a design case: whether that version is one of its own or the one it starts from. */
  ownVersion: boolean;
  title: string;
  matches: SearchMatch[];
  hidden: boolean;
  damaged: boolean;
}

export interface HistorySearchResult {
  hits: HistorySearchHit[];
  /** Records whose text could not be searched. */
  notSearched: {
    versions: number[];
    cases: number;
    unfinishedSaves: number;
  };
}

/** One pattern per word, matched without regard to letter case. */
export function searchPatterns(query: string): RegExp[] {
  return query
    .normalize('NFC')
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => new RegExp(word.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&'), 'iu'));
}

/** A damaged record stands in with a label and empty notes, so it holds nothing anyone wrote. */
const unreadable = (revision: ReconstructedRevision) =>
  revision.integrityStatus === 'corrupted' && !revision.manifest.manifestPayloadSha256;

const matching = (patterns: RegExp[], fields: SearchMatch[]): SearchMatch[] | null => {
  const written = fields
    .map(({ label, text }) => ({ label, text: (text ?? '').normalize('NFC') }))
    .filter((field) => field.text.trim());
  if (!patterns.every((pattern) => written.some((field) => pattern.test(field.text)))) return null;
  return written.filter((field) => patterns.some((pattern) => pattern.test(field.text)));
};

const versionFields = ({ manifest }: ReconstructedRevision): SearchMatch[] => [
  { label: 'Version name', text: manifest.summary },
  { label: 'Why', text: manifest.notes.problem },
  { label: 'Description', text: manifest.notes.modification },
  { label: 'What you noticed', text: manifest.notes.observations },
  ...(manifest.fileNotes ?? []).flatMap((note) => [
    { label: `Why, on ${note.path}`, text: note.problem },
    { label: `Note on ${note.path}`, text: note.modification },
    { label: `What you noticed, on ${note.path}`, text: note.observations },
  ]),
];

export function searchHistory(state: VaultState, query: string): HistorySearchResult {
  const patterns = searchPatterns(query);
  const hidden = (branchId: string) => caseLifecycle(state, branchId).status === 'archived';
  const newestFirst = [...state.revisions].sort(
    (a, b) => b.manifest.displayNumber - a.manifest.displayNumber,
  );
  const readable = newestFirst.filter((revision) => !unreadable(revision));

  const caseHits: HistorySearchHit[] = [];
  const versionHits: HistorySearchHit[] = [];
  if (patterns.length) {
    // Main's name and reason are cAdtree's own words.
    for (const branch of state.branches.filter((candidate) => !candidate.isMain)) {
      const matches = matching(patterns, [
        { label: 'Case name', text: branch.name },
        { label: 'Why', text: branch.reason },
      ]);
      if (!matches) continue;
      const own = newestFirst.find((r) => r.manifest.branchId === branch.branchId);
      const opens =
        own ?? newestFirst.find((r) => r.manifest.revisionId === branch.startingRevisionId);
      caseHits.push({
        kind: 'case',
        key: `case:${branch.branchId}`,
        branchId: branch.branchId,
        revisionId: opens?.manifest.revisionId ?? null,
        displayNumber: opens?.manifest.displayNumber ?? null,
        ownVersion: Boolean(own),
        title: branch.name,
        matches,
        hidden: hidden(branch.branchId),
        damaged: Boolean(opens && opens.integrityStatus === 'corrupted'),
      });
    }
    for (const revision of readable) {
      const matches = matching(patterns, versionFields(revision));
      if (!matches) continue;
      const { manifest } = revision;
      versionHits.push({
        kind: 'version',
        key: `version:${manifest.revisionId}`,
        branchId: manifest.branchId,
        revisionId: manifest.revisionId,
        displayNumber: manifest.displayNumber,
        ownVersion: true,
        title: manifest.summary,
        matches,
        hidden: hidden(manifest.branchId),
        damaged: revision.integrityStatus === 'corrupted',
      });
    }
  }

  const readCases = new Set(state.branches.map((branch) => branch.branchId));
  const unreadCases = new Set(
    state.corruptedRecords
      .map((record) => /^branches\/(.+?)(?:\.ready)?(?:\.json)?$/.exec(record.recordPath)?.[1])
      .filter((id): id is string => Boolean(id) && !readCases.has(id!)),
  );

  return {
    hits: [...caseHits, ...versionHits],
    notSearched: {
      versions: state.revisions
        .filter(unreadable)
        .map((revision) => revision.manifest.displayNumber)
        .sort((a, b) => a - b),
      cases: unreadCases.size,
      unfinishedSaves: state.incompleteAttempts.filter(
        (attempt) => attempt.kind === 'uncompleted_manifest',
      ).length,
    },
  };
}
