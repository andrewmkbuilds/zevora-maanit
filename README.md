# Zevora

## Secrets (set as environment variables, never in code)
- DATA_KEY: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`
  Back it up safely. If lost, customer data cannot be recovered.
- SESSION_SECRET: run the same command again
- ADMIN_PASSWORD: 14+ characters, unique
- ADMIN_TOTP_SECRET: `node -e "const c=require('crypto');console.log([...c.randomBytes(32)].map(b=>'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'[b%32]).join(''))"`
  Add it to Google Authenticator (enter a setup key, time based).
- ANTHROPIC_API_KEY: optional, turns on the AI assistant (paid per use)

## Run locally (Node 18+)
Set the variables, then `node server.js` and open http://localhost:3000 (/app, /admin). Local data resets on restart.

## Deploy
Vercel (framework: Other) + a Neon PostgreSQL database (DATABASE_URL) + the variables above, then redeploy.

## Not included yet
Online payments (change plans in admin), email verification, emailed password reset, bank links, Business plans.
Before real customers: privacy policy (mention Vercel, Upstash, Anthropic), independent security test, UAE legal check.

## Google sign-in
1. In Google Cloud Console, set up the OAuth consent screen, then create an OAuth client ID (Web application).
2. Authorised redirect URI: https://YOUR-DOMAIN/api/app?a=googleCallback  (local: http://localhost:3000/api/app?a=googleCallback)
3. Set GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and APP_URL (https://YOUR-DOMAIN, no path), then redeploy.

## Payments (Stripe)
Set APP_URL and STRIPE_SECRET_KEY (an sk_test_ key first). Live keys are ignored unless STRIPE_LIVE=1. Cancellations are picked up within 6 hours of the customer next opening the app.

## Database (Neon)
Create a project at neon.tech, copy the pooled connection string into DATABASE_URL (in Vercel only). Tables are created automatically. Data from the earlier Upstash version is not moved.

## Password reset email (Resend)
Set RESEND_API_KEY, EMAIL_FROM (an address on a domain verified in Resend) and APP_URL.
