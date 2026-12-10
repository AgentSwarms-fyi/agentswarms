// What the Shares dialog's forms may send, one definition for the server
// functions that check it and the dialog that stops its boxes at the same
// lengths (R676). Each refusal names the field by the dialog's label and says
// what the field takes: before, a "Shared as" with a space came back as the
// validator's issue JSON, and the limits were written nowhere a user could see.
import { z } from "zod";

import { SHARE_NAME_RE, SHARED_AS_RE } from "@/lib/deltaSharing";

export const SHARE_DESCRIPTION_MAX = 400;
export const SHARED_AS_MAX = 128;
export const ROW_FILTER_MAX = 2000;
export const MASKED_COLUMNS_MAX = 200;
export const TOKEN_LABEL_MAX = 80;
export const EXPIRES_DAYS_MAX = 3650;

const SHARED_AS_RULE = `Shared as: letters, digits, _ and - only, up to ${SHARED_AS_MAX} characters, not starting with -`;
const TOKEN_LABEL_RULE = `Token label: 1 to ${TOKEN_LABEL_MAX} characters`;
const EXPIRES_RULE = `Expires in days: a whole number from 1 to ${EXPIRES_DAYS_MAX.toLocaleString("en-US")}`;

export const CreateShareInput = z.object({
  access_token: z.string().min(1),
  name: z.string().regex(SHARE_NAME_RE, "Name: lower-case letters, digits, - and _; up to 63"),
  description: z
    .string()
    .max(SHARE_DESCRIPTION_MAX, `Description: up to ${SHARE_DESCRIPTION_MAX} characters`)
    .optional(),
});

export const AddShareTableInput = z.object({
  access_token: z.string().min(1),
  share_id: z.string().uuid(),
  schema: z.string().min(1).max(128),
  table: z.string().min(1).max(128),
  shared_as: z.string().regex(SHARED_AS_RE, SHARED_AS_RULE).optional(),
  row_filter: z
    .string()
    .max(
      ROW_FILTER_MAX,
      `Rows they can see: up to ${ROW_FILTER_MAX.toLocaleString("en-US")} characters`,
    )
    .optional(),
  masked_columns: z
    .array(z.string().min(1).max(128, "Masked columns: a column name is up to 128 characters"))
    .max(MASKED_COLUMNS_MAX, `Masked columns: up to ${MASKED_COLUMNS_MAX}`)
    .optional(),
  mask_style: z.enum(["null", "hash"]).optional(),
});

export const MintShareTokenInput = z.object({
  access_token: z.string().min(1),
  share_id: z.string().uuid(),
  label: z.string().min(1, TOKEN_LABEL_RULE).max(TOKEN_LABEL_MAX, TOKEN_LABEL_RULE),
  recipient_email: z.string().email("Recipient email: not an email address").optional(),
  expires_in_days: z
    .number()
    .int(EXPIRES_RULE)
    .min(1, EXPIRES_RULE)
    .max(EXPIRES_DAYS_MAX, EXPIRES_RULE)
    .optional(),
});
