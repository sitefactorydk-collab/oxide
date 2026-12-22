import { useMemo, useState } from "react";
import { EMPTY_CONSOLE, type ConsoleState } from "./consoleLines";

/** The console of the running game, shared by the pane and its toolbar. */
export interface GameOutput {
  output: ConsoleState;
  open: boolean;
  setOpen: (open: boolean) => void;
  /** For `PlayPane`: replaces the lines. */
  set: (output: ConsoleState) => void;
}

export function useGameOutput(): GameOutput {
  const [output, set] = useState(EMPTY_CONSOLE);
  const [open, setOpen] = useState(false);
  return useMemo(() => ({ output, open, setOpen, set }), [output, open]);
}
