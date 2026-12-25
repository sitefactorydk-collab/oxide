import { MessageSquare } from "lucide-react";
import { EmptyState } from "oxide/ui";

/**
 * The starting point of a new app. It only says where to start: the app is described in the
 * builder's chat (on the left), and the builder replaces this file with the real app.
 */
export default function App() {
  return (
    <div className="flex h-screen flex-col bg-app text-[14px] text-fg">
      <EmptyState icon={<MessageSquare />} title="Your new app will appear here">
        <p>
          Describe the app you want in the builder&apos;s chat on the left. The builder writes the
          code, and this preview updates as it works.
        </p>
        <p className="mt-2">
          For example: “An app that turns a pasted CSV into a chart and lets me download it as PNG.”
        </p>
      </EmptyState>
    </div>
  );
}
