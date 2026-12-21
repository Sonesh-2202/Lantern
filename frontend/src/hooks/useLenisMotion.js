import { useCallback, useEffect, useRef } from "react";
import Lenis from "lenis";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";

gsap.registerPlugin(ScrollTrigger);

export function useLenisMotion() {
  const lenisRef = useRef(null);

  useEffect(() => {
    const mm = gsap.matchMedia();
    let lenis = null;
    let tickerFn = null;

    mm.add("(prefers-reduced-motion: no-preference)", () => {
      lenis = new Lenis({
        duration: 0.9,
        easing: (x) => 1 - Math.pow(1 - x, 3),
        smoothWheel: true,
        prevent: (node) =>
          Boolean(
            node instanceof Element &&
              node.closest(".ns-modal, .ns-modal-card, .ns-msgs, .ns-agents, .ns-log, .ns-dev, textarea")
          ),
      });
      lenisRef.current = lenis;
      lenis.on("scroll", ScrollTrigger.update);
      tickerFn = (time) => lenis && lenis.raf(time * 1000);
      gsap.ticker.add(tickerFn);
      gsap.ticker.lagSmoothing(0);

      gsap.from(".hero-stagger", {
        y: 12,
        opacity: 0,
        duration: 0.45,
        stagger: 0.08,
        ease: "power3.out",
        clearProps: "transform,opacity",
      });

      return () => {
        if (tickerFn) gsap.ticker.remove(tickerFn);
        if (lenis) lenis.destroy();
        lenisRef.current = null;
      };
    });

    return () => mm.revert();
  }, []);

  const navigateTo = useCallback((hash) => {
    const el = document.querySelector(hash);
    if (!el) return;
    if (lenisRef.current) {
      lenisRef.current.scrollTo(el, { offset: -72 });
    } else {
      el.scrollIntoView({ behavior: "auto" });
    }
  }, []);

  return { navigateTo };
}
