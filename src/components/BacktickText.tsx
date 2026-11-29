/**
 * Plain text whose `backticked` spans are commands or names, shown as inline
 * code instead of as backticks. Server messages (Monitoring's probe hints,
 * for one) are written this way so they read right in a log line too.
 *
 * A lone backtick, or an empty pair, stays as typed.
 */
export function BacktickText({ text }: { text: string }) {
  return (
    <>
      {text.split(/(`[^`]+`)/g).map((part, i) =>
        part.length > 2 && part.startsWith("`") && part.endsWith("`") ? (
          <code
            key={i}
            className="rounded bg-muted px-1 py-px font-mono text-[11px] text-foreground"
          >
            {part.slice(1, -1)}
          </code>
        ) : (
          <span key={i}>{part}</span>
        ),
      )}
    </>
  );
}
