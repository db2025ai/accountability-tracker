# Clean photos with AI

With this on, each photo you add is redone as a store-style picture: pressed, straight, on a plain background. Your own photo is kept, and you can switch back on any piece.

Two services can do it. Set up one, easiest on a computer. Keys go in Convex only, never in the app, this repository or a chat.

| | Google | Cloudflare |
|---|---|---|
| Quality | Stronger | Smaller, faster model |
| Cost | About 3.5 cents a picture. Google AI Pro includes $10 of credit a month, Ultra more | Free, about 75 a day, no card |
| Limit in the app | 100 a day and 250 a month (about $9) | 75 a day |

## Google, if you have Google AI Pro or Ultra

1. Sign in at https://aistudio.google.com with the Google account that pays for the plan.
2. Set up billing there and claim the monthly Google Cloud credits. A new billing account may ask for a $5 prepayment. Leave automatic reload off, so it can't spend more than what's there.
3. Create an API key in that same project.
4. In the Convex dashboard, open the Life OS project, then **Settings**, **Environment Variables**, and add `GEMINI_API_KEY`.

Google AI Plus doesn't include the credit, so there you'd pay per picture or use Cloudflare.

## Cloudflare, free

1. Make a free account at https://dash.cloudflare.com/sign-up. Stay on the free plan. Going over the daily allowance just stops until midnight UTC.
2. Open **Workers AI** and choose **Use REST API**. Create a Workers AI API token, and copy both the token and your **Account ID**.
3. In Convex, add `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_AI_TOKEN`.

If both are set up, Google is used.

## Then

Reopen Closet. Settings shows **Redo photos with AI: On**.

AI can get details wrong, like a logo, a fine pattern or the exact shade. Glance at each new picture. On the piece, **Redo again** tries once more and **Use my own photo** switches back.
