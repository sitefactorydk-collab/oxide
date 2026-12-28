# Games

In [Games](app:/studio/games) you make web games with AI, and play them in Oxide. You need no experience with code, but a strong model makes a big difference.

## Make a game

1. Open [Games](app:/studio/games) and click **New game**.
2. Give it a name and choose what to start from: **Top-down action**, **Platformer** or **Empty scene**.
3. Choose where its folder goes, and click **Create game**.
4. In the chat beside the game, describe it in a sentence or two: *A tower defence in a swamp, with frogs that eat the enemies.*
5. The model first writes a design and a few milestones. Read them, change what you like, and say yes.

It then builds one milestone at a time, while you play. The game loads again by itself after each change.

## Get good results

- **One milestone per chat.** Long chats get slow and forgetful. The design is in the game's folder, so a new chat knows it.
- **Say what you see and what you wanted.** *The jump feels heavy, I want to turn in the air* is better than *fix the jump*.
- **Play between the steps.** A mistake is easier to fix before more is built on it.

## When something is wrong

- Open **Console**. It lists errors, and **Fix with AI** sends them to the model.
- Is the game worse than before? Open **Checkpoints** and pick an earlier version. Oxide shows what will change first, and you can undo it.

## Point at things

Under **Scene** you see what is in the running game. Click **Pick**, and then something in the game. Now you can ask about just that, or change its place and size. In games made from a template, a new place or size is saved in the level.

## 3D models

**Assets** shows the game's 3D models and what may be wrong with them. To make new ones with AI you need the free program Blender and its connector, MCP for Blender. **Make an asset…** then writes the request for you.

## Add a game you already have

- **Add existing game…** takes a folder with a web game in it. Adding it changes nothing in the folder.
- **Import from GitHub…** brings a game from a repository into a new folder.

You can keep a game on GitHub too, [in the same way as an app](apps.md#keep-an-app-or-game-on-github).

## Good to know

- On **macOS and Linux**, what a game saves is gone when Oxide closes. Choose **Open in browser** to keep it.
- **Remove from the shelf…** deletes the game's checkpoints, but not its files.
- A game is a program. Import only what you trust.
