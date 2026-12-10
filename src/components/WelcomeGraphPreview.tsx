import { useId, useLayoutEffect, useRef, useState } from "react";
import { FolderOpen, GitBranch } from "lucide-react";
import type { CSSProperties } from "react";

const main = "#087f80",
  alternative = "#7060b8";
/** Laid out left to right. The SVG is drawn at its real size (viewBox 1000 wide, scaled by at most ~1.2). */
const milestones = [
  { code: "V1", x: 110, y: 60, branch: "Main", title: "The first idea", note: "A starting point worth keeping", color: main, below: true },
  { code: "V2", x: 340, y: 60, branch: "Main", title: "A better fit", note: "The change, and the reason behind it", color: main, below: true },
  { code: "V3", x: 560, y: 170, branch: "Design case", title: "A different direction", note: "", color: alternative, below: false },
  { code: "V4", x: 860, y: 60, branch: "Main", title: "Your next breakthrough", note: "Room to explore. A way back.", color: main, below: true },
];

const MIN_TEXT_PX = 10.6;
const SMALLEST_TEXT = 11;
/** Above this growth the one-line notes no longer fit between milestones, so they are left out. */
const COMPACT_GROWTH = 1.15;

/** Static artwork using the History graph's canvas, legends and visual grammar.
 * These labels are not manifests, saved records or interactive revision controls. */
export function WelcomeGraphPreview() {
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const plotRef = useRef<HTMLDivElement>(null);
  // Text grows in drawing units as the drawing shrinks, so labels never render below MIN_TEXT_PX.
  const [growth, setGrowth] = useState(1);
  useLayoutEffect(() => {
    const plot = plotRef.current;
    if (!plot) return;
    const measure = () => {
      const width = plot.querySelector("svg")?.getBoundingClientRect().width ?? 0;
      if (width <= 0) return;
      setGrowth(Math.max(1, Math.round((MIN_TEXT_PX / (SMALLEST_TEXT * (width / 1000))) * 100) / 100));
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(plot);
    return () => observer.disconnect();
  }, []);
  return (
    <div
      className="history-canvas welcome-graph-preview"
      role="img"
      aria-label="Design history preview: Main develops through saved milestones while a separate design case starts from A better fit."
    >
      <div className="canvas-bar welcome-preview-heading">
        <span>
          <FolderOpen size={16} /> A design in motion
        </span>
      </div>
      <div className="graph-toolbar">
        <div className="branch-legend">
          {[
            { name: "Main", color: main },
            { name: "Design case", color: alternative },
          ].map((branch) => (
            <span
              key={branch.name}
              className="branch-filter"
              style={{ "--branch-color": branch.color } as CSSProperties}
            >
              <GitBranch size={13} />
              {branch.name}
            </span>
          ))}
        </div>
      </div>
      <div ref={plotRef} className="graph-viewport welcome-preview-plot">
        <svg
          viewBox="0 0 1000 215"
          aria-hidden="true"
          data-compact={growth > COMPACT_GROWTH ? "true" : undefined}
          style={{ "--welcome-growth": growth } as CSSProperties}
        >
          <defs>
            {[main, alternative].map((color, index) => (
              <marker
                key={color}
                id={`${id}-parent-${index}`}
                viewBox="0 0 10 10"
                refX="9"
                refY="5"
                markerWidth="8"
                markerHeight="8"
                orient="auto"
                markerUnits="userSpaceOnUse"
              >
                <path d="M 0 0 L 10 5 L 0 10 Z" fill={color} />
              </marker>
            ))}
          </defs>
          <g fill="none" strokeWidth="2.25" opacity="0.7">
            <path d="M132 60 H314" stroke={main} markerEnd={`url(#${id}-parent-0)`} />
            <path d="M362 60 H836" stroke={main} markerEnd={`url(#${id}-parent-0)`} />
            <path
              d="M360 68 C 500 74 560 90 560 146"
              stroke={alternative}
              markerEnd={`url(#${id}-parent-1)`}
            />
          </g>
          <rect x="734" y="92" width="252" height="70" rx="7" fill="#e8f3ec" stroke="#d2e6d9" />
          {milestones.map((node) => (
            <g key={node.code}>
              {node.code === "V4" ? (
                <circle
                  cx={node.x}
                  cy={node.y}
                  r="28"
                  fill="none"
                  stroke={main}
                  strokeDasharray="3 3"
                  opacity="0.7"
                />
              ) : null}
              <circle
                cx={node.x}
                cy={node.y}
                r="22"
                fill={node.code === "V4" ? main : "#fcfdfb"}
                stroke={node.color}
                strokeWidth="2"
              />
              <text
                x={node.x}
                y={node.y + 4}
                textAnchor="middle"
                className="welcome-preview-code"
                fill={node.code === "V4" ? "white" : node.color}
              >
                {node.code}
              </text>
              {node.below ? (
                <>
                  <text x={node.x} y={node.y + 54} textAnchor="middle" className="welcome-preview-branch">
                    {node.branch}
                  </text>
                  <text x={node.x} y={node.y + 74} textAnchor="middle" className="welcome-preview-title">
                    {node.title}
                  </text>
                  <text x={node.x} y={node.y + 94} textAnchor="middle" className="welcome-preview-caption">
                    {node.note}
                  </text>
                </>
              ) : (
                <>
                  <text x={node.x + 34} y={node.y - 8} className="welcome-preview-branch">
                    {node.branch}
                  </text>
                  <text x={node.x + 34} y={node.y + 12} className="welcome-preview-title">
                    {node.title}
                  </text>
                </>
              )}
            </g>
          ))}
        </svg>
      </div>
      <div className="welcome-preview-foot">
        A clear history. A fresh possibility.
      </div>
    </div>
  );
}
