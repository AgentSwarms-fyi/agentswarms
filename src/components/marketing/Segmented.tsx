import { cn } from "@/lib/utils";

/**
 * A few choices side by side, one of them on: how you host it, which region,
 * which team. Arrow keys move between them, as in a group of radio buttons.
 * On a phone the choices share the width in `columns` even columns.
 */
export function Segmented<T extends string>({
  label,
  options,
  value,
  onChange,
  columns = 3,
  className,
}: {
  label: string;
  options: readonly { id: T; name: string }[];
  value: T;
  onChange: (next: T) => void;
  columns?: 2 | 3;
  className?: string;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={cn(
        "grid w-full gap-1 rounded-2xl border border-border bg-background p-1 sm:inline-flex sm:w-auto sm:flex-wrap sm:rounded-full",
        columns === 2 ? "grid-cols-2" : "grid-cols-3",
        className,
      )}
    >
      {options.map((o, i) => (
        <button
          key={o.id}
          type="button"
          role="radio"
          aria-checked={value === o.id}
          tabIndex={value === o.id ? 0 : -1}
          onClick={() => onChange(o.id)}
          onKeyDown={(e) => {
            const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
            if (!step) return;
            e.preventDefault();
            const next = (i + step + options.length) % options.length;
            onChange(options[next].id);
            (e.currentTarget.parentElement?.children[next] as HTMLElement | undefined)?.focus();
          }}
          className={cn(
            "rounded-xl px-2 py-2 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary sm:rounded-full sm:px-4",
            value === o.id
              ? "bg-foreground text-background"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          {o.name}
        </button>
      ))}
    </div>
  );
}
