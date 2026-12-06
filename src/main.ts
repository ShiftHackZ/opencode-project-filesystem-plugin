import type { Plugin } from "@opencode/plugin/gui";
import { realpath } from "node:fs/promises";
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

export const main: Plugin.MainSetup = (ctx) => {
  const sessions = new Map<string, Promise<Tracking>>();
  const lifetime = new AbortController();

  function track(scope: SessionScope): Promise<Tracking> {
    const key = JSON.stringify([scope.sessionId, scope.directory]);
    const existing = sessions.get(key);
    if (existing) {
      sessions.delete(key);
      sessions.set(key, existing);
      return existing;
    }

    const pending = (async () => {
      const session = await ctx.client.session.get({
        sessionID: scope.sessionId,
      });
      if (session.location.directory !== scope.directory) {
        throw new Error("The session's workspace has changed.");
      }
      const root = await realpath(session.location.directory);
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

  ctx.provide(Filesystem, {
    async track(scope) {
      await track(scope);
    },
    async changes(scope) {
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
    },
    async compare({ scope, path }) {
      const tracking = await track(scope);
      const before = tracking.baseline.get(path) ?? null;
      const after =
        (await (tracking.refresh ?? tracking.current)).get(path) ?? null;
      return { before, after };
    },
  });

  return () => {
    lifetime.abort();
    sessions.clear();
  };
};
