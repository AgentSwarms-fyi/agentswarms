// Fields that edit a list as text (R687). They keep what was typed and report
// the parsed list on every change, so a comma, a new line or a space typed at
// the end stays on screen; leaving the field writes the list out tidily.
import { type ChangeEvent, type ComponentProps, useEffect, useState } from "react";

import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { type ListSeparator, listText, parseList, textForList } from "@/lib/ontology/listText";

function useListDraft(
  list: readonly string[],
  onList: (items: string[]) => void,
  sep: ListSeparator,
  max?: number,
) {
  const [text, setText] = useState(() => listText(list, sep));
  // The list changed some other way (an undo, a reload): show it, unless the
  // text already says it.
  useEffect(() => {
    setText((t) => textForList(t, list, sep, max));
  }, [list, sep, max]);
  return {
    value: text,
    onChange: (e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      setText(e.target.value);
      onList(parseList(e.target.value, sep, max));
    },
    onBlur: () => setText(listText(parseList(text, sep, max), sep)),
  };
}

type ListProps = {
  list: readonly string[];
  onList: (items: string[]) => void;
  /** Most items kept; the rest are dropped as the schema would refuse them. */
  max?: number;
};

/** A comma-separated list in one line: "client, account". */
export function CommaListInput({
  list,
  onList,
  max,
  ...rest
}: ListProps & Omit<ComponentProps<typeof Input>, "value" | "onChange" | "onBlur" | "list">) {
  const draft = useListDraft(list, onList, ",", max);
  return <Input {...rest} {...draft} />;
}

/** One value per line. */
export function LineListTextarea({
  list,
  onList,
  max,
  ...rest
}: ListProps & Omit<ComponentProps<typeof Textarea>, "value" | "onChange" | "onBlur">) {
  const draft = useListDraft(list, onList, "\n", max);
  return <Textarea {...rest} {...draft} />;
}
