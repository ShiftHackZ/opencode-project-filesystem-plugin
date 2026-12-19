import { Plugin } from "@opencode/plugin";
import { realpath } from "node:fs/promises";
import { pluginId } from "./plugin-id";
import { Filesystem, type Change, type SessionScope } from "./contract";
import { scan, type Snapshot } from "./snapshot";

const retainedSessions = 8;

interface Tracking {
  readonly root: string;
  readonly since: number;
  readonly baseline: Snapshot;
  current: Snapshot;
  refresh?: Promise<Snapshot>;
}

// Share the eight-entry budget across location registrations in this server.
const stateKey = Symbol.for(`${pluginId}.snapshots.v1`);
const host = globalThis as typeof globalThis & {
  [stateKey]?: Map<string, Promise<Tracking>>;
};
const sessions = (host[stateKey] ??= new Map<string, Promise<Tracking>>());

export default Plugin.define({
  id: pluginId,
  async setup(ctx) {
    const lifetime = new AbortController();

    async function track(scope: SessionScope): Promise<Tracking> {
      if (ctx.location.workspaceID)
        throw new Error("Change tracking requires a local workspace.");
      const session = await ctx.session.get({ sessionID: scope.sessionId });
      if (
        session.location.directory !== scope.directory ||
        scope.directory !== ctx.location.directory
      )
        throw new Error("The session's workspace has changed.");
      lifetime.signal.throwIfAborted();
      const root = await realpath(ctx.location.directory);
      const key = JSON.stringify([scope.sessionId, scope.directory]);
      const existing = sessions.get(key);
      if (existing) {
        const tracking = await existing;
        if (tracking.root !== root) {
          if (sessions.get(key) === existing) sessions.delete(key);
          throw new Error("The workspace directory has moved.");
        }
        lifetime.signal.throwIfAborted();
        if (sessions.get(key) !== existing)
          throw new Error(
            "The workspace baseline has expired. Refresh to retry.",
          );
        sessions.delete(key);
        sessions.set(key, existing);
        return existing;
      }

      const pending = (async () => {
        const baseline = await scan(root, undefined, lifetime.signal);
        return { root, since: Date.now(), baseline, current: baseline };
      })();
      sessions.set(key, pending);
      if (sessions.size > retainedSessions) {
        const oldest = sessions.keys().next().value;
        if (oldest !== undefined) sessions.delete(oldest);
      }
      void pending.catch(() => {
        if (sessions.get(key) === pending) sessions.delete(key);
      });
      return pending;
    }

    function refresh(tracking: Tracking): Promise<Snapshot> {
      tracking.refresh ??= scan(
        tracking.root,
        tracking.current,
        lifetime.signal,
        (path, entry) => entry.digest !== tracking.baseline.get(path)?.digest,
      )
        .then((current) => (tracking.current = current))
        .finally(() => {
          tracking.refresh = undefined;
        });
      return tracking.refresh;
    }

    await ctx.rpc.register(Filesystem, {
      async track(scope, rpc) {
        try {
          await track(scope);
          return {};
        } catch (cause) {
          return rpc.error("tracking_error", String(cause), {});
        }
      },
      async changes(scope, rpc) {
        try {
          const tracking = await track(scope);
          const current = await refresh(tracking);
          const files: Change[] = [];

          for (const [path, after] of current) {
            const before = tracking.baseline.get(path);
            if (before?.digest === after.digest) continue;
            files.push({
              path,
              status: before ? "modified" : "added",
              version: after.digest,
            });
          }
          for (const [path] of tracking.baseline) {
            if (!current.has(path))
              files.push({ path, status: "deleted", version: "deleted" });
          }
          files.sort((left, right) => left.path.localeCompare(right.path));
          return { since: tracking.since, files };
        } catch (cause) {
          return rpc.error("tracking_error", String(cause), {});
        }
      },
      async compare({ scope, path }, rpc) {
        try {
          const tracking = await track(scope);
          const before = tracking.baseline.get(path) ?? null;
          const after =
            (await (tracking.refresh ?? tracking.current)).get(path) ?? null;
          if (before?.digest === after?.digest)
            return { before: null, after: null };
          const revision = (entry: typeof before) =>
            entry && { text: entry.text, size: entry.size };
          return { before: revision(before), after: revision(after) };
        } catch (cause) {
          return rpc.error("tracking_error", String(cause), {});
        }
      },
    });

    return () => {
      lifetime.abort();
      for (const key of sessions.keys()) {
        if (JSON.parse(key)[1] === ctx.location.directory) sessions.delete(key);
      }
    };
  },
});
