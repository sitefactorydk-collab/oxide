# Chats

A chat is one conversation with a model. Everything you say in it stays part of it, so start [a new chat](app:/new) for a new subject.

## Attach files

Drag files into the window, paste them, or click **+** and **Add files or photos**. You can attach pictures, PDFs, videos, and text and code files, up to 20 at a time.

- Some models can't see pictures. Oxide warns you on the file when the model you picked is one of them.
- Claude models from Anthropic read a PDF with its pictures and layout. Other models get only its text.
- Word and Excel files can't be attached. Save a Word file as PDF first. For Excel, share the folder and [turn on Python](folders.md#turn-on-python).
- No model watches a video directly. Oxide takes still pictures from it and sends those.
- For work with many files, [share a folder](folders.md) instead.

## Change your mind

- **Stop a reply:** click the square button. What has arrived stays.
- **Change a question:** point at your message, click **Edit**, change it and click **Save**. The model answers the new version. While a reply is running, the button is **Stop and answer this**: it stops that reply and answers your new text.
- **Ask for another answer:** click **Retry** below the reply.

Nothing is lost when you do this. Small arrows, such as **‹ 1/2 ›**, take you between the versions.

## Add something while Oxide works

You don't have to wait for a long reply. Write a note and press **Enter**. It waits, and the model reads it after the step it is on. Until then you can edit or remove it.

A note counts more than the model's own plan: *stop, use the other file* works.

## See what Oxide is doing

- While it works, one line shows the current step. Afterwards the steps fold into one line. Click it to see them all.
- **Show chat details**, at the right end of the title bar, opens a panel with the steps of a longer task, the shared folders, and the tools and files the chat used.
- Click the **ⓘ** below a reply to see its tokens, its speed and where the time went. **Prefill** is how fast the model read, **Output** how fast it wrote, both in tokens per second.

## Long chats

A model can only keep so much text in mind: its **context window**. The small ring near the message box shows how full it is.

When it is nearly full, Oxide sums up the start of the chat and goes on. This is called compacting. You still see the whole chat; the model sees the summary. Click the ring and choose **Compact now** to do it yourself.

If answers get vague in a very long chat, a new chat with a short summary of your own often helps more.

## Find a chat again

- Press **Ctrl+K** (**⌘K** on a Mac) and type a word from the title or from the chat itself.
- [Your library](app:/library/chats) lists every chat, with filters.
- **Pin** the ones you use often: they stay at the top of the sidebar.

## Rename, export and delete

Click the chat's name in the title bar. There you can rename the chat, move it to a project, and export it as Markdown, a web page or JSON.

**Archive** hides a chat from the lists and keeps it. **Delete** removes it with its messages and attachments, and can't be undone. Files in folders you shared stay.

## Let Oxide remember things

Each chat starts without knowing the others. If you want Oxide to remember lasting facts about you, such as your name and what you like, turn on **Remember things across chats** in [Settings → Memory](app:/settings/memory). It is off at first. You can read, change and delete everything it has noted.
