# Clean photos with AI, free

With this on, each photo you add is redone as a store-style picture: pressed, straight, on a plain background. Your own photo is kept, and you can switch back on any piece.

It uses Cloudflare's free daily allowance, enough for about 75 pictures a day. No credit card. On the free plan, going over the allowance just stops until the next day (it resets at midnight UTC), so there is nothing to be billed for.

**What Cloudflare gets:** a small picture of the garment and a short instruction. Nothing about you or your outfits.

## Set up, once (easiest on a computer)

1. Make a free account at https://dash.cloudflare.com/sign-up. Stay on the free plan.
2. In the dashboard, open **Workers AI** and choose **Use REST API**. Create a Workers AI API token there, and copy both the token and your **Account ID**.
3. In the Convex dashboard, open the Life OS project, then **Settings**, **Environment Variables**, and add two:
   - `CLOUDFLARE_ACCOUNT_ID`
   - `CLOUDFLARE_AI_TOKEN`
4. Reopen Closet. Settings now shows **Redo photos with AI: On**.

Never put the token in the app, in this repository or in a chat.

## Good to know

This is a small, fast model. It can get details wrong, like a logo, a fine pattern or the exact shade. Glance at each new picture. On the piece, **Redo again** tries once more and **Use my own photo** switches back.

## If you want better pictures

Google's image model is stronger, but it costs about 7 cents a picture. Create a key at https://aistudio.google.com/apikey, turn on billing, set a budget alert, and add it in Convex as `GEMINI_API_KEY`. It's used instead of Cloudflare whenever that key is there. The app stops at 80 pictures a day.
