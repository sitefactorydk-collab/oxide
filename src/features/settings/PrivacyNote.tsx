import type { ReactNode } from "react";
import { useOpenSettings } from "./useOpenSettings";

/**
 * Settings → Data & privacy → What leaves this computer (Phase 32): plain words on where Oxide
 * sends anything, with links to the pages where each is chosen.
 */
export function PrivacyNote() {
  const openSettings = useOpenSettings();
  const link = (target: string, text: string) => (
    <button
      type="button"
      onClick={() => openSettings(target)}
      className="text-accent underline-offset-2 hover:underline"
    >
      {text}
    </button>
  );
  return (
    <div className="text-base text-fg-muted">
      <p className="mb-3">
        Oxide keeps your chats, projects and settings on this computer. Things leave it only like
        this:
      </p>
      <ul className="flex flex-col gap-2 pl-5 [list-style:disc]">
        <Item>
          <b className="font-medium text-fg">Chats</b> go to the model providers you chose in{" "}
          {link("models/providers", "Models")}, and to no one else. A local server such as LM Studio
          keeps them on your network.
        </Item>
        <Item>
          <b className="font-medium text-fg">Auto’s safety check and AI write-ups</b> (for example a
          bug report written up for you) go to the model you chose for them. Auto is set in{" "}
          {link("permissions", "Permissions")}.
        </Item>
        <Item>
          <b className="font-medium text-fg">Tools you switch on</b> (web search, the browser,
          Chrome, connectors, media generation, dictation) reach the services they are set up with,
          when a chat uses them. The Plugins page’s connector catalogue and marketplaces are read
          when you browse them.
        </Item>
        <Item>
          <b className="font-medium text-fg">
            Bug reports, feature requests, apps, games and project folders
          </b>{" "}
          go to GitHub only when you send or push them. Your reports are listed in{" "}
          {link("about", "About")}.
        </Item>
        <Item>
          <b className="font-medium text-fg">Update checks</b> ask GitHub, where Oxide’s releases
          are, whether a newer version exists (switch automatic checks off in About).
        </Item>
      </ul>
      <p className="mt-3">Nothing else: Oxide has no telemetry and no analytics.</p>
    </div>
  );
}

function Item({ children }: { children: ReactNode }) {
  return <li>{children}</li>;
}
