-- EMF Lua >=1.21, API >=29. All ECS access stays inside world callbacks.
-- Source evidence and the conservative chest predicate are documented in API.md.
local GENERIC = 4
local EXPORT_DIR = emf.dir .. "\\export\\"
local LIVE_PATH = EXPORT_DIR .. "inventory-live.json"
local API_PATH = EXPORT_DIR .. "inventory-api.json"
local GENERATION_PATH = EXPORT_DIR .. "inventory-live-generation.txt"
local MAX_SAFE_INTEGER = 9007199254740991

local function item_name(id)
  local name = emf.item_name(id, "game")
  if name and name ~= "" then return name end
  local info = emf.item_info(id)
  return info and info.name ~= "" and info.name or ("Item " .. tostring(id))
end

local function items_of(world, owner, setup, backpack)
  local totals, seen = {}, {}
  local function add(id)
    if id == 0 or seen[id] then return end
    seen[id] = true
    local inventory = world:get("Inventory", id)
    if not inventory then error("Inventory " .. tostring(id) .. " is unavailable; export aborted") end
    for i = 1, #inventory.slots do
      local stack = inventory.slots[i]
      -- HashKey32 and EntityId are plain numbers in Lua, not .value/.id structs.
      local item, qty = stack.id, stack.data.count
      if item ~= 0 and qty > 0 then totals[item] = (totals[item] or 0) + qty end
    end
  end
  -- A player's own Inventory is deliberately not read. Only Generic links are the bag/bar.
  if not backpack and world:get("Inventory", owner) then add(owner) end
  for i = 1, #setup.linksEntities do
    if not backpack or setup.linksCategories[i] == GENERIC then add(setup.linksEntities[i]) end
  end
  local items = {}
  for id, qty in pairs(totals) do
    items[#items + 1] = {id = tostring(id), name = item_name(id), qty = qty}
  end
  table.sort(items, function(a, b) return a.id < b.id end)
  return items
end

local function container_setup(world, id)
  local setup = world:get("InventorySetup", id)
  if not setup then return nil, "no_inventory_setup" end
  if not setup.isInitialized then return nil, "uninitialized" end
  -- Keep living inventories and temporary loot out of both storage branches.
  for _, component in ipairs({"PlayerState", "AnimalSaved", "DestroyOnLoot", "LifeTime", "CreateItemLoot"}) do
    if world:get(component, id) then return nil, "excluded_" .. component end
  end
  if world:template("ActiveNpcState", id) then return nil, "excluded_ActiveNpcState" end
  if world:template("AnimalTarget", id) then return nil, "excluded_AnimalTarget" end
  local crafting = world:get("Crafting", id)
  local factory = crafting and world:get("FactoryStation", id)
  if crafting and not factory then return nil, "excluded_Crafting" end
  local used = world:get("UsedItem", id)
  if not used or used.itemId == 0 then return nil, "missing_UsedItem" end
  if factory then return setup, used.itemId, factory end
  -- Chests still need a positive storage marker; never admit arbitrary inventory owners.
  if not world:template("UpgradeStorage", id) then
    local info = emf.item_info(used.itemId)
    -- Capacity, tier, and variant can change on upgrade. This matches their family,
    -- not a list of individual chest names or localized display text.
    if not info or not info.name:match("^Prop_Storage_%d+_T%d+_[%w_]+$") then
      return nil, "unrecognized_storage"
    end
  end
  return setup, used.itemId
end

local STATION_STATES = {[0] = "idle", "missing-materials", "paused", "stopped", "running", "output-full"}
local function workstation_of(factory)
  local state = STATION_STATES[factory.state]
  if not state then error("Unknown workstation state; export aborted") end
  -- A configured nextRecipe is not an active craft. Only running/paused uses runningRecipe.
  local recipe = (factory.state == 4 or factory.state == 2) and factory.runningRecipe or 0
  return {state = state, recipeId = recipe ~= 0 and tostring(recipe) or nil}
end

-- EMF encodes an empty table as {}, and ignores metatables. Compose the two schema array
-- fields explicitly; every scalar/object still goes through the framework's JSON encoder.
local function encode_array(values, encode)
  local parts = {}
  for i, value in ipairs(values) do parts[i] = encode(value) end
  return "[" .. table.concat(parts, ",") .. "]"
end

local function encode_snapshot(snapshot)
  local function encode(value)
    local text, why = emf.json.encode(value)
    if not text then error("Cannot encode inventory JSON: " .. tostring(why)) end
    return text
  end
  local containers = encode_array(snapshot.containers, function(container)
    return '{"id":' .. encode(container.id) .. ',"name":' .. encode(container.name)
      .. ',"kind":' .. encode(container.kind) .. ',"items":'
      .. encode_array(container.items, encode)
      .. ',"craftingAccessible":' .. encode(container.craftingAccessible)
      .. (container.workstation and ',"workstation":' .. encode(container.workstation) or '') .. '}'
  end)
  return '{"version":1,"game":"enshrouded","exportedAt":' .. encode(snapshot.exportedAt)
    .. ',"language":' .. encode(snapshot.language) .. ',"radius":' .. encode(snapshot.radius)
    .. ',"containers":' .. containers .. ',"diagnostics":' .. encode(snapshot.diagnostics)
    .. (snapshot.live and ',"live":' .. encode(snapshot.live) or '') .. '}'
end

local function snapshot_of(world)
  if not world:is_server() then error("Export requires a world you host") end
  local host = emf.local_player()
  if not host or host == 0 or not world:get("PlayerState", host) then
    error("No local host player; dedicated servers and joined games are not supported")
  end
  local radius = emf.setting("radius")
  if type(radius) ~= "number" or radius ~= radius or radius < 1 or radius > 100 then
    error("Set the export radius to 1-100 metres in the mod settings")
  end
  local x, y, z = world:position(host)
  if not x then error("Host position unavailable") end
  local setup = world:get("InventorySetup", host)
  if not setup or not setup.isInitialized then error("Host inventory is not initialized") end
  local containers = {{id = "backpack:" .. tostring(host), name = "Host backpack and action bar",
    kind = "backpack", craftingAccessible = true, items = items_of(world, host, setup, true)}}
  local diagnostics = {exporterVersion = "0.4.2", scanned = 0, no_position = 0,
    outside_radius = 0, nearby = 0, accepted = 0, rejected = {}, candidates = {}, serverProgress = {}}
  local seen = {[host] = true}
  for _, id in ipairs(world:entities()) do
    -- World progression is not storage: it can be on the host, outside the storage
    -- radius, or on an entity without a position. Keep raw readings diagnostic
    -- until their relationship to the displayed flame strength is verified in game.
    local progress = world:get("NetworkServerProgress", id)
    if progress then
      diagnostics.serverProgress[tostring(id)] = {level = progress.level,
        currentAltarCount = progress.currentAltarCount,
        currentHighestAltarLevel = progress.currentHighestAltarLevel}
    end
    if not seen[id] then
      seen[id] = true
      diagnostics.scanned = diagnostics.scanned + 1
      local cx, cy, cz = world:position(id)
      if cx then
        local distance = math.sqrt((cx - x)^2 + (cy - y)^2 + (cz - z)^2)
        if distance <= radius then
          diagnostics.nearby = diagnostics.nearby + 1
          local storage, placed_item, factory = container_setup(world, id)
          if storage then
            diagnostics.accepted = diagnostics.accepted + 1
            local kind = factory and "workstation" or "chest"
            containers[#containers + 1] = {id = kind .. ":" .. tostring(id),
              name = item_name(placed_item) .. " #" .. tostring(id) .. string.format(" (%.1f m)", distance),
              kind = kind, items = items_of(world, id, storage, false),
              -- The template marks base crafting stock; area-deposit overrides are unrelated.
              craftingAccessible = not factory and world:template("InventoryCraftingStock", id) ~= nil,
              workstation = factory and workstation_of(factory) or nil}
          else
            local reason = placed_item
            diagnostics.rejected[reason] = (diagnostics.rejected[reason] or 0) + 1
            -- Metadata only: never read a rejected entity's inventory slots. A keyed object
            -- keeps empty diagnostics valid under EMF's empty-table JSON encoding.
            if reason ~= "no_inventory_setup" then
              local used = world:get("UsedItem", id)
              diagnostics.candidates[tostring(id)] = {reason = reason, distance = distance,
                placedItem = used and used.itemId ~= 0 and item_name(used.itemId) or "unknown"}
            end
          end
        else
          diagnostics.outside_radius = diagnostics.outside_radius + 1
        end
      else
        diagnostics.no_position = diagnostics.no_position + 1
      end
    end
  end
  table.sort(containers, function(a, b) return a.id < b.id end)
  local language = emf.language()
  return {version = 1, game = "enshrouded", exportedAt = os.date("!%Y-%m-%dT%H:%M:%SZ"),
    language = language and language ~= "" and language or "unknown", radius = radius,
    containers = containers, diagnostics = diagnostics}
end

local function write_file(path, text)
  local file, why = io.open(path, "wb")
  if not file then error("Cannot open " .. path .. ": " .. tostring(why)) end
  -- Close even when the write raises, so a transient Windows sharing error cannot leak a handle.
  local ok, written, write_error = pcall(file.write, file, text, "\n")
  local closed, close_error = file:close()
  if not ok or not written or not closed then
    error("Export incomplete at " .. path .. ": " .. tostring(not ok and written or write_error or close_error))
  end
end

local function export(world, args)
  -- Default EMF commands allow chat admins. Explicitly reject ALL chat senders, even admins.
  local sender = emf.sender()
  if not sender or sender.chat then error("Use the hosting game's local EMF console, not chat") end
  if #args ~= 0 then error("This command takes no arguments; set radius in the mod settings") end
  local snapshot = snapshot_of(world)
  -- Derive the filename from the same UTC timestamp stored inside the snapshot.
  -- Read and encode everything before opening any export file. Never accept a caller's path.
  local json = encode_snapshot(snapshot)
  local stem = EXPORT_DIR .. "inventory-" .. snapshot.exportedAt:gsub("[-:]", "")
  local path, suffix = stem .. ".json", 1
  while true do
    local previous = io.open(path, "rb")
    if not previous then break end
    previous:close()
    suffix = suffix + 1
    path = stem .. "-" .. tostring(suffix) .. ".json"
  end
  write_file(path, json)
  emf.reply(string.format("Exported host bag and %d loaded placed storage containers (chests/workstations) within %.1f m to %s. Scanned %d entities; %d nearby. Scan diagnostics included.%s",
    #snapshot.containers - 1, snapshot.radius, path, snapshot.diagnostics.scanned, snapshot.diagnostics.nearby,
    snapshot.language == "unknown" and " Game language unavailable; item names may be internal debug names requiring manual matches." or ""))
end

emf.command("export", ": write a timestamped host inventory snapshot to the mod's export folder", function(world, args)
  local ok, why = pcall(export, world, args)
  if not ok then emf.reply("Inventory export failed: " .. tostring(why)) end
end)

-- Reserve one durable generation per Lua load, not a time/random/entity-ID based reload identity.
-- A corrupt generation file fails closed rather than accidentally reusing an old live session.
local generation
local function reload_generation()
  if generation then return generation end
  local file, why, code = io.open(GENERATION_PATH, "rb")
  local previous = 0
  if file then
    local text = file:read("*a")
    file:close()
    local digits = text and text:match("^generation:(%d+):end\n$")
    previous = digits and tonumber(digits)
    if not previous or previous >= MAX_SAFE_INTEGER then error("Invalid live generation file; see the mod README before resetting " .. GENERATION_PATH) end
  elseif code ~= 2 then
    error("Cannot read live generation file: " .. tostring(why))
  end
  local reserved = previous + 1
  write_file(GENERATION_PATH, "generation:" .. string.format("%.0f", reserved) .. ":end")
  generation = reserved
  return generation
end

local session, sequence, next_at, last_at, last_error, published_mode, retry_at, last_interval
local last_transport, transport_generation = nil, 0
local function live_tick(world)
  local now = os.time()
  local mode = emf.setting("live_export") == true and emf.setting("live_transport") or "disabled"
  if mode ~= "folder" and mode ~= "api" then mode = "disabled" end
  if mode ~= published_mode then
    if retry_at and now >= retry_at - 2 and now < retry_at then return end
    retry_at = now + 2
    -- Invalidate BOTH old destinations before publishing the new mode. A failed clear
    -- blocks the transition; never publish simultaneously usable files. No rename is
    -- assumed on Windows. Tombstones and partial writes fail snapshot validation.
    write_file(LIVE_PATH, '{"disabled":true}')
    write_file(API_PATH, '{"disabled":true}')
    published_mode, retry_at = mode, nil
    next_at = nil
  end
  if mode == "disabled" then return end
  if mode ~= last_transport then
    last_transport, transport_generation = mode, transport_generation + 1
  end
  if not world or not world:is_server() then return end
  local interval = emf.setting("live_interval")
  if type(interval) ~= "number" or interval ~= interval or interval < 1 or interval > 60 or interval % 1 ~= 0 then
    error("Set the live sync interval to 1-60 whole seconds in the mod settings")
  end
  -- Publish a changed interval immediately without changing the connected session.
  if interval ~= last_interval then next_at, last_interval = nil, interval end
  -- os.time is wall time, not CPU time or the game's variable tick rate. Rebase after a clock rollback.
  if last_at and now < last_at then next_at = now + interval end
  last_at = now
  if next_at and now < next_at then return end
  next_at = now + interval -- throttle failures too; never catch up by scanning repeatedly
  local token, world_session = emf.session_token(), emf.session()
  if type(token) ~= "string" or token == "" or type(world_session) ~= "number" or world_session <= 0 then
    error("No active hosted session")
  end
  local snapshot = snapshot_of(world)
  local identity = token .. ":" .. tostring(world_session) .. ":" .. string.format("%.0f", reload_generation())
    .. ":" .. mode .. ":" .. tostring(transport_generation)
  if identity ~= session then session, sequence = identity, -1 end
  if sequence >= MAX_SAFE_INTEGER then error("Live sequence exhausted; reload the mod") end
  sequence = sequence + 1 -- attempts consume a sequence too, including partial writes
  snapshot.live = {session = session, sequence = sequence, transport = mode, intervalSeconds = interval}
  local json = encode_snapshot(snapshot)
  -- Deliberate in-place write: Windows cannot reliably rename over an open destination.
  -- The browser retains its last valid snapshot and retries transient partial/locked reads.
  write_file(mode == "api" and API_PATH or LIVE_PATH, json)
  last_error = nil
end

emf.on_tick(function(world)
  local ok, why = pcall(live_tick, world)
  if not ok and tostring(why) ~= last_error then
    last_error = tostring(why)
    -- Logging must not let an export failure escape and pause the entire Lua mod.
    pcall(emf.log, "Live inventory export failed: " .. last_error)
  end
end)
