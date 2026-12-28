# Utility Apps

A Utility App does one job with a simple form: you fill it in and get the result, without writing a prompt. You find them in [Creative Studio](app:/studio/apps).

## The apps that come with Oxide

| App | What it does |
|---|---|
| **Translator** | Translates texts and whole files, and keeps codes and formatting |
| **Readability & Tone** | Measures how easy a text is to read, and suggests better sentences |
| **Meta Tags** | Writes titles and descriptions for a web page |
| **llms.txt** | Describes your website for AI services |
| **Table from Image** | Turns a picture of a table into one you can use |
| **SVG Creator** | Draws icons and simple graphics |
| **Plugin Creator** | Makes plugins for WordPress, Joomla and Drupal |
| **SP Page Builder Addons** | Makes addons for SP Page Builder in Joomla |
| **Elementor Widgets** | Makes widgets for Elementor in WordPress |

## Use an app

1. Open it, fill in the form and click the main button, or press **Ctrl+Enter**.
2. The first time an app wants to use something, such as AI text or a web page, it asks. That counts for this app only.
3. **Stop** ends a run. What has arrived stays.
4. Most apps have **History**, with your earlier results. The three that make plugins and addons have **Checkpoints** instead.

An app uses the model you picked for chats. To give it one of its own, open **Settings** at the top of the app. That is also where you take permissions back.

## Make your own app

1. In [Utility Apps](app:/studio/apps), click **New app**.
2. Describe it in the chat on the left: *An app that turns a pasted price list into a table I can sort, and saves it as CSV.*
3. Try it under **Preview** on the right, and say what should be different.
4. Click **Save to Utility Apps** when you like it.

If something breaks, **Fix with AI** sends the error to the model. Under **Checkpoints** you can go back to any earlier version. Hard apps need a strong model. A small local one is fine for simple forms.

## Change an app that exists

Open one of your own and click **Edit**. For one that came with Oxide, click **Clone** first. You then change the copy, and the original stays.

## Share an app

**Export** saves the app as one `.oxideapp` file. The other person chooses **Import** and **Import from file…**, and sees what the app may ask for before it is installed.

Apps can't reach your files or the internet by themselves. They can only use what Oxide gives them and you allow. Still, install only apps from people you trust.

## Keep an app or game on GitHub

1. Sign in under [Settings → Accounts](app:/settings/accounts/github).
2. Open **GitHub** in your app or game, and create a repository or link one you have.
3. Click **Push changes to GitHub** when you want to save a version there.

Changes made on GitHub come back with **Pull from GitHub**. Oxide pushes and pulls only when you click. If it finds something that looks like a password or key in the files, it warns you before it pushes.
