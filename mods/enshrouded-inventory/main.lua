-- EMF Lua >=1.21, API >=29. All ECS access stays inside world callbacks.
-- Source evidence and the conservative chest predicate are documented in API.md.
local GENERIC, VIRTUAL = 4, 5
local EXPORT_DIR = emf.dir .. "\\export\\"
local LIVE_PATH = EXPORT_DIR .. "inventory-live.json"
local API_PATH = EXPORT_DIR .. "inventory-api.json"
local LINK_PATH = EXPORT_DIR .. "inventory-link.json"
-- The planner_link DLL renames one finished command into place; this mod removes it after reading.
local COMMAND_PATH = EXPORT_DIR .. "link-command.txt"
local GENERATION_PATH = EXPORT_DIR .. "inventory-live-generation.txt"
local MAX_SAFE_INTEGER = 9007199254740991

-- Selection persists as a GUID. Pending scans keep plain IDs only within one session.
local selected_base, selection_error, world_data_ready
local selection_generation = 0
-- Altars named by the last complete scan: the only IDs the planner may select.
local known_altars = {}
emf.on_world_data(function(_, text)
  selected_base, selection_error, world_data_ready = nil, nil, true
  known_altars = {}
  if text ~= "" then
    selected_base = text:match("^altar:([%x]+%-%x+%-%x+%-%x+%-%x+)\n$")
    if not selected_base then selection_error = "Invalid saved altar selection; choose an altar again" end
  end
  selection_generation = selection_generation + 1
end)

-- All long-running operations share the same callback budget and lifetime checks.
local function batch_reader(world)
  local steps, deadline = 0, os.clock() + 0.005
  return function()
    if steps >= 1024 or os.clock() >= deadline then
      world = nil
      world = coroutine.yield()
      steps, deadline = 0, os.clock() + 0.005
    end
    steps = steps + 1
    return world
  end
end

local function start_task(work)
  return {thread = coroutine.create(work), token = emf.session_token(),
    world_session = emf.session(), source = selection_generation,
    host = emf.local_player(), radius = emf.setting("radius")}
end

local function resume_task(task, world)
  if task.started then
    if task.token ~= emf.session_token() or task.world_session ~= emf.session()
      or task.source ~= selection_generation or task.host ~= emf.local_player()
      or task.radius ~= emf.setting("radius") then
      error("Inventory world or source changed; operation cancelled")
    end
    if not world:get("PlayerState", task.host) then error("Host is unavailable; operation cancelled") end
  end
  task.started = true
  local ok, result = coroutine.resume(task.thread, world)
  if not ok then error(result) end
  return result
end

local function guarded(work, label, report)
  return function(...)
    local ok, why = pcall(work, ...)
    if not ok then pcall(report, label .. " failed: " .. tostring(why)) end
  end
end

local foreground, live_scan
local function start_foreground(world, work, finish, label, report)
  if foreground then error("An inventory operation is already running") end
  local task = start_task(work)
  local result = resume_task(task, world)
  if result then
    if finish then finish(result, report) end
  else
    foreground, live_scan = {task = task, finish = finish, label = label}, nil
    pcall(report, label .. " started; completion or failure will appear in the EMF log/console")
  end
end

local function altar_of(world, id)
  local base = world:get("BaseIdComponent", id)
  if not base or base.wasAbandoned then return end
  local x, y, z = world:position(id)
  if not x then return end
  return {id = base.baseId, x = x, y = y, z = z,
    name = string.format("Altar at (%.0f, %.0f, %.0f)", x, y, z)}
end

local function choose_altar(world)
  local checkpoint = batch_reader(world)
  if not world:is_server() or not world_data_ready then error("Load a world you host first") end
  local x, y, z = world:position(emf.local_player())
  if not x then error("Host position unavailable") end
  local nearby, choices = {}, {}
  for _, id in ipairs(world:entities()) do
    world = nil
    world = checkpoint()
    local altar = altar_of(world, id)
    if altar then
      local distance = math.sqrt((altar.x - x)^2 + (altar.y - y)^2 + (altar.z - z)^2)
      if distance <= 100 then
        altar.distance, altar.entity = distance, id
        nearby[#nearby + 1] = altar
      end
    end
  end
  table.sort(nearby, function(a, b)
    if a.distance == b.distance then return a.id < b.id end
    return a.distance < b.distance
  end)
  local rows = {{text = "Choose a base within 100 m. Storage follows that altar, not you."}}
  if #nearby == 0 then rows[#rows + 1] = {text = "No active altars nearby. Stand near your main altar and try again."} end
  for _, altar in ipairs(nearby) do
    choices[altar.id] = altar.entity
    rows[#rows + 1] = {button = altar.id,
      text = string.format("Track %s · %.1f m%s", altar.name, altar.distance,
        altar.id == selected_base and " · Selected" or "")}
  end
  rows[#rows + 1] = {button = "nearby", text = "Use player radius instead", selected = not selected_base}
  local token, world_session, source = emf.session_token(), emf.session(), selection_generation
  if not emf.window("altar", {title = "Craft Planner base", world = "server", rows = rows}, guarded(function(w, ev)
    if ev.kind ~= "click" then return end
    if token ~= emf.session_token() or world_session ~= emf.session() or source ~= selection_generation then
      error("Inventory world or source changed; reopen the altar picker")
    end
    local id = ev.key ~= "nearby" and ev.key or nil
    if id and not choices[id] then return end
    if id then
      local altar = altar_of(w, choices[id])
      if not altar or altar.id ~= id then return emf.log("Selected altar is unavailable; open the picker again") end
    end
    if not emf.save_world_data(id and "altar:" .. id .. "\n" or "") then
      return emf.log("Could not save altar selection; previous selection retained")
    end
    selected_base, selection_error = id, nil
    selection_generation = selection_generation + 1
    emf.window_close("altar")
    emf.log("Inventory source changed. Reconnect live sync to review " .. (id and "the selected base." or "nearby storage."))
  end, "Altar selection", emf.log)) then error("Close the other EMF window or wheel and try again") end
  return true
end

emf.on_key("altar_key", guarded(function(world)
  start_foreground(world, choose_altar, nil, "Altar selection", emf.log)
end, "Altar selection", emf.log))

-- Read raw live fields even when the picker rejects an unavailable build size.
local function inspect_altars(world)
  local checkpoint = batch_reader(world)
  local function vector(v)
    return "(" .. tostring(v.x) .. ", " .. tostring(v.y) .. ", " .. tostring(v.z) .. ")"
  end
  local count, lines = 0, {}
  for _, id in ipairs(world:entities()) do
    world = nil
    world = checkpoint()
    local base = world:get("BaseIdComponent", id)
    if base then
      count = count + 1
      local x, y, z = world:position(id)
      local shape = world:get("TriggerShape", id)
      local level = world:get("NetworkLevel", id)
      lines[#lines + 1] = "Altar entity=" .. tostring(id) .. " baseId=" .. tostring(base.baseId)
        .. " abandoned=" .. tostring(base.wasAbandoned)
        .. " position=" .. vector({x = x, y = y, z = z})
        .. " buildZoneSize=" .. vector(base.buildZoneSize)
        .. " level=" .. (level and tostring(level.level) or "missing")
      lines[#lines + 1] = "Altar entity=" .. tostring(id) .. (shape and
        " TriggerShape=" .. tostring(shape.shape)
        .. " range=" .. vector({x = shape.rangeX, y = shape.rangeY, z = shape.rangeZ})
        .. " localOffset=" .. vector(shape.offset.localOffset)
        .. " worldOffset=" .. vector(shape.offset.worldOffset)
        or " TriggerShape=missing")
    end
  end
  lines[#lines + 1] = "Altar diagnostics complete: " .. tostring(count) .. " base entities; no inventory or selection changes"
  return lines
end

emf.command("altars", ": inspect live altar bounds without changing inventory or selection", guarded(function(world, args)
  local sender = emf.sender()
  if not sender or sender.chat then error("Use the hosting game's local EMF console, not chat") end
  if #args ~= 0 then error("This command takes no arguments") end
  if not world:is_server() then error("Diagnostics require a world you host") end
  start_foreground(world, inspect_altars, function(lines, report)
    for _, line in ipairs(lines) do pcall(report, line) end
  end, "Altar diagnostics", emf.reply)
end, "Altar diagnostics", emf.reply))

local function item_name(id)
  local name = emf.item_name(id, "game")
  if name and name ~= "" then return name end
  local info = emf.item_info(id)
  return info and info.name ~= "" and info.name or ("Item " .. tostring(id))
end

-- links, when given, records the host's link tree (entity -> category and parent) as diagnostics.
local function items_of(world, owner, setup, backpack, links)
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
  -- Virtual links group more inventories (expected: an equipped backpack's extra rows). Like the
  -- game's own removeItems, expand their setups instead of reading the Virtual entity itself.
  if not backpack and world:get("Inventory", owner) then add(owner) end
  local expanded = {}
  local function walk(parent, from)
    for i = 1, #from.linksEntities do
      local id, category = from.linksEntities[i], from.linksCategories[i]
      if links and id ~= 0 and not links[tostring(id)] then
        links[tostring(id)] = {category = category, parent = tostring(parent)}
      end
      if backpack and category == VIRTUAL then
        if id ~= 0 and not expanded[id] then
          expanded[id] = true
          local inner = world:get("InventorySetup", id)
          if inner then walk(id, inner) end
        end
      elseif not backpack or category == GENERIC then add(id) end
    end
  end
  walk(owner, setup)
  local items = {}
  for id, qty in pairs(totals) do
    items[#items + 1] = {id = tostring(id), name = item_name(id), qty = qty}
  end
  table.sort(items, function(a, b) return a.id < b.id end)
  return items
end

-- Another player's bag and action bar, wherever they stand. The server world holds every
-- connected player's inventory; only Generic links are read, never their equipment.
local function friend_backpack(world, id)
  local setup = world:get("InventorySetup", id)
  -- A player who is still joining has no inventory yet: the next scan picks them up.
  if not setup or not setup.isInitialized then return end
  local ok, items = pcall(items_of, world, id, setup, true)
  if not ok then return end
  -- character_name needs Lua 1.22; name needs players' chat. Neither is an identity.
  local named, name = pcall(function() return world:character_name(id) end)
  if not named or type(name) ~= "string" or name == "" then
    named, name = pcall(function() return world:name(id) end)
  end
  if not named or type(name) ~= "string" or name == "" then name = "Player #" .. tostring(id) end
  return {id = "backpack:" .. tostring(id), name = name .. "'s backpack and action bar", kind = "backpack",
    friend = true, craftingAccessible = false, items = items}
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
      .. (container.friend and ',"friend":true' or '')
      .. (container.workstation and ',"workstation":' .. encode(container.workstation) or '') .. '}'
  end)
  return '{"version":1,"game":"enshrouded","exportedAt":' .. encode(snapshot.exportedAt)
    .. ',"language":' .. encode(snapshot.language) .. ',"radius":' .. encode(snapshot.radius)
    .. ',"containers":' .. containers .. ',"altars":' .. encode_array(snapshot.altars, encode)
    .. ',"diagnostics":' .. encode(snapshot.diagnostics)
    .. (snapshot.base and ',"base":' .. encode(snapshot.base) or '')
    .. (snapshot.live and ',"live":' .. encode(snapshot.live) or '') .. '}'
end

local function snapshot_of(world)
  -- Resume with a fresh callback world. Never suspend with an ECS proxy alive:
  -- checkpoints belong before an iteration's reads, not inside inventory traversal.
  local checkpoint = batch_reader(world)
  -- Use the scan's start time, so a slow scan cannot advertise old counts as fresh.
  local exported_at = os.date("!%Y-%m-%dT%H:%M:%SZ")
  if not world:is_server() then error("Export requires a world you host") end
  if not world_data_ready then error("Waiting for this world's altar selection") end
  if selection_error then error(selection_error) end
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
  local hx, hy, hz = x, y, z
  local friends = emf.setting("friend_backpacks") == true
  local entities, base, base_entity = world:entities(), nil, nil
  if selected_base then
    for _, id in ipairs(entities) do
      world = nil
      world = checkpoint()
      local altar = altar_of(world, id)
      if altar and altar.id == selected_base then base, base_entity = altar, id; break end
    end
    if not base then error("Selected altar is unavailable. Last complete inventory retained; no player-radius fallback") end
    -- Live game evidence: buildZoneSize is zero; a 160 m base has box ranges of 80 m.
    local shape = world:get("TriggerShape", base_entity)
    if not shape or shape.shape ~= 1 then error("Selected altar box trigger unavailable") end
    for _, n in ipairs({shape.rangeX, shape.rangeY, shape.rangeZ}) do
      if n ~= n or n <= 0 or n == math.huge then error("Selected altar trigger bounds unavailable") end
    end
    -- Only centred altar boxes have been validated. Never guess an offset's transform.
    for _, offset in ipairs({shape.offset.localOffset, shape.offset.worldOffset}) do
      if offset.x ~= 0 or offset.y ~= 0 or offset.z ~= 0 then
        error("Selected altar offset trigger is unsupported; last complete inventory retained")
      end
    end
    base.size = {x = shape.rangeX * 2, y = shape.rangeY * 2, z = shape.rangeZ * 2}
    x, y, z = base.x, base.y, base.z
  end
  local containers, host_links = {}, {}
  do
    local setup = world:get("InventorySetup", host)
    if not setup or not setup.isInitialized then error("Host inventory is not initialized") end
    containers[1] = {id = "backpack:" .. tostring(host), name = "Host backpack and action bar",
      kind = "backpack", craftingAccessible = true, items = items_of(world, host, setup, true, host_links)}
  end
  local diagnostics = {exporterVersion = "0.7.0", scanned = 0, no_position = 0,
    outside_radius = 0, nearby = 0, accepted = 0, rejected = {}, candidates = {}, serverProgress = {},
    hostLinks = host_links}
  local seen, altars = {[host] = true}, {}
  for _, id in ipairs(entities) do
    world = nil
    world = checkpoint()
    -- Every active altar, wherever it is, so the planner can offer them as bases.
    local altar = altar_of(world, id)
    if altar then
      local distance = math.sqrt((altar.x - hx)^2 + (altar.y - hy)^2 + (altar.z - hz)^2)
      altars[#altars + 1] = {id = altar.id, name = altar.name, distance = math.floor(distance * 10 + 0.5) / 10}
    end
    -- World progression is not storage: it can be on the host, outside the storage
    -- radius, or on an entity without a position. Export raw readings so the
    -- planner can sync world flame strength independently of selected containers.
    local progress = world:get("NetworkServerProgress", id)
    if progress then
      diagnostics.serverProgress[tostring(id)] = {level = progress.level,
        currentAltarCount = progress.currentAltarCount,
        currentHighestAltarLevel = progress.currentHighestAltarLevel}
    end
    if friends and not seen[id] and world:get("PlayerState", id) then
      seen[id] = true
      containers[#containers + 1] = friend_backpack(world, id)
    end
    if not seen[id] then
      seen[id] = true
      diagnostics.scanned = diagnostics.scanned + 1
      local cx, cy, cz = world:position(id)
      if cx then
        local distance = math.sqrt((cx - x)^2 + (cy - y)^2 + (cz - z)^2)
        -- size contains full lengths derived from the selected altar's box trigger.
        local inside = base and math.abs(cx - x) <= base.size.x / 2
          and math.abs(cy - y) <= base.size.y / 2 and math.abs(cz - z) <= base.size.z / 2
        if (base and inside) or (not base and distance <= radius) then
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
  if base then
    local current = altar_of(world, base_entity)
    if not current or current.id ~= base.id then error("Selected altar is unavailable; export cancelled") end
  end
  table.sort(containers, function(a, b) return a.id < b.id end)
  table.sort(altars, function(a, b)
    if a.distance == b.distance then return a.id < b.id end
    return a.distance < b.distance
  end)
  local language = emf.language()
  return {version = 1, game = "enshrouded", exportedAt = exported_at,
    language = language and language ~= "" and language or "unknown", radius = radius,
    containers = containers, altars = altars, diagnostics = diagnostics, base = base}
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

local function remember_altars(snapshot)
  known_altars = {}
  for _, altar in ipairs(snapshot.altars) do known_altars[altar.id] = altar.name end
end

local function export(snapshot, report)
  remember_altars(snapshot)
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
  local friends = 0
  for _, container in ipairs(snapshot.containers) do
    if container.friend then friends = friends + 1 end
  end
  report(string.format("Exported host bag%s and %d loaded placed storage containers (chests/workstations) %s to %s. Scanned %d entities; %d nearby. Scan diagnostics included.%s",
    friends > 0 and string.format(", %d friends' bags", friends) or "",
    #snapshot.containers - 1 - friends, snapshot.base and ("in " .. snapshot.base.name) or string.format("within %.1f m", snapshot.radius), path, snapshot.diagnostics.scanned, snapshot.diagnostics.nearby,
    snapshot.language == "unknown" and " Game language unavailable; item names may be internal debug names requiring manual matches." or ""))
end

emf.command("export", ": write a timestamped host inventory snapshot to the mod's export folder", guarded(function(world, args)
  -- Default EMF commands allow chat admins. Reject ALL chat senders, even admins.
  local sender = emf.sender()
  if not sender or sender.chat then error("Use the hosting game's local EMF console, not chat") end
  if #args ~= 0 then error("This command takes no arguments; set radius in the mod settings") end
  start_foreground(world, snapshot_of, export, "Inventory export", emf.reply)
end, "Inventory export", emf.reply))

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
local function live_tick(world, manual_work)
  local now = os.time()
  local mode = emf.setting("live_export") == true and emf.setting("live_transport") or "disabled"
  if mode ~= "folder" and mode ~= "api" and mode ~= "link" then mode = "disabled" end
  if mode ~= published_mode then
    live_scan = nil
    if retry_at and now >= retry_at - 2 and now < retry_at then return end
    retry_at = now + 2
    -- Invalidate BOTH old destinations before publishing the new mode. A failed clear
    -- blocks the transition; never publish simultaneously usable files. No rename is
    -- assumed on Windows. Tombstones and partial writes fail snapshot validation.
    write_file(LIVE_PATH, '{"disabled":true}')
    write_file(API_PATH, '{"disabled":true}')
    write_file(LINK_PATH, '{"disabled":true}')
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
  -- Start a fresh scan for a changed interval without changing the connected session.
  if interval ~= last_interval then next_at, last_interval, live_scan = nil, interval, nil end
  -- os.time is wall time, not CPU time or the game's variable tick rate. Rebase after a clock rollback.
  if last_at and now < last_at then next_at, live_scan = now + interval, nil end
  last_at = now
  if manual_work then return end
  if not live_scan and next_at and now < next_at then return end
  local token, world_session = emf.session_token(), emf.session()
  if type(token) ~= "string" or token == "" or type(world_session) ~= "number" or world_session <= 0 then
    error("No active hosted session")
  end
  if not live_scan then
    next_at = now + interval -- throttle failures too; never catch up by scanning repeatedly
    live_scan = start_task(snapshot_of)
  end
  local snapshot = resume_task(live_scan, world)
  if not snapshot then return end
  live_scan, next_at = nil, now + interval
  remember_altars(snapshot)
  local identity = token .. ":" .. tostring(world_session) .. ":" .. string.format("%.0f", reload_generation())
    .. ":" .. mode .. ":" .. tostring(transport_generation) .. ":source:" .. tostring(selection_generation)
  if identity ~= session then session, sequence = identity, -1 end
  if sequence >= MAX_SAFE_INTEGER then error("Live sequence exhausted; reload the mod") end
  sequence = sequence + 1 -- attempts consume a sequence too, including partial writes
  snapshot.live = {session = session, sequence = sequence, transport = mode, intervalSeconds = interval}
  local json = encode_snapshot(snapshot)
  -- Deliberate in-place write: Windows cannot reliably rename over an open destination.
  -- The browser retains its last valid snapshot and retries transient partial/locked reads.
  write_file(mode == "api" and API_PATH or mode == "link" and LINK_PATH or LIVE_PATH, json)
  last_error = nil
end

-- Commands the planner sends through the planner_link DLL, read at most once a wall second.
-- "sync" starts the next live scan now; "altar <id>" or "altar nearby" changes the source
-- exactly as the F8 picker does, limited to altars the last complete scan found.
local command_checked_at
local function link_command(world)
  local now = os.time()
  if command_checked_at == now then return end
  command_checked_at = now
  local file = io.open(COMMAND_PATH, "rb")
  if not file then return end
  local text = file:read("*a")
  file:close()
  -- Remove before acting, so a failing command cannot repeat every second.
  os.remove(COMMAND_PATH)
  if text == "sync\n" then
    if not live_scan then next_at = nil end
    return
  end
  local id = text and (text:match("^altar (%x+%-%x+%-%x+%-%x+%-%x+)\n$") or text:match("^altar (nearby)\n$"))
  if not id then error("Ignored an unknown planner command") end
  if not world or not world:is_server() or not world_data_ready then
    error("Host a world before choosing a base from the planner")
  end
  if id == "nearby" then id = nil
  elseif not known_altars[id] then error("The planner chose an altar the last scan did not find; choose again") end
  if id == selected_base then return end
  if not emf.save_world_data(id and "altar:" .. id .. "\n" or "") then
    error("Could not save the altar selection; previous selection retained")
  end
  selected_base, selection_error = id, nil
  selection_generation = selection_generation + 1
  -- Scan the new source now; a pending scan of the old one would be cancelled anyway.
  live_scan, next_at = nil, nil
  emf.log("Inventory source changed from the planner to " .. (id and known_altars[id] or "nearby storage"))
end

emf.on_tick(function(world)
  local handled, command_error = pcall(link_command, world)
  if not handled then pcall(emf.log, "Planner command failed: " .. tostring(command_error)) end
  local manual_work = foreground and world and world:is_server()
  if manual_work then
    local job = foreground
    local ok, why = pcall(function()
      local result = resume_task(job.task, world)
      if result then
        foreground = nil
        if job.finish then job.finish(result, emf.log) end
      end
    end)
    if not ok then
      foreground = nil
      pcall(emf.log, job.label .. " failed: " .. tostring(why))
    end
  end
  local ok, why = pcall(live_tick, world, manual_work)
  if not ok then
    live_scan, next_at = nil, os.time() + (last_interval or 2)
  end
  if not ok and tostring(why) ~= last_error then
    last_error = tostring(why)
    -- Logging must not let an export failure escape and pause the entire Lua mod.
    pcall(emf.log, "Live inventory export failed: " .. last_error)
  end
end)
