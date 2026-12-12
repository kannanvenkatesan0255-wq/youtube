# VidTube Google Sign-In ("Continue with Google") Setup Guide

## Architecture
- **Frontend (`client/`):** Renders a crisp YouTube-style **Continue with Google** button (`GoogleContinueButton.jsx`) below an `OR` divider on both `/login` and `/register`. Uses Google Identity Services (`https://accounts.google.com/gsi/client`) to obtain a signed Google ID token (`credential`) without exposing any OAuth client secrets in browser code.
- **Backend (`server/`):** Verifies the Google ID token cryptographically using Google's official `google-auth-library` (`OAuth2Client.verifyIdToken`), checks audience (`GOOGLE_CLIENT_ID`), issuer, and `email_verified === true`, creates or authenticates the VidTube user + default Channel, blocks silent collision (`409 ACCOUNT_CONFLICT`) if an email/password account already owns that email, and issues standard VidTube JWT access & HttpOnly refresh tokens.

## Required Google Cloud Console Configuration
1. Open [Google Cloud Console -> APIs & Services -> Credentials](https://console.cloud.google.com/apis/credentials).
2. Configure the **OAuth consent screen** (External / Internal, app name `VidTube`, support email).
3. Click **Create Credentials -> OAuth client ID** and choose **Web application**.
4. Add **Authorized JavaScript origins**:
   - Local development: `http://localhost:5173`
   - Production: your Vercel/production frontend URL (e.g. `https://your-app.vercel.app`)
5. Copy the generated **Client ID** (`...apps.googleusercontent.com`) and configure it in:
   - `server/.env`: `GOOGLE_CLIENT_ID=<your-client-id>`
   - `client/.env`: `VITE_GOOGLE_CLIENT_ID=<your-client-id>`
   - Production hosts (Render backend `GOOGLE_CLIENT_ID`, Vercel frontend `VITE_GOOGLE_CLIENT_ID`).

Never put any OAuth Client Secret in frontend files or commit `.env` files to Git.
