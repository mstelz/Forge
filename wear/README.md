# Forge for Wear OS

Use the watch on its own for rest timers and outdoor runs. Pair it with Forge to log strength sets and upload runs. The app targets Wear OS 3 and later, including Pixel Watch and Galaxy Watch4 or newer.

## Build and install

Use JDK 17 and Android SDK platform 35. Set `ANDROID_HOME` to the SDK directory or open the `wear` folder in Android Studio. From this folder, run

```sh
./gradlew :app:testDebugUnitTest :app:assembleDebug
```

The debug APK is in `app/build/outputs/apk/debug/app-debug.apk`. Run the app on your watch from Android Studio or sideload the APK. Allow notifications and alarm access when prompted. Add **Forge rest timer** from the watch's tile picker for quick access.

## Pair with Forge

Deploy the updated Forge server and web client together. Use an HTTPS address the watch can reach and a certificate it trusts. Keep Forge on a trusted network. Some existing API endpoints accept unauthenticated requests even with `FORGE_TOKEN` configured.

1. In Forge on the web, open **Settings → Wear OS → Get pairing code**. If prompted, enter the server token in the web app and retry.
2. On the watch, open Forge and select **Pair watch**. Enter the server hostname and optional port, then the six-digit code. The code expires after five minutes or five incorrect guesses.
3. Start a strength workout on your phone and open the watch app. Once Forge syncs, the watch shows the first unfinished set.

One watch can pair at a time. Completing a new pairing replaces the previous watch. **Revoke access** invalidates both the device credential and any pending code. If you previously paired a timer-only watch, pair again to enable workout access.

## Log a workout

1. Check the exercise and set number. Tap the amber weight field or white reps field to edit it. Leave weight blank for bodyweight sets.
2. Tap **Log set**. Forge saves the set and starts the planned rest. During rest, **+30s** and **Skip** update the synced countdown. The next exercise appears below the clock.
3. Continue through the planned sets. Supersets alternate by round. Use the phone for cardio, extra sets, corrections and finishing the workout.

The watch and the visible phone logger check for changes about every four seconds. Both need access to the same server. If a save loses its connection, check the workout before retrying. The watch does not queue offline set submissions.

## Offline timers

Choose 60, 90 or 120 seconds to start a standalone timer. **+30s** and **Stop** affect only that timer. Local timers take priority over incoming rests.

Once the watch receives a deadline, it schedules an alarm locally. Open Forge again to pick up new rests or changes made while the app was closed. If the watch loses connectivity, the previous alarm may still fire and watch-only adjustments stay local.

## Record an outdoor run

Open **Running** on the watch. Leave **Walk off** for a continuous run or tap the run and walk times to cycle through intervals from 30 seconds to 10 minutes. One long vibration signals a walk. Two short vibrations signal a run.

1. Tap **Start**. Allow precise location for GPS and optionally allow body sensors for heart rate. The clock starts immediately. Distance begins with a GPS fix.
2. Check active time, kilometers, average pace per kilometer and heart rate. Use **Pause** and **Resume** for breaks.
3. Tap **Pause → Save**. The watch stores the finished recording locally. An unfinished run lives in memory and can be lost if the process stops or the watch restarts.
4. For automatic uploads, open **Running**, scroll to **Run sync**, check the server address and tap **Enable sync** once. The watch sends saved and future runs to that server, including GPS routes and average heart rate. Android schedules uploads when connected and retries failures. The watch removes its local copy after Forge acknowledges the run. Choose **Turn off sync** to keep future runs on the watch.

If the watch was paired before run uploads were available, pair again. Changing servers requires fresh consent. Pending runs already assigned to another server stay on the watch until you reconnect to that server.

After Forge refreshes, open **History → Outdoor Run → View route and run details**. Enter the server token if prompted. The track is drawn locally without sending coordinates to a map provider. Pace uses active time and your preferred distance unit. The interval table includes the final partial interval.

The server stores GPS coordinates and average heart rate separately from ordinary workout sync and exports. Configure `FORGE_TOKEN` to protect the recording endpoint. Without it, anyone with access to the server and the session ID can retrieve a recording.

## Automatically sync to Health Connect

Install the [Forge Android app](../phone/README.md) and open **Settings → Health Connect**. Choose **Link this phone**, grant write permissions and enable auto-sync. The phone reads completed workouts from the Forge server. Enable run uploads on the watch separately so the server receives your saved runs.
