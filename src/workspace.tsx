import type { Files, TokenValue, Ui } from "@opencode/plugin/gui";
import {
  createEffect,
  createMemo,
  createResource,
  createUniqueId,
  For,
  Match,
  onCleanup,
  Show,
  Switch,
} from "solid-js";
import { createStore } from "solid-js/store";
import type { Change, Filesystem, SessionScope } from "./contract";
import { DiffEditor, FileEditor } from "./editors";
import { filename, ProjectTree } from "./project-tree";

const diffTab = Symbol("diff");
type EditorTab = string | typeof diffTab;
type Mode = "Project" | "Commit";

export function createWorkspaceState() {
  return createStore({
    mode: "Project" as Mode,
    files: [] as string[],
    diff: undefined as string | undefined,
    active: undefined as EditorTab | undefined,
  });
}

interface WorkspaceProps {
  state: ReturnType<typeof createWorkspaceState>;
  files: Files;
  scope: SessionScope | undefined;
  filesystem: TokenValue<typeof Filesystem>;
  isVisible: boolean;
  ui: Ui;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function Workspace(props: WorkspaceProps) {
  const [state, setState] = props.state;
  const tabs = (): readonly EditorTab[] =>
    state.diff === undefined ? state.files : [diffTab, ...state.files];
  const label = (tab: EditorTab) =>
    tab === diffTab ? `Commit: ${filename(state.diff ?? "")}` : filename(tab);
  const fullPath = (tab: EditorTab) => (tab === diffTab ? state.diff : tab);
  const panelId = createUniqueId();
  let tabStrip: HTMLDivElement | undefined;

  const [changes, { refetch }] = createResource(
    () =>
      props.isVisible &&
      (state.mode === "Commit" || state.active === diffTab) &&
      props.scope,
    (scope) => props.filesystem.changes(scope),
  );
  const rows = createMemo<readonly Change[]>((previous) => {
    if (changes.error || !changes.latest) return [];
    const byPath = new Map(previous.map((file) => [file.path, file]));
    return changes.latest.files.map((file) => {
      const earlier = byPath.get(file.path);
      return earlier?.status === file.status ? earlier : file;
    });
  }, []);
  const change = createMemo(
    () =>
      changes.error
        ? undefined
        : changes.latest?.files.find((file) => file.path === state.diff),
    undefined,
    {
      equals: (left, right) =>
        left?.path === right?.path && left?.version === right?.version,
    },
  );
  const [comparison] = createResource(
    () => {
      const entry = change();
      const scope = props.scope;
      if (state.active !== diffTab || !entry || !scope) return false;
      return { scope, path: entry.path };
    },
    (input) => props.filesystem.compare(input),
  );

  createEffect(() => {
    if (
      !props.isVisible ||
      !props.scope ||
      (state.mode !== "Commit" && state.active !== diffTab)
    )
      return;
    const interval = setInterval(() => {
      if (!changes.loading && !changes.error) void refetch();
    }, 3_000);
    onCleanup(() => clearInterval(interval));
  });

  createEffect(() => {
    if (state.active === undefined) return;
    tabStrip
      ?.querySelector('[aria-selected="true"]')
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  });

  function openFile(path: string) {
    if (!state.files.includes(path))
      setState("files", (files) => [...files, path]);
    setState("active", path);
  }

  function openDiff(path: string) {
    setState({ diff: path, active: diffTab });
  }

  function closeTab(tab: EditorTab) {
    const order = tabs();
    const index = order.indexOf(tab);
    if (state.active === tab)
      setState("active", order[index + 1] ?? order[index - 1]);
    if (tab === diffTab) setState("diff", undefined);
    else setState("files", (files) => files.filter((file) => file !== tab));
  }

  function tabShortcut(event: KeyboardEvent, tab: EditorTab) {
    const order = tabs();
    const index = order.indexOf(tab);
    const list = (event.currentTarget as HTMLElement).closest(
      '[role="tablist"]',
    );
    switch (event.key) {
      case "ArrowLeft":
        setState("active", order[(index + order.length - 1) % order.length]);
        break;
      case "ArrowRight":
        setState("active", order[(index + 1) % order.length]);
        break;
      case "Home":
        setState("active", order[0]);
        break;
      case "End":
        setState("active", order.at(-1));
        break;
      case "Delete":
        closeTab(tab);
        break;
      default:
        return;
    }
    event.preventDefault();
    event.stopPropagation();
    list?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus();
  }

  return (
    <section class="opf" aria-label="Project filesystem">
      <nav class="opf-rail" aria-label="Filesystem mode">
        <For each={["Project", "Commit"] as const}>
          {(mode) => (
            <button
              type="button"
              class="opf-icon-button"
              aria-label={mode}
              title={mode}
              aria-pressed={state.mode === mode}
              onClick={() => setState("mode", mode)}
            >
              <props.ui.Icon name={mode === "Project" ? "folder" : "branch"} />
            </button>
          )}
        </For>
      </nav>
      <aside class="opf-sidebar" aria-label={`${state.mode} list`}>
        <header class="opf-heading">
          <span>{state.mode}</span>
          <Show
            when={
              state.mode === "Commit" &&
              props.scope &&
              !changes.error &&
              changes.latest
            }
          >
            {(data) => (
              <span
                class="opf-count"
                title={`Tracking since ${new Date(data().since).toLocaleString()}`}
              >
                {data().files.length}
              </span>
            )}
          </Show>
          <Show when={state.mode === "Commit" && props.scope}>
            <button
              type="button"
              class="opf-icon-button opf-refresh"
              aria-label="Refresh changes"
              title="Refresh changes"
              onClick={() => void refetch()}
            >
              <props.ui.Icon name="outline-rotate-clockwise" size="small" />
            </button>
          </Show>
        </header>
        <div class="opf-sidebar-scroll">
          <Switch>
            <Match when={state.mode === "Project"}>
              <ProjectTree
                files={props.files}
                ui={props.ui}
                active={
                  typeof state.active === "string" ? state.active : undefined
                }
                onFile={openFile}
              />
            </Match>
            <Match when={!props.scope}>
              <div class="opf-note">
                Change tracking is available for local desktop sessions.
              </div>
            </Match>
            <Match when={changes.error}>
              {(error) => (
                <div class="opf-note" role="alert">
                  {errorMessage(error())}
                </div>
              )}
            </Match>
            <Match when={changes.latest}>
              <Show
                when={rows().length}
                fallback={
                  <div class="opf-note">No changes in this session.</div>
                }
              >
                <ul class="opf-changes" aria-label="Changed files">
                  <For each={rows()}>
                    {(file) => (
                      <li>
                        <button
                          type="button"
                          class="opf-row"
                          aria-current={
                            state.active === diffTab && state.diff === file.path
                              ? "true"
                              : undefined
                          }
                          aria-label={`${file.status}: ${file.path}`}
                          title={`${file.status}: ${file.path}`}
                          onClick={() => openDiff(file.path)}
                        >
                          <span
                            class={`opf-status ${file.status}`}
                            aria-hidden="true"
                          >
                            {file.status[0].toUpperCase()}
                          </span>
                          <span class="opf-change-name opf-truncate">
                            {filename(file.path)}
                          </span>
                          <span class="opf-directory opf-truncate">
                            {file.path.slice(0, file.path.lastIndexOf("/") + 1)}
                          </span>
                        </button>
                      </li>
                    )}
                  </For>
                </ul>
              </Show>
            </Match>
            <Match when={true}>
              <div class="opf-note" role="status">
                Reading workspace changes…
              </div>
            </Match>
          </Switch>
        </div>
      </aside>
      <div class="opf-editors">
        <div
          ref={tabStrip}
          role="tablist"
          class="opf-tabs"
          aria-label="Open filesystem tabs"
        >
          <For each={tabs()}>
            {(tab) => (
              <div
                class="opf-tab"
                classList={{ "opf-selected": state.active === tab }}
                role="presentation"
              >
                <button
                  type="button"
                  role="tab"
                  class="opf-tab-select"
                  aria-selected={state.active === tab}
                  aria-controls={panelId}
                  title={fullPath(tab)}
                  tabindex={state.active === tab ? 0 : -1}
                  onKeyDown={(event) => tabShortcut(event, tab)}
                  onClick={() => setState("active", tab)}
                >
                  <props.ui.Icon
                    name={tab === diffTab ? "branch" : "file-document"}
                    size="small"
                  />
                  <span class="opf-truncate">{label(tab)}</span>
                </button>
                <button
                  type="button"
                  class="opf-icon-button opf-close"
                  aria-label={`Close ${label(tab)}`}
                  title={`Close ${label(tab)}`}
                  tabindex={-1}
                  onClick={() => closeTab(tab)}
                >
                  <props.ui.Icon name="close-small" size="small" />
                </button>
              </div>
            )}
          </For>
        </div>
        <div
          class="opf-editor"
          id={panelId}
          role="tabpanel"
          aria-label={
            state.active === undefined ? "File preview" : label(state.active)
          }
        >
          <Switch
            fallback={<div class="opf-empty">Select a file to open it.</div>}
          >
            <Match when={state.active === diffTab}>
              <Switch
                fallback={
                  <div class="opf-note" role="status">
                    Loading comparison…
                  </div>
                }
              >
                <Match when={changes.error || comparison.error}>
                  <div class="opf-note" role="alert">
                    {errorMessage(changes.error || comparison.error)}
                  </div>
                </Match>
                <Match when={!changes.loading && !change()}>
                  <div class="opf-note">
                    This file has no remaining session changes.
                  </div>
                </Match>
                <Match when={!comparison.loading && comparison()}>
                  {(data) => (
                    <DiffEditor before={data().before} after={data().after} />
                  )}
                </Match>
              </Switch>
            </Match>
            <Match
              when={typeof state.active === "string" && state.active}
              keyed
            >
              {(path) => (
                <FileEditor files={props.files} ui={props.ui} path={path} />
              )}
            </Match>
          </Switch>
          <Show when={state.active !== undefined && fullPath(state.active)}>
            {(path) => (
              <footer
                class="opf-path"
                tabindex={0}
                aria-label="File path"
                title={path()}
              >
                {path()}
              </footer>
            )}
          </Show>
        </div>
      </div>
    </section>
  );
}
