import { Puzzle } from "lucide-react";
import { drupalModule } from "./drupal";
import { joomlaModule, joomlaPlugin } from "./joomla";
import { wordpressPlugin } from "./wordpress";
import { Workbench, type Platform } from "./workbench";

// Plugins for WordPress and Joomla and modules for Joomla and Drupal. What each kind needs, what
// is checked and what the model is told is in the file of its platform.

const PLATFORM: Platform = {
  Icon: Puzzle,
  noun: "plugin",
  nounPlural: "plugins",
  // Each looks for what only it has (a header, `type="plugin"`, `type="module"`, `.info.yml`).
  kinds: [wordpressPlugin, joomlaPlugin, joomlaModule, drupalModule],
  categoryLabel: null,
  categoryHelp: "",
  vendorLabel: "PHP vendor namespace (Joomla)",
  changeExample: "add a setting for the text color",
};

export default function App() {
  return <Workbench platform={PLATFORM} />;
}
