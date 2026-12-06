import type { Files, Ui } from "@opencode/plugin/gui";
import { createMemo, For, Match, onMount, Show, Switch } from "solid-js";

interface TreeProps {
  readonly files: Files;
  readonly ui: Ui;
  readonly active: string | undefined;
  onFile(path: string): void;
}

export function filename(path: string): string {
  return path.split("/").at(-1) || path;
}

export function ProjectTree(props: TreeProps) {
  onMount(() => {
    if (props.files.tree.state("")?.loaded) {
      void props.files.tree.sync("", { force: true });
    } else {
      props.files.tree.expand("");
    }
  });
  return (
    <ul class="opf-tree" aria-label="Project files">
      <Folder
        {...props}
        path=""
        name={filename(props.files.root.replaceAll("\\", "/"))}
        depth={0}
      />
    </ul>
  );
}

function Folder(
  props: TreeProps & { path: string; name: string; depth: number },
) {
  const state = () => props.files.tree.state(props.path);
  const entries = createMemo(() =>
    [...props.files.tree.list(props.path)].sort(
      (left, right) =>
        Number(right.type === "directory") -
          Number(left.type === "directory") ||
        left.name.localeCompare(right.name, undefined, { numeric: true }),
    ),
  );

  return (
    <li>
      <button
        type="button"
        class="opf-row"
        classList={{ "opf-root": props.depth === 0 }}
        style={{ "--opf-depth": props.depth }}
        aria-expanded={state()?.expanded ?? false}
        title={props.path || props.files.root}
        onClick={() => {
          if (state()?.expanded) {
            props.files.tree.collapse(props.path);
          } else if (state()?.loaded) {
            props.files.tree.expand(props.path, { list: false });
            void props.files.tree.sync(props.path, { force: true });
          } else {
            props.files.tree.expand(props.path);
          }
        }}
      >
        <props.ui.Icon
          name={state()?.expanded ? "chevron-down" : "chevron-right"}
          size="small"
        />
        <props.ui.Icon name="folder" size="small" />
        <span class="opf-truncate">{props.name}</span>
      </button>
      <Show when={state()?.expanded}>
        <Switch>
          <Match when={state()?.error}>
            <button
              type="button"
              class="opf-note"
              onClick={() =>
                void props.files.tree.sync(props.path, { force: true })
              }
            >
              Couldn't load folder. Retry
            </button>
          </Match>
          <Match when={!state()?.loaded}>
            <div class="opf-note" role="status">
              Loading…
            </div>
          </Match>
          <Match when={state()?.loaded}>
            <ul>
              <For each={entries()}>
                {(node) => (
                  <Show
                    when={node.type === "directory"}
                    fallback={
                      <li>
                        <button
                          type="button"
                          class="opf-row opf-tree-file"
                          style={{ "--opf-depth": props.depth + 1 }}
                          aria-current={
                            props.active === node.path ? "true" : undefined
                          }
                          title={node.path}
                          onClick={() => props.onFile(node.path)}
                        >
                          <props.ui.Icon name="file-document" size="small" />
                          <span class="opf-truncate">{node.name}</span>
                        </button>
                      </li>
                    }
                  >
                    <Folder
                      files={props.files}
                      ui={props.ui}
                      active={props.active}
                      onFile={props.onFile}
                      path={node.path}
                      name={node.name}
                      depth={props.depth + 1}
                    />
                  </Show>
                )}
              </For>
            </ul>
          </Match>
        </Switch>
      </Show>
    </li>
  );
}
