# GitHub and Netlify deployment

## GitHub checks

The `Campus Vault CI` workflow runs on pull requests and pushes to `main`.
It builds the frontend and runs the Cloudflare Worker tests and typecheck.
The workflow requires no project secrets.

## Netlify frontend

Connect the GitHub repository to Netlify and use the repository's `netlify.toml`.
Netlify builds the `campus-vault` Vite application and publishes its `dist`
directory. The SPA redirect in the configuration supports routes such as
`/dashboard` and `/library` on direct page loads.

Set these frontend environment variables in the Netlify site settings before
expecting authentication and API-backed pages to work:

- `VITE_FIREBASE_API_KEY`
- `VITE_FIREBASE_AUTH_DOMAIN`
- `VITE_FIREBASE_PROJECT_ID`
- `VITE_FIREBASE_APP_ID`
- `VITE_API_BASE_URL`

Use the Firebase web app's public client configuration for the `VITE_FIREBASE_*`
values. Set `VITE_API_BASE_URL` to the deployed HTTPS Worker API base URL,
including `/api/v1`. The local development value points to localhost and must
not be used for a production deployment.

## Firebase registration and profiles

Firebase Authentication owns account creation, sign-in, and email verification.
The registration form creates the Firebase user first, then attempts to save the
display name and send a verification email. Failures in either follow-up step do
not undo the account; the verification page reports what needs attention and
allows the user to request another verification email.

The Firestore profile is created separately through the authenticated Worker
only after Firebase reports that the email is verified. Therefore, a new UID
appearing in Firebase Authentication before a Firestore user profile exists is
expected. After verification, the user completes their academic profile.

In Firebase Authentication settings, authorize the production Netlify hostname
and `localhost` for local development. Verification uses Firebase's default
email action URL; do not add an unapproved custom continue URL.

## Cloudflare Worker

The API is a separate Cloudflare Worker deployment, not part of Netlify's
frontend build. Deploy it from `campus-vault/functions` after configuring the
production `APP_ORIGIN` to the Netlify site origin and setting backend
credentials as Cloudflare Worker secrets. Never put service-account private
keys in Netlify frontend variables, GitHub repository files, or this repository.

For production, deploy with the production Wrangler environment:

```powershell
cd campus-vault/functions
npx wrangler login
npx wrangler secret put FIREBASE_PROJECT_ID --env production
npx wrangler secret put FIREBASE_SERVICE_ACCOUNT_EMAIL --env production
npx wrangler secret put FIREBASE_SERVICE_ACCOUNT_PRIVATE_KEY --env production
npx wrangler deploy --env production
```

Use the values already configured locally in `functions/.dev.vars`, but enter
them directly into Wrangler when prompted. Do not paste the private key into
Netlify or commit it. The resulting Worker URL should be used as
`VITE_API_BASE_URL` with `/api/v1` appended.

The Worker provides health, profile, provisional course-index, resource
listing, admin upload/import, and private preview/download routes. Resource
records with Firestore metadata use the saved course, level, semester, session,
and type, and only approved records are listed. Legacy PDFs without indexed
metadata remain available with filename-derived defaults; use the admin import
route to index them accurately. Files in the local reference folder are not
included in the frontend or Worker deployment.

## Supabase file storage

Supabase is used only for private uploaded files. Firebase Authentication,
Firestore profiles and resource metadata, and the Worker API remain the source
of truth for users and resource records. Create a private Supabase Storage
bucket named `campus-vault-resources`. `SUPABASE_URL` and
`SUPABASE_STORAGE_BUCKET` are configured in `functions/wrangler.jsonc`; store
the service-role key as a Cloudflare Worker secret:

```powershell
cd campus-vault/functions
npx wrangler secret put SUPABASE_SERVICE_ROLE_KEY --env production
```

Never put the Supabase service-role key in Netlify, frontend variables, GitHub,
or this repository. The resource upload, listing, preview, and download routes
use the configured private bucket and Worker secret.

Admin PDFs up to 50 MB are sent directly from the browser to Supabase using a
short-lived signed upload URL; the Worker does not buffer the file. The
`campus-vault-resources` bucket and the Supabase global file-size limit are set
to 50 MB. Supabase Free projects cannot set a limit above 50 MB, so larger
uploads require a plan that supports the requested limit. See
[Supabase file limits](https://supabase.com/docs/guides/storage/uploads/file-limits).
Student-submission uploads, if enabled, remain limited to 20 MB.
