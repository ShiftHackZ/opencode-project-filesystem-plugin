import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { lstat, open, readdir, readlink, realpath } from "node:fs/promises";
import { join } from "node:path";

const textFileLimit = 512 * 1024;
const retainedTextLimit = 16 * 1024 * 1024;
const workspaceEntryLimit = 50_000;
const excludedDirectories = new Set(["node_modules"]);
const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

export interface Entry {
  readonly stamp: string;
  readonly digest: string;
  readonly size: number;
  readonly text: string | null;
}

export type Snapshot = ReadonlyMap<string, Entry>;

function decode(bytes: Buffer): string | null {
  if (bytes.includes(0)) return null;
  try {
    return decoder.decode(bytes);
  } catch {
    return null;
  }
}

function isMissing(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException).code;
  return code === "ENOENT" || code === "ENOTDIR" || code === "ELOOP";
}

function stamp(info: Awaited<ReturnType<typeof lstat>>): string {
  return `${info.dev}:${info.ino}:${info.mode}:${info.size}:${info.mtimeMs}:${info.ctimeMs}`;
}

async function readEntry(
  absolute: string,
  previous: Entry | undefined,
  signal: AbortSignal,
): Promise<Entry | undefined> {
  try {
    signal.throwIfAborted();
    const info = await lstat(absolute);
    const version = stamp(info);
    if (previous?.stamp === version) return previous;
    if (info.isSymbolicLink()) {
      const text = await readlink(absolute);
      return {
        stamp: version,
        digest: `link:${text}`,
        size: Buffer.byteLength(text),
        text,
      };
    }
    if (!info.isFile()) return;

    const file = await open(
      absolute,
      constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | constants.O_NONBLOCK,
    );
    try {
      const opened = await file.stat();
      if (!opened.isFile()) return;
      const hash = createHash("sha256");
      const preview: Buffer[] = [];
      let size = 0;
      for await (const chunk of file.createReadStream({
        autoClose: false,
        signal,
      })) {
        size += chunk.length;
        hash.update(chunk);
        if (size <= textFileLimit) preview.push(chunk);
      }
      return {
        stamp: stamp(opened),
        digest: `${opened.mode & 0o111}:${hash.digest("hex")}`,
        size,
        text: size <= textFileLimit ? decode(Buffer.concat(preview)) : null,
      };
    } finally {
      await file.close();
    }
  } catch (error) {
    if (!isMissing(error)) throw error;
  }
}

/** Scan without following symbolic links or using Git's index or ignore rules. */
export async function scan(
  root: string,
  previous: Snapshot | undefined,
  signal: AbortSignal,
  keepText: (path: string, entry: Entry) => boolean = () => true,
): Promise<Snapshot> {
  if ((await realpath(root)) !== root) {
    throw new Error("The workspace directory has moved.");
  }

  const entries = new Map<string, Entry>();
  const directories = [""];
  let entryCount = 0;
  let retainedBytes = 0;

  for (const directory of directories) {
    signal.throwIfAborted();
    const absolute = join(root, directory);
    if (
      directory &&
      (
        await lstat(absolute).catch((error: unknown) => {
          if (!isMissing(error)) throw error;
        })
      )?.isDirectory() !== true
    )
      continue;

    const children = await readdir(absolute, { withFileTypes: true }).catch(
      (error: unknown) => {
        if (!directory || !isMissing(error)) throw error;
        return [];
      },
    );
    entryCount += children.length;
    if (entryCount > workspaceEntryLimit) {
      throw new Error(
        `This workspace exceeds the ${workspaceEntryLimit.toLocaleString()} entry tracking limit.`,
      );
    }

    for (let offset = 0; offset < children.length; offset += 16) {
      await Promise.all(
        children.slice(offset, offset + 16).map(async (child) => {
          if (child.name === ".git") return;
          const path = directory ? `${directory}/${child.name}` : child.name;
          if (child.isDirectory()) {
            if (!excludedDirectories.has(child.name)) directories.push(path);
            return;
          }

          const entry = await readEntry(
            join(root, path),
            previous?.get(path),
            signal,
          );
          if (!entry) return;
          if (
            entry.text !== null &&
            keepText(path, entry) &&
            retainedBytes + entry.size <= retainedTextLimit
          ) {
            retainedBytes += entry.size;
            entries.set(path, entry);
          } else {
            entries.set(path, { ...entry, text: null });
          }
        }),
      );
    }
  }
  return entries;
}
