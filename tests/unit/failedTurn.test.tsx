// @vitest-environment jsdom
// A message the agent refused, or that failed, says so in the chat.
//
// FOUND BY THE TEST TEAM (2026-12-22): a question outside the agent's topics got
// a toast that left after four seconds and nothing in the chat. After the topics
// were widened, "Save & resend" with the same words did nothing at all.
import { readFileSync } from "node:fs";

import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

import { FailedTurn } from "@/components/playground/FailedTurn";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const page = readFileSync("src/routes/_authenticated/playground.tsx", "utf8");

it("stands under the message, with a way to change it and to send it again", () => {
  const host = document.createElement("div");
  const edit = vi.fn();
  const again = vi.fn();
  act(() =>
    createRoot(host).render(
      <FailedTurn text="This is outside this agent's topics." onEdit={edit} onSendAgain={again} />,
    ),
  );
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("outside this agent's");
  const buttons = [...host.querySelectorAll("button")];
  expect(buttons.map((b) => b.textContent)).toEqual(["Edit message", "Send again"]);
  act(() => buttons.forEach((b) => b.click()));
  expect(edit).toHaveBeenCalledTimes(1);
  expect(again).toHaveBeenCalledTimes(1);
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
