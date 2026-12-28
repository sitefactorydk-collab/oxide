# When something doesn't work

## There are no models, or mine is missing

Open the model menu below the message box. Under each provider it says what is wrong.

- **No API key yet:** add one in [Settings → Models](app:/settings/models/providers).
- **The API key was rejected:** copy the key again. Some providers also want you to add money to your account first.
- **Couldn't reach …:** for a cloud model, check your internet connection. For LM Studio or Strata, check that its server is running and that the address in Settings is right.
- **The provider is listed, but not your model:** it may lack tool calling. See [Why a model is missing](models.md#why-a-model-is-missing).

## Replies are slow, or stop in the middle

- **The first answer of a local model** is slow, because the model is loaded first.
- **A local model stays slow:** it may be too large for your graphics card. Try a smaller one.
- **The provider is rate limiting requests:** you have sent a lot in a short time. Wait a little.
- **The conversation is too long for this model:** click the ring near the message box and then **Compact now**, or start a new chat. For a local model, [give it a larger context window](models.md#get-more-out-of-a-local-model).
- **The reply reached the output limit:** write *continue*.

## Oxide says it can't do something

It probably has no permission. Look in the menu beside the model: is the browser, Python or whatever it needs **Off**? See [Permissions](permissions.md).

- **It can't see my files:** share the folder with **+** and **Add folder**.
- **It can't search the web:** most models need [a search service](web.md#search-the-web).
- **It says it did something, but nothing happened:** open the steps in the reply and see what really ran. Small models sometimes say they are done too soon. A stronger one helps.

## Oxide is waiting

Look for a card in the chat that asks for your approval. A scheduled task can wait for one too: [Scheduled](app:/library/scheduled) shows **Open the chat to approve**.

## Chrome isn't connected

1. Is Chrome open? Oxide connects again by itself within half a minute.
2. Is the extension switched on? Look in `chrome://extensions`.
3. Does [Settings → Capabilities → Chrome](app:/settings/capabilities/chrome) say **Not paired yet**? [Pair it](web.md#connect-it) again.
4. Has Oxide just been updated? Click the reload arrow on the extension in `chrome://extensions`.

## Python doesn't work

Open [Settings → Developer](app:/settings/developer/python). **Repair** builds it again. If that doesn't help, try **Reset Python**: it removes it, and Oxide downloads it again the next time.

## A connector doesn't start

See [When a connector doesn't start](plugins.md#when-a-connector-doesnt-start).

## A scheduled task didn't run

Oxide must be running, at least in the tray. Open the task to see its earlier runs, and what it does when one was missed.

## Tell us about a bug

Open the menu with your name, at the bottom of the sidebar, and choose **Help** and **Report a bug…**. Describe it in your own words. You see everything before it is sent. A report is public on GitHub, so leave out anything private.
