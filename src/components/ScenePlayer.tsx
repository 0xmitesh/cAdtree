import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Pause, Play, RotateCcw, SkipBack, SkipForward } from "lucide-react";
import { SCENE_CSS } from "../tutorials/scenes/scene-css";
import { stateBefore, type AnyScene, type Beat, type SceneState } from "../tutorials/types";

const MOTION_QUERY = "(prefers-reduced-motion: reduce)";
/** How far the drawing leans while the pointer travels, in degrees. */
const LEAN = 5;

/** True when the reader asked for less motion, or when the browser cannot say. */
function useStill() {
  const [query] = useState(() =>
    typeof window.matchMedia === "function" ? window.matchMedia(MOTION_QUERY) : null,
  );
  const [still, setStill] = useState(query?.matches ?? true);
  useEffect(() => {
    if (!query) return;
    const update = () => setStill(query.matches);
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, [query]);
  return still;
}

/** Text with **names** in bold. */
export function Rich({ text }: { text: string }) {
  return <>{text.split("**").map((part, index) => (index % 2 ? <strong key={index}>{part}</strong> : part))}</>;
}

/** Position inside `root`, without the transforms that animations and scrolling add. */
function offsetIn(element: HTMLElement, root: HTMLElement) {
  let x = 0;
  let y = 0;
  let at: HTMLElement | null = element;
  while (at && at !== root) {
    x += at.offsetLeft;
    y += at.offsetTop;
    at = at.offsetParent as HTMLElement | null;
    if (at && at !== root) {
      x += at.clientLeft;
      y += at.clientTop;
    }
  }
  return { x, y };
}

function readingTime(beat: Beat<SceneState>) {
  return Math.min(5500, Math.max(1700, 900 + beat.say.length * 42));
}

const acts = (beat: Beat<SceneState>) => Boolean(beat.do || beat.type);

/**
 * Plays one scene: a drawn screen, a pointer, and the same actions in words beside it.
 * It plays once and stops. With reduced motion nothing moves; Play then changes the pictures one by one.
 */
export function ScenePlayer({ scene }: { scene: AnyScene }) {
  const still = useStill();
  const { beats } = scene;
  const last = beats.length - 1;
  const [index, setIndex] = useState(0);
  const [phase, setPhase] = useState<"before" | "act">("before");
  const [typed, setTyped] = useState(0);
  const [playing, setPlaying] = useState(!still);
  const [ended, setEnded] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const beat = beats[index];
  const moving = playing && !still;

  const goTo = useCallback((next: number) => {
    setIndex(next);
    setPhase("before");
    setTyped(0);
    setEnded(false);
  }, []);
  const pause = useCallback(() => {
    setPlaying(false);
    setPhase("before");
    setTyped(0);
  }, []);
  const stepTo = useCallback((next: number) => {
    const target = Math.max(0, Math.min(last, next));
    pause();
    goTo(target);
    setAnnouncement(`Action ${target + 1} of ${last + 1}: ${beats[target].say.replaceAll("**", "")}`);
  }, [beats, goTo, last, pause]);
  const play = (from: number) => {
    setAnnouncement("");
    goTo(from);
    setPlaying(true);
  };

  useEffect(() => {
    if (!playing) return;
    const advance = () => {
      if (index < last) return goTo(index + 1);
      setPlaying(false);
      setEnded(true);
    };
    const text = beat.type?.text ?? "";
    const [delay, next] = phase === "before"
      ? [readingTime(beat), still || !acts(beat) ? advance : () => setPhase("act")] as const
      : typed < text.length
        ? [48, () => setTyped(typed + 1)] as const
        : [420, advance] as const;
    const timer = setTimeout(next, delay);
    return () => clearTimeout(timer);
  }, [playing, still, beat, index, last, phase, typed, goTo]);

  useEffect(() => {
    const onHidden = () => { if (document.hidden) pause(); };
    document.addEventListener("visibilitychange", onHidden);
    return () => document.removeEventListener("visibilitychange", onHidden);
  }, [pause]);

  const root = useRef<HTMLDivElement>(null);
  // The arrow keys work anywhere in the tutorial window; it has no other use for them.
  useEffect(() => {
    const area: HTMLElement | null | undefined = root.current?.closest("dialog") ?? root.current;
    const onKey = (event: KeyboardEvent) => {
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (event.key === "ArrowLeft") stepTo(index - 1);
      else if (event.key === "ArrowRight") stepTo(index + 1);
      else return;
      event.preventDefault();
    };
    area?.addEventListener("keydown", onKey);
    return () => area?.removeEventListener("keydown", onKey);
  }, [index, stepTo]);

  const shown = useMemo(() => {
    const before = stateBefore(scene, index);
    if (!beat.type || (moving && phase === "before")) return before;
    return { ...before, [beat.type.into]: moving ? beat.type.text.slice(0, typed) : beat.type.text };
  }, [scene, index, beat, moving, phase, typed]);
  const drawing = useMemo(() => scene.view(shown), [scene, shown]);

  const stage = useRef<HTMLDivElement>(null);
  const world = useRef<HTMLDivElement>(null);
  const plane = useRef<HTMLDivElement>(null);
  const pointer = useRef<HTMLDivElement>(null);
  const ring = useRef<HTMLDivElement>(null);
  const placed = useRef(false);
  const place = useCallback(() => {
    if (!stage.current || !world.current || !plane.current || !pointer.current || !ring.current) return;
    const target = [...plane.current.querySelectorAll<HTMLElement>("[data-t]")].find((e) => e.dataset.t === beat.at);
    if (!target) return;
    const width = stage.current.clientWidth;
    const height = stage.current.clientHeight;
    world.current.dataset.focus = target.closest<HTMLElement>("[data-pane]")?.dataset.pane ?? "main";
    let { x, y } = offsetIn(target, plane.current);
    const box = target.closest<HTMLElement>("[data-scroll]");
    const inner = box?.firstElementChild as HTMLElement | null | undefined;
    if (box && inner) {
      // Scroll the drawn page just far enough to show the target.
      const top = offsetIn(target, box).y;
      const room = box.clientHeight - 14;
      const wanted = target.offsetHeight > room ? top - 14 : top + target.offsetHeight - room;
      const scroll = Math.max(0, Math.min(wanted, inner.offsetHeight - box.clientHeight));
      inner.style.transform = scroll ? `translateY(${-scroll}px)` : "";
      y -= scroll;
    }
    const pointsOnly = !acts(beat);
    const px = x + Math.min(target.offsetWidth / 2, 130);
    const py = y + target.offsetHeight / 2 + (target.offsetHeight < 40 ? 3 : 0);
    if (!placed.current) {
      placed.current = true;
      pointer.current.style.transform = `translate(${width * 0.62}px,${height * 0.86}px)`;
      pointer.current.getBoundingClientRect();
    }
    pointer.current.style.transform = `translate(${px}px,${py}px)`;
    pointer.current.style.opacity = pointsOnly ? "0" : "1";
    const pad = 4;
    Object.assign(ring.current.style, {
      transform: `translate(${x - pad}px,${y - pad}px)`,
      width: `${target.offsetWidth + pad * 2}px`,
      height: `${target.offsetHeight + pad * 2}px`,
      opacity: pointsOnly || !moving ? "1" : "0",
    });
  }, [beat, moving]);
  useLayoutEffect(place, [place, shown]);
  const opening = moving && index === 0;
  // The outline waits until the page has scrolled and new parts have arrived, so it never sits beside its target.
  useLayoutEffect(() => {
    if (!still && (index > 0 || opening)) ring.current?.animate?.([{ opacity: 0, offset: 0 }, { opacity: 0, offset: 0.7 }], 800);
  }, [still, index, beat, opening]);
  // The drawing leans towards the pointer while it travels, then stands flat again.
  // It never zooms in: every window stays whole and every word can be read.
  useEffect(() => {
    if (!moving || index === 0 || !acts(beat) || !stage.current || !ring.current) return;
    const area = stage.current.getBoundingClientRect();
    const target = ring.current.getBoundingClientRect();
    const side = (start: number, size: number, from: number, room: number) => Math.max(-1, Math.min(1, ((start + size / 2 - from) / room) * 2 - 1));
    const lean = `rotateX(${-LEAN * side(target.top, target.height, area.top, area.height)}deg) rotateY(${LEAN * side(target.left, target.width, area.left, area.width)}deg) scale(.97)`;
    world.current?.animate?.([{ transform: "none" }, { transform: lean }, { transform: "none" }], { duration: 900, easing: "ease-in-out" });
  }, [moving, index, beat]);
  useEffect(() => {
    if (typeof ResizeObserver === "undefined" || !stage.current) return;
    const observer = new ResizeObserver(place);
    observer.observe(stage.current);
    return () => observer.disconnect();
  }, [place]);
  // The control under the pointer gives a little when it is pressed.
  useEffect(() => {
    if (!moving || phase !== "act" || !beat.do) return;
    const target = [...(plane.current?.querySelectorAll<HTMLElement>("[data-t]") ?? [])].find((e) => e.dataset.t === beat.at);
    target?.animate?.([{ scale: 1 }, { scale: 0.96 }, { scale: 1 }], 260);
  }, [moving, phase, beat]);

  // In a low window the list scrolls by itself; keep the current action in it.
  const list = useRef<HTMLOListElement>(null);
  useEffect(() => {
    const item = list.current?.children[index] as HTMLElement | undefined;
    if (!list.current || !item) return;
    const end = item.offsetTop + item.offsetHeight - list.current.clientHeight;
    list.current.scrollTop = Math.max(Math.min(list.current.scrollTop, item.offsetTop), end);
  }, [index]);

  const stageClass = ["sc-stage", !still && "sc-animate", moving && "sc-playing sc-moving"].filter(Boolean).join(" ");
  const act = moving && phase === "act" && beat.do ? ` sc-act${beat.do === "right-click" ? " right" : ""}` : "";
  return (
    <div className="scene-player" ref={root}>
      <style href="cadtree-scenes" precedence="default">{SCENE_CSS}</style>
      <div className="scene-screen">
        <div className={stageClass} ref={stage} aria-hidden="true" data-action={index + 1}>
          <div className="sc-world" ref={world}>
            <div className="sc-enter" ref={plane}>
              {drawing}
              <div className="sc-ring" ref={ring} />
              <div className={`sc-pointer${act}`} ref={pointer}>
                <span className="sc-ripple" />
                <svg className="sc-cursor" width="19" height="26" viewBox="0 0 24 32"><path d="M2 2v22l6-5 4 9 4-2-4-8h8z" fill="#111" stroke="#fff" strokeWidth="1.8" /></svg>
                {beat.keys ? <span className="sc-keys">{beat.keys}</span> : null}
              </div>
            </div>
          </div>
        </div>
        <p className="scene-caption" aria-hidden="true"><Rich text={beat.say} /></p>
        <div className="scene-controls" role="group" aria-label="Scene controls">
          <button type="button" className="button secondary" aria-label="Previous action" title="Previous action (left arrow key)" disabled={index === 0} onClick={() => stepTo(index - 1)}><SkipBack size={15} aria-hidden="true" /></button>
          <button type="button" className="button secondary scene-play" onClick={() => (playing ? pause() : play(ended || index === last ? 0 : index))}>
            {playing ? <Pause size={15} aria-hidden="true" /> : <Play size={15} aria-hidden="true" />}{playing ? "Pause" : "Play"}
          </button>
          <button type="button" className="button secondary" aria-label="Next action" title="Next action (right arrow key)" disabled={index === last} onClick={() => stepTo(index + 1)}><SkipForward size={15} aria-hidden="true" /></button>
          <span className="scene-position">{index + 1} / {beats.length}</span>
          <button type="button" className="button secondary scene-replay" onClick={() => play(0)}><RotateCcw size={14} aria-hidden="true" />Replay</button>
        </div>
      </div>
      <div className="scene-words">
        <h4 id="scene-actions-title">What happens</h4>
        <ol ref={list} aria-labelledby="scene-actions-title">
          {beats.map((item, at) => (
            <li key={at}>
              <button type="button" aria-current={at === index ? "step" : undefined} onClick={() => stepTo(at)}><span><Rich text={item.say} /></span></button>
            </li>
          ))}
        </ol>
        <p className="scene-note">{scene.alsoShows ? `Drawn example of cAdtree and ${scene.alsoShows}.` : "Drawn example."} Names and files are made up.{still ? " Motion is off, as your computer asks." : ""}</p>
      </div>
      <p className="sr-only" role="status">{announcement}</p>
    </div>
  );
}
