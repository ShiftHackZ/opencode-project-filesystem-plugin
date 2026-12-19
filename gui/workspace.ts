import ui from "@opencode/ui";
import { changes, isLocal } from "./changes";

const diffTab = ""; // A workspace file always has a nonempty relative path.
const name = (path: string) => path.slice(path.lastIndexOf("/") + 1);

export function workspace(ctx: WindowContext, session: Session) {
  const files = ctx.GetService("Workspace");
  const layout = ctx.GetService("Layout");
  const changed = ctx.CreateSignal<[]>();
  const commit = changes(ctx, session, changed);
  const tabs: string[] = [];
  let active: string | undefined,
    doc: CodeDocument | undefined,
    tree: FileTreeModel | undefined;
  let mode = "Project",
    diffPath = "";
  let timer: TaskHandle | undefined;
  let isMounted = false;
  let watcher: WatchHandle | undefined;
  let needsRefresh = false,
    hasFileChanged = false;
  function watching() {
    return (
      isMounted &&
      isLocal(ctx, session) &&
      (mode === "Commit" || active === diffTab)
    );
  }
  // Only a visible render renews the timer. The narrow More view has no blur callback.
  function schedule() {
    if (!isMounted) return;
    if (needsRefresh || hasFileChanged) {
      const shouldPoll = needsRefresh;
      const shouldReload = hasFileChanged || !watcher;
      needsRefresh = hasFileChanged = false;
      task.defer(() => {
        if (
          !isMounted ||
          ctx.GetService("Sessions").Routed()?.id !== session.id
        )
          return;
        if (shouldPoll && mode === "Project") tree?.Refresh();
        if (shouldReload) doc?.Reload();
        if (shouldPoll && watching() && !commit.hasFailed())
          task.spawn(commit.refresh);
      });
    }
    if (timer) return;
    timer = task.delay(3, () => {
      timer = undefined;
      if (!isMounted) return;
      needsRefresh = true;
      changed.Fire();
    });
  }
  function select(tab: string | undefined) {
    active = tab;
    watcher?.Close();
    watcher = undefined;
    doc?.Close();
    doc = tab ? files.OpenDocument(tab) : undefined;
    doc?.Reload();
    if (tab && isLocal(ctx, session)) {
      try {
        watcher = files.WatchPath(tab);
        watcher.Changed.Connect(() => {
          hasFileChanged = true;
          changed.Fire();
        });
      } catch {
        /* Missing files use the same visible refresh fallback as remote files. */
      }
    }
    if (tab === diffTab) task.spawn(commit.select, diffPath);
    if (watching()) task.spawn(commit.refresh);
    changed.Fire();
  }
  function open(path: string) {
    if (!path) return;
    if (!tabs.includes(path)) tabs.push(path);
    select(path);
  }
  function compare(path: string) {
    if (!tabs.includes(diffTab)) tabs.unshift(diffTab);
    diffPath = path;
    select(diffTab);
  }
  function close(index: number) {
    const [removed] = tabs.splice(index, 1);
    if (removed === diffTab) {
      diffPath = "";
      commit.close();
    }
    if (removed === active) select(tabs[index] ?? tabs[index - 1]);
    else changed.Fire();
  }
  const key = (index: number) => `file-tab-${index}`;
  function shortcut(index: number, event: UiEvent) {
    if (event.keyName === "Delete") close(index);
    else if (event.keyName === "Home") select(tabs[0]);
    else if (event.keyName === "End") select(tabs[tabs.length - 1]);
    else
      select(
        tabs[
          (index + tabs.length + (event.keyName === "ArrowLeft" ? -1 : 1)) %
            tabs.length
        ],
      );
    if (active !== undefined) layout.Focus(key(tabs.indexOf(active)));
  }
  function editors() {
    const path = active === diffTab ? diffPath : active;
    return ui.col({ h: "full", w: "full", minW: 0, gap: 6 }, [
      !!tabs.length &&
        ui.frame(
          {
            direction: "row",
            w: "full",
            role: "group",
            label: "Open filesystem tabs",
            scrollX: true,
            focusGroup: true,
            gap: 4,
          },
          tabs.map((tab, index) => {
            const label =
              tab === diffTab ? `Commit: ${name(diffPath)}` : name(tab);
            return ui.row(
              {
                align: "center",
                gap: 3,
                fill: active === tab ? "surface-selected" : "surface-1",
                radius: 6,
              },
              [
                ui.frame(
                  {
                    key: key(index),
                    role: "tab",
                    selected: active === tab,
                    focusable: true,
                    pad: 8,
                    label,
                    help: tab || diffPath,
                    onPress: () => select(tab),
                    keys: ["ArrowLeft", "ArrowRight", "Home", "End", "Delete"],
                    onKey: (event) => shortcut(index, event),
                  },
                  [ui.text(label, { maxW: 190, truncate: true })],
                ),
                ui.iconButton({
                  icon: "close-small",
                  label: `Close ${label}`,
                  size: "small",
                  onPress: () => close(index),
                }),
              ],
            );
          }),
        ),
      active === diffTab
        ? commit.render()
        : doc
          ? doc.Missing()
            ? ui.text("This file no longer exists.", { pad: 12 })
            : doc.Binary()
              ? ui.text("Binary file. Text preview unavailable.", { pad: 12 })
              : ui.codeView({
                  doc,
                  grow: 1,
                  minH: 0,
                  w: "full",
                  showLineNumbers: true,
                })
          : ui.text("Select a file to open it.", {
              color: "text-weak",
              pad: 14,
            }),
      path &&
        ui.text(path, {
          size: 12,
          truncate: true,
          help: path,
          selectable: true,
          color: "text-weak",
          pad: 6,
        }),
    ]);
  }
  function mount() {
    if (isMounted) {
      tree?.Refresh();
      doc?.Reload();
      if (watching()) task.spawn(commit.refresh);
      return;
    }
    isMounted = true;
    tree = files.OpenTree(session.directory);
    tree.Refresh();
    select(active);
  }
  function dispose() {
    if (!isMounted) return;
    isMounted = false;
    if (timer) task.cancel(timer);
    timer = undefined;
    watcher?.Close();
    watcher = undefined;
    needsRefresh = hasFileChanged = false;
    tree?.Close();
    tree = undefined;
    doc?.Close();
    doc = undefined;
    commit.dispose();
  }
  function render(view: View, props: PanelProps) {
    if (props.active) schedule();
    const isNarrow = props.width < 480;
    return view.Memo(
      "workspace",
      `${session.serverId}:${session.id}:${session.directory}:${changed.Version()}:${tree?.Version()}:${doc?.Version()}:${isNarrow}`,
      () => {
        const sidebar = ui.col({ h: "full", w: "full", minH: 0, gap: 6 }, [
          ui.tabs({
            w: "full",
            value: mode,
            items: [
              { id: "Project", label: "Project", icon: "folder" },
              { id: "Commit", label: "Commit", icon: "branch" },
            ],
            onChange: (event) => {
              mode = event.value ?? mode;
              if (mode === "Project") tree?.Refresh();
              if (watching()) task.spawn(commit.refresh);
              changed.Fire();
            },
          }),
          mode === "Commit"
            ? commit.list(compare)
            : tree &&
              ui.fileTree({
                tree,
                grow: 1,
                minH: 0,
                selectedPath: active || undefined,
                onSelect: (event) => {
                  if (event.path) open(event.path);
                },
              }),
        ]);
        return ui.splitPane(
          {
            key: isNarrow ? "vertical" : "horizontal",
            dir: isNarrow ? "vertical" : "horizontal",
            w: "full",
            h: "full",
            size: isNarrow ? 180 : 240,
            minSize: 140,
          },
          [sidebar, editors()],
        );
      },
    );
  }
  return { mount, dispose, render, isMounted: () => isMounted };
}
