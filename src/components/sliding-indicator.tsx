"use client";

import { useLayoutEffect, useRef } from "react";

/** Transfer one selection marker between committed navigation states. */
export function SlidingIndicator({
  active,
  underline = false,
  vertical = false,
}: {
  active: string;
  underline?: boolean;
  vertical?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const animation = useRef<Animation | undefined>(undefined);
  useLayoutEffect(() => {
    const indicator = ref.current!;
    const parent = indicator.parentElement!;
    if (parent.closest(".model")) return;

    function measure(animate: boolean) {
      const target = parent.querySelector<HTMLElement>(
        ':scope > [aria-current]:not([aria-current="false"]), :scope > [aria-pressed="true"]',
      );
      if (!target || !target.offsetWidth) {
        parent.removeAttribute("data-sliding");
        return;
      }
      const old = indicator.getBoundingClientRect();
      const hadPosition = indicator.style.width !== "";
      animation.current?.cancel();
      Object.assign(indicator.style, {
        left: target.offsetLeft + "px",
        top:
          target.offsetTop + (underline ? target.offsetHeight - 2 : 0) + "px",
        width: target.offsetWidth + "px",
        height: (underline ? 2 : target.offsetHeight) + "px",
      });
      parent.dataset.sliding = "true";
      const next = indicator.getBoundingClientRect();
      if (
        animate &&
        hadPosition &&
        old.width &&
        old.height &&
        !matchMedia("(prefers-reduced-motion: reduce)").matches
      ) {
        const dx = old.left - next.left;
        const dy = old.top - next.top;
        animation.current = indicator.animate(
          [
            {
              transform: `translate(${dx}px,${dy}px) scale(${old.width / next.width},${old.height / next.height})`,
            },
            {
              offset: 0.65,
              transform: `translate(${dx * 0.16}px,${dy * 0.16}px) scale(${vertical ? 1 : 1.1},${vertical ? 1.1 : 1})`,
            },
            { transform: "none" },
          ],
          {
            duration: vertical ? 390 : 260,
            easing: "cubic-bezier(.2,.76,.22,1)",
          },
        );
      }
    }

    measure(true);
    const observer = new ResizeObserver(() => {
      if (!animation.current || animation.current.playState !== "running")
        measure(false);
    });
    observer.observe(parent);
    return () => {
      observer.disconnect();
      // Preserve the previous position until the next selection is measured.
    };
  }, [active, underline, vertical]);
  useLayoutEffect(() => () => animation.current?.cancel(), []);
  return (
    <div
      ref={ref}
      aria-hidden="true"
      className="sliding-indicator"
      data-axis={vertical ? "vertical" : "horizontal"}
    />
  );
}
