// An editor's toolbar (2026-12-17): one bar under the title, its controls in
// groups split by hairlines, status at the end — instead of a row of separate
// outlined buttons, which read as loose parts rather than one instrument.
// Used by the notebook editor and the BI dashboard editor.
import { forwardRef, type ComponentPropsWithoutRef, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export function Toolbar({
  label,
  children,
  className,
}: {
  /** What the bar acts on, for screen readers: "Notebook", "Dashboard". */
  label: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      role="toolbar"
      aria-label={label}
      // A container, so a control's word can give way when the bar is narrow
      // rather than the bar wrapping onto a second line (ToolbarText).
      className={cn(
        "@container flex min-h-11 flex-wrap items-center gap-0.5 px-1.5 py-1",
        className,
      )}
    >
      {children}
    </div>
  );
}

/** A control's word that gives way to its icon alone when the bar is narrow.
 *  The button must then carry the word as its aria-label and title. */
export function ToolbarText({ children }: { children: ReactNode }) {
  return <span className="hidden @min-[52rem]:inline">{children}</span>;
}

/** A hairline between two groups of controls. */
export function ToolbarSeparator() {
  return <div role="separator" aria-orientation="vertical" className="mx-1.5 h-5 w-px bg-border" />;
}

/** One control: an icon and a word, quiet until pointed at. */
export const ToolbarButton = forwardRef<
  HTMLButtonElement,
  ComponentPropsWithoutRef<typeof Button> & { active?: boolean }
>(function ToolbarButton({ className, active, ...props }, ref) {
  return (
    <Button
      ref={ref}
      variant="ghost"
      size="sm"
      className={cn(
        "h-8 gap-1.5 rounded-md px-2.5 text-[13px] font-normal text-foreground/80 hover:bg-muted hover:text-foreground [&_svg]:h-4 [&_svg]:w-4",
        active && "bg-muted text-foreground",
        className,
      )}
      {...props}
    />
  );
});
