---
name: team-report
description: Writes a short status report for the user's team. Use it when the user asks for a team report, a team status or a weekly update.
---

# Team report

1. Call the `team_info` tool (from the plugin's `team` connector) to get the team's name and members.
2. Write the report for ${user_config.team_name} with these headings, in this order:
   - **Done this week**
   - **Next week**
   - **Blocked**
3. Under each heading, write one bullet per member from `team_info`, in the order the tool lists them. If you don't know what someone did, write "(ask them)".
4. End with the line `— Reported with Team Tools.`

The plugin's files are in `${CLAUDE_PLUGIN_ROOT}`.
