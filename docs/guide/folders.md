# Working in folders

Share a folder with a chat, and Oxide can read, write, sort and search the files in it. It can't reach anything outside the folders you share.

## Share a folder

- **For one chat:** click **+** below the message box and choose **Add folder**.
- **For every chat in a project:** link it on the [project's page](projects.md#add-files-and-folders).

The shared folders are listed under **Folders** in the chat's details (**Show chat details** in the title bar). There you can also stop sharing one.

Share the smallest folder that will do. For one job in *Invoices 2026*, share that folder and not all of Documents.

## What you can ask for

- *Find every file that mentions the old address, and list them.*
- *Rename these photos to the date they were taken.*
- *Read the notes in this folder and write a summary to summary.md.*
- *Change the opening hours on all pages of this website.*

Oxide reads text, code and pictures in a folder by itself. Excel files, calculations and charts need [Python](#turn-on-python). To ask about a PDF, attach it to the chat instead.

## See what changed

When Oxide changes a file, the chat shows it: what was taken out in red, what was added in green. Click the line with the steps to see each of them.

## Before a big change

**Oxide has no undo for files in an ordinary folder.** The red and green lines tell you what changed, but they don't put it back.

- Work on a copy, or ask first: *Copy the folder to a backup folder before you start.*
- Try it on a few files: *Do the first three, then wait for my OK.*
- Choose **Manual** in the menu beside the model to approve each change. See [Permissions](permissions.md).

Files Oxide deletes are the exception: they go to a [`_to_delete` folder](permissions.md#what-happens-to-deleted-files). Games and Utility Apps keep checkpoints you can go back to.

## Turn on Python

With Python, Oxide can calculate, make charts, and read and write Excel files. It is off at first.

1. In the menu beside the model, set **Python** to **Limited**.
2. Ask for what you need, for example *Add up the amounts in these Excel files by month, and draw a chart.*

The first time, Oxide installs a Python of its own. This takes a few minutes and doesn't touch a Python you already have. You can also set it up in advance in [Settings → Developer](app:/settings/developer/python).

## Turn on shell commands

Shell commands let Oxide use the programs on your computer, for example `git` or `npm`. On Windows it uses PowerShell. Set **Shell commands** to **Limited** in the menu beside the model. The chat needs a shared folder for it.

Python and shell commands run with your own rights and are not closed off from the rest of your computer. [Limited and Full](permissions.md#limited-and-full) says what Oxide checks.

## Use the sandbox instead

The sandbox is a small Linux computer inside yours, one for each chat. Oxide can install and try things there without touching your files. Files go in or out only as copies.

It needs [Docker](https://www.docker.com/products/docker-desktop/). When Docker is running, [Settings → Capabilities](app:/settings/capabilities/sandbox) says so. Then turn on **Sandbox** in the menu beside the model. It has no internet access until you allow it in Settings.
