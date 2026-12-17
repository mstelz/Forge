# Import Google Health data into Forge

Forge can periodically fetch workouts and weight from a single Google Health account. You can use the browser or PWA without installing Forge on Android. The Forge server needs outbound HTTPS access to Google. The browser you use for sign-in must be able to reach Forge. You can leave inbound internet access closed.

The first sync checks the last 30 days. Forge checks every 15 minutes after that, rereading two days before the last successful sync to catch late changes. Older edits may be missed. This connection is read-only. Google stores a cloud copy of the data you choose to share. For direct phone sync and workout exports to Health Connect, see the [Android app](../phone/README.md). Use one import path per source to minimize duplicates.

## 1. Choose the address for sign-in

Open Forge using the same origin you register with Google, including the port. Append `/api/v1/google-health/callback` with no trailing slash.

| Where you open Forge | Authorized redirect URI |
|---|---|
| Local production server or SSH tunnel | `http://localhost:8080/api/v1/google-health/callback` |
| Vite development server | `http://localhost:5173/api/v1/google-health/callback` |
| Private HTTPS hostname on a domain you own | `https://forge.example.com/api/v1/google-health/callback` (replace the hostname) |

Google's [redirect URI rules](https://developers.google.com/identity/protocols/oauth2/web-server#uri-validation) exclude raw LAN IP addresses and plain HTTP except on loopback. If you normally open Forge by LAN IP, you can sign in from a computer using an SSH tunnel to the server. Replace the SSH destination and the second port with your own server and its published Forge port.

```sh
ssh -N -L 127.0.0.1:8080:127.0.0.1:8080 user@your-server
```

While the tunnel is running, use `http://localhost:8080` in that computer's browser for the whole sign-in. Close the tunnel after connecting. Scheduled imports continue on the server. Each browser origin has its own offline storage, so finish syncing pending edits before switching addresses.

## 2. Configure Google Cloud

1. [Create a project](https://console.cloud.google.com/projectcreate) named Forge and select it. [Enable Google Health API](https://console.cloud.google.com/apis/library/health.googleapis.com).
2. Go to [Google Auth Platform](https://console.cloud.google.com/auth/overview) and choose **Get started** if prompted. Enter Forge as the app name, choose your support email, set the audience to **External**, and provide a contact email.
3. Under [Audience](https://console.cloud.google.com/auth/audience), keep **Testing** and add the personal Google account linked to Google Health under **Test users**.
4. Under [Data Access](https://console.cloud.google.com/auth/scopes), choose **Add or remove scopes**. Filter by Google Health API and add the two read-only permissions below. Save the changes.

   - `https://www.googleapis.com/auth/googlehealth.activity_and_fitness.readonly`
   - `https://www.googleapis.com/auth/googlehealth.health_metrics_and_measurements.readonly`

5. Open [Clients](https://console.cloud.google.com/auth/clients) and choose **Create client** → **Web application**. Add the exact URL from step 1 under **Authorized redirect URIs**. Leave **Authorized JavaScript origins** blank. Create the client and securely save the ID and secret.

Google's [Health setup guide](https://developers.google.com/health/setup) specifies External and personal test accounts. Testing refresh tokens expire after seven days. Reconnect in Settings when needed. Before distributing a shared client, check [Google Health verification requirements](https://developers.google.com/health/app-verification). A personal test does not establish eligibility for a production exemption.

## 3. Save credentials in Settings

1. In a browser, open **Settings → Google Health → Set up Google Health**. Enter the Forge server token if prompted. Only people you trust should have access to this single-user installation.
2. Choose **Copy** next to the redirect URI and verify it matches the web client in Google Cloud. Enter the client ID and secret. Choose **Save & Connect** and authorize the requested read permissions in Google.
3. Continue to step 4. On Unraid, keep the existing persistent `/data` mapping. No Google environment variables or extra restarts are needed.

Forge encrypts the client credentials and refresh token in SQLite. It automatically creates a separate key file next to the database, normally `/data/forge.db.google-health.key` on Unraid. Protect the data directory and its backups. Anyone with both files can decrypt the credentials. Forge JSON exports exclude the credentials and key.

Disconnecting stops imports and removes the refresh token. The saved client stays available for reconnection. To change it, disconnect and choose **Replace Google credentials**.

### Optional server-managed configuration

A complete configuration below takes precedence over browser setup. Keep it in place if you already connected using environment variables. To switch to browser setup, disconnect before removing the variables.

Use a build that includes Google Health. Generate an encryption key once on a trusted machine with `openssl rand -hex 32`. Store it securely apart from the database. Keep the same key across restarts and upgrades.

```dotenv
GOOGLE_HEALTH_CLIENT_ID=replace-with-web-client-id
GOOGLE_HEALTH_CLIENT_SECRET=replace-with-client-secret
GOOGLE_HEALTH_REDIRECT_URI=http://localhost:8080/api/v1/google-health/callback
GOOGLE_HEALTH_ENCRYPTION_KEY=replace-with-64-hex-characters
```

- **Unraid** — Edit the Forge container, enable Advanced View and fill in the four Google Health fields. For an older template, add each setting as a Variable with the exact key above. Apply the changes.
- **Docker** — Save the values in a private file outside the project, restrict access to the owner, and add `--env-file /path/to/forge.env` to your existing container configuration. Recreate the container with the same data volume.
- **Bun** — Add the values to the repository root's ignored `.env` and restart Forge.

Keep credentials out of source control, screenshots and chat. Restrict access to Forge and its backups. Anyone with access to this single-user instance can potentially see imported health data. Configure reverse proxies to avoid logging callback query strings.

## 4. Check the first import

1. For Galaxy Watch data, allow Samsung Health to write exercise, distance, heart rate and weight to Health Connect. In the Google Health phone app, use **Connections → Partner apps → Manage Health Connect** to grant access for the records you want uploaded. Refresh the Today tab. Only data that reaches Google Health can be imported. See [Google's sync guide](https://developers.google.com/health/data-management/sync/local-datastores).
2. If you have yet to connect, open Forge in your browser at the address from step 1. Go to **Settings → Google Health**, connect and grant the requested read permissions. Confirm that the account shown by Google is the one you added as a test user.
3. Check the sync status in Settings. Compare a recent activity in History and a weigh-in in Profile with their originals. If Google reports a redirect mismatch, compare the scheme, hostname, port, path and trailing slash in the OAuth client and Forge configuration.
4. Disconnect in Settings to stop future imports. Previously imported entries remain in Forge. You can also remove access from [Google account connections](https://myaccount.google.com/connections).
