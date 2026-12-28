# Quick start

This takes about five minutes. At the end you have had your first chat, and Oxide has done a small job in one of your folders.

## 1. Install Oxide

Download the installer for your system from [the latest release](https://github.com/sitefactorydk-collab/oxide/releases/latest). Already reading this inside Oxide? Go on to step 2.

- **Windows 10 and 11:** the file that ends in `x64-setup.exe`. Windows may show a warning, because the installer isn't signed. Choose **More info**, then **Run anyway**.
- **macOS 11 or newer:** the `.dmg` file. Drag Oxide to Applications and open it. macOS may block it the first time, because the app isn't notarized by Apple. Right-click it and choose **Open**. If that isn't enough, open **System Settings → Privacy & Security** and choose **Open Anyway**.
- **Linux (Ubuntu 24.04 or newer):** the `.AppImage`, `.deb` or `.rpm` file.

## 2. Connect a model

Oxide is the app; the AI itself is a **model** that you connect. It can run at a provider on the internet or on your own computer. You need only one to start.

### A cloud model

You need an account with the provider and an API key from its website. The provider charges you for what you use.

1. Open [Settings → Models](app:/settings/models/providers).
2. Beside **Anthropic** or **OpenAI**, click **Edit**.
3. Paste your key into **API key**.
4. Click **Test connection**. When it says it is connected, click **Save**.

Your key is kept in your system's own credential store, not in Oxide's files.

### A model on your own computer

LM Studio and Strata are set up already and need no key.

1. In LM Studio, download a model that supports **tool use**, and start its local server. In Strata, start the server.
2. Go back to Oxide. Its models show up in the model menu below the message box.

Nothing there? Open [Settings → Models](app:/settings/models/providers), click **Edit** beside the server and then **Test connection**. It tells you what is wrong. [Models](models.md) has more about local ones.

## 3. Have a first chat

1. Open [a new chat](app:/new).
2. Look below the message box, on the right: this is the model you will talk to. Click it to pick another.
3. Write something, for example *Explain how a heat pump works, in five sentences*, and press **Enter**.

**Shift+Enter** starts a new line instead of sending. The square button stops a reply.

## 4. Attach a file

Drag a picture, a PDF or a text file into the window, or click **+** and **Add files or photos**. Then ask about it: *What does this letter want from me?*

## 5. Let Oxide work in a folder

This is where Oxide does more than answer. Use a folder with a few files that don't matter much the first time.

1. Open [a new chat](app:/new), click **+** and choose **Add folder**.
2. Pick the folder. Its name shows below the message box.
3. Ask: *Look at the files here and tell me what each one is about.*
4. Then ask for a change: *Write that list to a file called overview.md.*

Oxide shows each step it takes. It can only reach the folders you share. In **Auto**, which new chats start in, it makes such a file on its own. If you want it to ask first, choose **Manual** in the menu beside the model. [Permissions](permissions.md) explains the difference.

## Where to go next

- [Chats](chats.md): change a question, add something while Oxide works, find an old chat.
- [Working in folders](folders.md): more you can ask for, and how to stay safe.
- [Projects](projects.md): keep chats about the same thing together, with shared files and instructions.
- [Permissions](permissions.md): decide what the AI may use and when it asks.
- [Utility Apps](apps.md) and [Games](games.md): small AI apps, and games you make with AI.
- [When something doesn't work](troubleshooting.md).
