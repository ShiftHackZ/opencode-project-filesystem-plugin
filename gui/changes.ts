import ui from "@opencode/ui";

interface Change {
  path: string;
  status: "added" | "deleted" | "modified";
  version: string;
}
interface Changes {
  since: number;
  files: Change[];
}
type Revision = { text: string | null; size: number } | null;
interface Comparison {
  before: Revision;
  after: Revision;
}

export function isLocal(ctx: WindowContext, session: Session) {
  return (
    session.serverId === "local" &&
    !!session.directory &&
    ctx.GetService("Servers").Endpoint("local")?.sameMachine === true
  );
}

async function rpc<T>(
  ctx: WindowContext,
  session: Session,
  method: string,
  path?: string,
) {
  if (!isLocal(ctx, session))
    throw new Error("Change tracking requires a local session.");
  const scope = { sessionId: session.id, directory: session.directory };
  const result = await ctx
    .GetService("Server")
    .RpcAsync<{ output?: T; message?: string }>(
      ctx.id,
      method,
      path ? { scope, path } : scope,
      { server: "local", directory: session.directory },
    );
  if (!result.ok || !result.json?.output)
    throw new Error(
      result.json?.message ||
        result.error ||
        "Could not read workspace changes.",
    );
  return result.json.output;
}

export async function observe(ctx: WindowContext, session: Session) {
  if (isLocal(ctx, session))
    await rpc(ctx, session, "track").catch(() => {
      /* Commit mode retries and displays tracking failures. */
    });
}

export function changes(
  ctx: WindowContext,
  session: Session,
  changed: ScriptSignal,
) {
  let data: Changes | undefined,
    diff: DiffDocument | undefined,
    preview: Comparison | undefined;
  let isBusy = false;
  let error = "",
    path = "",
    version = "",
    compareError = "";
  let generation = 0,
    request = 0;
  function clear() {
    request++;
    diff?.Close();
    diff = preview = undefined;
    version = compareError = "";
  }
  async function select(next: string) {
    const entry = data?.files.find((file) => file.path === next);
    const fingerprint = JSON.stringify([data?.since, next, entry?.version]);
    if (version === fingerprint) return;
    clear();
    path = next;
    version = fingerprint;
    changed.Fire();
    if (!entry) return;
    const token = request;
    try {
      const pair = await rpc<Comparison>(ctx, session, "compare", next);
      if (token !== request) return;
      preview = pair;
      if (
        pair.before?.text === null ||
        pair.after?.text === null ||
        pair.before?.text === pair.after?.text
      )
        return;
      try {
        diff = ctx.GetService("Diff").FromFiles([
          {
            path: next,
            status: entry.status,
            before: pair.before?.text ?? "",
            after: pair.after?.text ?? "",
          },
        ]);
      } catch {
        /* Keep both text panes if the host diff line or byte limit is exceeded. */
      }
    } catch (cause) {
      if (token === request) {
        compareError = String(cause);
        version = "";
      }
    } finally {
      if (token === request) changed.Fire();
    }
  }
  async function refresh() {
    if (isBusy || !isLocal(ctx, session)) return;
    const token = generation;
    isBusy = true;
    changed.Fire();
    try {
      const result = await rpc<Changes>(ctx, session, "changes");
      if (token !== generation) return;
      data = result;
      error = "";
      if (path) await select(path);
    } catch (cause) {
      if (token === generation) error = String(cause);
    } finally {
      if (token === generation) {
        isBusy = false;
        changed.Fire();
      }
    }
  }
  function list(open: (path: string) => void) {
    if (!isLocal(ctx, session))
      return ui.text(
        "Change tracking is available for local desktop sessions.",
        { wrap: true, pad: 10 },
      );
    const files = data?.files ?? [];
    return ui.col({ grow: 1, minH: 0, w: "full", gap: 6 }, [
      ui.row({ align: "center", w: "full", px: 6 }, [
        ui.text(data ? `${files.length} changed` : "Session changes", {
          grow: 1,
          help: data
            ? `Tracking since ${new Date(data.since).toLocaleString()}`
            : undefined,
        }),
        ui.iconButton({
          icon: "outline-rotate-clockwise",
          label: "Refresh changes",
          disabled: isBusy,
          onPress: refresh,
        }),
      ]),
      error
        ? ui.text(error, { role: "alert", wrap: true, pad: 8 })
        : !data
          ? ui.text("Reading workspace changes…", {
              role: "status",
              wrap: true,
              pad: 8,
            })
          : !files.length
            ? ui.text("No changes in this session.", { wrap: true, pad: 8 })
            : ui.virtualList({
                count: files.length,
                grow: 1,
                estimatedRowHeight: 42,
                version: changed.Version(),
                rowKey: (index) => files[index].path,
                renderRow: (index) => {
                  const file = files[index],
                    split = file.path.lastIndexOf("/") + 1;
                  const label = `${file.status}: ${file.path}`;
                  return ui.option(
                    {
                      w: "full",
                      key: file.path,
                      selected: file.path === path,
                      label,
                      help: label,
                      onPress: () => open(file.path),
                    },
                    [
                      ui.text(file.status[0].toUpperCase(), {
                        color:
                          file.status === "added"
                            ? "status-success"
                            : file.status === "deleted"
                              ? "status-danger"
                              : "status-info",
                      }),
                      ui.col({ grow: 1, minW: 0 }, [
                        ui.text(file.path.slice(split), { truncate: true }),
                        !!split &&
                          ui.text(file.path.slice(0, split), {
                            size: 12,
                            truncate: true,
                            color: "text-weak",
                          }),
                      ]),
                    ],
                  );
                },
              }),
    ]);
  }
  function side(label: string, entry: Revision) {
    return ui.col(
      { grow: 1, minW: 0, h: "full", gap: 8, pad: 8, scrollY: true },
      [
        ui.text(label, { role: "heading" }),
        ui.text(
          entry
            ? (entry.text ?? `Text preview unavailable (${entry.size} bytes).`)
            : "File absent.",
          { wrap: true, selectable: true },
        ),
      ],
    );
  }
  function render() {
    if (error || compareError)
      return ui.text(error || compareError, {
        role: "alert",
        wrap: true,
        pad: 12,
      });
    if (!data?.files.some((item) => item.path === path))
      return ui.text("This file has no remaining session changes.", {
        wrap: true,
        pad: 12,
      });
    if (diff)
      return ui.diffView({
        diff,
        mode: "split",
        expand: true,
        w: "full",
        grow: 1,
        minH: 0,
      });
    if (!preview)
      return ui.text("Loading comparison…", { role: "status", pad: 12 });
    return ui.row({ w: "full", grow: 1, minH: 0 }, [
      side("Before", preview.before),
      side("After", preview.after),
    ]);
  }
  function dispose() {
    generation++;
    isBusy = false;
    data = undefined;
    error = "";
    clear();
  }
  return {
    list,
    render,
    select,
    refresh,
    dispose,
    close: () => {
      path = "";
      clear();
    },
    hasFailed: () => !!error,
  };
}
