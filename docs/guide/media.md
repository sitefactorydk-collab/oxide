# Pictures, sound and video

Oxide can make pictures, video and music in a chat, and write down what you say. Each needs a service that does it: Oxide itself has none built in.

## Set up a service

1. Add the service in [Settings → Models](app:/settings/models/providers) if it isn't there yet. It must be OpenAI-compatible: OpenAI itself, another company's, or a server of your own.
2. Go to [Media generation](app:/settings/models/generation) and open **Image generation**, **Video generation** or **Music generation**.
3. Pick the **Endpoint**, and type or pick a **Model**.
4. Click **Test**. It checks that the model exists and makes nothing, so it costs nothing.

You can set up only one of the three.

## Make something

Ask in any chat: *Make a picture of a lighthouse in fog, wide, for the top of a website.* Oxide asks before it makes anything, because most services charge for it. You can allow it for the whole chat on the card.

- **Size and shape:** say what it is for, or ask for wide, tall or square.
- **Music:** say the style, the length, and whether it should have singing. You can give the lyrics too.
- **Time:** a picture often takes seconds, a video or a song several minutes.

## Change a picture

Attach a picture, or use one from earlier in the chat, and say what to change: *Take away the car on the left.* You can combine several: *Put the dog from picture 2 on the sofa in picture 1.*

This works only if your service can edit pictures. Not all can.

## Turn it off for a chat

Take the tick off **Generate media** in the **+** menu.

## Talk instead of typing

1. In [Settings → Models → Voice](app:/settings/models/voice), pick a **Speech-to-text endpoint** and a **Model**. OpenAI, Groq and a local Whisper server work.
2. Click the microphone in the message box and talk. Click it again to stop.

What you said is added to your message, so you can correct it before you send it. If it often hears the wrong language, enter yours in Settings, for example `da` for Danish.
