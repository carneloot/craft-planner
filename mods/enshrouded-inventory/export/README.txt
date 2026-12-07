The local host console command planner_inventory.export writes a timestamped JSON file here.
Example: inventory-20261207T034215Z.json (UTC, matching exportedAt inside the file).
Existing names get suffixes such as -2 or -3. Older snapshots are kept.
Choose the exact JSON file shown in the success message in Craft Planner.
Optional Live inventory export is off by default. When enabled while locally hosting,
Live transport defaults to folder: inventory-live.json is overwritten at the sync interval.
Live sync interval (seconds) accepts 1-60 whole seconds, default 2, for either mode.
Choose this export folder in Craft Planner's live connection folder picker (Chrome/Edge).
For companion API mode, set Live transport to api; it writes inventory-api.json instead.
Install Python 3 and manually run start-companion.cmd from the installed mod folder.
Paste its fresh local-console pairing token into the planner, never into a URL.
Keep the companion window open; allow the planner's browser local-network permission.
The companion reads only inventory-api.json and listens only on IPv4 127.0.0.1:43189.
Both modes write heartbeats even when item counts are unchanged. A mode change or disable
replaces both live JSON files with {"disabled":true} before another heartbeat is allowed.
Old or partial snapshots are not usable. Files expire after 3 sync intervals, minimum 10 seconds.
inventory-live-generation.txt tracks mod reloads. Keep it; it is not an inventory snapshot.
Disconnect the browser, stop the companion, and close the game before resetting live files.
See the mod README for recovery steps if the generation file is corrupt.
Keep this folder when installing the mod. Do not import this README file.
