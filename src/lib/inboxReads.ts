// The approvals inbox and the notification bell, and a canvas run raising an
// approval. Since R450 what they carry is sealed under its owner's user key,
// which the browser does not hold, so they go through the server
// (src/utils/inbox.functions.ts); this gives the answers back as
// `{ data, error }`, as Supabase did, so the callers' handling stays what it was.
import type { ApprovalsCursor } from "@/lib/approvalsInbox";
import { withToken } from "@/lib/chatHistory";
import {
  listNotifications,
  listPendingApprovals,
  raiseSwarmApproval,
  withdrawSwarmApproval,
} from "@/utils/inbox.functions";

/**
 * The pending approvals the signed-in user may see, newest first, a page at a
 * time (R563): `limit` of them, older than `before` when it is given. `total`
 * comes with the first page.
 */
export async function pendingApprovals(
  opts: { limit?: number; before?: ApprovalsCursor | null } = {},
) {
  const r = await withToken((t) =>
    listPendingApprovals({
      data: { access_token: t, limit: opts.limit, before: opts.before ?? null },
    }),
  );
  return {
    data: r.data?.approvals ?? null,
    total: r.data?.total ?? null,
    more: r.data?.more ?? false,
    error: r.error,
  };
}

/** The signed-in user's latest notifications. */
export async function myNotifications() {
  const r = await withToken((t) => listNotifications({ data: { access_token: t } }));
  return { data: r.data?.notifications ?? null, error: r.error };
}

/** Raise an approval for a step of a run on the canvas. */
export async function raiseApproval(args: {
  runId: string | null;
  label: string;
  avatar: string;
  title: string;
  risk: string;
  content: string;
  approverUserIds: string[];
  approverGroupIds: string[];
}) {
  const r = await withToken((t) =>
    raiseSwarmApproval({
      data: {
        access_token: t,
        run_id: args.runId,
        label: args.label,
        avatar: args.avatar,
        title: args.title,
        risk: args.risk,
        content: args.content,
        approver_user_ids: args.approverUserIds,
        approver_group_ids: args.approverGroupIds,
      },
    }),
  );
  return { data: r.data?.id ? { id: r.data.id } : null, error: r.error };
}

/**
 * Withdraw a request a canvas run raised, once the run has stopped waiting for
 * it (R632). Gives back the status the request ended with: "cancelled", or the
 * decision someone made just before.
 */
export async function withdrawApproval(id: string) {
  const r = await withToken((t) =>
    withdrawSwarmApproval({ data: { access_token: t, approval_id: id } }),
  );
  return { status: r.data?.status ?? null, error: r.error };
}
