# Physical iPhone acceptance checklist

These are manual tests. A desktop mobile viewport cannot establish iPhone behavior. Record iPhone model, iOS version, build, origin, network and whether the test ran in Safari or the Home Screen installation. Mark each row pass, fail or unavailable and record any interruptions. Use music you own.

## Installation and account

- [ ] Load the HTTPS site from Safari. Verify a valid certificate and working help, privacy and installation controls.
- [ ] Add to Home Screen and open from the icon. Verify the app icon, standalone layout, safe areas, readable controls, portrait and landscape mode. Try VoiceOver and Reduce Motion.
- [ ] Cancel Google consent. Expect a clear message and no access. Choose the configured account, confirm only identity, email and Drive read access, and complete sign-in in the app.
- [ ] In a separate private window verify that /api/library and a previously used audio path return 401. Do not share URLs or cookies.
- [ ] Reopen the installed app online after an hour and check token renewal. After a test grant expires or is revoked, verify the reconnect flow.

## Drive behavior

- [ ] With an empty private My Music folder, verify an empty library. Add one MP3, an AAC M4A in two nested folders, one untagged track and a non-audio file from the PC.
- [ ] Close and reopen Auren online. Check automatic discovery, no duplicate tracks, correct embedded tags and covers, filename fallback and exclusion of non-audio files. Check a large folder with more than 200 files if available.
- [ ] Verify that a shortcut to a private file outside My Music is skipped. Test the protection on an already shared test item only if available. Never make music public for this check.
- [ ] Add a song on the PC and tap Sync. Move a song between private subfolders. Confirm it appears once, and its favorite state remains. Move a test file out of My Music and sync. Confirm removal from this device.
- [ ] Interrupt a sync by disconnecting the network. Confirm the last complete library survives. Reconnect and retry.

## Playback and controls

- [ ] Stream both formats before downloading. Seek near the end and back before the entire file loads. Check the timeline, elapsed time and resume after pausing.
- [ ] Change screens while playing. Confirm continuous sound, a persistent mini player, correct current track and matching full player artwork.
- [ ] Search by filename, folder, artist and album. Favorite a song. Create and rename a playlist, add and remove songs, then relaunch and verify persistence.
- [ ] While playing, long-press a song in Library. Verify scrolling opens nothing, releasing the hold neither closes the menu nor starts playback, and **Select songs** starts selection. Try Select in Favorites, Downloaded, an album and an open playlist.
- [ ] Swipe a song right, swipe the mini player left, right and up, and swipe the large artwork down. Verify each action, that vertical scrolling still works, and that changing songs by swipe keeps sound playing.
- [ ] Check songs in reverse order and add them to a new playlist. Verify playback is uninterrupted and the playlist follows Library order.
- [ ] In Search, filter to a set that overlaps that playlist. Try Select All, Deselect All and Select All again. Scroll and verify the controls stay reachable above the player. Add to the same playlist and confirm it keeps its original order, adds all new matches once and excludes nonmatches.
- [ ] Use Play next, Add to queue, move, remove, previous and next. Check shuffle, repeat one and repeat all at the last song. Try headphone controls.
- [ ] Pause midway, close the app, relaunch and press Play. Confirm resumption near the saved point without automatic sound on launch.
- [ ] Queue three saved songs with distinct audible openings. Lock the phone well before the first ends. Listen through both transitions without waking the screen. Repeat with streamed songs, then offline with an unsaved song between saved songs. Check that audio continues and the displayed song matches what you hear.
- [ ] Download a playing stream, pause it halfway through, enable airplane mode and resume. Restore networking during playback and confirm the position and sound continue without a reload.
- [ ] Lock the phone. Check audible playback, lock screen metadata, album art, pause, next, previous, seeking and automatic track transition. Repeat after switching apps, accepting a call and disconnecting Bluetooth. Record OS limitations separately.

- [ ] Set a 5 minute sleep timer, lock the phone and listen. Record when the sound stops. Repeat with **End of this track** during a locked-screen transition.
- [ ] Play several songs, then check Recently played, Most played and On repeat. Relaunch and verify they remain.
- [ ] From the installed app, use **Back up** and save the file from the share sheet. Change a favorite, restore it, and check both Add and Replace.
- [ ] Check the storage figures in Settings before and after downloading and removing a song.

## Offline and privacy

- [ ] Select several Drive tracks, including one already saved. Verify two concurrent transfers at most. Pause one, cancel a second and check both the per-song and overall progress. Resume, interrupt the connection, relaunch, reconnect and retry failures. Verify only completed songs appear in Downloads.
- [ ] After restarting offline, select downloaded songs, play and shuffle them. Remove several offline copies and verify the files remain in Drive, playlists and the library after reconnecting.
- [ ] Download one MP3 and one M4A. Wait for the download indicators. Verify the Downloads tab and total size. Check that the Drive originals are unchanged.
- [ ] Enable airplane mode and turn Wi-Fi off. Force-quit, open from the installed icon, play each download, seek and advance the queue. Verify a non-downloaded song gives a helpful error.
- [ ] Remove a download and verify that it disappears from Downloads and remains in the cloud library. Reconnect and check streaming.
- [ ] Test with limited free storage if practical. A failed download should not be marked complete. Keep originals on your PC or Drive.
- [ ] **Destructive local check, run last.** Sign out online only if prepared to lose this installation's Drive favorites, playlists and downloads. Reopen offline and check that the signed-out app does not show the cleared library. Confirm Drive originals still exist.
