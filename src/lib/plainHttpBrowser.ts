// What a browser leaves out of a page that is not on HTTPS, put back.
//
// FOUND BY TESTERS on an install reached at http://<address>: the BI workspace
// and other screens stopped with "crypto.randomUUID is not a function".
// Browsers offer crypto.randomUUID and navigator.clipboard only to a secure
// context, which http://localhost is and http://10.0.0.5 is not, so this never
// showed on a developer's machine. A first install is often on plain HTTP until
// its certificate is ready, and this app's own pages should work there.
//
// Imported first by the router, for the sake of every screen and of the
// libraries that call these as well. On the server, on HTTPS and on localhost
// the browser's own are there and nothing is done.
//
// It does not make plain HTTP safe: a password typed there is readable on the
// way. The sign-in page and the deployment guide say so.

/** A version 4 UUID from the same random source, which HTTP pages do have. */
export function uuidV4(random: (bytes: Uint8Array) => Uint8Array): string {
  const b = random(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const hex = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20),
  ].join("-");
}

/** Copy through a selection, as pages did before navigator.clipboard. */
function copyText(text: string): Promise<void> {
  const box = document.createElement("textarea");
  box.value = text;
  box.setAttribute("readonly", "");
  box.setAttribute("aria-hidden", "true");
  box.style.position = "fixed";
  box.style.opacity = "0";
  const focused = document.activeElement as HTMLElement | null;
  // Inside an open dialog, which would take the focus back from outside it.
  (focused?.closest("[role=dialog]") ?? document.body).appendChild(box);
  box.select();
  const copied = document.execCommand("copy");
  box.remove();
  focused?.focus?.();
  return copied
    ? Promise.resolve()
    : Promise.reject(new Error("This browser copies only on an HTTPS page."));
}

export function restoreForPlainHttp(scope: {
  crypto?: Crypto;
  navigator?: Navigator;
  document?: Document;
}): void {
  const c = scope.crypto;
  if (c && typeof c.randomUUID !== "function") {
    Object.defineProperty(c, "randomUUID", {
      configurable: true,
      value: () => uuidV4((b) => c.getRandomValues(b)),
    });
  }
  // Only writing: reading what someone copied elsewhere has no older way, and
  // the sheets say so when they cannot.
  if (scope.document && scope.navigator && !scope.navigator.clipboard) {
    Object.defineProperty(scope.navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: copyText,
        readText: () =>
          Promise.reject(new Error("This browser reads the clipboard only on an HTTPS page.")),
      },
    });
  }
}

restoreForPlainHttp(globalThis as Parameters<typeof restoreForPlainHttp>[0]);
