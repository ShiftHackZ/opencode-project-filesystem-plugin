import { Ipc } from "@opencode/plugin/gui";
import { Schema } from "effect";

export const pluginId = "opencode-project-filesystem-plugin";

const sessionScope = Schema.Struct({
  sessionId: Schema.String,
  directory: Schema.String,
});

const change = Schema.Struct({
  path: Schema.String,
  status: Schema.Literals(["added", "modified", "deleted"]),
  version: Schema.String,
});

const revision = Schema.NullOr(
  Schema.Struct({
    text: Schema.NullOr(Schema.String),
    size: Schema.Number,
  }),
);

export type SessionScope = typeof sessionScope.Type;
export type Change = typeof change.Type;
export type Revision = typeof revision.Type;

export const Filesystem = Ipc.define({
  id: `${pluginId}.filesystem`,
  methods: {
    track: { input: sessionScope },
    changes: {
      input: sessionScope,
      output: Schema.Struct({
        since: Schema.Number,
        files: Schema.Array(change),
      }),
    },
    compare: {
      input: Schema.Struct({ scope: sessionScope, path: Schema.String }),
      output: Schema.Struct({ before: revision, after: revision }),
    },
  },
});
