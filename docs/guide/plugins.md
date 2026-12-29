# Plugins

Plugins give models something new: a tool, or knowledge of how to do something. They are all on the [Plugins](app:/plugins) page (**Ctrl+Shift+P**), each with a switch.

## What the words mean

- A **connector** gives models tools for a program or service: your calendar, a database, a design program. Its technical name is an MCP server.
- An **extension** is a connector packed in one file that ends in `.mcpb`. You install it like a small program.
- A **skill** teaches models how you want something done. It is text, not a program: *this is how we write meeting notes*.
- A **plugin from a marketplace** is a bundle of skills and connectors.

## Add a connector

1. Open [Plugins](app:/plugins), click **Add** and choose **Browse connectors…**.
2. Search for the service and click **Add**.
3. Fill in what it asks for, and click **Continue**.
4. Oxide shows the address, or the command it will run on your computer. If you trust it, add it.
5. If the service needs it, click **Sign in**. Your browser opens.

At the top of the list are Oxide's own suggestions. The rest comes from a public registry where anyone can publish, and Oxide hasn't checked it.

Other ways, in the same **Add** menu:

- **Custom connector…** for one that isn't in the list.
- **Import from Claude desktop** copies the connectors you already have there.
- **Upload a file…** for an `.mcpb` extension. You can also drop the file on the page.

**A local connector is a program with your rights.** Add only those from people you trust.

## Decide what a connector may do

In Auto, a connector's tools run without asking, also those that send or change things. If you want to decide yourself, write its name under **Always ask** in [Settings → Permissions](app:/settings/permissions), or work in **Manual**.

To leave a connector out of one chat, open **+** and then **Connectors**. You can also switch off single tools there. Fewer tools help small local models a lot.

## Teach Oxide with a skill

You need no code for this.

1. Open [Plugins](app:/plugins), click **Add** and choose **Create a skill with Oxide**.
2. Tell it what the skill is for: *It turns rough notes into our meeting minutes: date, who was there, decisions, who does what.*
3. Answer its questions. It shows the skill before it is saved.

Models see each skill's name and description, and read the rest when a task fits. So the description matters most: it should say when to use the skill.

### Skills that come with Oxide

Two are there from the start, tagged **Included**:

- **web-research** looks things up, reads real sources and lists them.
- **youtube-transcript** answers questions about a YouTube video from its transcript. Turn on **Chrome** in the menu beside the model, and paste the link.

They are updated with Oxide. You can switch them off, but not remove them. To change one, open it and click **View and customize**. Oxide then uses your version, and **Use Oxide's version** brings the original back.

If you already have a skill with the same name, yours is used.

### When a model forgets a skill

Does a small model keep forgetting a skill? Open the skill on the Plugins page and tick **Always include**. It then goes into every chat, and takes up some room in each.

## Get plugins from a marketplace

Choose **Add** and **Plugin marketplaces…**, and enter the marketplace's GitHub repository. Before you install a plugin, Oxide shows what it brings. Marketplaces made for Claude Code work, but some plugins have parts Oxide can't use. It lists those and leaves them out.

## When a connector doesn't start

The **Needs attention** list at the top of the page shows what is wrong.

- **Sign-in needed:** click **Sign in**.
- **Waiting for your OK:** its command is new or has changed. Click **Review** and check it before you start it.
- **Needs setup:** a setting is missing. Click **Set up**.
- **Failed:** its log usually says why. You find it in [Settings → Developer](app:/settings/developer/mcp). Often a program it needs, such as Node.js or Docker, isn't installed.
