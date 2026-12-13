# Craft Planner link

A native EMF mod that connects the Craft Planner website to the `planner_inventory` Lua mod on the same PC. Install it beside `planner_inventory` in `<Enshrouded>\emf\mods\` and see [the inventory mod's instructions](../enshrouded-inventory/README.md#connect-through-the-planner-link).

It listens on `127.0.0.1:43190` for one WebSocket path, `/v1/link`. Before upgrading, it requires an exact `Host` of `127.0.0.1:43190` or `localhost:43190` and an exact `Origin` of `https://craft.carneloot.com` or a development origin from its **Extra website origins** setting. At most four pages connect at once; client messages are limited to 16 KiB and unfragmented.

Connecting sets `planner_inventory`'s `live_export` to on and `live_transport` to `link`. The server then sends `{"link":"hello","version":"0.2.0"}`, a settings message, the newest complete `export\inventory-link.json`, and every later version of it. The settings message, such as `{"link":"settings","radius":25,"liveInterval":2,"friendBackpacks":false,"showHud":true,"hudPlace":"top right"}`, is sent again to every page whenever a value changes, including from EMF's Mods tab. A setting the installed mod does not declare is left out. Page messages are single text frames:

| Message                          | Effect                                                                                                                                                 |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `sync`                           | Writes `sync` to `export\link-command.txt` for the Lua mod.                                                                                            |
| `altar <uuid>` or `altar nearby` | Writes the same line for the Lua mod, which accepts only altars from its last scan.                                                                    |
| `set <name> <value>`             | Changes one setting from the settings message. Numbers are plain digits in range; flags are `true` or `false`; `hudPlace` is one of its three options. |
| `hud` followed by lines          | Shows up to eight lines, 160 bytes each, on the game screen. Closing the last page removes them.                                                       |

Invalid commands get `{"link":"error","message":...}`. Commands are written to `link-command.tmp` and renamed into place, so the Lua mod never reads half a command.

`src/link_server.cpp` is portable C++17 (Winsock or POSIX); `src/dll.cpp` adds the EMF entry point. `vendor/emf_api.h` is EMF's C API header at commit `f08f52a`, under [EMF's MIT license](vendor/LICENSE-EMF). `bun run package:mod` builds `planner_link.dll` with MinGW-w64 and needs EMF API 13 or later at runtime.
