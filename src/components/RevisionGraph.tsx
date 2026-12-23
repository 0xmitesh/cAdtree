import { useEffect, useId, useMemo, useRef, useState } from "react";
import { GitBranch } from "lucide-react";
import { type RevisionGraph as Graph } from "../history/layout";
import { formatRevisionNumber } from "../engine/vault-service";
import type { FileHistoryRecord } from "../history/file-history";
import { formatTimestamp } from "../utils/format";
import { layoutTightRows } from "./graph-tight-rows";

/**
 * Graph geometry. The regular layout is used whenever its lanes and a readable label
 * fit the panel; a narrower panel gets smaller dots and closer lanes, and a phone with
 * four or more cases gets the tightest layout. The stage is never narrower than its
 * panel, so labels end inside the panel and long titles end in an ellipsis instead of
 * being cut by the panel edge. The tightest layout has a narrow label column, so its
 * titles, dates and case names (the line above a title and the case chip) wrap onto more
 * lines and its rows are taller (`rowHeightFor`) instead of ending in an ellipsis. If even the tightest layout does not fit (a very narrow
 * panel with many cases), the graph scrolls sideways inside its own panel and says so.
 * `end` is the gap between the label column and the stage edge (see `.graph-label`).
 */
const REGULAR = { radius: 22, laneGap: 76, firstLane: 60, labelGap: 22, minLabel: 220, end: 30 };
const COMPACT = { radius: 18, laneGap: 44, firstLane: 36, labelGap: 14, minLabel: 100, end: 30 };
const TIGHT = { radius: 13, laneGap: 24, firstLane: 19, labelGap: 8, minLabel: 96, end: 20 };
type Geometry = typeof REGULAR;
const labelStart = (g: Geometry, lanes: number) =>
  g.firstLane + g.radius + g.labelGap + (lanes - 1) * g.laneGap;
const stageWidth = (g: Geometry, lanes: number) =>
  labelStart(g, lanes) + g.minLabel + g.end;
/**
 * Distance between versions. The regular and compact layouts use fixed rows. The tight
 * layout wraps case names, titles and dates, so each of its rows is as tall as its own
 * text needs (`layoutTightRows`); its case chip sits above the version, in the gap above
 * the label.
 */
const rowHeightFor = (withFiles: boolean) => (withFiles ? 140 : 104);
/** Least distance between two dots in the tight layout, so the lines between them keep their curves. */
/** Room a tight chip leaves at the stage's right edge: the row's own 12px inset on each side. */
const TIGHT_CHIP_MARGIN = 24;
const TIGHT_MIN_STEP = 2 * TIGHT.radius + 62;
const revisionName = (graph: Graph, id: string) => {
  const node = graph.nodes.find((n) => n.id === id);
  return node ? formatRevisionNumber(node.revision.manifest.displayNumber) : null;
};
/** Plain wording for a recorded copy, e.g. "copied from V10". */
function copyNotes(graph: Graph, childId: string): string[] {
  return graph.copies
    .filter((c) => c.child === childId)
    .flatMap((c) => {
      const name = revisionName(graph, c.source);
      if (!name) return [];
      return [c.mode === "revert" ? `brought back ${name}` : `copied from ${name}`];
    });
}

/** The file-history line under a graph label, also used as its hover text. */
function fileEventText(record: FileHistoryRecord | undefined): string | undefined {
  if (!record) return undefined;
  return `${record.status}${record.file ? ` · ${record.file.path}` : ""}${record.origins.length ? ` · Where ${record.origins.join(", ")} started` : ""}`;
}
export function RevisionGraph({
  graph,
  selectedId,
  onSelect,
  mode,
  highlightBranchId,
  onHighlightBranch,
  fileRecords,
}: {
  graph: Graph;
  selectedId: string | null;
  onSelect: (id: string) => void;
  mode: "graph" | "list";
  highlightBranchId: string | null;
  onHighlightBranch: (id: string | null) => void;
  fileRecords?: Map<string, FileHistoryRecord>;
}) {
  const viewport = useRef<HTMLDivElement>(null);
  const [viewportWidth, setViewportWidth] = useState<number | null>(null);
  useEffect(() => {
    const element = viewport.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() =>
      setViewportWidth(element.clientWidth || null),
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const refs = useRef(new Map<string, HTMLButtonElement>());
  const centeredStructure = useRef<string | null>(null);
  const markerPrefix = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const highlightedBranch = graph.branches.find(
    (branch) => branch.id === highlightBranchId,
  );
  // Case emphasis is a light accent on the case's own revisions (not the earlier
  // history it branched from); nothing is faded. A case with no revisions of its
  // own yet marks its head, the starting revision. File history uses the chips as
  // an ancestry filter instead (applied upstream), so it gets no accent.
  const ancestry = useMemo(() => {
    if (!highlightedBranch || fileRecords) return null;
    const own = graph.nodes
      .filter((node) => node.revision.manifest.branchId === highlightedBranch.id)
      .map((node) => node.id);
    return new Set(own.length ? own : highlightedBranch.headIds);
  }, [graph, highlightedBranch, fileRecords]);
  // Graph and list both read newest first; the graph's arrows point down to parents.
  const visualNodes = graph.nodes;
  const fits = (g: Geometry) =>
    viewportWidth === null || viewportWidth >= stageWidth(g, graph.lanes);
  const geometry = fits(REGULAR) ? REGULAR : fits(COMPACT) ? COMPACT : TIGHT;
  const scrollsSideways =
    viewportWidth !== null && viewportWidth < stageWidth(geometry, graph.lanes);
  const nodeRadius = geometry.radius;
  const labelWidth = Math.max(
    geometry.minLabel,
    (viewportWidth ?? 0) - labelStart(geometry, graph.lanes) - geometry.end,
  );
  const fixedRowHeight = rowHeightFor(Boolean(fileRecords));
  // The tight layout sizes every row to its own text (see `layoutTightRows`).
  const tightRows = useMemo(() => {
    if (geometry !== TIGHT) return null;
    const stageW = Math.max(stageWidth(TIGHT, graph.lanes), viewportWidth ?? 0);
    return layoutTightRows(
      graph.nodes.map((node) => ({
        branchName: node.branchName,
        latest: node.latest,
        needsAttention: node.warnings.length > 0,
        title: node.revision.manifest.summary,
        date: formatTimestamp(node.revision.manifest.captureCompletedAt),
        fileText: fileEventText(fileRecords?.get(node.id)),
        chips: graph.branches
          .filter((branch) => branch.headIds.includes(node.id))
          .map((branch) => ({ name: branch.name, current: Boolean(branch.current) })),
        chipRoom: stageW - (TIGHT.firstLane + node.lane * TIGHT.laneGap) - TIGHT.radius - TIGHT_CHIP_MARGIN,
      })),
      // The label's text box: its column minus the label's own padding and border.
      labelWidth - 14,
      TIGHT_MIN_STEP,
      76,
    );
  }, [geometry, graph, viewportWidth, labelWidth, fileRecords]);
  const rowYs = tightRows
    ? tightRows.ys
    : visualNodes.map((_, index) => 62 + index * fixedRowHeight);
  const rowHeightAt = (index: number) =>
    tightRows ? tightRows.heights[index] : fixedRowHeight - (fileRecords ? 26 : 20);
  const positions = new Map(
    visualNodes.map((node, index) => [
      node.id,
      {
        x: geometry.firstLane + node.lane * geometry.laneGap,
        y: rowYs[index],
      },
    ]),
  );
  const labelX = labelStart(geometry, graph.lanes);
  const width = stageWidth(geometry, graph.lanes);
  const height = tightRows
    ? tightRows.total
    : Math.max(300, graph.nodes.length * fixedRowHeight + 28);
  const edgeColors = [...new Set(graph.edges.map((edge) => edge.color))];
  const hiddenNode = new Set(
    graph.nodes.filter((node) => node.hidden).map((node) => node.id),
  );
  const register = (id: string, element: HTMLButtonElement | null) => {
    if (element) refs.current.set(id, element);
    else refs.current.delete(id);
  };
  const reveal = (id: string, focus = false) => {
    const button = refs.current.get(id);
    if (focus) button?.focus({ preventScroll: true });
    // Scroll only the graph's own viewport, keeping the surrounding page still.
    const position = positions.get(id);
    if (mode === "graph" && viewport.current && position) {
      viewport.current.scrollTo({
        top: Math.max(0, position.y - viewport.current.clientHeight / 2),
        left: Math.max(0, position.x - viewport.current.clientWidth / 3),
      });
    } else {
      button?.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
  };
  // Imperative positioning after entering the diagram; selection itself remains shared.
  useEffect(() => {
    const structure = `${mode}:${rowYs.join(",")}:${graph.nodes.map((n) => n.id).join(":")}`;
    if (centeredStructure.current === structure) return;
    centeredStructure.current = structure;
    if (mode !== "graph") return;
    const button = refs.current.get(selectedId ?? "");
    const container = viewport.current;
    if (button && container) {
      const index = graph.nodes.findIndex((node) => node.id === selectedId);
      if (index >= 0)
        container.scrollTop = Math.max(
          0,
          rowYs[index] - container.clientHeight / 2,
        );
    }
  }, [mode, graph.nodes, selectedId, rowYs]);
  const keyboard = (event: React.KeyboardEvent, index: number) => {
    let next: number;
    if (event.key === "ArrowDown" || event.key === "ArrowRight")
      next = Math.min(visualNodes.length - 1, index + 1);
    else if (event.key === "ArrowUp" || event.key === "ArrowLeft")
      next = Math.max(0, index - 1);
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = visualNodes.length - 1;
    else return;
    event.preventDefault();
    const id = visualNodes[next].id;
    onSelect(id);
    reveal(id, true);
  };
  const toggleBranch = (id: string) => {
    if (highlightBranchId === id) {
      onHighlightBranch(null);
      return;
    }
    onHighlightBranch(id);
    // Outside File history a case chip also selects the case's latest revision.
    const head = fileRecords
      ? undefined
      : graph.branches.find((branch) => branch.id === id)?.headIds[0];
    if (head) {
      onSelect(head);
      reveal(head);
    }
  };
  const changeCount = fileRecords
    ? graph.nodes.filter((n) => fileRecords.get(n.id)?.kind === "change").length
    : 0;
  const unavailableCount = fileRecords
    ? graph.nodes.filter((n) => fileRecords.get(n.id)?.kind === "unavailable")
        .length
    : 0;
  return (
    <section
      className="history-canvas"
      aria-label={mode === "graph" ? "Version graph" : "Version list"}
      style={
        ancestry && highlightedBranch
          ? ({ "--case-color": highlightedBranch.color } as React.CSSProperties)
          : undefined
      }
    >
      <div className="canvas-bar">
        <span>
          {fileRecords
            ? `${changeCount} ${changeCount === 1 ? "change" : "changes"} to this file`
            : `${graph.nodes.length} ${graph.nodes.length === 1 ? "version" : "versions"}`}{" "}
          {fileRecords && unavailableCount > 0 ? (
            <span className="muted">
              {`· ${unavailableCount} ${unavailableCount === 1 ? "version" : "versions"} could not be compared`}
            </span>
          ) : null}
          {!fileRecords ? (
            <span className="muted">· complete project states</span>
          ) : null}
        </span>
      </div>
      <div className="graph-toolbar">
        <div
          className="branch-legend"
          aria-label={
            fileRecords
              ? "Filter file history by case"
              : "Show a case's versions"
          }
        >
          {graph.branches.map((branch) => (
            <button
              key={branch.id}
              className={`branch-filter${branch.hidden ? " hidden-case" : ""}`}
              style={{ "--branch-color": branch.color } as React.CSSProperties}
              aria-pressed={highlightBranchId === branch.id}
              disabled={
                branch.available === undefined
                  ? !branch.headIds.length
                  : !branch.available
              }
              title={
                fileRecords
                  ? `Filter to ${branch.name}; does not switch the case`
                  : branch.current
                    ? `Show ${branch.name} versions · current case`
                    : `Show ${branch.name} versions`
              }
              onClick={() => toggleBranch(branch.id)}
            >
              <GitBranch size={13} />
              <span>{branch.name}</span>
              {branch.current ? (
                <span className="current-branch-marker" aria-hidden="true">
                  ●
                </span>
              ) : null}
            </button>
          ))}
        </div>
      </div>
      {fileRecords ? (
        <p className="file-history-help muted small">
            Recorded file and confirmed name changes are shown. Case buttons filter the history;
          they do not switch the case. Markers show where a case started.
        </p>
      ) : null}
      {fileRecords && !graph.nodes.length ? (
        <div className="file-history-empty" role="status">
          No recorded history for this file within{" "}
          {highlightedBranch?.name ?? "the chosen case filter"}. Try another
          case or show all cases.
        </div>
      ) : null}
      <div
        hidden={Boolean(fileRecords && !graph.nodes.length)}
        className={`graph-viewport ${mode}`}
        ref={viewport}
        tabIndex={0}
        aria-label="Scrollable history. Use arrow keys on a version to inspect history."
      >
        {mode === "graph" ? (
          <div
            className={`graph-stage${geometry === COMPACT ? " compact" : geometry === TIGHT ? " tight" : ""}`}
            style={{ width: `max(100%, ${width}px)`, height }}
          >
              <svg
                width="100%"
                height={height}
                aria-hidden="true"
                className="graph-lines"
              >
                <defs>
                  {edgeColors.map((color, index) => (
                    <marker
                      key={color}
                      id={`${markerPrefix}-parent-${index}`}
                      viewBox="0 0 10 10"
                      refX="9"
                      refY="5"
                      markerWidth="9"
                      markerHeight="9"
                      orient="auto"
                      markerUnits="userSpaceOnUse"
                    >
                      <path d="M 0 0 L 10 5 L 0 10 Z" fill={color} />
                    </marker>
                  ))}
                  <marker
                    id={`${markerPrefix}-copy`}
                    viewBox="0 0 10 10"
                    refX="9"
                    refY="5"
                    markerWidth="8"
                    markerHeight="8"
                    orient="auto"
                    markerUnits="userSpaceOnUse"
                  >
                    <path d="M 1 1 L 9 5 L 1 9" className="graph-copy-arrow" />
                  </marker>
                </defs>
                {graph.copies.map((copy) => {
                  const from = positions.get(copy.child);
                  const to = positions.get(copy.source);
                  if (!from || !to) return null;
                  // Leave the copy's dot on its right side, run down the gutter
                  // between lanes (clear of parent lines, dots and labels) and
                  // arrive at the right side of the source's dot.
                  const dir = to.y > from.y ? 1 : -1;
                  const runX = Math.max(from.x, to.x) + geometry.laneGap / 2;
                  const startX = from.x + nodeRadius + 2;
                  const endX = to.x + nodeRadius + 8;
                  const corner = 14;
                  return (
                    <path
                      key={`${copy.child}:${copy.source}`}
                      className="graph-copy-line"
                      data-copy-child={copy.child}
                      data-copy-source={copy.source}
                      data-copy-mode={copy.mode}
                      d={`M ${startX} ${from.y} Q ${runX} ${from.y} ${runX} ${from.y + dir * corner} V ${to.y - dir * corner} Q ${runX} ${to.y} ${endX} ${to.y}`}
                      fill="none"
                      strokeDasharray="5 5"
                      markerEnd={`url(#${markerPrefix}-copy)`}
                    />
                  );
                })}
                {graph.edges.map((edge) => {
                  const child = positions.get(edge.child)!;
                  const parent = positions.get(edge.parent)!;
                  // Child sits above its parent: leave the child's bottom, arrive at the parent's top.
                  const startY = child.y + nodeRadius + 2;
                  const endY = parent.y - nodeRadius - 7;
                  return (
                    <path
                      key={edge.child}
                      data-child={edge.child}
                      data-parent={edge.parent}
                      d={
                        child.x === parent.x
                          ? `M ${child.x} ${startY} L ${parent.x} ${endY}`
                          : `M ${child.x} ${startY} V ${endY - 48} C ${child.x} ${endY - 16}, ${parent.x} ${endY - 28}, ${parent.x} ${endY}`
                      }
                      stroke={edge.color}
                      opacity={
                        hiddenNode.has(edge.child)
                          ? 0.3
                          : ancestry?.has(edge.child)
                            ? 0.95
                            : 0.7
                      }
                      strokeWidth={ancestry?.has(edge.child) ? 3 : 2.25}
                      fill="none"
                      markerEnd={`url(#${markerPrefix}-parent-${edgeColors.indexOf(edge.color)})`}
                    />
                  );
                })}
              </svg>
              {visualNodes.map((node, index) => {
                const position = positions.get(node.id)!;
                const selected = node.id === selectedId;
                const heads = graph.branches.filter((branch) =>
                  branch.headIds.includes(node.id),
                );
                return (
                  <div
                    key={node.id}
                    data-file-history-kind={fileRecords?.get(node.id)?.kind}
                    className={`graph-row ${selected ? "selected" : ""} ${ancestry?.has(node.id) ? "in-case" : ""}${node.hidden ? " hidden-case" : ""}`}
                    style={
                      {
                        top: position.y - 42,
                        height: rowHeightAt(index),
                        "--branch-color": node.color,
                      } as React.CSSProperties
                    }
                  >
                    <button
                      ref={(element) => register(node.id, element)}
                      className="graph-hit"
                      aria-pressed={selected}
                      aria-label={`${formatRevisionNumber(node.revision.manifest.displayNumber)}: ${node.revision.manifest.summary}${fileRecords ? `, ${fileRecords.get(node.id)?.status}` : ""}${node.latest ? (fileRecords ? ", current case file state" : ", latest on current case") : ""}${node.warnings.length ? ", needs attention" : ""}${copyNotes(graph, node.id).map((note) => `, ${note}`).join("")}`}
                      title={copyNotes(graph, node.id).join(" · ") || undefined}
                      onClick={() => onSelect(node.id)}
                      onKeyDown={(event) => keyboard(event, index)}
                      tabIndex={
                        selected || (!selectedId && index === 0) ? 0 : -1
                      }
                    >
                      <span
                        className={`graph-dot ${fileRecords?.get(node.id)?.kind === "context" ? "context-dot" : ""} ${node.latest ? "latest" : ""} ${node.warnings.length ? "damaged" : ""}`}
                        style={{
                          left: position.x - nodeRadius - 12,
                          top: 42 - nodeRadius,
                          width: nodeRadius * 2,
                          height: nodeRadius * 2,
                        }}
                      >
                        <span aria-hidden="true">{formatRevisionNumber(node.revision.manifest.displayNumber)}</span>
                      </span>
                      <span className="graph-label" style={{ left: labelX }}>
                        <span className="revision-eyebrow">
                          <span className="graph-label-case" title={node.branchName}>
                            {node.branchName}
                          </span>{" "}
                          {node.latest ? (
                            <span className="latest-label">
                              {fileRecords ? "Current file state" : "Latest"}
                            </span>
                          ) : null}{" "}
                          {node.warnings.length ? (
                            <span className="attention-label">
                              Needs attention
                            </span>
                          ) : null}
                        </span>
                        {fileRecords ? (
                          <span className="file-history-event" title={fileEventText(fileRecords.get(node.id))}>
                            {fileEventText(fileRecords.get(node.id))}
                          </span>
                        ) : null}
                        <strong title={node.revision.manifest.summary}>
                          {node.revision.manifest.summary}
                        </strong>
                        <time
                          dateTime={node.revision.manifest.captureCompletedAt}
                        >
                          {formatTimestamp(
                            node.revision.manifest.captureCompletedAt,
                          )}
                        </time>
                      </span>
                    </button>
                    {heads.length ? (
                      <div
                        className="graph-branches"
                        style={{
                          left: position.x + nodeRadius,
                          top:
                            geometry === TIGHT
                              ? undefined
                              : fileRecords
                                ? 104
                                : 72,
                          // The tight stage can be wider than its minimum width, so the
                          // chip may use the real panel width up to the label's edge.
                          maxWidth:
                            geometry === TIGHT
                              ? Math.max(width, viewportWidth ?? 0) -
                                position.x -
                                nodeRadius -
                                TIGHT_CHIP_MARGIN
                              : width - position.x - 54,
                        }}
                      >
                        {heads.map((branch) => (
                          <button
                            key={branch.id}
                            className={`branch-chip ${branch.current ? "current-head" : ""}`}
                            style={
                              {
                                "--branch-color": branch.color,
                              } as React.CSSProperties
                            }
                            aria-label={`${branch.name} ${fileRecords ? "file state" : "head"} at ${formatRevisionNumber(node.revision.manifest.displayNumber)}`}
                            aria-pressed={highlightBranchId === branch.id}
                            onClick={() => toggleBranch(branch.id)}
                            title={
                              fileRecords
                                ? `Filter to ${branch.name}; does not switch the case`
                                : `Show ${branch.name} versions${branch.current ? " · current case" : ""}`
                            }
                          >
                            <GitBranch size={11} />
                            <span className="branch-chip-name">{branch.name}</span>
                            {branch.current ? (
                              <span
                                className="current-branch-marker"
                                aria-hidden="true"
                              >
                                ●
                              </span>
                            ) : null}
                          </button>
                        ))}
                      </div>
                    ) : null}
                  </div>
                );
              })}
          </div>
        ) : (
          <div className="revision-list">
            {visualNodes.map((node, index) => (
              <button
                key={node.id}
                ref={(element) => register(node.id, element)}
                data-file-history-kind={fileRecords?.get(node.id)?.kind}
                className={`revision-list-row ${selectedId === node.id ? "selected" : ""} ${ancestry?.has(node.id) ? "in-case" : ""}${node.hidden ? " hidden-case" : ""}`}
                aria-pressed={selectedId === node.id}
                onClick={() => onSelect(node.id)}
                onKeyDown={(event) => keyboard(event, index)}
                tabIndex={
                  selectedId === node.id || (!selectedId && index === 0)
                    ? 0
                    : -1
                }
              >
                <span className="revision-eyebrow">
                  {formatRevisionNumber(node.revision.manifest.displayNumber)}{" "}
                  <span className="branch-chip">
                    {fileRecords
                      ? node.branchName
                      : node.heads.join(", ") || node.branchName}
                  </span>
                  {node.latest ? (
                    <span className="latest-label">
                      {fileRecords ? "Current file state" : "Latest"}
                    </span>
                  ) : null}
                </span>
                {fileRecords ? (
                  <span className="file-history-event">
                    {fileRecords.get(node.id)?.status}
                    {fileRecords.get(node.id)?.file ? ` · ${fileRecords.get(node.id)!.file!.path}` : ''}
                    {fileRecords.get(node.id)?.origins.length
                      ? ` · Where ${fileRecords.get(node.id)!.origins.join(", ")} started`
                      : ""}
                  </span>
                ) : null}
                <strong>{node.revision.manifest.summary}</strong>
                <time dateTime={node.revision.manifest.captureCompletedAt}>
                  {formatTimestamp(node.revision.manifest.captureCompletedAt)}
                </time>
                {copyNotes(graph, node.id).map((note) => (
                  <span key={note} className="copy-note muted small">
                    {note}
                  </span>
                ))}
                {node.warnings.length ? (
                  <span className="attention-label">
                    {node.warnings.join(" · ")}
                  </span>
                ) : null}
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="canvas-footer">
        <span className="muted">
          {highlightedBranch ? (
            <button
              className="text-button"
              onClick={() => onHighlightBranch(null)}
            >
              {fileRecords ? "Show all cases" : "Clear highlight"}
            </button>
          ) : (
            "Select a version to inspect · ↑ ↓ to navigate"
          )}
        </span>
        {mode === "graph" ? (
          <span className="graph-direction">
            ↓ Arrows point to the version before
            {graph.copies.length ? " · Dashed lines point to where files were copied or brought back from" : ""}
            {scrollsSideways ? " · Scroll sideways to see every case" : ""}
          </span>
        ) : null}
      </div>
    </section>
  );
}
