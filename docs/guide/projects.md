# Projects

A project keeps chats about the same thing together. Its chats share instructions, files and folders, so you don't have to explain everything each time.

## Make a project

1. Open [Projects](app:/projects) and click **New project**.
2. Give it a name and click **Create project**. If you have [templates](#use-a-project-again-as-a-template), you can start from one.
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

## Use a project again as a template

Do you make the same kind of project often? Save one as a template, and the next one starts with its instructions, files and permissions.

1. Open the **⋯** menu beside the project's name and choose **Save as template…**.
2. Give it a name and tick what to keep. Leave out what belongs to this one job.
3. Click **Save template**.

From then on, **New project** has **Start from**, where you choose the template. The new project gets a copy.

Chats, memory, scheduled tasks and linked folders are not part of a template. If the project's permissions let the AI do things without asking, a project made from the template may do the same: untick **Permissions** when you don't want that.

### Change a template

- **Edit it:** open [Projects](app:/projects) and click **Templates**. Click a template to change its instructions, files and permissions. Its **⋯** menu has **Edit details**, **Duplicate** and **Delete**.
- **Update it from a project:** choose **Save as template…** in the project and pick the template under **Save to**. You see what changes before you click **Update template**.

Projects you made from a template before don't change.

## Pin, archive and delete

The pin in the title bar puts the project in the sidebar, where it opens to its latest chats. The **⋯** menu beside the project's name has **Archive**, which hides a project you are done with, and **Delete**.
