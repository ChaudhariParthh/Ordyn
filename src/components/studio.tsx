"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Pause, Play } from "lucide-react";
import Link from "next/link";
import { Agency, type AgencyData } from "./agency";
import { projects, orders } from "./illustrations";

const example: AgencyData = {
  name: "Parth C",
  organization: "Nexora Agency",
  role: "owner",
  current: "0",
  plan: { name: "Growth Plan", limit: 50 },
  active: 4,
  approvals: 3,
  pending: 2,
  values: ["₹28,76,000"],
  projects,
  orders,
  totals: ["₹1,95,000"],
  quotations: [
    { name: "Maple CRM", amount: "+₹1,20,000", share: 62 },
    { name: "Barton Brand", amount: "+₹75,000", share: 38 },
  ],
  activity: [
    ["Approval requested", "Homepage · v2", "24 Dec"],
    ["Change order raised", "Maple CRM Integration", "24 Dec"],
    ["Quotation sent", "Barton Brand System", "22 Dec"],
    ["Change order approved", "Orion Website Redesign", "20 Dec"],
    ["Scope approved", "Orion Website Redesign", "16 Dec"],
  ].map(([title, detail, time]) => ({ title, detail, time })),
  notices: ["Review"],
};
export function ProductModel({ client = false }: { client?: boolean }) {
  const frame = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = frame.current!;
    const scale = () =>
      el.style.setProperty("--scale", String(el.offsetWidth / 1600));
    const observer = new ResizeObserver(scale);
    observer.observe(el);
    scale();
    return () => observer.disconnect();
  }, []);
  return (
    <div className="model" ref={frame} inert aria-hidden="true">
      {client ? (
        <div className="client-model">
          <div className="flex items-center gap-6">
            <i className="lockup" />
            Orion Technologies
          </div>
          <b>Client workspace</b>
          {[
            ["Homepage · v2", "Review"],
            ["Scope agreement", "Approved"],
            ["Change order · CO-005", "Approved"],
          ].map(([name, state]) => (
            <div key={name}>
              {name}
              <span className="state" data-status={state}>
                {state}
              </span>
            </div>
          ))}
        </div>
      ) : (
        <Agency demo data={example} />
      )}
    </div>
  );
}
export function Studio({ children }: { children: ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  const [paused, toggle] = useState(false);
  useEffect(() => {
    const el = root.current!;
    const motion = matchMedia("(prefers-reduced-motion: reduce)");
    const compact = matchMedia("(max-width: 760px)");
    let stop = () => {},
      generation = 0;
    async function setup() {
      const current = ++generation;
      stop();
      if (paused || motion.matches) return;
      const stage = el.querySelector<HTMLElement>(".stage")!;
      const drift = new IntersectionObserver(([entry]) => {
        stage.dataset.visible = String(entry.isIntersecting);
      });
      drift.observe(stage);
      stop = () => drift.disconnect();
      const [{ gsap }, { ScrollTrigger }] = await Promise.all([
        import("gsap"),
        import("gsap/ScrollTrigger"),
      ]);
      if (current !== generation) return;
      gsap.registerPlugin(ScrollTrigger);
      const ctx = gsap.context(() => {
        gsap.utils
          .toArray<HTMLElement>(".shot,.portal-shot")
          .forEach((node, i) => {
            gsap.fromTo(
              node,
              { opacity: 0.18, y: 28, rotateX: 6 },
              {
                opacity: 1,
                y: 0,
                rotateX: 0,
                ease: "power2.out",
                duration: 0.7,
                delay: compact.matches ? 0 : (i % 4) * 0.12,
                scrollTrigger: { trigger: node, start: "top 98%", once: true },
              },
            );
          });
      }, el);
      const clean: (() => void)[] = [stop, () => ctx.revert()];
      stop = () => clean.forEach((fn) => fn());
      if (compact.matches || navigator.hardwareConcurrency < 3) {
        el.querySelectorAll("canvas").forEach(
          (c) => (c.dataset.quality = "static"),
        );
        return;
      }
      const { mountStudio } = await import("./studio-renderer");
      if (current !== generation) return;
      for (const canvas of el.querySelectorAll("canvas")) {
        const closing = canvas.classList.contains("closing-light");
        const box = canvas.parentElement!;
        let studio: ReturnType<typeof mountStudio>;
        try {
          studio = mountStudio(canvas, closing);
        } catch {
          canvas.dataset.quality = "static";
          continue;
        }
        let visible = false,
          live = true,
          previous = 0,
          t = 0,
          total = 0,
          frames = 0,
          quality = 2,
          px = 0,
          py = 0,
          x = 0,
          y = 0;
        function frame() {
          if (!visible || !live || document.hidden) return;
          const now = performance.now(),
            delta = previous ? now - previous : 0;
          previous = now;
          t += Math.min(delta, 50) / 1000;
          if (!closing) {
            x += (px - x) * 0.06;
            y += (py - y) * 0.06;
            box.style.setProperty(
              "--float",
              Math.sin(t * 0.78) * 1.1 + y * 0.45 + "%",
            );
            box.style.setProperty("--turn", x * 3 + "deg");
          }
          studio.draw(t);
          total += delta;
          if (delta > 0) frames++;
          if (total > 2200) {
            const fps = (1000 * frames) / total;
            canvas.dataset[quality === 2 ? "fullFps" : "reducedFps"] =
              fps.toFixed(1);
            if (fps < 24) {
              if (quality === 2) {
                studio.reduce();
                quality = 1;
                canvas.dataset.quality = "reduced";
              } else fallback();
            }
            frames = total = 0;
          }
        }
        function fallback() {
          live = false;
          canvas.dataset.quality = "static";
          gsap.ticker.remove(frame);
        }
        function loss(e: Event) {
          e.preventDefault();
          fallback();
        }
        function pointer(e: PointerEvent) {
          const r = box.getBoundingClientRect();
          px = (e.clientX - r.left) / r.width - 0.5;
          py = (e.clientY - r.top) / r.height - 0.5;
        }
        function sync() {
          previous = frames = total = 0;
          if (visible && live && !document.hidden) gsap.ticker.add(frame);
          else gsap.ticker.remove(frame);
        }
        const watch = new IntersectionObserver(([entry]) => {
          visible = entry.isIntersecting;
          sync();
        });
        document.addEventListener("visibilitychange", sync);
        watch.observe(box);
        canvas.addEventListener("webglcontextlost", loss);
        if (!closing) box.addEventListener("pointermove", pointer);
        canvas.dataset.quality = "full";
        clean.push(() => {
          fallback();
          watch.disconnect();
          document.removeEventListener("visibilitychange", sync);
          canvas.removeEventListener("webglcontextlost", loss);
          box.removeEventListener("pointermove", pointer);
          studio.dispose();
          box.style.removeProperty("--float");
          box.style.removeProperty("--turn");
        });
      }
    }
    const start = () =>
      void setup().catch(() => {
        stop();
      });
    start();
    motion.addEventListener("change", start);
    compact.addEventListener("change", start);
    return () => {
      generation++;
      stop();
      motion.removeEventListener("change", start);
      compact.removeEventListener("change", start);
    };
  }, [paused]);
  return (
    <div ref={root} className="studio" data-paused={paused}>
      {children}
      <button
        className="pause-motion"
        aria-label={paused ? "Play motion" : "Pause motion"}
        onClick={() => toggle(!paused)}
      >
        {paused ? <Play /> : <Pause />}
      </button>
    </div>
  );
}
export function Stage() {
  return (
    <div className="stage">
      <div className="studio-floor" />
      <Link className="hero-demo" href="/preview/agency/dashboard">
        <span className="sr-only">
          Explore agency dashboard · Illustrative data
        </span>
        <ProductModel />
      </Link>
      <canvas className="hero-metal" aria-hidden="true" />
      <span className="illustrative">Illustrative data</span>
    </div>
  );
}
