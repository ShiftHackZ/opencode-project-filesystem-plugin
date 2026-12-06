import {
  Command,
  MenuItem,
  Panel,
  Plugin,
  Style,
  type MountedSession,
  type PanelTab,
} from "@opencode/plugin/gui";
import { createEffect, createMemo, Show } from "solid-js";
import { Filesystem, type SessionScope } from "./contract";
import { main } from "./main";
import { createWorkspaceState, Workspace } from "./workspace";
import css from "./workspace.css?inline";

const title = "Project filesystem";
const tab: PanelTab = {
  id: "project",
  title,
  closable: "compact",
};

function sessionScope(
  session: MountedSession | undefined,
): SessionScope | undefined {
  if (!session?.server.builtin || session.pending || !session.location) return;
  return { sessionId: session.id, directory: session.directory };
}

export default Plugin.define({
  main,
  setup(ctx) {
    if (ctx.app.platform !== "desktop") return;
    const panelKey = `${ctx.id}:${tab.id}`;
    const filesystem = ctx.main(Filesystem);
    const workspaces = new Map<
      string,
      ReturnType<typeof createWorkspaceState>
    >();
    const open = () => {
      const session = ctx.sessions.current();
      if (session) ctx.layout.open(panelKey, session);
    };

    const scope = createMemo(
      () => sessionScope(ctx.sessions.current()),
      undefined,
      {
        equals: (left, right) =>
          left?.sessionId === right?.sessionId &&
          left?.directory === right?.directory,
      },
    );
    createEffect(() => {
      const session = scope();
      // Start before the panel opens so edits made from the normal session are captured.
      if (session) void filesystem.track(session).catch(() => {});
    });

    ctx.add(Style, css);
    ctx.add(Panel, {
      id: tab.id,
      region: "side",
      width: 960,
      mobile: { title, icon: "file-tree", order: 45, kind: "menu" },
      list: ({ open }) => (open.includes(tab.id) ? [tab] : []),
      render(props) {
        return (
          <Show keyed when={`${props.session.key}\0${props.screen.file.root}`}>
            {(key) => {
              const state = workspaces.get(key) ?? createWorkspaceState();
              workspaces.set(key, state);
              return (
                <Workspace
                  state={state}
                  files={props.screen.file}
                  scope={sessionScope(props.session)}
                  filesystem={filesystem}
                  isVisible={
                    ctx.layout.narrow() ||
                    ctx.layout.state(panelKey, props.session) === "visible"
                  }
                  ui={ctx.ui}
                />
              );
            }}
          </Show>
        );
      },
    });
    ctx.add(MenuItem, (): MenuItem | undefined => {
      const session = ctx.sessions.current();
      if (!session) return;
      return {
        menu: "session.panel",
        id: tab.id,
        title,
        icon: "file-tree",
        opened: ctx.layout.state(panelKey, session) !== "closed",
        run: open,
      };
    });
    ctx.add(Command, (): Command => ({
      id: "open",
      title: `Open ${title}`,
      section: "session",
      enabled: !!ctx.sessions.current(),
      run: open,
    }));
  },
});
