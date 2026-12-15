// Agent Chat attachments: what an image and a document may be, and what the
// model is sent of them. src/lib/chatAttachments.ts holds the rules, shared by
// the composer and /api/chat.
//
// FOUND CHECKING THE DOCS AGAINST THE CODE (2026-12-15): a photo over about
// 375 KB refused the whole turn with "Start a new chat, or trim the history"
// (the image counted against the 500k-character text ceiling), and documents
// were cut to 12,000 characters without a word.
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import {
  DOC_CHARS_SENT,
  IMAGE_KEEP_CHARS,
  IMAGE_LONG_EDGE,
  IMAGE_MAX_CHARS,
  MAX_IMAGES,
  MAX_IMAGE_CHARS,
  dataUrlBytes,
  docCutNote,
  docForModel,
  formatSize,
  imageRefusal,
  keepAsPicked,
  scaledSize,
} from "@/lib/chatAttachments";
import {
  MAX_BODY_CHARS,
  conversationLimitMessage,
  conversationOverLimit,
  isConversationTooLarge,
} from "@/utils/observability/traceSanitize";

const img = (chars: number) => ({
  type: "image_url",
  image_url: { url: `data:image/jpeg;base64,${"A".repeat(chars)}` },
});
const turn = (...parts: unknown[]) => ({ role: "user", content: parts });

describe("an image counts against its own ceiling, not the text one", () => {
  it("lets a turn carry a photo far past the text ceiling", () => {
    // 600,000 characters of base64 is a 440 KB photo: refused before.
    const msgs = [turn({ type: "text", text: "what is this?" }, img(600_000))];
    expect(conversationOverLimit(msgs)).toBeNull();
    expect(isConversationTooLarge(msgs)).toBe(false);
  });

  it("still refuses text past 500k characters, whatever images there are", () => {
    const msgs = [{ role: "user", content: "x".repeat(MAX_BODY_CHARS + 1) }];
    expect(conversationOverLimit(msgs)).toBe("text");
    // An image does not hide text: the text is measured without it.
    const mixed = [turn({ type: "text", text: "x".repeat(MAX_BODY_CHARS + 1) }, img(10))];
    expect(conversationOverLimit(mixed)).toBe("text");
  });

  it("refuses more images than a chat carries, or more of them than it holds", () => {
    const many = [turn(...Array.from({ length: MAX_IMAGES + 1 }, () => img(10)))];
    expect(conversationOverLimit(many)).toBe("images");
    const exactly = [turn(...Array.from({ length: MAX_IMAGES }, () => img(10)))];
    expect(conversationOverLimit(exactly)).toBeNull();
    const heavy = [turn(img(MAX_IMAGE_CHARS / 2), img(MAX_IMAGE_CHARS / 2 + 100))];
    expect(conversationOverLimit(heavy)).toBe("images");
  });

  it("counts every image of the history, each turn sending them all again", () => {
    // Less the data URLs' own prefixes, so two of them just fit.
    const half = Math.floor(MAX_IMAGE_CHARS / 2) - 100;
    expect(conversationOverLimit([turn(img(half)), turn(img(half))])).toBeNull();
    expect(conversationOverLimit([turn(img(half)), turn(img(half)), turn(img(1_000))])).toBe(
      "images",
    );
  });

  it("says which ceiling, and that a new chat is the way on for images", () => {
    expect(conversationLimitMessage("images")).toBe(
      `A chat can carry ${MAX_IMAGES} images and ${formatSize((MAX_IMAGE_CHARS * 3) / 4)} of them, and every image attached so far is sent again with each turn. Start a new chat to attach more.`,
    );
    expect(conversationLimitMessage("text")).toContain("500k characters of text");
  });
});

describe("the composer refuses at attach time what the server would refuse at send", () => {
  it("refuses one image still too big after being made smaller, naming it", () => {
    const why = imageRefusal("scan.png", IMAGE_MAX_CHARS + 1, { images: 0, chars: 0 });
    expect(why).toMatch(/^scan\.png was not attached: it is .* even made smaller/);
    expect(imageRefusal("ok.jpg", IMAGE_MAX_CHARS, { images: 0, chars: 0 })).toBeNull();
  });

  it("refuses an image the chat has no room for, saying how much it carries", () => {
    const full = { images: MAX_IMAGES, chars: 1_000 };
    expect(imageRefusal("21st.jpg", 100, full)).toMatch(
      /^21st\.jpg was not attached: this chat already carries 20 images .* Start a new chat to attach it\.$/,
    );
    const heavy = { images: 3, chars: MAX_IMAGE_CHARS - 50 };
    expect(imageRefusal("last.jpg", 100, heavy)).toContain("already carries 3 images");
    expect(imageRefusal("fits.jpg", 50, heavy)).toBeNull();
  });

  it("agrees with the server on the same numbers", () => {
    // The composer's check passes exactly what the route accepts.
    const held = { images: MAX_IMAGES - 1, chars: MAX_IMAGE_CHARS - IMAGE_MAX_CHARS };
    expect(imageRefusal("edge.jpg", IMAGE_MAX_CHARS, held)).toBeNull();
    const msgs = [
      turn(...Array.from({ length: MAX_IMAGES - 1 }, (_, i) => img(i === 0 ? held.chars : 0))),
      turn(img(IMAGE_MAX_CHARS)),
    ];
    // Each data URL carries its 23-character prefix on top; the composer counts
    // whole data URLs too, so the route's count is never below it.
    expect(conversationOverLimit(msgs)).toBe("images");
    const trimmed = [
      turn(
        ...Array.from({ length: MAX_IMAGES - 1 }, (_, i) => img(i === 0 ? held.chars - 1_000 : 0)),
      ),
      turn(img(IMAGE_MAX_CHARS - 1_000)),
    ];
    expect(conversationOverLimit(trimmed)).toBeNull();
  });
});

describe("how an image is made small enough", () => {
  it("keeps one within the long edge and small already as it was picked", () => {
    expect(keepAsPicked({ width: 1200, height: 800, chars: IMAGE_KEEP_CHARS })).toBe(true);
    expect(keepAsPicked({ width: IMAGE_LONG_EDGE + 1, height: 10, chars: 100 })).toBe(false);
    expect(keepAsPicked({ width: 800, height: 600, chars: IMAGE_KEEP_CHARS + 1 })).toBe(false);
  });

  it("brings the longer edge down to the limit, keeping the shape", () => {
    expect(scaledSize(4032, 3024, IMAGE_LONG_EDGE)).toEqual({ width: 1568, height: 1176 });
    expect(scaledSize(3024, 4032, IMAGE_LONG_EDGE)).toEqual({ width: 1176, height: 1568 });
    expect(scaledSize(1000, 500, IMAGE_LONG_EDGE)).toEqual({ width: 1000, height: 500 });
    expect(scaledSize(10_000, 1, IMAGE_LONG_EDGE)).toEqual({ width: 1568, height: 1 });
  });

  it("says sizes in the units people read", () => {
    expect(dataUrlBytes("data:image/png;base64,AAAA")).toBe(3);
    expect(formatSize(500)).toBe("500 B");
    expect(formatSize(310 * 1024)).toBe("310 KB");
    expect(formatSize((MAX_IMAGE_CHARS * 3) / 4)).toBe("4.3 MB");
  });
});

describe("a document longer than is sent says so", () => {
  it("sends a short document whole, with its name", () => {
    expect(docForModel("notes.md", "hello")).toBe("[Attached document: notes.md]\nhello");
    expect(docCutNote("x".repeat(DOC_CHARS_SENT))).toBeNull();
  });

  it("cuts a long one and tells the model it was cut, and by how much", () => {
    const text = "y".repeat(48_213);
    const sent = docForModel("report.pdf", text);
    expect(sent).toMatch(
      /^\[Attached document: report\.pdf\. Only its first 12,000 of 48,213 characters are included; the rest was not sent, so say so if the question needs it\.\]\n/,
    );
    expect(sent.split("\n")[1]).toHaveLength(DOC_CHARS_SENT);
    expect(docCutNote(text)).toBe("first 12,000 of 48,213 characters");
  });
});

describe("Agent Chat uses these rules", () => {
  const page = readFileSync("src/routes/_authenticated/playground.tsx", "utf8");

  it("sends documents through docForModel, never a bare slice", () => {
    expect(page).toContain("docForModel(d.name, d.text)");
    expect(page).not.toMatch(/text\.slice\(0, 12000\)/);
  });

  it("makes images smaller, then checks them against the chat's ceiling, at attach time", () => {
    expect(page).toContain("await prepareChatImage(f)");
    expect(page).toContain("imageRefusal(f.name, dataUrl.length, held)");
    // The history's images count: each turn sends them all again.
    expect(page).toMatch(
      /for \(const m of messages\)[\s\S]{0,300}held\.chars \+= a\.dataUrl\.length/,
    );
  });

  it("shows on the chip what is sent when it is not the whole file", () => {
    expect(page).toContain('a.kind === "doc" ? docCutNote(a.text) : (a.note ?? null)');
  });
});

describe("the Image Playground sends its inputs by the same rules", () => {
  // It posts to /api/chat too, and promised 8 MB uploads while the route
  // refused any request over 500k characters: an input over about 375 KB
  // failed the run.
  const page = readFileSync("src/routes/_authenticated/image-playground.tsx", "utf8");

  it("makes each input smaller, then checks it, upload or reused result alike", () => {
    expect(page).toContain("await prepareChatImage(file)");
    expect(page).toContain("imageRefusal(file.name, dataUrl.length, held)");
    expect(page).toContain(
      'prepared(dataUrlToFile(img.dataUrl, "previous-result.png"), heldImages())',
    );
    expect(page).not.toContain("8 * 1024 * 1024");
  });

  it("says no when four inputs are there, instead of saying it added one", () => {
    const reuse = page.slice(page.indexOf("async function reuseAsInput("));
    expect(reuse.indexOf("if (inputImages.length >= MAX_INPUT_IMAGES)")).toBeGreaterThan(-1);
    expect(reuse.indexOf("if (inputImages.length >= MAX_INPUT_IMAGES)")).toBeLessThan(
      reuse.indexOf('toast.info("Added as input'),
    );
  });
});
