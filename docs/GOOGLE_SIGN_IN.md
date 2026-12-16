# Google Sign-In Setup

Email/password stays available. Google uses the same Supabase Auth users and
the same profile, Chaburah memberships, quiz answers, and published material.
No history is copied, deleted, or reassigned by this feature.

## Cost

Google OAuth sign-in has no per-login charge and does not use Gemini or any AI API.
Supabase includes social OAuth providers in its free plan (currently 50,000
monthly active users). Normal project plan/usage limits still apply.
No paid Google Identity Platform service or billing account is needed for this flow.

## 1. Protect existing profiles

Run `supabase/migrations/202612150001_google_profile_preservation.sql` in the
Supabase SQL Editor before enabling Google. It preserves the existing profile
name and city when Google refreshes account metadata. It does not alter user
IDs, roles, memberships, questions, answers, or existing packets. No new tables.
Profile screen edits still update those fields normally.

## 2. Google Auth Platform

1. Open https://console.cloud.google.com/ and create/select a mySCP-owned project.
2. Open Google Auth Platform. Set Branding to mySCP, add a support email,
   the website `https://scplearning.com`, and the real privacy-policy/terms URLs.
   Verify domain ownership if Google requests it. Do not invent policy URLs.
3. Set Audience to External. While Testing, add your Google email under Test users.
   Before rollout, publish the audience to Production so regular users can sign in.
   Complete any branding/domain verification Google requires.
4. Use only basic sign-in scopes: `openid`, email, profile. No Gmail, Drive,
   Calendar, contacts, or offline-access scopes are needed.
5. Under Clients, create an OAuth client of type **Web application**.
6. In Supabase > Authentication > Sign In / Providers > Google, copy the
   displayed callback URL. It normally looks like
   `https://YOUR_PROJECT_REF.supabase.co/auth/v1/callback`.
   Add that EXACT URL to the Google's client's Authorized redirect URIs.
   Use your project's displayed URL, particularly if using a custom auth domain.
7. This is a Supabase-hosted OAuth redirect flow, not Google's embedded JS
   widget; authorized JavaScript origins are not required by this implementation.
8. Copy the Client ID and Client Secret to Supabase, not into the app or Git.
   This is not a Gemini API key. Do not paste the secret in chat.

## 3. Supabase

1. Authentication > Sign In / Providers > Google: enable Google, enter the
   Web client ID and secret, Save. Leave nonce/email-verification security checks enabled.
2. Keep Email enabled and email confirmation enabled. Leave automatic identity
   linking enabled/default; manual identity linking is not needed for same-email users.
3. Authentication > URL Configuration:
   - Site URL: `https://scplearning.com`
   - Additional Redirect URLs: `https://scplearning.com/auth`
   - Installed Android/iOS apps: `myscp://auth`
   - Local testing: add the EXACT origin/port you use, such as
     `http://localhost:8081/auth` or `http://127.0.0.1:8081/auth`.
     Ports and localhost versus 127.0.0.1 must match the browser's address.
   - Add `https://www.scplearning.com/auth` only if that hostname is used.
   Avoid broad production wildcard redirects.
4. Keep the existing password-reset redirect URLs too.

Google's Authorized redirect URI is the SUPABASE callback. Supabase's allowed
redirect URLs are the APP destinations above. They are different settings.
No client ID or secret needs to be added to Vercel or EXPO_PUBLIC variables.

## Existing accounts

Users must choose the Google account with the SAME email as their existing
mySCP account. Supabase automatically links matching verified identities to
the same Auth user ID. The app only loads that user's existing profile; it
does not reset their Chaburah or role or create replacement profile rows.

Before rollout, confirm your test account's email is verified. Test its Auth user
ID before/after Google sign-in and verify membership, role, quiz history and Files.
An unconfirmed existing account may require email confirmation/recovery first.
Do not disable confirmation/security checks to work around this.

A DIFFERENT Google email is a different account. Nothing automatically merges
those accounts by name or phone. Use the original email/password and contact
Global Admin rather than creating a second account. Existing password login
continues to work after Google has been linked.

New Google users receive the normal participant profile from the existing Auth
trigger. They can edit their name/city in Profile and join a Chaburah normally;
Google metadata never assigns Rabbi/Admin permissions or membership.

## Web, PWA, and installed apps

Web/PWA navigates through the system Google page and back to `/auth` on the
same origin, exchanging a PKCE code. Finish in the same browser/storage context.
If iOS opens a separate browser, reopen mySCP there or sign in from Safari and
relaunch the home-screen app; do not clear browser storage mid-sign-in.

Native Android/iOS uses Expo WebBrowser's system auth session, returning to
`myscp://auth`. Rebuild the installed app with the added `expo-web-browser`
dependency. Expo Go Google sign-in is intentionally unavailable; use email/password
in Expo Go or the website. No Apple developer account is needed for the website/PWA.

Existing email/password and older implicit email recovery links remain supported.
New recovery links use PKCE, so open them on the same browser/device that requested
the reset. Request a fresh reset if an older link has expired.

## Rollout checklist

- Test an existing verified participant with the same Google email: SAME user ID,
  same Chaburah and first-answer quiz history; then test email/password again.
- Test a Rabbi/Global Admin: same role, selected Chaburah and accessible tools.
- Test new Google registration: participant only, correct name, no granted membership.
- Test cancelling Google, denied consent, disabled provider, expired callback.
- Test email/password signup, password reset and opening a Beis Midrash shared link.
- Test desktop, Android Chrome, iPhone Safari/PWA, and an actual rebuilt native app.
- Only then change Google Audience from Testing to Production for general rollout.

Local automated tests mock Google/Supabase. They cannot prove live identity linking;
the Google credentials/provider configuration and real-account checks above are required.

References:
- https://supabase.com/docs/guides/auth/social-sign-in/auth-google
- https://supabase.com/docs/guides/auth/auth-identity-linking
- https://supabase.com/pricing
- https://codelabs.developers.google.com/codelabs/sign-in-with-google-button
