// A message the agent refused, or that failed, says so in the chat.
//
// FOUND BY THE TEST TEAM (2026-12-22): a question outside the agent's topics got
// a toast that left after four seconds and nothing in the chat. After the topics
// were widened, "Save & resend" with the same words did nothing at all.
import { readFileSync } from "node:fs";

import { Children, isValidElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";

import { FailedTurn } from "@/components/playground/FailedTurn";

const page = readFileSync("src/routes/_authenticated/playground.tsx", "utf8");

it("stands under the message, with a way to change it and to send it again", () => {
  const edit = vi.fn();
  const again = vi.fn();
  const failed = FailedTurn({
    text: "This is outside this agent's topics.",
    onEdit: edit,
    onSendAgain: again,
  });
  const html = renderToStaticMarkup(failed);
  expect(html).toContain('role="alert"');
  expect(html).toContain("outside this agent&#x27;s topics.");
  expect([...html.matchAll(/<button[^>]*>([^<]*)</g)].map((m) => m[1])).toEqual([
    "Edit message",
    "Send again",
  ]);
  /** What each button does when pressed, in order. */
  const presses = (node: ReactNode): (() => void)[] =>
    Children.toArray(node).flatMap((n) => {
      if (!isValidElement<{ onClick?: () => void; children?: ReactNode }>(n)) return [];
      return n.props.onClick ? [n.props.onClick] : presses(n.props.children);
    });
  const [first, second] = presses(failed);
  first();
  expect([edit.mock.calls.length, again.mock.calls.length]).toEqual([1, 0]);
  second();
  expect([edit.mock.calls.length, again.mock.calls.length]).toEqual([1, 1]);
});

it("is set by every failed turn and cleared by the next one", () => {
  const run = page.slice(page.indexOf("async function runAndHandleFallback("));
  expect(run.slice(0, 700)).toContain("setFailedTurn(null);");
  expect(run.slice(0, 2200).match(/setFailedTurn\(\{ convo, text/g)).toHaveLength(2);
  expect(page).toContain("failedTurn?.convo === activeConvo");
});

it("Save & resend sends the words as they are, with the files they came with", () => {
  const save = page.slice(page.indexOf("function saveEdit()"));
  expect(save.slice(0, 160)).toContain("if (draft.trim()) onEdit?.(message.id, draft);");
  expect(save.slice(0, 160)).not.toContain("message.content.trim()");
  expect(page).toContain("metadata: files ? { attachments: files } : undefined");
});
