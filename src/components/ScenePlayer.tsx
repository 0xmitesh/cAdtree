import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ArrowDown, Pause, Play, RotateCcw, SkipBack, SkipForward } from "lucide-react";
import { SCENE_CSS } from "../tutorials/scenes/scene-css";
import { stateBefore, type AnyScene, type Beat, type SceneState } from "../tutorials/types";
import { WIDE, fits, frameFor, type Box, type Frame } from "./scene-camera";

const MOTION_QUERY = "(prefers-reduced-motion: reduce)";
/** Below this width the drawing keeps its size and changes its layout instead, as the app does on a phone. */
const NARROW = 560;
/** The text size in the drawings, and the size on screen that is easy to read. */
const TEXT = 12;
const READABLE = 20;
/** Time to read the title of a step before its first action, and to look at its result, in milliseconds. */
const TITLE_TIME = 1200;
const RESULT_TIME = 1800;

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

/** The size a scene is drawn at. The camera then fits it to the picture. */
function drawingSize(width: number, height: number, screen: boolean) {
  if (width < NARROW || !height) return { w: width, h: height };
  const shape = width / height;
  const w = screen ? Math.max(width / 1.2, 900, 400 * shape) : 390 * shape;
  return { w, h: w / shape };
}

const hasText = (element: Element) => [...element.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && node.textContent!.trim());

/** How far the drawn page `inner` scrolls inside `box` to show `target`, without the edge cutting a line of text. */
function scrollFor(target: HTMLElement, box: HTMLElement, inner: HTMLElement) {
  const furthest = Math.max(0, inner.offsetHeight - box.clientHeight);
  const top = offsetIn(target, box).y;
  const room = box.clientHeight - 14;
  const wanted = target.offsetHeight > room ? top - 14 : top + target.offsetHeight - room;
  if (wanted <= 0) return 0;
  const lines = [...inner.querySelectorAll<HTMLElement>("*")].filter((element) => hasText(element) && element.offsetWidth)
    .map((element) => ({ y: offsetIn(element, box).y, h: element.offsetHeight }));
  const cut = (edge: number) => lines.some((line) => line.y < edge && line.y + line.h > edge);
  const from = Math.min(wanted, furthest);
  const places = Array.from({ length: Math.floor((Math.min(furthest, Math.max(from, top - 14)) - from) / 2) + 1 }, (_, at) => from + at * 2);
  return places.find((scroll) => !cut(scroll) && !cut(scroll + box.clientHeight)) ?? places.find((scroll) => !cut(scroll)) ?? from;
}

/** Every text in sight, as boxes in `plane`. `above` is the window that covers the rest. */
function textBoxes(plane: HTMLElement, above: HTMLElement | null, scrolled: Map<HTMLElement, number>) {
  const cover = above && { ...offsetIn(above, plane), w: above.offsetWidth, h: above.offsetHeight };
  const veiled = above?.matches(".sc-dialog");
  const boxes: Box[] = [];
  for (const element of plane.querySelectorAll<HTMLElement>("span, b, i, div, li")) {
    if (!hasText(element)) continue;
    const inAbove = above?.contains(element);
    if (veiled && !inAbove) continue;
    if (!element.offsetWidth) continue;
    const box = { ...offsetIn(element, plane), w: element.offsetWidth, h: element.offsetHeight };
    const page = element.closest<HTMLElement>("[data-scroll]");
    if (page) {
      // Text that the drawn page has scrolled away does not count.
      const { y: top } = offsetIn(page, plane);
      const start = Math.max(top, box.y - (scrolled.get(page) ?? 0));
      const end = Math.min(top + page.clientHeight, box.y - (scrolled.get(page) ?? 0) + box.h);
      if (end - start < 3) continue;
      box.y = start;
      box.h = end - start;
    }
    if (cover && !inAbove && box.x >= cover.x && box.y >= cover.y && box.x + box.w <= cover.x + cover.w && box.y + box.h <= cover.y + cover.h) continue;
    boxes.push(box);
  }
  return boxes;
}

function readingTime(beat: Beat<SceneState>) {
  return Math.min(5500, Math.max(1700, 900 + beat.say.length * 42));
}

const acts = (beat: Beat<SceneState>) => Boolean(beat.do || beat.type);

/**
 * Plays one scene like a short video: a drawn screen, a pointer, a caption for each action, and the same
 * actions in words below. It plays once; `onEnd` then shows the next scene, which plays on in the same player.
 * With reduced motion nothing moves by itself; Play then changes the pictures one by one.
 */
export function ScenePlayer({ scene, onEnd, children }: {
  scene: AnyScene;
  /** Moves on to the next scene. Without it the player stops at the result. */
  onEnd?: () => void;
  /** Shown beside the list of actions. */
  children?: ReactNode;
}) {
  const still = useStill();
  const { beats } = scene;
  const last = beats.length - 1;
  const [index, setIndex] = useState(0);
  const [phase, setPhase] = useState<"before" | "act">("before");
  const [typed, setTyped] = useState(0);
  const [playing, setPlaying] = useState(!still);
  const [ended, setEnded] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  // A new scene starts in the same player, so the controls stay in place and keep the keyboard focus.
  const [now, setNow] = useState({ scene, run: 0 });
  if (now.scene !== scene) {
    setNow({ scene, run: now.run + 1 });
    setIndex(0);
    setPhase("before");
    setTyped(0);
    setEnded(false);
    setAnnouncement("");
    setPlaying(playing || !still);
  }
  // While React switches to a new scene, `index` can still be that of the old one.
  const beat = beats[now.scene === scene ? index : 0];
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
    if (ended) {
      const timer = setTimeout(() => {
        // Someone who has scrolled down to the notes is still reading this step.
        const picture = stage.current!.getBoundingClientRect();
        const window = root.current!.closest(".tutorial-body")?.getBoundingClientRect();
        if (!onEnd || (window && picture.bottom < window.top + picture.height / 2)) setPlaying(false);
        else onEnd();
      }, RESULT_TIME);
      return () => clearTimeout(timer);
    }
    const advance = () => {
      if (index < last) return goTo(index + 1);
      setEnded(true);
      if (!onEnd) setPlaying(false);
    };
    const text = beat.type?.text ?? "";
    const [delay, next] = phase === "before"
      ? [readingTime(beat) + (index ? 0 : TITLE_TIME), still || !acts(beat) ? advance : () => setPhase("act")] as const
      : typed < text.length
        ? [48, () => setTyped(typed + 1)] as const
        : [420, advance] as const;
    const timer = setTimeout(next, delay);
    return () => clearTimeout(timer);
  }, [playing, still, beat, index, last, phase, typed, ended, onEnd, goTo]);

  useEffect(() => {
    const onHidden = () => { if (document.hidden) pause(); };
    document.addEventListener("visibilitychange", onHidden);
    return () => document.removeEventListener("visibilitychange", onHidden);
  }, [pause]);

  const root = useRef<HTMLDivElement>(null);
  const playButton = useRef<HTMLButtonElement>(null);
  // A control that goes away or stops working hands the keyboard focus to Play.
  useEffect(() => {
    const at = document.activeElement;
    const lost = at === document.body ? now.run > 0 : Boolean(at?.matches(":disabled"));
    if (lost) playButton.current?.focus({ preventScroll: true });
  }, [index, now]);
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
  const camera = useRef<{ frame: Frame; run: number; index: number; w: number; h: number } | null>(null);
  const place = useCallback(() => {
    if (!stage.current || !world.current || !plane.current || !pointer.current || !ring.current) return;
    const target = [...plane.current.querySelectorAll<HTMLElement>("[data-t]")].find((e) => e.dataset.t === beat.at);
    if (!target) return;
    const { clientWidth: width, clientHeight: height } = stage.current;
    const last = camera.current;
    const fresh = last?.run !== now.run;
    const size = drawingSize(width, height, Boolean(plane.current.querySelector(".sc-app")));
    if (width) Object.assign(world.current.style, { width: `${size.w}px`, height: `${size.h}px` });
    world.current.dataset.focus = target.closest<HTMLElement>("[data-pane]")?.dataset.pane ?? "main";
    let { x, y } = offsetIn(target, plane.current);
    const box = target.closest<HTMLElement>("[data-scroll]");
    const inner = box?.firstElementChild as HTMLElement | null | undefined;
    const scrolled = new Map<HTMLElement, number>();
    if (box && inner) {
      // Scroll the drawn page just far enough to show the target.
      const scroll = scrollFor(target, box, inner);
      inner.style.transform = scroll ? `translateY(${-scroll}px)` : "";
      scrolled.set(box, scroll);
      y -= scroll;
    }
    const pointsOnly = !acts(beat);
    const px = x + Math.min(target.offsetWidth / 2, 130);
    const py = y + target.offsetHeight / 2 + (target.offsetHeight < 40 ? 3 : 0);
    if (fresh) {
      pointer.current.style.transform = `translate(${size.w * 0.62}px,${size.h * 0.86}px)`;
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
    if (!width) return;
    // The camera: a step opens and ends on the whole screen and moves in on the part that is used.
    const scale = width / size.w;
    const above = target.closest<HTMLElement>(".sc-dialog, .sc-os");
    const top = above && offsetIn(above, plane.current);
    let frame = WIDE;
    if (index > 0 && !ended && width >= NARROW && plane.current.querySelector(".sc-app")) {
      const shot = {
        size,
        target: { x: x - pad, y: y - pad, w: target.offsetWidth + pad * 2, h: target.offsetHeight + pad * 2 },
        window: above && top ? { ...top, w: above.offsetWidth, h: above.offsetHeight } : undefined,
        words: textBoxes(plane.current, above ?? plane.current.querySelector<HTMLElement>(".sc-dialog, .sc-os"), scrolled),
        most: READABLE / TEXT / scale,
      };
      const same = last && !fresh && last.w === size.w && last.h === size.h;
      if (same && last.index === index && fits(last.frame, shot)) frame = last.frame;
      else {
        frame = frameFor(shot);
        // Small moves only distract.
        if (same && last.frame.zoom > 1 && frame.zoom - last.frame.zoom < 0.2 && fits(last.frame, shot)) frame = last.frame;
      }
    }
    const jump = fresh || last.w !== size.w || last.h !== size.h;
    camera.current = { frame, run: now.run, index, ...size };
    const by = scale * frame.zoom;
    if (jump) world.current.style.transition = "none";
    world.current.style.transform = `translate(${-frame.x * by}px,${-frame.y * by}px) scale(${by})`;
    if (jump) {
      world.current.getBoundingClientRect();
      world.current.style.transition = "";
    }
  }, [beat, index, ended, moving, now]);
  useLayoutEffect(place, [place, shown]);
  const opening = moving && index === 0;
  // The outline waits until the page has scrolled and new parts have arrived, so it never sits beside its target.
  useLayoutEffect(() => {
    if (!still && (index > 0 || opening)) ring.current?.animate?.([{ opacity: 0, offset: 0 }, { opacity: 0, offset: 0.7 }], 800);
  }, [still, index, beat, opening]);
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

  const words = useRef<HTMLDivElement>(null);
  const more = children ? "Steps and notes" : "Steps";
  const stageClass = ["sc-stage", !still && "sc-animate", moving && "sc-playing sc-moving"].filter(Boolean).join(" ");
  const act = moving && phase === "act" && beat.do ? ` sc-act${beat.do === "right-click" ? " right" : ""}` : "";
  return (
    <div className="scene-player" ref={root}>
      <style href="cadtree-scenes" precedence="default">{SCENE_CSS}</style>
      <div className="scene-screen">
        <div className={stageClass} ref={stage} aria-hidden="true" data-action={index + 1}>
          <div className="sc-world" ref={world}>
            <div className="sc-enter" ref={plane} key={now.run}>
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
        <p className="scene-caption" aria-hidden="true"><span><Rich text={beat.say} /></span></p>
        <div className="scene-controls" role="group" aria-label="Scene controls">
          <button type="button" className="button secondary" aria-label="Previous action" title="Previous action (left arrow key)" disabled={index === 0} onClick={() => stepTo(index - 1)}><SkipBack size={15} aria-hidden="true" /></button>
          <button type="button" className="button secondary scene-play" ref={playButton} onClick={() => (playing ? pause() : play(ended || index === last ? 0 : index))}>
            {playing ? <Pause size={15} aria-hidden="true" /> : <Play size={15} aria-hidden="true" />}{playing ? "Pause" : "Play"}
          </button>
          <button type="button" className="button secondary" aria-label="Next action" title="Next action (right arrow key)" disabled={index === last} onClick={() => stepTo(index + 1)}><SkipForward size={15} aria-hidden="true" /></button>
          <span className="scene-position">{index + 1} / {beats.length}</span>
          <button type="button" className="button secondary" aria-label="Replay" title="Replay" onClick={() => play(0)}><RotateCcw size={14} aria-hidden="true" /><span className="scene-wide">Replay</span></button>
          <button type="button" className="button secondary scene-more" aria-label={more} title={more} onClick={() => words.current?.scrollIntoView?.({ behavior: still ? "auto" : "smooth" })}><span className="scene-wide">{more}</span><ArrowDown size={14} aria-hidden="true" /></button>
        </div>
      </div>
      <div className="scene-more-text" ref={words}>
        <div className="scene-words">
          <h4 id="scene-actions-title">What happens</h4>
          <ol aria-labelledby="scene-actions-title">
            {beats.map((item, at) => (
              <li key={at}>
                <button type="button" aria-current={at === index ? "step" : undefined} onClick={() => stepTo(at)}><span><Rich text={item.say} /></span></button>
              </li>
            ))}
          </ol>
          <p className="scene-note">{scene.alsoShows ? `Drawn example of cAdtree and ${scene.alsoShows}.` : "Drawn example."} Names and files are made up.{still ? " Motion is off, as your computer asks." : ""}</p>
        </div>
        {children}
      </div>
      <p className="sr-only" role="status">{announcement}</p>
    </div>
  );
}
