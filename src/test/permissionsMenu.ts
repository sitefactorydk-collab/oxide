import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { expect } from "vitest";

/**
 * Sets a capability's level for the chat being written in, through the composer's
 * permissions menu (Phase 49): `capability` matches the item ("Browser: Off"), `level` the
 * level's radio ("On", "Off", "Limited", "Full").
 */
export async function pickCapability(capability: RegExp, level: string): Promise<void> {
  const trigger = await screen.findByRole("button", { name: /^Permission mode:/ });
  fireEvent.keyDown(trigger, { key: "Enter" });
  const menu = await screen.findByRole("menu");
  const item = await within(menu).findByRole("menuitem", { name: capability });
  fireEvent.keyDown(item, { key: "ArrowRight" });
  const sub = (await screen.findAllByRole("menu")).at(-1) as HTMLElement;
  fireEvent.click(within(sub).getByRole("menuitemradio", { name: new RegExp(`^${level}`) }));
  fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("menu")).not.toBeInTheDocument());
}
