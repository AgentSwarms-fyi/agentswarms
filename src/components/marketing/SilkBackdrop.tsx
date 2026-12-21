// The ground of every public page (2026-12-21): the picture of silk that
// agentswarms.fyi has, still behind the page as it scrolls, under a veil of the
// theme's own background (.silk-ground in styles.css). It says nothing, so it is
// hidden from a screen reader, and with motion turned down it does not drift.
import landingSilk from "@/assets/landing-silk.webp";

export function SilkBackdrop() {
  return (
    <div aria-hidden className="silk-ground">
      <img src={landingSilk} alt="" width={1920} height={1088} decoding="async" />
    </div>
  );
}
