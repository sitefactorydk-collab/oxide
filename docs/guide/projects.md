# Projects

A project keeps chats about the same thing together. Its chats share instructions, files and folders, so you don't have to explain everything each time.

## Make a project

1. Open [Projects](app:/projects) and click **New project**.
2. Give it a name and click **Create project**.
3. Write your first message on the project's page. The chat belongs to the project.

A chat you already have can join: click its name in the title bar and choose **Change project**.

## Give it instructions

On the project's page, click **Add** beside **Instructions**. Write what is true for every chat in it: who the texts are for, the tone, what to avoid. Short and clear works best. For example:

> We write for guests at a small campsite. Friendly, short sentences, no exclamation marks. Prices are in Danish kroner.

## Add files and folders

Click **Add** beside **Context**. There are two ways to give a project material, and they behave differently:

| | Upload files or a folder | Link local folder |
|---|---|---|
| What happens | The text is **copied** into the project | Chats work with **the folder itself** |
| When a file changes on your disk | Upload it again | Chats see the change at once |
| Can Oxide change the files? | No | Yes, within your [permissions](permissions.md) |
| Good for | Background to read: notes, guides, rules | Things you are working on |

**Add text content** lets you paste text without making a file first.

Removing a file from the project, or unlinking a folder, changes nothing on your disk.

### When there are many files

A small project's files go into every chat in full. When they are too large for that, the model gets a list of them and opens the ones it needs. The line at the bottom of the Context window says which it is.

Is one file always important? Point at it in the Context window and click the pin. It then goes into every chat in full.

## Save what a chat found out

A chat often ends with something worth keeping: a decision, a fix, a list of facts.

1. In a chat that belongs to a project, click the bookmark button in the title bar, **Save to project context**.
2. The model writes a short note. Read it, change what you like, and click **Save**.

Later chats in the project can use it. If there is a note about the same subject already, Oxide suggests changes to that one and shows you what changes.

## Scheduled tasks and permissions

- **Scheduled** on the project's page lists tasks that run by themselves for this project. [Your library](library.md#scheduled-tasks) explains them.
- **Permissions** decides what chats in this project may use. This is the place to turn on shell commands or Python for one project only. See [Permissions](permissions.md).

## Pin, archive and delete

The pin in the title bar puts the project in the sidebar, where it opens to its latest chats. The **⋯** menu beside the project's name has **Archive**, which hides a project you are done with, and **Delete**.
