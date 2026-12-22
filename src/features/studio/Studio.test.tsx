import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { fakeGame, fakeGames } from "@/test/fakeGames";
import { renderApp } from "@/test/renderApp";
import { useUi } from "@/stores/ui";

const menuEntry = (name = "Creative Studio") =>
  within(screen.getByRole("complementary")).getByRole("link", { name });
const tabs = () => within(screen.getByRole("navigation", { name: "Creative Studio" }));
const crumbs = () => within(screen.getByRole("navigation", { name: "Breadcrumb" }));

describe("Creative Studio", () => {
  it("replaces Utility Apps in the sidebar and remembers the tab used last", async () => {
    const { location } = renderApp("/new");
    expect(
      within(screen.getByRole("complementary")).queryByRole("link", { name: "Utility Apps" }),
    ).not.toBeInTheDocument();
    expect(menuEntry()).not.toHaveAttribute("aria-current");
    fireEvent.click(menuEntry());
    await waitFor(() => expect(location.pathname).toBe("/studio/apps"));
    expect(tabs().getByRole("link", { name: "Utility Apps" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(tabs().getByRole("link", { name: "Games" })).not.toHaveAttribute("aria-current");

    fireEvent.click(tabs().getByRole("link", { name: "Games" }));
    await waitFor(() => expect(location.pathname).toBe("/studio/games"));
    expect(await screen.findByText("No games on the shelf")).toBeInTheDocument();
    expect(crumbs().getByText("Games")).toBeInTheDocument();
    expect(useUi.getState().studioTab).toBe("games");
    fireEvent.click(menuEntry());
    await waitFor(() => expect(location.pathname).toBe("/studio/games"));
  });

  it("is active, with its breadcrumbs, on every page of apps and games", async () => {
    for (const path of ["/apps", "/studio", "/studio/games"]) {
      const view = renderApp(path);
      expect(menuEntry()).toHaveAttribute("aria-current", "page");
      view.unmount();
    }
    const app = renderApp("/apps/ai-svg-creator");
    expect(menuEntry()).toHaveAttribute("aria-current", "page");
    expect(await crumbs().findByText("AI SVG Creator")).toBeInTheDocument();
    expect(crumbs().getByRole("link", { name: "Creative Studio" })).toBeInTheDocument();
    expect(crumbs().getByRole("link", { name: "Utility Apps" })).toHaveAttribute(
      "href",
      "/studio/apps",
    );
    app.unmount();
    renderApp("/studio/games/game-1", {
      backend: { setup: () => void fakeGames().games.push(fakeGame()) },
    });
    expect(menuEntry()).toHaveAttribute("aria-current", "page");
    expect(await crumbs().findByText("Emberfall")).toBeInTheDocument();
    expect(crumbs().getByRole("link", { name: "Games" })).toBeInTheDocument();
  });

  it("has a Danish name", () => {
    renderApp("/new", { ui: { language: "da" } });
    expect(menuEntry("Kreativt studie")).toBeInTheDocument();
  });
});
