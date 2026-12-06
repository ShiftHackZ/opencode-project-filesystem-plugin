import type { Files, Ui } from "@opencode/plugin/gui";
import { diffLines } from "diff";
import {
  type JSX,
  createMemo,
  For,
  Match,
  onCleanup,
  onMount,
  Show,
  Switch,
} from "solid-js";
import type { Revision } from "./contract";

export function FileEditor(props: { files: Files; path: string; ui: Ui }) {
  const file = () => props.files.get(props.path);
  const language = () => {
    const extension = props.path.match(/\.([a-z0-9]+)$/i)?.[1]?.toLowerCase();
    return extension === "mermaid" ? undefined : extension;
  };
  onMount(() => {
    const path = props.path;
    void props.files.sync(path, { force: true, silent: true }).catch(() => {});
    onCleanup(() => props.files.unwatch(path));
  });

  return (
    <div
      class="opf-editor-scroll"
      tabindex={0}
      aria-label={`Contents of ${props.path}`}
    >
      <Switch
        fallback={
          <div class="opf-note" role="status">
            Loading file…
          </div>
        }
      >
        <Match when={file()?.notFound}>
          <div class="opf-note">This file no longer exists.</div>
        </Match>
        <Match when={file()?.error}>
          <div class="opf-note" role="alert">
            {file()?.error}
          </div>
        </Match>
        <Match when={file()?.content?.type === "binary"}>
          <div class="opf-note">This file has no text preview.</div>
        </Match>
        <Match when={file()?.content}>
          {(content) => (
            <NumberedSource text={content().content}>
              <props.ui.Code
                class="opf-highlighted"
                content={content().content}
                language={language()}
              />
            </NumberedSource>
          )}
        </Match>
      </Switch>
    </div>
  );
}

function NumberedSource(props: { text: string; children: JSX.Element }) {
  const numbers = createMemo(() => {
    const lineCount = props.text.split("\n").length;
    return Array.from({ length: lineCount }, (_, index) => index + 1).join(
      "\n",
    );
  });
  return (
    <div class="opf-source">
      <pre class="opf-source-gutter" aria-hidden="true">
        {numbers()}
      </pre>
      {props.children}
    </div>
  );
}

interface Line {
  readonly text: string;
  readonly number: number;
  readonly tone?: "removed" | "added";
}

function lines(text: string): string[] {
  return text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
}

function align(before: string, after: string) {
  if (
    before.split("\n", 10_001).length > 10_000 ||
    after.split("\n", 10_001).length > 10_000
  )
    return;
  const changes = diffLines(before, after, { timeout: 120 });
  if (!changes) return;

  const left: (Line | undefined)[] = [];
  const right: (Line | undefined)[] = [];
  let oldNumber = 0;
  let newNumber = 0;
  let removed: Line[] = [];
  let added: Line[] = [];

  function flush() {
    for (
      let index = 0;
      index < Math.max(removed.length, added.length);
      index++
    ) {
      left.push(removed[index]);
      right.push(added[index]);
    }
    removed = [];
    added = [];
  }

  for (const change of changes) {
    if (change.removed) {
      for (const text of lines(change.value))
        removed.push({ text, number: ++oldNumber, tone: "removed" });
    } else if (change.added) {
      for (const text of lines(change.value))
        added.push({ text, number: ++newNumber, tone: "added" });
    } else {
      flush();
      for (const text of lines(change.value)) {
        left.push({ text, number: ++oldNumber });
        right.push({ text, number: ++newNumber });
      }
    }
  }
  flush();
  return { left, right };
}

export function DiffEditor(props: { before: Revision; after: Revision }) {
  let left: HTMLDivElement | undefined;
  let right: HTMLDivElement | undefined;

  const sides = createMemo(() => {
    if (props.before?.text === null || props.after?.text === null) return;
    return align(props.before?.text ?? "", props.after?.text ?? "");
  });

  const column = (
    label: string,
    revision: Revision,
    rows?: (Line | undefined)[],
  ) => (
    <Switch>
      <Match when={revision === null}>
        <Rows rows={rows} />
      </Match>
      <Match when={revision?.text === null}>
        <div class="opf-note">
          Text preview unavailable ({revision?.size.toLocaleString()} bytes).
        </div>
      </Match>
      <Match when={rows !== undefined}>
        <Rows rows={rows} />
      </Match>
      <Match when={revision && revision.text !== null}>
        <NumberedSource text={revision?.text ?? ""}>
          <pre aria-label={label}>{revision?.text}</pre>
        </NumberedSource>
      </Match>
    </Switch>
  );

  return (
    <div class="opf-diff">
      <div class="opf-heading opf-truncate">
        Before{props.before === null && " · File did not exist"}
      </div>
      <div class="opf-heading opf-truncate">
        After{props.after === null && " · File was deleted"}
      </div>
      <div
        ref={left}
        class="opf-diff-scroll"
        tabindex={0}
        aria-label="Before"
        onScroll={(event) => {
          if (right && right.scrollTop !== event.currentTarget.scrollTop)
            right.scrollTop = event.currentTarget.scrollTop;
        }}
      >
        {column("Before", props.before, sides()?.left)}
      </div>
      <div
        ref={right}
        class="opf-diff-scroll"
        tabindex={0}
        aria-label="After"
        onScroll={(event) => {
          if (left && left.scrollTop !== event.currentTarget.scrollTop)
            left.scrollTop = event.currentTarget.scrollTop;
        }}
      >
        {column("After", props.after, sides()?.right)}
      </div>
    </div>
  );
}

function Rows(props: { rows: readonly (Line | undefined)[] | undefined }) {
  return (
    <div class="opf-code-lines">
      <For each={props.rows}>
        {(line) => (
          <div class={`opf-line ${line?.tone ?? (line ? "" : "blank")}`}>
            <span class="opf-line-number" aria-hidden="true">
              {line?.number}
            </span>
            <Show when={line}>
              {(value) => <code>{value().text.replace(/\r?\n$/, "")}</code>}
            </Show>
          </div>
        )}
      </For>
    </div>
  );
}
