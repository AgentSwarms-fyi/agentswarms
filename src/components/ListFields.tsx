// Fields that edit a list as text (R687, R689). They keep what was typed and
// report the parsed list on every change, so a comma, a new line or a space
// typed at the end stays on screen; leaving the field writes the list out
// tidily. Use them for any list a form takes as text; a field whose value is
// the list joined again loses what was just typed.
import { type ChangeEvent, type ComponentProps, useEffect, useState } from "react";

import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { type ListSeparator, listText, parseList, textForList } from "@/lib/listText";

function useListDraft(
  list: readonly string[],
  onList: (items: string[]) => void,
  sep: ListSeparator,
  max?: number,
  normalize?: (item: string) => string,
) {
  const [text, setText] = useState(() => listText(list, sep));
  // The list changed some other way (an undo, a reload, a row removed above
  // this one): show it, unless the text already says it.
  useEffect(() => {
    setText((t) => textForList(t, list, sep, max, normalize));
  }, [list, sep, max, normalize]);
  return {
    value: text,
    onChange: (e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      setText(e.target.value);
      onList(parseList(e.target.value, sep, max, normalize));
    },
    onBlur: () => setText(listText(parseList(text, sep, max, normalize), sep)),
  };
}

type ListProps = {
  list: readonly string[];
  onList: (items: string[]) => void;
  /** Most items kept; the rest are dropped as the schema would refuse them. */
  max?: number;
  /** Applied to each item as it is parsed, e.g. upper-casing a cell range. */
  normalize?: (item: string) => string;
};

/** A comma-separated list in one line: "client, account". */
export function CommaListInput({
  list,
  onList,
  max,
  normalize,
  ...rest
}: ListProps & Omit<ComponentProps<typeof Input>, "value" | "onChange" | "onBlur" | "list">) {
  const draft = useListDraft(list, onList, ",", max, normalize);
  return <Input {...rest} {...draft} />;
}

/** One value per line. */
export function LineListTextarea({
  list,
  onList,
  max,
  normalize,
  ...rest
}: ListProps & Omit<ComponentProps<typeof Textarea>, "value" | "onChange" | "onBlur">) {
  const draft = useListDraft(list, onList, "\n", max, normalize);
  return <Textarea {...rest} {...draft} />;
}
