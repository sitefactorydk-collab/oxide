import { cn } from "@/lib/cn";

/** An account's avatar (kept as a data URL), or its first letter. */
export function AccountAvatar({
  account,
  className,
}: {
  account: { login: string; avatarUrl: string | null };
  className?: string;
}) {
  if (account.avatarUrl) {
    return (
      <img
        src={account.avatarUrl}
        alt=""
        className={cn("size-6 shrink-0 rounded-full border border-line", className)}
      />
    );
  }
  return (
    <span
      aria-hidden
      className={cn(
        "inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-sunken text-sm font-medium text-fg-muted",
        className,
      )}
    >
      {account.login.charAt(0).toUpperCase()}
    </span>
  );
}
