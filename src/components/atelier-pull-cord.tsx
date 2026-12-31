"use client";

import { useTheme } from "next-themes";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
  type PointerEvent,
} from "react";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "./ui/tooltip";

const subscribe = () => () => {};
const threshold = 36;
const clamp = (value: number, min: number, max: number) =>
  Math.max(min, Math.min(max, value));
type Pose = { x: number; y: number; vx: number; vy: number };
type Drag = {
  id: number;
  x: number;
  y: number;
  offsetX: number;
  offsetY: number;
  minX: number;
  maxX: number;
  lastTime: number;
  moved: boolean;
  down: number;
};

export function AtelierPullCord() {
  const mounted = useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
  const { resolvedTheme, setTheme } = useTheme();
  const dark = mounted && resolvedTheme === "dark";
  const label = dark ? "Switch to light mode" : "Switch to dark mode";
  const uid = useId().replaceAll(":", "");
  const slot = useRef<HTMLSpanElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const rope = useRef<SVGPathElement>(null);
  const braid = useRef<SVGPathElement>(null);
  const pendant = useRef<SVGGElement>(null);
  const pose = useRef<Pose>({ x: 0, y: 0, vx: 0, vy: 0 });
  const drag = useRef<Drag | null>(null);
  const dimensions = useRef({
    rest: 118,
    scale: 1,
  });
  const frame = useRef(0);
  const ambientTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  const blockClick = useRef(false);

  function draw(next: Pose) {
    pose.current = next;
    const { rest, scale } = dimensions.current;
    const endX = 22 + next.x;
    const endY = rest + next.y - 17 * scale;
    const bend = next.x * 0.32 + clamp(next.vx * 0.012, -7, 7);
    const path = `M22 10 Q${22 + bend} ${10 + (endY - 10) * 0.55} ${endX} ${endY}`;
    rope.current?.setAttribute("d", path);
    braid.current?.setAttribute("d", path);
    const angle = clamp(-next.x * 0.32 - next.vx * 0.014, -22, 22);
    pendant.current?.setAttribute(
      "transform",
      `translate(${endX} ${rest + next.y}) rotate(${angle}) scale(${scale})`,
    );
    if (button.current)
      button.current.style.transform = `translate3d(${next.x}px,${next.y}px,0)`;
  }
  useLayoutEffect(() => {
    const el = slot.current!;
    function measure() {
      const css = getComputedStyle(el);
      dimensions.current = {
        rest: parseFloat(css.getPropertyValue("--cord-rest")) || 22,
        scale: parseFloat(css.getPropertyValue("--cord-scale")) || 0.64,
      };
      draw(pose.current);
      el.dataset.ready = "true";
    }
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, []);
  useEffect(
    () => () => {
      cancelAnimationFrame(frame.current);
      clearTimeout(ambientTimer.current);
      document.documentElement.removeAttribute("data-atelier-lighting");
    },
    [],
  );

  function settle() {
    cancelAnimationFrame(frame.current);
    frame.current = 0;
    if (slot.current) slot.current.dataset.armed = "false";
    const initial = { ...pose.current };
    if (matchMedia("(prefers-reduced-motion: reduce)").matches ||
        Math.hypot(initial.x, initial.y, initial.vx, initial.vy) < .01) {
      draw({ x: 0, y: 0, vx: 0, vy: 0 });
      return;
    }
    const start = performance.now();
    const bounds = slot.current!.getBoundingClientRect();
    const minX = -Math.max(0, bounds.left - 2);
    const maxX = Math.max(0, window.innerWidth - bounds.right - 2);
    const damping = 12;
    const frequency = 10;
    function spring(position: number, velocity: number, t: number) {
      const b = (velocity + damping * position) / frequency;
      const wave =
        position * Math.cos(frequency * t) + b * Math.sin(frequency * t);
      return {
        value: Math.exp(-damping * t) * wave,
        velocity:
          Math.exp(-damping * t) *
          (-damping * wave -
            position * frequency * Math.sin(frequency * t) +
            b * frequency * Math.cos(frequency * t)),
      };
    }
    function tick(now: number) {
      const time = (now - start) / 1000;
      const x = spring(initial.x, initial.vx, time);
      const y = spring(initial.y, initial.vy, time);
      if (
        time >= 0.75 ||
        (time >= 0.5 &&
          Math.hypot(x.value, y.value) < 0.3 &&
          Math.hypot(x.velocity, y.velocity) < 5)
      ) {
        draw({ x: 0, y: 0, vx: 0, vy: 0 });
        frame.current = 0;
        return;
      }
      draw({
        x: clamp(x.value, minX, maxX),
        y: Math.max(-4, y.value),
        vx: x.velocity,
        vy: y.velocity,
      });
      frame.current = requestAnimationFrame(tick);
    }
    frame.current = requestAnimationFrame(tick);
  }
  function toggle() {
    if (!mounted) return;
    const html = document.documentElement;
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
      html.dataset.atelierLighting = "true";
      clearTimeout(ambientTimer.current);
      ambientTimer.current = setTimeout(
        () => html.removeAttribute("data-atelier-lighting"),
        520,
      );
    }
    setTheme(dark ? "light" : "dark");
  }
  function down(event: PointerEvent<HTMLButtonElement>) {
    if (!event.isPrimary || event.button !== 0 || drag.current) return;
    cancelAnimationFrame(frame.current);
    blockClick.current = false;
    const bounds = slot.current!.getBoundingClientRect();
    drag.current = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      offsetX: pose.current.x,
      offsetY: pose.current.y,
      minX: -Math.max(0, bounds.left - 2),
      maxX: Math.max(0, window.innerWidth - bounds.right - 2),
      lastTime: performance.now(),
      moved: false,
      down: 0,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
    if (slot.current) slot.current.dataset.grabbing = "true";
  }
  function move(event: PointerEvent<HTMLButtonElement>) {
    const gesture = drag.current;
    if (!gesture || gesture.id !== event.pointerId) return;
    const dx = event.clientX - gesture.x;
    const dy = event.clientY - gesture.y;
    gesture.down = dy;
    gesture.moved ||= Math.hypot(dx, dy) > 5;
    if (!gesture.moved) return;
    const x = clamp(
      46 * Math.tanh((gesture.offsetX + dx) / 64),
      gesture.minX,
      gesture.maxX,
    );
    const y =
      dy >= 0
        ? 76 * (1 - Math.exp(-(gesture.offsetY + dy) / 76))
        : Math.max(-4, dy * 0.2);
    const now = performance.now();
    const elapsed = Math.max(8, now - gesture.lastTime) / 1000;
    draw({
      x,
      y,
      vx: clamp((x - pose.current.x) / elapsed, -480, 480),
      vy: clamp((y - pose.current.y) / elapsed, -480, 480),
    });
    gesture.lastTime = now;
    if (slot.current) slot.current.dataset.armed = String(dy >= threshold);
  }
  function release(event: PointerEvent<HTMLButtonElement>, cancelled = false) {
    const gesture = drag.current;
    if (!gesture || gesture.id !== event.pointerId) return;
    if (!cancelled) {
      gesture.down = event.clientY - gesture.y;
      gesture.moved ||= Math.hypot(event.clientX - gesture.x, gesture.down) > 5;
    }
    drag.current = null;
    blockClick.current = cancelled || gesture.moved;
    if (slot.current) slot.current.dataset.grabbing = "false";
    if (event.currentTarget.hasPointerCapture(event.pointerId))
      event.currentTarget.releasePointerCapture(event.pointerId);
    if (performance.now() - gesture.lastTime > 100) {
      pose.current.vx = pose.current.vy = 0;
    }
    if (!cancelled && gesture.moved && gesture.down >= threshold) toggle();
    settle();
  }
  const rest = 118;
  const scale = 1;

  return (
    <span
      ref={slot}
      className="atelier-cord-slot"
      data-variant="landing"
      data-dark={dark}
    >
      <svg
        width="44"
        height="180"
        className="atelier-cord-art"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id={uid + "-metal"} x1="0" x2="1" y1="0" y2="0">
            <stop offset="0" stopColor="#6d5745" />
            <stop offset=".14" stopColor="#a9947d" />
            <stop offset=".38" stopColor="#f3e5cc" />
            <stop offset=".55" stopColor="#cabb9e" />
            <stop offset=".78" stopColor="#8d7965" />
            <stop offset=".91" stopColor="#e6d4b5" />
            <stop offset="1" stopColor="#6d5948" />
          </linearGradient>
          <linearGradient id={uid + "-cap"} x1="0" x2="0" y1="0" y2="1">
            <stop stopColor="#f7e8d0" />
            <stop offset=".48" stopColor="#bda587" />
            <stop offset="1" stopColor="#77634f" />
          </linearGradient>
          <pattern
            id={uid + "-grain"}
            width="7"
            height="2.4"
            patternUnits="userSpaceOnUse"
          >
            <path
              d="M0 .6H7"
              stroke="#fff3db"
              strokeWidth=".35"
              opacity=".28"
            />
            <path
              d="M0 1.8H7"
              stroke="#493929"
              strokeWidth=".25"
              opacity=".24"
            />
          </pattern>
        </defs>
        <path
          d={`M22 10V${rest - 17 * scale}`}
          className="atelier-rope"
          ref={rope}
          fill="none"
          stroke="#64523e"
          strokeWidth="1.3"
          strokeLinecap="round"
        />
        <path
          d={`M22 10V${rest - 17 * scale}`}
          className="atelier-rope"
          ref={braid}
          fill="none"
          stroke="#e3cda8"
          strokeWidth=".85"
          strokeDasharray=".8 1.5"
          strokeLinecap="round"
        />
        <g
          className="atelier-pendant"
          ref={pendant}
          transform={`translate(22 ${rest}) scale(${scale})`}
        >
          <rect
            x="-2.8"
            y="-20"
            width="5.6"
            height="9"
            rx="2"
            fill={`url(#${uid}-metal)`}
          />
          <rect
            x="-6.4"
            y="-13"
            width="12.8"
            height="29"
            rx="5.5"
            fill={`url(#${uid}-metal)`}
            stroke="#84705b"
            strokeWidth=".5"
          />
          <rect
            x="-6.1"
            y="-11"
            width="12.2"
            height="25"
            rx="4.6"
            fill={`url(#${uid}-grain)`}
          />
          <path
            d="M-5.6 -7H5.6 M-5.5 9H5.5"
            stroke="#77614b"
            strokeWidth=".55"
            opacity=".65"
          />
          <path
            d="M-3.4 -8V9"
            stroke="#fff3d9"
            strokeWidth=".7"
            opacity=".65"
          />
        </g>
        <g className="atelier-mount">
          <rect
            x="9"
            y="0"
            width="26"
            height="9"
            rx="3"
            fill={`url(#${uid}-cap)`}
            stroke="#857360"
            strokeWidth=".4"
          />
          <path d="M11 2H33" stroke="#fff0d4" strokeWidth=".7" opacity=".8" />
          <rect
            x="19"
            y="6"
            width="6"
            height="8"
            rx="2.5"
            fill={`url(#${uid}-metal)`}
          />
        </g>
      </svg>
      <TooltipProvider delayDuration={350}>
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              ref={button}
              type="button"
              className="theme-toggle atelier-pull-target"
              aria-label={mounted ? label : "Toggle color theme"}
              disabled={!mounted}
              onPointerDown={down}
              onPointerMove={move}
              onPointerUp={release}
              onPointerCancel={(event) => release(event, true)}
              onLostPointerCapture={(event) => release(event, true)}
              onClick={(event) => {
                if (event.detail === 0 || !blockClick.current) toggle();
                blockClick.current = false;
              }}
            />
          </TooltipTrigger>
          <TooltipContent>Pull or click to switch appearance</TooltipContent>
        </Tooltip>
      </TooltipProvider>
    </span>
  );
}
