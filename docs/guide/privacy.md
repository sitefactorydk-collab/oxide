# Privacy and your data

Oxide keeps your chats, projects and settings on your own computer. There is no Oxide account, and Oxide collects nothing about you or how you use it.

## What leaves your computer

| When you | This is sent | To |
|---|---|---|
| Chat with a cloud model | The chat, with its files and pictures | The provider of that model |
| Chat with a model on your own computer | Nothing leaves it | – |
| Use web search | What is searched for | Your search service |
| Let Oxide read web pages | The address, as when you open it yourself | That website |
| Use a connector | What the task needs | That service |
| Make pictures, video or music, or dictate | Your request, pictures or recording | The service you set up |
| Send a bug report, or push an app, a game or a project's folder | What you see before you send it | GitHub |
| Start Oxide | A question about new versions | GitHub |

A few helpers use a model as well: chat titles, memory, summaries of long chats and the safety check in Auto. They normally use the provider of the chat. If you pick another model for one of them, it gets that text.

[What leaves this computer](app:/settings/data/privacy) in Settings says the same, with links to where you change it.

## Keep everything on your computer

1. Use only [local models](models.md#get-more-out-of-a-local-model).
2. Turn off **Web search & fetch** in [Settings → Permissions](app:/settings/permissions), and use no online connectors.
3. Turn off the check for new versions in [Settings → About](app:/settings/about) if you want that too.

## Where your data is

[Settings → Data & privacy](app:/settings/data) shows the folder and its size. API keys and sign-ins are not in it: they are in your system's own credential store.

The data is not encrypted by Oxide. Someone who can sign in to your computer as you can read it.

## Make a backup

Click **Export all…** in [Settings → Data & privacy](app:/settings/data). You get one zip file with your chats, projects, memory, artifacts, tasks and settings, but without your API keys. Oxide can't read such a file back in: it is for you to keep, and to use elsewhere.

## Delete your data

- **One chat:** open its menu and choose **Delete**.
- **What Oxide remembers about you:** [Settings → Memory](app:/settings/memory).
- **Everything:** **Delete all data…** in [Settings → Data & privacy](app:/settings/data). You must type a word to confirm it, and it can't be undone.

This deletes what is on your computer. What you sent to a provider follows that provider's rules.
