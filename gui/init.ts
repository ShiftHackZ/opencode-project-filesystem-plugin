import plugin from "@opencode/plugin";
import { observe } from "./changes";
import { workspace } from "./workspace";

const id = "project",
  title = "Project filesystem",
  icon = "file-tree";
export default plugin.defineWindow((ctx) => {
  const sessions = ctx.GetService("Sessions");
  const layout = ctx.GetService("Layout");
  const workspaces = new Map<string, ReturnType<typeof workspace>>();
  const changed = ctx.CreateSignal();
  const key = (session: Session) =>
    JSON.stringify([session.serverId, session.id, session.directory]);
  function mount(session: Session) {
    if (!session.directory) return;
    const tab = key(session);
    const state = workspaces.get(tab) ?? workspace(ctx, session);
    workspaces.delete(tab);
    workspaces.set(tab, state);
    if (workspaces.size > 8) {
      const oldest = workspaces.keys().next().value;
      if (oldest !== undefined) {
        workspaces.get(oldest)?.dispose();
        workspaces.delete(oldest);
      }
    }
    state.mount();
    changed.Fire();
  }
  function route() {
    const session = sessions.Routed();
    for (const [tab, state] of workspaces) {
      if (!session || tab !== key(session)) state.dispose();
    }
    // Capture the baseline when Desktop first routes the session, before opening this panel.
    if (session) {
      task.spawn(observe, ctx, session);
      if (["visible", "selected"].includes(layout.PanelState(id, session.id)))
        mount(session);
    }
  }
  sessions.RoutedChanged.Connect(route);
  ctx.GetService("Server").Connected.Connect((connected) => {
    if (connected) route();
  });
  function open() {
    if (sessions.Routed()) layout.OpenPanel(id);
  }
  ctx.AddCommand({
    id: "open",
    title: `Open ${title}`,
    section: "session",
    requiresSession: true,
    run: open,
  });
  ctx.AddMenuItem({
    id,
    title,
    icon,
    menu: "session.panel",
    opened: (sessionId) => layout.PanelState(id, sessionId) !== "closed",
    run: open,
  });
  ctx.AddPanel({
    id,
    title,
    icon,
    width: 960,
    launcher: false,
    mobile: { title, icon, order: 45, kind: "menu" },
    onFocus: (props) => {
      const session = sessions.Get(props.sessionId);
      if (session) mount(session);
    },
    onClose: (props) => {
      const session = sessions.Get(props.sessionId);
      if (session) workspaces.get(key(session))?.dispose();
    },
    render: (view, props) => {
      changed.Version();
      const session = sessions.Get(props.sessionId);
      if (!session?.directory) return null;
      const state = workspaces.get(key(session));
      if (
        !state?.isMounted() &&
        (props.active || props.placement === "mobile")
      ) {
        // The narrow More view has no onFocus callback.
        task.defer(() => {
          const current = sessions.Routed();
          if (
            current &&
            key(current) === key(session) &&
            !workspaces.get(key(current))?.isMounted()
          )
            mount(current);
        });
        return null;
      }
      return state?.render(view, props);
    },
  });
  task.spawn(route);
});
