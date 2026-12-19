import { Rpc } from "@opencode/plugin/rpc";
import { z } from "zod";
import { pluginId } from "./plugin-id";

const sessionScope = z
  .strictObject({
    sessionId: z
      .string()
      .min(1)
      .max(128)
      .describe("Local OpenCode session to compare."),
    directory: z
      .string()
      .min(1)
      .describe(
        "Expected session directory, checked against the server location.",
      ),
  })
  .describe("Session workspace observed by Desktop.");
const change = z
  .strictObject({
    path: z.string().describe("Workspace-relative path."),
    status: z
      .enum(["added", "modified", "deleted"])
      .describe("Change since first observation."),
    version: z
      .string()
      .describe("Current content and mode fingerprint, or deleted."),
  })
  .describe("One changed workspace entry.");
const revision = z
  .strictObject({
    text: z
      .string()
      .nullable()
      .describe("UTF-8 text when within the preview budget."),
    size: z.number().int().describe("File size in bytes."),
  })
  .nullable()
  .describe("Snapshot entry, or null for an absent file.");
const empty = z.strictObject({}).describe("No additional data.");
const errors = { tracking_error: empty };
export type SessionScope = z.infer<typeof sessionScope>;
export type Change = z.infer<typeof change>;

export const Filesystem = Rpc.define({
  id: pluginId,
  methods: {
    track: { input: sessionScope, output: empty, errors },
    changes: {
      input: sessionScope,
      output: z
        .strictObject({
          since: z
            .number()
            .describe("Baseline creation time in Unix milliseconds."),
          files: z.array(change).describe("Changed paths in lexical order."),
        })
        .describe("Session changes since the baseline."),
      errors,
    },
    compare: {
      input: z
        .strictObject({
          scope: sessionScope,
          path: z
            .string()
            .min(1)
            .describe(
              "Changed path from the snapshot, never resolved on disk.",
            ),
        })
        .describe("Select a file comparison."),
      output: z
        .strictObject({ before: revision, after: revision })
        .describe("Previous and current previews for a change."),
      errors,
    },
  },
  events: {},
});
