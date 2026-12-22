import { AlertTriangle } from "lucide-react";

import { Button } from "@/components/ui/button";

/** Why the last message got no reply, under it, until it is sent again. */
export function FailedTurn({
  text,
  onEdit,
  onSendAgain,
}: {
  text: string;
  onEdit?: () => void;
  onSendAgain?: () => void;
}) {
  return (
    <div className="flex gap-3" role="alert" data-testid="failed-turn">
      <div className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-amber-500/10 text-amber-600 dark:text-amber-400">
        <AlertTriangle className="h-4 w-4" />
      </div>
      <div className="min-w-0 flex-1 space-y-2">
        <p className="whitespace-pre-wrap break-words pt-1.5 text-sm leading-relaxed">{text}</p>
        {(onEdit || onSendAgain) && (
          <div className="flex gap-2">
            {onEdit && (
              <Button size="sm" variant="outline" className="h-7 text-xs" onClick={onEdit}>
                Edit message
              </Button>
            )}
            {onSendAgain && (
              <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={onSendAgain}>
                Send again
              </Button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
