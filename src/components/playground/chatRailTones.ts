// The chat icons on the folded Agent Chat list (ChatRail): black and white,
// as the rest of the app. Every chat is the same quiet grey tile; the open
// chat is the reverse (a dark tile with a light icon, or light on dark in the
// dark theme), with a bar in the same ink at the rail's edge. A chat whose
// title cannot be read (its key is gone) has a dashed outline instead.
// These replace twelve colours, one per chat: the UI stays black and white.

export type RailTone = { tile: string; on: string; bar: string };

const CHAT: RailTone = {
  tile: "border-border bg-muted/60 text-foreground/75 hover:bg-muted",
  on: "border-foreground bg-foreground text-background hover:bg-foreground",
  bar: "bg-foreground",
};

const UNREADABLE: RailTone = {
  tile: "border-dashed border-border bg-transparent text-muted-foreground/70 hover:bg-muted/60",
  on: "border-foreground/70 bg-muted text-foreground hover:bg-muted",
  bar: "bg-muted-foreground",
};

/** The tile a chat's icon is drawn in. */
export function railTone(chat: { unreadable?: string | null }): RailTone {
  return chat.unreadable ? UNREADABLE : CHAT;
}
