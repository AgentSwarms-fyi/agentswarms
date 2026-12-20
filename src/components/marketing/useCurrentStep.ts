import { useEffect, useRef, useState } from "react";

/**
 * Which of a list of steps the reader is at: the one crossing the middle of
 * the window. Give each step `ref={stepRef(i)}`; a drawing beside them follows
 * the number. Without an observer, or before one fires, it is the first.
 */
export function useCurrentStep() {
  const [current, setCurrent] = useState(0);
  const steps = useRef<(HTMLElement | null)[]>([]);

  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") return;
    const seen = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) setCurrent(steps.current.indexOf(e.target as HTMLElement));
        }
      },
      { rootMargin: "-48% 0px -48% 0px" },
    );
    for (const el of steps.current) if (el) seen.observe(el);
    return () => seen.disconnect();
  }, []);

  const stepRef = (i: number) => (el: HTMLElement | null) => {
    steps.current[i] = el;
  };
  return { current, stepRef };
}
