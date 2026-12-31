"use client";

import { useEffect, useRef } from "react";

const audiences = [
  "Creative studios",
  "DIGITAL AGENCIES",
  "Consultancies",
  "Development teams",
  "Design studios",
  "Marketing agencies",
];
const speed = 40;

export function AudienceMarquee({ paused }: { paused: boolean }) {
  const root = useRef<HTMLElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const syncPause = useRef<(value: boolean) => void>(() => {});

  useEffect(() => {
    const region = root.current!;
    const line = track.current!;
    const group = line.firstElementChild as HTMLElement;
    const motion = matchMedia("(prefers-reduced-motion: reduce)");
    let animation: Animation | undefined;
    let duration = 0;
    let visible = false;
    let stopped = false;
    let frame = 0;
    let lastScroll = window.scrollY;
    let lastScrollTime = performance.now();
    let lastFrame = lastScrollTime;
    let rate = 1;
    let targetRate = 1;

    function running() {
      return (
        visible &&
        !document.hidden &&
        !motion.matches &&
        !stopped
      );
    }
    function sync() {
      const active = running();
      region.dataset.running = String(active);
      if (active) {
        animation?.play();
        lastScroll = window.scrollY;
        lastScrollTime = performance.now();
      } else {
        animation?.pause();
        cancelAnimationFrame(frame);
        frame = 0;
        rate = targetRate = 1;
        if (animation) animation.updatePlaybackRate(1);
      }
    }
    function resize() {
      const previous =
        duration && animation
          ? (Number(animation.currentTime) % duration) / duration
          : 0;
      animation?.cancel();
      animation = undefined;
      if (motion.matches || typeof line.animate !== "function") {
        region.dataset.static = "true";
        return;
      }
      region.dataset.static = "false";
      const distance = group.getBoundingClientRect().width;
      if (!distance) return;
      duration = (distance / speed) * 1000;
      animation = line.animate(
        [
          { transform: "translate3d(0,0,0)" },
          { transform: `translate3d(-${distance}px,0,0)` },
        ],
        { duration, iterations: Infinity, easing: "linear" },
      );
      animation.currentTime = previous * duration;
      animation.updatePlaybackRate(rate);
      sync();
    }
    function easeSpeed(now: number) {
      frame = 0;
      if (!running() || !animation) return;
      const delta = Math.min(now - lastFrame, 100);
      lastFrame = now;
      if (now - lastScrollTime > 90) targetRate = 1;
      rate += (targetRate - rate) * (1 - Math.exp(-delta / 170));
      if (Math.abs(rate - 1) < 0.005 && targetRate === 1) {
        rate = 1;
        animation.updatePlaybackRate(rate);
        return;
      }
      animation.updatePlaybackRate(rate);
      frame = requestAnimationFrame(easeSpeed);
    }
    function scroll() {
      if (!running() || !animation) return;
      const now = performance.now();
      const position = window.scrollY;
      const velocity =
        Math.abs(position - lastScroll) / Math.max(16, now - lastScrollTime);
      targetRate = 1 + Math.min(0.55, velocity * 0.24);
      lastScroll = position;
      lastScrollTime = now;
      if (!frame) {
        lastFrame = now;
        frame = requestAnimationFrame(easeSpeed);
      }
    }
    syncPause.current = (value) => {
      stopped = value;
      sync();
    };
    const watch = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      sync();
    });
    const observer = new ResizeObserver(resize);
    watch.observe(region);
    observer.observe(group);
    motion.addEventListener("change", resize);
    document.addEventListener("visibilitychange", sync);
    window.addEventListener("scroll", scroll, { passive: true });
    resize();
    return () => {
      animation?.cancel();
      cancelAnimationFrame(frame);
      watch.disconnect();
      observer.disconnect();
      syncPause.current = () => {};
      motion.removeEventListener("change", resize);
      document.removeEventListener("visibilitychange", sync);
      window.removeEventListener("scroll", scroll);
    };
  }, []);
  useEffect(() => syncPause.current(paused), [paused]);

  return (
    <section
      ref={root}
      className="audience-marquee"
      aria-label="Who Ordyn serves"
    >
      <div className="audience-window">
        <div ref={track} className="audience-track">
          {[false, true].map((duplicate) => (
            <ul
              key={String(duplicate)}
              className="audience-words"
              aria-hidden={duplicate || undefined}
            >
              {audiences.map((name, index) => (
                <li key={name} className={`audience-word word-${index + 1}`}>
                  {name}
                </li>
              ))}
            </ul>
          ))}
        </div>
      </div>
    </section>
  );
}
