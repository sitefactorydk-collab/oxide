# Models

A model is the AI that answers. Oxide works with several, from different providers, and you can switch at any time.

## Which model to choose

- **A large cloud model** is best at hard and long tasks: code, research, work in many steps. Each use costs money at the provider.
- **A small cloud model** is faster and cheaper, and good enough for most questions and short texts.
- **A local model** runs on your own computer. It costs nothing per use, and the chat stays with you. How good and how fast it is depends mostly on your graphics card.

Pick the model below the message box, on New chat or in the middle of a chat.

## Add or change a provider

Open [Settings → Models](app:/settings/models/providers). Anthropic, OpenAI, LM Studio and Strata are there already: click **Edit** to add a key or change an address.

For any other service or server that is **OpenAI-compatible**, such as Ollama:

1. Click **Add endpoint**.
2. Leave **Type** at **OpenAI (or any OpenAI-compatible API)**.
3. Write a name, and the server's address in **Base URL**. It usually ends in `/v1`.
4. Add the **API key** if the server needs one.
5. Click **Test connection**, then **Save**.

You can have several. Untick **Show this endpoint's models in the picker** for one you don't use now.

## Why a model is missing

Oxide only offers models with **tool calling**, because everything beyond plain talk needs it: files, web search, artifacts. If you miss one:

1. Click **Test connection** at its provider. Is the server running, and the key right?
2. Click **Refresh** under **Available models** in [Settings → Models](app:/settings/models/models).
3. Turn on **Show models without tool calling** there. If the model is now grey in the menu, it can't use tools, and Oxide can't use it.

## Thinking and effort

Some models can think before they answer. If yours can, the model menu has **Effort**. More effort often gives better answers to hard questions, and slower and more expensive ones to all questions.

## Pictures

Oxide must know whether a model can see pictures. For a local model it may guess wrong. Correct it under **Available models** in [Settings → Models](app:/settings/models/models): click **Images** or **No images** on the model.

## Get more out of a local model

- **Give it a large enough context window.** You set this in LM Studio or Strata when the model loads. Oxide's instructions and tools alone can take 20,000 tokens or more, so a window of 8,000 is too small. 32,000 or more works much better.
- **Check that Oxide knows the window.** Click the context number on the model under **Available models** if it is wrong or says unknown.
- **Expect the first answer to be slow.** The server loads the model first.
- **Turn off what a chat doesn't need,** such as connectors, in the **+** menu. A small model does better with fewer tools.

## Compare models

Which of your models is best on your computer? [Benchmarks](app:/benchmarks) finds out. Click **New run**, choose a model and click **Start**. The model works alone on 15 small tasks with known answers, and Oxide scores what it really did: how right, how fast and how reliable.

A run can take a long time with a local model, and costs money with a cloud model.

## What it costs, and what leaves your computer

[Settings → Usage](app:/settings/usage) shows how many tokens your chats used, by provider, model and day. The price is on the provider's website.

With a cloud model, your chats go to that provider. With a local model, they stay on your computer. [Privacy and your data](privacy.md) has the whole list.
