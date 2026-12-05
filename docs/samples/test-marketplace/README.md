# Oxide test marketplace (Phase 28c)

A plugin marketplace in Claude Code's format, for checking Oxide's plugin support by hand.

| Path | What it is |
|---|---|
| `.claude-plugin/marketplace.json` | The marketplace `oxide-test-plugins`: `team-tools` (inside it) and `from-npm` (an npm source, which Oxide lists as not supported). |
| `plugins/team-tools/` | A plugin with a skill (`team-report`), a dependency-free Node.js MCP server (`team`, tools `team_info` and `settings_check`), two settings (`team_name`, and `api_key`, which is sensitive), and a hook and a slash command that Oxide lists as "not used by Oxide". |

To use it, the contents of this folder must be the top of a GitHub repository (Oxide reads
`.claude-plugin/marketplace.json` at a repository's top). For example, as a new public
repository `<you>/oxide-test-plugins`:

```powershell
# from a clone of the new, empty repository
Copy-Item -Recurse -Force "C:\AI Apps\Oxide\docs\samples\test-marketplace\*" .
Copy-Item -Recurse -Force "C:\AI Apps\Oxide\docs\samples\test-marketplace\.claude-plugin" .
git add -A; git commit -m "test marketplace"; git push
```

Then in Oxide: Plugins → Add → **Plugin marketplaces…** → `<you>/oxide-test-plugins` → Add →
**Install…** on Team Tools. In a chat: "write a team report" (the skill calls `team_info`), or
"run settings_check" to see the settings and the plugin's folder arrive.

The plugin alone also installs from a zip: zip the `plugins/team-tools` folder and drop the
zip on the Plugins page (it shows as installed "from a file").

The server needs Node.js 16+ (`node` on the PATH).
