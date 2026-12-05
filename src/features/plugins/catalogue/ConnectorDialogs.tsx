import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { commands } from "@/bindings";
import { Button, FormRow, inputClass } from "@/features/mcp/ui";
import { Modal } from "@/features/projects/ProjectDialogs";
import { errorMessage, unwrap } from "@/lib/api";
import { toast } from "@/lib/toast";
import { useOauthClient, useRegistryConnector, useSetOauthClient } from "./queries";
import { RegistryAddDialog } from "./RegistryAddDialog";

/** The redirect address to register for a client ID of one's own (Oxide's first fixed port). */
export const OAUTH_REDIRECT = "http://127.0.0.1:47852/callback";

/**
 * A connector added from the registry: its settings form, at the version it has, or at
 * `version` (an update).
 */
export function RegistryConnectorDialog({
  server,
  version,
  onClose,
}: {
  server: string;
  /** Update to this version; leave out to change the settings. */
  version?: string;
  onClose: () => void;
}) {
  const connector = useRegistryConnector(server);
  const ref = connector.data?.reference;
  const item = useQuery({
    queryKey: ["catalogue", "server", ref?.name ?? "", version ?? ref?.version ?? ""],
    queryFn: () =>
      unwrap(commands.catalogueServer(ref?.name ?? "", version ?? ref?.version ?? "latest")),
    enabled: ref !== undefined,
  });
  const error = connector.error ?? item.error;
  if (error) {
    return (
      <Modal open onOpenChange={(o) => !o && onClose()} title={`Change ${server}`}>
        <p role="alert" className="text-base text-fg">
          {errorMessage(error)}
        </p>
        <div className="mt-5 flex justify-end">
          <Button onClick={onClose}>Close</Button>
        </div>
      </Modal>
    );
  }
  if (!connector.data || !item.data) {
    return (
      <Modal open onOpenChange={(o) => !o && onClose()} title={`Change ${server}`}>
        <p className="text-fg-muted">Loading from the MCP Registry…</p>
      </Modal>
    );
  }
  return <RegistryAddDialog item={item.data} edit={connector.data} onClose={() => onClose()} />;
}

/**
 * The OAuth client a remote server signs in with, for services that don't let apps register
 * themselves (the sign-in error says so).
 */
export function OauthClientDialog({ server, onClose }: { server: string; onClose: () => void }) {
  const current = useOauthClient(server, true);
  const save = useSetOauthClient();
  const [clientId, setClientId] = useState<string | null>(null);
  const [secret, setSecret] = useState("");
  const id = clientId ?? current.data ?? "";
  const submit = (value: string) =>
    save.mutate(
      { server, clientId: value, clientSecret: value ? secret : "" },
      {
        onSuccess: () => {
          toast(value ? `Saved the client ID for ${server}. Sign in again to use it.` : "Cleared.");
          onClose();
        },
        onError: (e) => toast(errorMessage(e), "error"),
      },
    );
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={`OAuth client for ${server}`}
      description="Only needed when the service doesn’t let apps register themselves. Create an OAuth app with the service, then enter its client ID here."
    >
      <div className="space-y-4">
        <FormRow
          label="Client ID"
          htmlFor="oauth-client-id"
          hint={
            <>
              Redirect address to register with the service:{" "}
              <span className="select-all font-mono text-fg">{OAUTH_REDIRECT}</span>
            </>
          }
        >
          <input
            id="oauth-client-id"
            data-autofocus
            className={inputClass}
            value={id}
            onChange={(e) => setClientId(e.target.value)}
          />
        </FormRow>
        <FormRow
          label="Client secret (if the service gave one)"
          htmlFor="oauth-client-secret"
          hint="Kept in your system’s keychain."
        >
          <input
            id="oauth-client-secret"
            type="password"
            autoComplete="off"
            className={inputClass}
            value={secret}
            onChange={(e) => setSecret(e.target.value)}
          />
        </FormRow>
      </div>
      <div className="mt-5 flex justify-end gap-2">
        {current.data && (
          <Button danger className="mr-auto" disabled={save.isPending} onClick={() => submit("")}>
            Clear
          </Button>
        )}
        <Button onClick={onClose}>Cancel</Button>
        <Button primary disabled={!id.trim() || save.isPending} onClick={() => submit(id.trim())}>
          Save
        </Button>
      </div>
    </Modal>
  );
}
