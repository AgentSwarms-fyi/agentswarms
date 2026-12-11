// What the button that shows and hides the menu says about itself, to a screen
// reader, to a pointer resting on it, and to anything else that reads its
// state.
//
// On a phone the menu is a sheet with its own open state, and the desktop
// state stays "expanded" behind it. Read from the desktop state alone, the
// button said "Collapse sidebar, expanded" over a menu that was closed.

export type MenuButton = {
  expanded: boolean;
  label: string;
  /** Shown while the pointer rests on it: what a click does, and its key. */
  title: string;
};

export function menuButton(args: {
  /** The menu is a sheet over the page, not a rail beside it. */
  isMobile: boolean;
  /** That sheet is open. */
  openMobile: boolean;
  /** The rail is at its full width. */
  railExpanded: boolean;
  /** A Mac keyboard: the key is ⌘ there, Ctrl elsewhere. */
  isMac?: boolean;
}): MenuButton {
  if (args.isMobile) {
    const label = args.openMobile ? "Close menu" : "Open menu";
    // A phone has no keyboard to name.
    return { expanded: args.openMobile, label, title: label };
  }
  const label = args.railExpanded ? "Collapse sidebar" : "Expand sidebar";
  return {
    expanded: args.railExpanded,
    label,
    // Written as the Assistant button writes its key (Ctrl J); B is
    // SIDEBAR_KEYS' first (src/lib/sidebarShortcut.ts).
    title: `${label} (${args.isMac ? "⌘" : "Ctrl"} B)`,
  };
}
