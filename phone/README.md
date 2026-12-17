# Forge for Android

The Android 14+ app packages the Forge React interface inside a native Android WebView. It includes optional Health Connect sync. You can use the same self-hosted installation from a browser and a phone.

## Build and install

Use JDK 17, Android SDK platform 35 and Bun on your PATH. Set `ANDROID_HOME` or use Android Studio to configure the SDK. Run these commands from the repository root.

```sh
bun install --frozen-lockfile
cd phone
./gradlew :app:testDebugUnitTest :app:lintDebug :app:assembleDebug
```

Install `app/build/outputs/apk/debug/app-debug.apk` on the phone. Gradle builds the web assets from the current checkout. Rebuild and install an updated APK to get new interface code. Deploy server changes to your Forge installation separately.

If you have Forge Health installed, use an APK signed with the same key to upgrade in place. The package ID remains `app.forge.phone`. The app reuses your linked server and Health Connect preferences.

## Connect

1. Let pending browser edits sync before switching. Chrome and the Android app keep separate local databases.
2. Open Forge and enter your server's HTTPS hostname and optional port. The certificate must be trusted by Android. The first connection checks the server online.
3. After the initial sync, use the app offline. Keep Forge open when you reconnect to send pending edits. To change the server, use **Settings → Forge server**. Each server has separate offline data. Switching disconnects Health Connect.

The Android app uses the phone's document picker for JSON backup and restore and for profile pictures. Browser service worker updates and push-based lock-screen workout notifications are unavailable in the APK. Foreground workout alerts and [Wear OS timers](../wear/README.md) remain available.

## Health Connect

1. Open **Settings → Health Connect → Link this phone**. Enter the server token if your installation sets `FORGE_TOKEN`. Forge exchanges a one-time code automatically. Linking replaces the previous phone credential.
2. Select **Send Forge workouts**, **Import workouts and distance**, or both. You can also import body weight and include average heart rate with workouts. If you linked an earlier version, choose **Re-link to authorize imports**.
3. Grant the selected permissions and choose **Enable auto-sync**. For Samsung Health, also allow Samsung Health to write the data you want to share to Health Connect on the same phone.

Forge sends finished runs and strength sessions with workout times, active seconds and running distance. GPS routes, individual heart rate samples, exercises, sets and reps stay out of the transfer.

Imports go to your linked Forge server. Runs, walks, rides and strength sessions appear in **History** with the source app and available metrics. Body weight goes to the first profile. Forge uses the source app and record ID to recognize repeat imports. It skips its own records and keeps imported workouts out of the export feed. Two apps recording the same activity independently can still produce two entries.

The first import covers 30 days by default. Where available, **Include records older than 30 days** adds earlier history. Forge rechecks the last two days at each sync and the last month daily. Older edits may be missed. Changes from the source update entries you haven't edited or deleted in Forge. Deleting a record in one place leaves the other copy in place.

Forge checks for imports when you open the app. **Allow imports in the background** lets Android schedule imports alongside exports roughly every 15 minutes when connected. Android can defer these checks. Use **Sync now** to request an earlier check.

**Pause auto-sync** stops automatic transfers. **Disconnect phone** removes the local credential. To revoke access on the server, use **Settings → Android phone → Revoke access** in the browser.
