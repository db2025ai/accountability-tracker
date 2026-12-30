# Clean photos with AI

With this on, each photo you add is redone as a store-style picture: pressed, straight, on a plain background. Your own photo is kept, and you can switch back on any piece.

**Cost:** about 7 cents a picture, paid to Google. A hundred pieces is about $7. The app stops at 80 pictures a day.

**What Google gets:** the photo and a short instruction. Nothing about you or your outfits.

## Set up, once

1. Go to https://aistudio.google.com/apikey and create an API key. Turn on billing for its project, because Google has no free use for this kind of model.
2. In the Google Cloud console, set a small monthly budget alert for that project.
3. In the Convex dashboard, open the Life OS project, then **Settings**, **Environment Variables**, and add `GEMINI_API_KEY` with the key as its value.
4. Reopen Closet. Settings now shows **Redo photos with AI: On**.

Never put the key in the app, in this repository or in a chat.

## Good to know

AI can get small things wrong, like a button, a stitch or the exact shade. Glance at each new picture. On the piece, **Redo again** tries once more and **Use my own photo** switches back.
