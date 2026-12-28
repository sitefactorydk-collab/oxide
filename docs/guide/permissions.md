# Permissions

Two questions decide what Oxide does on its own:

1. **What may the AI use?** The web, a browser, commands on your computer?
2. **How much does it ask?** Before each change, or as little as possible?

Both are in the menu beside the model, below the message box.

## Auto and Manual

- **Auto** is what new chats start in. Oxide works on its own and stops to ask when a command or script looks risky. In folders you share, it writes and changes files without asking.
- **Manual** asks before tools that change things. Reading and searching don't ask.

Choose Manual when the files matter and you want to see each change first. Choose Auto when you'd rather look at the result.

Know this about Auto:

- **Only commands and scripts get the risk check.** Connectors that send or change things, such as a mail connector, run without asking, and so does Oxide in your own Chrome. To decide about those yourself, [make them always ask](#make-a-tool-always-ask) or choose Manual.
- **The check can be wrong.** A model decides what looks risky. Keep a copy of files you can't afford to lose.

## What the AI may use

| | What it does | At first |
|---|---|---|
| **Web search & fetch** | Searches the web and reads pages | On |
| **Browser** | Oxide's own browser, for browsing tasks | Off |
| **Chrome** | Your own Chrome, with your sign-ins | Off |
| **Computer use** | Your screen, mouse and keyboard. Windows only for now | Off |
| **Sandbox** | Commands in a closed-off container (needs Docker) | Off |
| **Shell commands** | Commands on your computer | Off |
| **Python** | Scripts on your computer | Off |

What is off isn't offered to the model at all. If it needs something, it can ask you on a card. You then turn it on for that chat, or for the whole project.

Some of these need setting up first: web search with [most models](web.md#search-the-web), the browsers, computer use and the sandbox in [Settings → Capabilities](app:/settings/capabilities), Python in [Settings → Developer](app:/settings/developer/python).

Files are not in the list: Oxide reaches only the folders you share, and none before you do.

### Limited and Full

Shell commands and Python have two steps:

- **Limited:** in Auto, risky ones are checked first. In Manual, each one asks.
- **Full:** they run inside the shared folders without asking. Deleting, downloading, and anything outside those folders still stop. You can choose Full for a chat or a project, never for everything.

Start with Limited. Full is for a project where you trust the work and have a copy.

## For one chat, a project, or everything

- **One chat:** the menu beside the model.
- **A project:** **Permissions** on the project's page.
- **All new chats:** [Settings → Permissions](app:/settings/permissions).

The closest one counts: the chat's own choice first, then the project's, then the one in Settings.

## When Oxide asks

A card shows what it wants to do, with the command, the change or the address. You can answer:

- **Allow once:** only this time.
- **Allow for this chat** or **Allow for this project:** don't ask about this tool again there. For commands it is **Always allow this command**, and counts for exactly that command.
- **Deny:** the model is told no, and has to find another way.

Some things always ask, also in Auto: deleting for good, using your screen for the first time in a chat, saving a skill, and sending a bug report. Making pictures, video or music asks until you allow it.

To take a yes back, open **Show chat details** in the title bar and look under **Allowed in this chat**. For a project it is in the project's **Permissions**.

## What happens to deleted files

When Oxide deletes a file in a shared folder, it moves it to a folder called `_to_delete` inside that folder. You can look through it and empty it yourself. Only if you turn on **Delete for good** in the chat's details, under **Folders**, are files really deleted, and then it asks each time.

## Make a tool always ask

Is there a tool you want to decide about every time, such as one that sends mail? Open [Settings → Permissions](app:/settings/permissions), click **Show** at **Advanced**, and write its name under **Always ask**. The name of a connector covers all its tools.
