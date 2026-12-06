import { Plugin } from "@opencode/plugin";
import { pluginId } from "./plugin-id";

// Keep the Desktop IPC and saved tabs under the same ID across package renames.
export default Plugin.define({
  id: pluginId,
  setup() {},
});
