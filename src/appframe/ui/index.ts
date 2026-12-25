/**
 * The `oxide/ui` module (Phase 53): the pieces Oxide's built-in Utility Apps are made of, for
 * any app. `ToolShell` is the layout, `useRun` runs something with progress and Stop,
 * `useDraft` keeps the inputs between visits and `useHistory` the results.
 */
export {
  Badge,
  Button,
  CopyButton,
  Dialog,
  EmptyState,
  Field,
  IconButton,
  MenuButton,
  Notice,
  Options,
  Panel,
  SaveMenu,
  Segmented,
  Select,
  TextArea,
  TextInput,
  Toggle,
  type ButtonKind,
  type ButtonProps,
  type MenuEntry,
  type SaveOption,
} from "./parts";
export { CodeView } from "./code";
export { FileDrop, type FileDropProps } from "./files";
export { fitsAccept, thumbnail } from "./pictures";
export { HistoryButton } from "./history";
export { useModel, useRun, type Run, type RunContext, type RunStatus } from "./run";
export { RunNotice, ToolShell, type ToolShellProps } from "./shell";
export { useDraft, useHistory, type History, type HistoryEntry } from "./store";
