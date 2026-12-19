# OpenCode Project Filesystem

Browse project files and review what changed during an OpenCode Desktop session.
The read-only sidebar is inspired by the Project and Commit views in JetBrains IDEs.

## Quick install

For OpenCode Desktop 2.6.4, install the Rune version from [npm](https://www.npmjs.com/package/@morozinc/opencode-project-filesystem-plugin):

```sh
opencode plugin add @morozinc/opencode-project-filesystem-plugin@0.2.0
```

Enable **Project filesystem** when prompted. The Rune UI uses `server-rpc`
for read-only comparisons.

## Usage

Open **Project filesystem** from the session side panel’s **+** menu or run
**Open Project filesystem** from the command palette.

### Project

Click a file to preview it. If it’s already open, the plugin switches to its
existing tab. Project mode also works in remote sessions.

![Project tree with a TypeScript file open in the preview](docs/screenshots/project.png)

### Commit

Click a changed file to compare **Before** and **After** side by side. The
shared diff tab stays first, even when you switch files.

![Commit view comparing the before and after versions of a demo file](docs/screenshots/commit.png)

The plugin takes a baseline the first time it sees a local session. Existing
edits are part of that baseline. Later changes show up whether they came from
OpenCode or another editor. Commit mode works in Git repositories, plain
folders, and projects with nested repositories.

The local server plugin keeps the last eight tracked session workspaces in
memory. Reloading the server plugin clears them. The change list skips `.git`
metadata and `node_modules`. Binary files and files beyond the text preview
limit are listed without a full text preview.

## Build from source

Run `npm ci` and `npm run build` from the plugin directory. Add its absolute
path to `plugins` in your global OpenCode `opencode.json(c)`.

## License and credits

[MIT License](LICENSE). Developed by [Moroz Inc.](https://moroz.cc).

This project is not affiliated with OpenCode or Anomaly.
