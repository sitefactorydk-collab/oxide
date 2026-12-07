/** Class strings shared by the Settings pieces (`ui.tsx`) and sections with their own inputs. */

/** One column width for every Settings page. */
export const settingsColumnClass = "mx-auto w-full max-w-2xl";

/** Inputs and selects in rows. */
export const fieldBase =
  "h-9 max-w-full rounded-lg border border-line bg-raised px-2.5 text-base text-fg outline-none transition-colors focus:border-accent disabled:opacity-50";

/** The class of a settings text input, for inputs that need their own element. */
export const settingsInputClass = `${fieldBase} px-3`;
