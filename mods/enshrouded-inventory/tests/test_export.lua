-- Run via validate.py so Python also parses every exported JSON document independently.
local root = assert(arg[1], "pass the mod directory")
local original_print = print
local utc_date = os.date
local command, output, reply, opens, reads, current, files, last_path
local tick, in_callback, scans, logs = nil, false, 0, {}
local callback_generation, callback_reads, read_limit = 0, 0, nil
local world_data, data_pending, key_pressed, window_def, window_click
local altar_command, replies = nil, {}
local now = 1798761599
local cpu_clock = 0
os.time = function() return now end
os.clock = function() return cpu_clock end
local timestamp = "2026-12-31T23:59:59Z"
os.date = function(format)
  assert(format == "!%Y-%m-%dT%H:%M:%SZ", "export timestamps must use UTC")
  return timestamp
end

-- Deliberately reproduce EMF's empty-table -> {} behavior, not a friendlier JSON library.
local function encode(value)
  if type(value) == "string" then
    return '"' .. value:gsub('[%z\1-\31\\"]', function(c)
      return string.format("\\u%04x", string.byte(c))
    end) .. '"'
  elseif type(value) == "number" or type(value) == "boolean" then return tostring(value)
  elseif type(value) == "table" then
    local parts = {}
    if #value > 0 then
      for i, v in ipairs(value) do parts[i] = encode(v) end
      return "[" .. table.concat(parts, ",") .. "]"
    end
    for k, v in pairs(value) do parts[#parts + 1] = encode(k) .. ":" .. encode(v) end
    table.sort(parts)
    return "{" .. table.concat(parts, ",") .. "}"
  end
  error("unsupported JSON type")
end

local function readonly(value)
  if type(value) ~= "table" then return value end
  local proxy = {}
  local generation = callback_generation
  return setmetatable(proxy, {
    __index = function(_, key)
      assert(generation == callback_generation, "ECS proxy retained across callbacks")
      assert(value[key] ~= nil, "unknown ECS field " .. tostring(key))
      return readonly(value[key])
    end,
    __len = function()
      assert(generation == callback_generation, "ECS proxy retained across callbacks")
      return #value
    end,
    __newindex = function() error("GAME MUTATION") end,
  })
end

local function setup(links, categories)
  local result = {isInitialized = true, linksEntities = {}, linksCategories = {}}
  for i = 1, 16 do
    result.linksEntities[i] = links[i] or 0
    result.linksCategories[i] = categories and categories[i] or 4
  end
  return result
end

local function inventory(stacks)
  local slots = {}
  for i = 1, 8 do
    local st = stacks[i] or {0, 0}
    slots[i] = {id = st[1], data = {count = st[2], pide = st[3] or 0}}
  end
  return {slots = slots}
end

local function fixture()
  local c = {
    sender = {chat = false, admin = true}, server = true, host = 7, radius = 5,
    language = "de_de", components = {}, templates = {}, positions = {}, entities = {},
  }
  c.components[7] = {PlayerState = {}, InventorySetup = setup({71, 72, 73, 74, 75, 76, 71}, {4, 4, 2, 1, 3, 5, 4})}
  c.positions[7] = {10, 20, 30}
  c.components[71] = {Inventory = inventory({{101, 2}, {202, 11}, {303, 0}})}
  c.components[72] = {Inventory = inventory({{101, 7}, {4294967295, 3, 999}})}
  -- Deliberately asymmetric poison counts, never read from equipment/currency/cosmetics.
  for _, id in ipairs({7, 73, 74, 75, 76, 78}) do
    c.components[id] = c.components[id] or {}
    c.components[id].Inventory = inventory({{909, 9000 + id}})
  end
  -- The Virtual link expands to a Generic bag row, worn equipment, and a cycle back to itself.
  c.components[76].InventorySetup = setup({77, 78, 76}, {4, 2, 5})
  c.components[77] = {Inventory = inventory({{505, 23}})}
  local function chest(id, position)
    c.entities[#c.entities + 1] = id
    c.positions[id] = position or {10, 20, 30}
    c.components[id] = {InventorySetup = setup({id, id + 1000, id + 1000}),
      UsedItem = {itemId = 800}, Inventory = inventory({{101, 13}})}
    c.components[id + 1000] = {Inventory = inventory({{202, 17}, {404, 19}})}
    c.templates[id] = {UpgradeStorage = {}}
  end
  chest(20, {13, 24, 30}) -- exactly 5m away, counts vertical distance
  chest(21, {10, 20, 30})
  c.templates[21].InventoryCraftingStock = {canReceiveAreaDeposit = false}
  c.components[21].Inventory = inventory({})
  c.components[1021].Inventory = inventory({})
  chest(22, {10, 25.01, 30}) -- just outside, despite identical horizontal coordinates
  for n, component in ipairs({"PlayerState", "AnimalSaved", "DestroyOnLoot", "LifeTime", "CreateItemLoot", "Crafting"}) do
    local id = 30 + n
    chest(id)
    c.components[id][component] = {}
  end
  chest(40); c.templates[40].ActiveNpcState = {}
  chest(41); c.templates[41].AnimalTarget = {}
  chest(42); c.components[42].UsedItem = nil -- unplaced world chest
  chest(43); c.components[43].UsedItem.itemId = 0
  chest(44); c.templates[44].UpgradeStorage = nil -- station/feeder without chest marker
  chest(45); c.components[45].InventorySetup.isInitialized = false
  chest(46); c.positions[46] = nil
  chest(47); c.components[47].InventorySetup = nil
  -- Unloaded chest has components but is not enumerated by the world.
  chest(48); table.remove(c.entities)
  c.entities[#c.entities + 1] = 20 -- duplicate world entity
  c.entities[#c.entities + 1] = 7
  c.allowed = {[71] = true, [72] = true, [77] = true, [20] = true, [1020] = true, [21] = true, [1021] = true}
  return c
end

local world = {}
function world:is_server() assert(in_callback, "world read outside callback"); return current.server end
function world:get(component, id)
  assert(in_callback, "world read outside callback")
  callback_reads = callback_reads + 1
  cpu_clock = cpu_clock + (current.read_cpu_seconds or 0)
  assert(not read_limit or callback_reads <= read_limit, "unbounded ECS work in one callback")
  if component == "Inventory" then
    assert(current.allowed[id], "Read a forbidden inventory: " .. tostring(id))
    reads[id] = (reads[id] or 0) + 1
  end
  local components = current.components[id]
  return components and readonly(components[component]) or nil
end
function world:template(component, id)
  local templates = current.templates[id]
  return templates and readonly(templates[component]) or nil
end
function world:position(id)
  local p = current.positions[id]
  if p then return table.unpack(p) end
end
function world:entities() scans = scans + 1; return current.entities end
function world:character_name(id) return current.character_names and current.character_names[id] end
function world:name(id) return current.platform_names and current.platform_names[id] end

emf = setmetatable({
  dir = "C:\\Game\\emf\\mods\\planner_inventory",
  command = function(name, _, fn, options)
    assert(options == nil, "command must not be public")
    if name == "export" then command = fn
    elseif name == "altars" then altar_command = fn
    else error("unexpected command " .. name) end
  end,
  sender = function() return current.sender end,
  local_player = function() return current.host end,
  setting = function(key)
    if key == "live_export" then return current.live_export end
    if key == "live_transport" then return current.live_transport or "folder" end
    if key == "live_interval" then return current.live_interval or 2 end
    if key == "friend_backpacks" then return current.friend_backpacks end
    assert(key == "radius"); return current.radius
  end,
  on_tick = function(fn) tick = fn end,
  on_world_data = function(fn) world_data, data_pending = fn, true end,
  save_world_data = function(text)
    if current.save_throw then error("mock selection save failure") end
    if current.save_error then return false end
    current.world_data = text
    return true
  end,
  on_key = function(key, fn) assert(key == "altar_key"); key_pressed = fn end,
  window = function(id, def, fn)
    assert(id == "altar" and in_callback)
    window_def, window_click = def, fn
    return true
  end,
  window_close = function(id) assert(id == "altar"); window_def = nil end,
  session_token = function() return current.token or "game-process-1-world-1" end,
  session = function() return current.session == nil and 1 or current.session end,
  log = function(text) logs[#logs + 1] = text; if current.log_error then error("log failure") end end,
  item_name = function(id, mode)
    assert(mode == "game")
    if id == 101 then return 'Holz "alt"\\neu\nö', true end
    if id == 202 then return "debug_stone", false end
    if id == 800 then return "Truhe", true end
    return nil, false
  end,
  item_info = function(id)
    if current.item_names and current.item_names[id] then return {name = current.item_names[id]} end
    if id == 404 then return {name = "debug_fiber"} end
  end,
  language = function() return current.language end,
  json = {encode = function(v)
    if current.encode_error then error("mock encoding failure") end
    if current.encode_nil then return nil, "mock invalid UTF-8" end
    return encode(v)
  end},
  reply = function(text) reply = text; replies[#replies + 1] = text end,
}, {__index = function(_, key) error("Unapproved emf API: " .. key) end})

io.open = function(path, mode)
  local live = path == emf.dir .. "\\export\\inventory-live.json" or path == emf.dir .. "\\export\\inventory-api.json"
    or path == emf.dir .. "\\export\\inventory-link.json"
  local generation = path == emf.dir .. "\\export\\inventory-live-generation.txt"
  local command_file = path == emf.dir .. "\\export\\link-command.txt"
  assert(not command_file or mode == "rb", "the mod must never write planner commands")
  assert(live or generation or command_file or path:match("^C:\\Game\\emf\\mods\\planner_inventory\\export\\inventory%-20261231T235959Z[%-0-9]*%.json$"), path)
  if mode == "rb" then
    if generation and current.generation_read_error then return nil, "access denied", 13 end
    if files[path] then return {close = function() return true end,
      read = function(_, format) assert(format == "*a"); return files[path] end} end
    return nil, "not found", 2
  end
  assert(mode == "wb" and (live or generation or not files[path]), "must not overwrite a previous snapshot")
  opens = opens + 1
  last_path = path
  local fail = not current.failure_path or current.failure_path == path
  if current.open_error and fail then return nil, "mock open failure" end
  return {
    write = function(self, ...)
      if current.write_throw and fail then error("mock thrown write failure") end
      if current.write_error and fail then return nil, "mock write failure" end
      output = table.concat({...})
      files[path] = output
      return self
    end,
    close = function() if current.close_error and fail then return nil, "mock close failure" end; return true end,
  }
end

os.remove = function(path)
  assert(path == emf.dir .. "\\export\\link-command.txt", "removed an unexpected file: " .. path)
  files[path] = nil
  return true
end

dofile(root .. "/main.lua")
local function run(c, args, keep_files)
  current, output, reply, opens, reads = c, nil, nil, 0, {}
  if not keep_files then files = {} end
  in_callback = true
  if data_pending then world_data(world, c.world_data or ""); data_pending = false end
  command(world, args or {})
  in_callback = false
  return output, reply
end

local c = fixture()
local json, message = run(c)
assert(json and message:match("2 loaded placed storage containers"), message)
assert(message:find(emf.dir, 1, true), "reply must show the exact output path")
assert(last_path == emf.dir .. "\\export\\inventory-20261231T235959Z.json")
assert(json:find('"exportedAt":"' .. timestamp .. '"', 1, true), "filename and payload timestamps must agree")
assert(reads[71] == 1 and reads[72] == 1 and reads[1020] == 1, "duplicate links must not double-count")
original_print((json:gsub("\n$", "")))

local first_path, first_json = last_path, json
json, message = run(c, nil, true)
assert(json and last_path == emf.dir .. "\\export\\inventory-20261231T235959Z-2.json", message)
-- Reloading the mod must not reset collision protection or overwrite either file.
dofile(root .. "/main.lua")
json, message = run(c, nil, true)
assert(json and last_path == emf.dir .. "\\export\\inventory-20261231T235959Z-3.json", message)
assert(files[first_path] == first_json, "earlier export changed")

c = fixture(); c.language = nil; c.entities = {}
c.components[71].Inventory = inventory({}); c.components[72].Inventory = inventory({}); c.components[77].Inventory = inventory({})
json, message = run(c)
assert(json, message)
assert(message:find("Game language unavailable", 1, true), "warn when localized names are unavailable")
original_print((json:gsub("\n$", "")))

-- Six observed names plus synthetic upgrade variants, all missing UpgradeStorage.
c = fixture(); c.entities = {}; c.item_names = {}
local storage = {"Prop_Storage_24_T1_Box_Magic", "Prop_Storage_32_T2_Box",
  "Prop_Storage_32_T2_Box_Magic", "Prop_Storage_40_T3_Box", "Prop_Storage_40_T3_Magic", "Prop_Storage_56_T4_Magic",
  "Prop_Storage_80_T5_Box", "Prop_Storage_128_T7_Magic", "Prop_Storage_256_T12_Ornate_Magic"}
for i, name in ipairs(storage) do
  local id = 300 + i
  c.entities[#c.entities + 1] = id
  c.positions[id] = {10, 20, 30}
  c.components[id] = {InventorySetup = setup({id + 1000}), UsedItem = {itemId = 900 + i}}
  c.components[id + 1000] = {Inventory = inventory({{101, 10 + i}})}
  c.allowed[id] = true; c.allowed[id + 1000] = true
  c.item_names[900 + i] = name
end
-- Near-matches must not turn stations/displays into storage; exclusions still win.
for i, name in ipairs({"Prop_StorageRack_40_T3_Box", "Prop_Collection_Mannequin_Armor_pose06", storage[1],
  "Other_Prop_Storage_40_T3_Box", "Prop_Storage_40_T3_", "Prop_Storage_40_Tier3_Box",
  "Prop_Production_T1_Seedbed", "Animal_Farm_Feeder_Yak", storage[7], storage[8], storage[9]}) do
  local id = 400 + i
  c.entities[#c.entities + 1] = id
  c.positions[id] = {10, 20, 30}
  c.components[id] = {InventorySetup = setup({id + 1000}), UsedItem = {itemId = 950 + i}}
  if i == 3 then c.components[id].AnimalSaved = {} end
  if i == 9 then c.components[id].Crafting = {} end
  if i == 10 then c.components[id].UsedItem = nil end
  if i == 11 then c.positions[id] = {10, 26, 30} end
  c.item_names[950 + i] = name
end
json, message = run(c)
assert(json and message:match("9 loaded placed storage containers"), message)
original_print((json:gsub("\n$", "")))

local failures = 0
local function refuses(change, text, args, expected_opens)
  local f = fixture(); change(f)
  local _, why = run(f, args)
  assert(why:match("Inventory export failed:") and why:find(text, 1, true), why)
  assert(opens == (expected_opens or 0), "unexpected file open")
  failures = failures + 1
end
refuses(function(f) f.sender.chat = true end, "local EMF console")
refuses(function(f) f.sender.chat = true; f.sender.admin = false end, "local EMF console")
refuses(function(f) f.sender = nil end, "local EMF console")
refuses(function(f) f.server = false end, "world you host")
refuses(function(f) f.host = 0 end, "No local host player")
refuses(function(f) f.components[7].PlayerState = nil end, "No local host player")
refuses(function() end, "no arguments", {"../../outside.json"})
for _, radius in ipairs({0, 101, -1, "5", 0/0, math.huge}) do
  refuses(function(f) f.radius = radius end, "1-100 metres")
end
refuses(function(f) f.positions[7] = nil end, "Host position unavailable")
refuses(function(f) f.components[7].InventorySetup.isInitialized = false end, "not initialized")
refuses(function(f) f.components[71].Inventory = nil end, "Inventory 71 is unavailable")
refuses(function(f) f.encode_error = true end, "mock encoding failure")
refuses(function(f) f.encode_nil = true end, "Cannot encode inventory JSON: mock invalid UTF-8")
refuses(function(f) f.open_error = true end, "mock open failure", nil, 1)
refuses(function(f) f.write_error = true end, "Export incomplete", nil, 1)
refuses(function(f) f.close_error = true end, "Export incomplete", nil, 1)
io.stderr:write(string.format("Lua mock checks passed: 3 snapshots, timestamp collisions across reload, %d refusal/error cases; read-only ECS proxies\n", failures))

-- Live mode executes the same entry point; every emitted line is independently parsed by Python.
local live_path = emf.dir .. "\\export\\inventory-live.json"
local api_path = emf.dir .. "\\export\\inventory-api.json"
local generation_path = emf.dir .. "\\export\\inventory-live-generation.txt"
local tombstone = '{"disabled":true}\n'
local live_count = 0
local function reload()
  in_callback = false
  dofile(root .. "/main.lua")
end
local function step(delta, expected)
  now = now + delta
  timestamp = utc_date("!%Y-%m-%dT%H:%M:%SZ", now)
  output, reads, opens = nil, {}, 0
  local before = scans
  in_callback = true
  if data_pending then world_data(world, current.world_data or ""); data_pending = false end
  assert(pcall(tick, world), "live callback escaped and would pause the mod")
  in_callback = false
  if expected then
    local expected_path = current.live_transport == "api" and api_path
      or current.live_transport == "link" and emf.dir .. "\\export\\inventory-link.json" or live_path
    assert(output and output ~= tombstone and last_path == expected_path, logs[#logs])
    assert(scans == before + 1, "heartbeat must scan exactly once")
    live_count = live_count + 1
    -- validate.py indexes printed snapshots; the link checks assert their own output.
    if not quiet_live then original_print((output:gsub("\n$", ""))) end
  else
    assert(not output or output == tombstone or current.close_error, "unexpected export")
  end
end

current, files = fixture(), {}
reload()
local disabled_scans = scans
for _ = 1, 120 do step(0, false) end
assert(scans == disabled_scans, "default disabled must not scan")
local before = scans
assert(files[live_path] == tombstone and files[api_path] == tombstone and next(reads) == nil,
  "default disabled must invalidate previous live files without reading inventory")
assert(opens == 0, "disabled must not rewrite tombstones each frame")
current.live_export = true
step(0, true) -- first live snapshot, sequence 0
local first_live = files[live_path]
for _ = 1, 120 do step(0, false) end
step(1, false)
assert(scans == before + 1, "must not scan each frame")
step(1, true) -- unchanged counts must heartbeat, sequence 1
current.entities = {20, 7} -- disappearing chest must disappear, never carry forward its old counts
step(2, true)
current.token = "game-process-1-world-2"; current.session = 2
step(2, true) -- identical entity IDs, different world
reload()
step(0, true) -- same token and same wall time, but reload changes live identity
assert(files[generation_path] == "generation:2:end\n")
assert(files[live_path] ~= first_live)

-- No world after shutdown means no tick writes. A missing player during shutdown also fails safely.
local stopped = files[live_path]
current.host = 0; step(2, false)
assert(files[live_path] == stopped)
current.host = 7; current.server = false; step(2, false)
assert(opens == 0)
in_callback = true; assert(pcall(tick, nil)); in_callback = false
current.server = true; current.session = 0; step(2, false)
current.session = 2
current.encode_nil = true; step(2, false); assert(opens == 0)
current.encode_nil = nil
for _, failure in ipairs({"open_error", "write_error", "write_throw", "close_error"}) do
  current[failure] = true; current.log_error = true
  step(2, false)
  local failed_scans = scans
  for _ = 1, 60 do step(0, false) end
  assert(scans == failed_scans, "failures must not retry every frame")
  current[failure], current.log_error = nil, nil
  step(2, true)
end
current.live_export = false; step(2, false); assert(opens == 3)
assert(files[live_path] == tombstone and files[api_path] == tombstone)
current.live_export = true
step(-20, false) -- wall clock rollback must rebase, not scan in a loop or wait for the old deadline
step(1, false); step(1, true)

-- Generation state cannot silently reuse a reload identity after permission/corruption failures.
reload(); current.generation_read_error = true; step(2, false); assert(opens == 3)
current.generation_read_error = nil; files[generation_path] = "partial"
step(2, false); assert(opens == 0)
files[generation_path] = "generation:9007199254740991:end\n"; step(2, false); assert(opens == 0)
files[generation_path] = "generation:2:end\n"; step(2, true)
current.components[7].PlayerState = nil; step(2, false)
current.components[7].PlayerState = {}
current.positions[7] = nil; step(2, false)
current.positions[7] = {10, 20, 30}
current.components[71].Inventory = nil; step(2, false)
-- Manual export remains callable after live failures and contains no live metadata.
current.components[71].Inventory = inventory({{101, 2}})
timestamp = "2026-12-31T23:59:59Z"
json, message = run(current, nil, true)
assert(json and not json:find('"live":', 1, true), message)
for _, failure in ipairs({"open_error", "write_error", "write_throw", "close_error"}) do
  reload()
  current[failure] = true; current.failure_path = generation_path
  step(2, false) -- generation reservation itself fails, not just the heartbeat write
  assert(last_path == generation_path)
  current[failure] = nil; current.failure_path = nil
end
current.token = ""; step(2, false); assert(opens == 0)
current.token = "game-process-1-world-2"
current.host = nil; step(2, false); assert(opens == 0)
current.host = 7
current.components[7].InventorySetup.isInitialized = false; step(2, false); assert(opens == 0)
current.components[7].InventorySetup.isInitialized = true
current.radius = 101; step(2, false); assert(opens == 0)
current.radius = 5
-- Switching invalidates a still-fresh previous-mode heartbeat before any new one.
current.live_transport = "api"; step(0, true)
assert(files[live_path] == tombstone and files[api_path] ~= tombstone)
local api_snapshot = files[api_path]
current.live_transport = "folder"; step(0, true)
assert(files[api_path] == tombstone and files[live_path] ~= tombstone)
local folder_snapshot = files[live_path]
-- Locked old destination: no API snapshot may be published, and retries are throttled.
current.live_transport = "api"; current.open_error = true; current.failure_path = live_path
step(0, false)
assert(files[live_path] == folder_snapshot and files[api_path] == tombstone)
for _ = 1, 60 do step(0, false); assert(opens == 0) end
current.open_error, current.failure_path = nil, nil
step(2, true)
assert(files[live_path] == tombstone and files[api_path] ~= api_snapshot)
current.live_export = false; step(0, false)
assert(files[live_path] == tombstone and files[api_path] == tombstone)
current.live_export = true; current.live_transport = "invalid"; step(0, false)
assert(opens == 0, "unknown transport must stay disabled")
-- Both boundaries and live changes keep the session while changing scan cadence.
current.live_transport = "api"; current.live_interval = 60; step(0, true)
local slow_snapshot = files[api_path]
step(59, false); assert(files[api_path] == slow_snapshot)
step(1, true)
current.live_interval = 1; step(0, true)
step(0, false); step(1, true)
for _, interval in ipairs({0, 61, 1.5, "5", 0/0, math.huge}) do
  current.live_interval = interval; step(1, false); assert(opens == 0)
end
current.live_interval = 2; step(0, true)
io.stderr:write(string.format("Lua live checks passed: %d heartbeats; default disabled, throttling, unchanged counts, world/reload boundaries, shutdown, clock rollback, failures and recovery\n", live_count))

-- Workstations need BOTH production components and a placed item. Next recipe alone
-- must never count as an active craft; stored input/output links must be deduplicated.
timestamp = "2026-12-31T23:59:59Z"
c = fixture()
for state = 0, 5 do
  local id = 500 + state
  c.entities[#c.entities + 1] = id
  c.positions[id] = {10, 20, 30}
  c.components[id] = {UsedItem = {itemId = 800}, Crafting = {},
    FactoryStation = {state = state, runningRecipe = 12345, nextRecipe = 99999},
    InventorySetup = setup({id, id + 1000, id + 1000}), Inventory = inventory({{101, state + 1}})}
  c.components[id + 1000] = {Inventory = inventory({{202, state + 11}})}
  c.allowed[id], c.allowed[id + 1000] = true, true
end
-- Safety exclusions still beat FactoryStation, even with an initialized inventory.
for _, id in ipairs({31, 32, 33, 34, 35, 40, 41, 42, 43, 45}) do
  c.components[id].Crafting = {}
  c.components[id].FactoryStation = {state = 4, runningRecipe = 777}
end
c.components[44].FactoryStation = {state = 4, runningRecipe = 777} -- no Crafting
json, message = run(c)
assert(json, message)
original_print((json:gsub("\n$", "")))
c.components[504].FactoryStation.state = 99
json, message = run(c)
assert(not json and opens == 0 and message:find("Unknown workstation state", 1, true), message)
io.stderr:write("Lua workstation checks passed: six states, input/output storage, duplicate links, safety exclusions, unknown-state refusal\n")

-- World progress must be readable independently of host/storage filtering. Raw
-- zero is meaningful diagnostic data, not a missing level or a displayed level.
c = fixture()
c.components[7].NetworkServerProgress = {level = 0, currentAltarCount = 3, currentHighestAltarLevel = 2}
c.components[22].NetworkServerProgress = {level = 7, currentAltarCount = 4, currentHighestAltarLevel = 1}
c.components[46].NetworkServerProgress = {level = 5, currentAltarCount = 2, currentHighestAltarLevel = 3}
json, message = run(c)
assert(json, message)
original_print((json:gsub("\n$", "")))
io.stderr:write("Lua world-progress diagnostic checks passed: host, outside radius, missing position, raw zero\n")

-- Select through the public in-game picker. A distant host and a tempting second
-- altar must not move the source. Use unequal axis lengths to catch a sphere or
-- accidental doubling of the full dimensions, including the vertical faces.
local base_id = "01234567-89ab-cdef-0123-456789abcdef"
local other_id = "11111111-2222-3333-4444-555555555555"
c = fixture(); current = c
c.entities = {7, 20, 21, 22, 60, 61}
c.components[60] = {BaseIdComponent = {baseId = base_id, wasAbandoned = false,
  buildZoneSize = {x = 0, y = 0, z = 0}},
  TriggerShape = {shape = 1, rangeX = 20, rangeY = 30, rangeZ = 40,
    offset = {localOffset = {x = 0, y = 0, z = 0}, worldOffset = {x = 0, y = 0, z = 0}}}}
-- An unrelated altar with no readable bounds must not break this picker or scan.
c.components[61] = {BaseIdComponent = {baseId = other_id, wasAbandoned = false,
  buildZoneSize = {x = 0, y = 0, z = 0}}}
c.positions[60], c.positions[61] = {10, 20, 30}, {80, 20, 30}
c.positions[20], c.positions[21], c.positions[22] = {30, 50, 70}, {-10, -10, -10}, {30.01, 20, 30}
c.allowed[22], c.allowed[1022] = true, true
reload()
in_callback = true
world_data(world, ""); data_pending = false
key_pressed(world)
assert(window_def.rows[2].button == base_id and window_def.rows[3].button == other_id)
window_click(world, {kind = "click", key = base_id})
in_callback = false
assert(c.world_data == "altar:" .. base_id .. "\n" and not window_def)
c.positions[7] = {2010, 20, 3030}
json, message = run(c)
assert(json and json:find('"base":', 1, true), message)
assert(json:find('"chest:20"', 1, true) and json:find('"chest:21"', 1, true))
assert(not json:find('"chest:22"', 1, true), "outside x face must not count")
for _, position in ipairs({{10, 50.01, 30}, {10, 20, 70.01}, {-10.01, 20, 30}, {10, -10.01, 30}, {10, 20, -10.01}}) do
  c.positions[22] = position
  json, message = run(c)
  assert(json and not json:find('"chest:22"', 1, true), message)
end
-- New storage anywhere inside the box is discovered without selecting again.
c.positions[22] = {10, 20, 69}
json, message = run(c)
assert(json and json:find('"chest:22"', 1, true), message)
original_print((json:gsub("\n$", "")))
-- A reload resolves the saved GUID even when the altar's entity ID changes.
c.components[62], c.positions[62] = c.components[60], c.positions[60]
c.components[60], c.positions[60] = nil, nil
c.entities[5] = 62
reload(); json, message = run(c)
assert(json and json:find(base_id, 1, true), message)
c.components[62].BaseIdComponent.wasAbandoned = true
json, message = run(c)
assert(not json and opens == 0 and message:find("Selected altar is unavailable", 1, true), message)
c.components[62].BaseIdComponent.wasAbandoned = false
local trigger = c.components[62].TriggerShape
for _, invalid in ipairs({0, -1, math.huge, 0/0}) do
  trigger.rangeX = invalid
  json, message = run(c)
  assert(not json and opens == 0 and message:find("trigger bounds unavailable", 1, true), message)
end
trigger.rangeX = 20
trigger.shape = 0
json, message = run(c)
assert(not json and opens == 0 and message:find("box trigger unavailable", 1, true), message)
trigger.shape = 1
trigger.offset.worldOffset.x = 1
json, message = run(c)
assert(not json and opens == 0 and message:find("offset trigger is unsupported", 1, true), message)
trigger.offset.worldOffset.x = 0
c.components[62].TriggerShape = nil
json, message = run(c)
assert(not json and opens == 0 and message:find("box trigger unavailable", 1, true), message)
c.components[62].TriggerShape = trigger
c.live_export = true
step(0, true)
local pinned_live = files[live_path]
c.components[1022].Inventory = nil
step(2, false)
assert(files[live_path] == pinned_live, "partial inventory must not publish fresh totals")
c.components[1022].Inventory = inventory({{202, 17}})
-- Switching back and forth must change live identity even in the same second.
in_callback = true
key_pressed(world)
window_click(world, {kind = "click", key = "nearby"})
in_callback = false
c.positions[7] = {10, 20, 30}
step(2, true)
-- Corrupt persisted data fails closed; an explicit picker choice repairs it.
timestamp = "2026-12-31T23:59:59Z"
c.world_data = "broken"; reload()
json, message = run(c)
assert(not json and opens == 0 and message:find("Invalid saved altar", 1, true), message)
in_callback = true; key_pressed(world)
c.save_error = true
window_click(world, {kind = "click", key = base_id})
assert(c.world_data == "broken", "save refusal must not change selection")
c.save_error = nil
window_click(world, {kind = "click", key = base_id})
in_callback = false
json, message = run(c)
assert(json and json:find(base_id, 1, true), message)
-- A new world's callback resets the selected GUID instead of borrowing the last base.
in_callback = true; world_data(world, ""); in_callback = false
json, message = run(c)
assert(json and not json:find('"base":', 1, true), message)
io.stderr:write("Lua altar checks passed: picker, far host, box faces/corners, discovery, persistence, entity renumbering, unavailable base, partial inventory, source switching and world isolation\n")

-- Diagnostics must remain usable when invalid live bounds prevent the picker
-- from opening, without reading inventories or changing the selected source.
c = fixture(); current = c
c.entities = {60, 61}
c.components[60] = {BaseIdComponent = {baseId = base_id, wasAbandoned = false,
  buildZoneSize = {x = 0, y = 0, z = 0}},
  TriggerShape = {shape = 1, rangeX = 80, rangeY = 70, rangeZ = 60,
    offset = {localOffset = {x = 1, y = 2, z = 3}, worldOffset = {x = 4, y = 5, z = 6}}},
  NetworkLevel = {level = 3}}
c.components[61] = {BaseIdComponent = {baseId = other_id, wasAbandoned = true,
  buildZoneSize = {x = 20, y = 30, z = 40}}}
c.positions[60] = {11, 22, 33}
c.world_data = "altar:" .. base_id .. "\n"
reload(); replies, reads, opens = {}, {}, 0
assert(altar_command, "missing read-only altar diagnostic command")
in_callback = true; altar_command(world, {}); in_callback = false
local diagnostic = table.concat(replies, "\n")
assert(diagnostic:find("entity=60", 1, true) and diagnostic:find(base_id, 1, true), diagnostic)
assert(diagnostic:find("buildZoneSize=(0, 0, 0)", 1, true), diagnostic)
assert(diagnostic:find("position=(11, 22, 33)", 1, true), diagnostic)
assert(diagnostic:find("range=(80, 70, 60)", 1, true), diagnostic)
assert(diagnostic:find("localOffset=(1, 2, 3)", 1, true), diagnostic)
assert(diagnostic:find("worldOffset=(4, 5, 6)", 1, true), diagnostic)
assert(diagnostic:find("level=3", 1, true) and diagnostic:find("abandoned=true", 1, true), diagnostic)
assert(diagnostic:find("TriggerShape=missing", 1, true), diagnostic)
assert(opens == 0 and next(reads) == nil and c.world_data == "altar:" .. base_id .. "\n")
for _, restriction in ipairs({"chat", "client", "arguments"}) do
  c.sender.chat = restriction == "chat"; c.server = restriction ~= "client"
  replies = {}
  in_callback = true; altar_command(world, restriction == "arguments" and {"1033"} or {}); in_callback = false
  assert(not table.concat(replies):find("entity=", 1, true), "diagnostics must reject " .. restriction)
end
io.stderr:write("Lua altar diagnostics passed: zero bounds, live trigger fields, missing components, read-only host-local access\n")

-- Exercise public commands/ticks on a world too large for one callback. Proxies
-- and the world handle expire after each callback, as they do in EMF.
local function large_fixture(base)
  local f = fixture()
  local original = f.entities
  f.entities = {}
  for id = 10000, 14095 do
    f.entities[#f.entities + 1] = id
    f.positions[id] = {1000, 2000, 3000}
  end
  -- Read real storage in separate batches, not just at the end of the scan.
  for i, qty in ipairs({31, 37}) do
    local id = 20000 + i
    f.entities[i == 1 and 1 or 2048] = id
    f.positions[id] = {10, 20, 30}
    f.components[id] = {InventorySetup = setup({id + 1000}), UsedItem = {itemId = 800}}
    f.components[id + 1000] = {Inventory = inventory({{101, qty}})}
    f.templates[id] = {UpgradeStorage = {}}
    f.allowed[id], f.allowed[id + 1000] = true, true
  end
  for _, id in ipairs(original) do f.entities[#f.entities + 1] = id end
  if base then
    f.entities[#f.entities + 1] = 60
    f.positions[60] = {10, 20, 30}
    f.components[60] = {BaseIdComponent = {baseId = base_id, wasAbandoned = false,
      buildZoneSize = {x = 0, y = 0, z = 0}},
      TriggerShape = {shape = 1, rangeX = 5, rangeY = 5, rangeZ = 5,
        offset = {localOffset = {x = 0, y = 0, z = 0}, worldOffset = {x = 0, y = 0, z = 0}}}}
    f.world_data = "altar:" .. base_id .. "\n"
    -- Keep chest 22 outside the box as well as the sphere.
    f.positions[22] = {10, 26, 30}
  end
  return f
end
local function bounded_call(fn, ...)
  callback_generation, callback_reads = callback_generation + 1, 0
  local generation = callback_generation
  local fresh_world = setmetatable({}, {__index = function(_, name)
    return function(_, ...)
      assert(generation == callback_generation, "world retained across callbacks")
      return world[name](world, ...)
    end
  end})
  output, reply, opens, reads = nil, nil, 0, {}
  in_callback = true
  if data_pending then world_data(fresh_world, current.world_data or ""); data_pending = false end
  local ok, why = pcall(fn, fresh_world, ...)
  in_callback = false
  assert(ok, why)
end
local function finish_bounded(path)
  for _ = 1, 300 do
    bounded_call(tick)
    if files[path] and files[path] ~= tombstone then return files[path] end
    assert(not output or output == tombstone, "published a partial scan")
  end
  error("bounded scan never completed: " .. tostring(logs[#logs]))
end
local manual_path = emf.dir .. "\\export\\inventory-20261231T235959Z.json"
timestamp, read_limit = "2026-12-31T23:59:59Z", 3000
for _, base in ipairs({false, true}) do
  current, files = large_fixture(base), {}
  reload()
  bounded_call(command, {})
  assert(not output and opens == 0 and reply:find("started", 1, true), reply)
  bounded_call(command, {})
  assert(not output and reply:find("already", 1, true), reply)
  timestamp = "2027-01-01T00:00:03Z"
  local complete = finish_bounded(manual_path)
  assert(complete:find('"exportedAt":"2026-12-31T23:59:59Z"', 1, true), "must retain scan start time")
  timestamp = "2026-12-31T23:59:59Z"
  assert(complete:find('"chest:20"', 1, true) and complete:find('"chest:21"', 1, true))
  assert(complete:find('"chest:20001"', 1, true) and complete:find('"chest:20002"', 1, true))
  assert(complete:find('"qty":31', 1, true) and complete:find('"qty":37', 1, true))
  assert(not complete:find('"chest:22"', 1, true))
  assert(complete:find('"id":"101","name":', 1, true) and complete:find('"qty":9', 1, true))
  assert((complete:find('"base":', 1, true) ~= nil) == base)
end

-- A slow ECS must yield on the CPU budget before reaching the entity cap.
current, files = large_fixture(false), {}
current.read_cpu_seconds = 0.003
reload(); bounded_call(command, {})
assert(not output and callback_reads < 100, "CPU budget did not bound the command")
bounded_call(tick)
assert(not files[manual_path] and callback_reads < 100, "CPU budget did not bound a resumed scan")
current.read_cpu_seconds = nil
finish_bounded(manual_path)

current, files = large_fixture(true), {}
current.live_export = true
reload()
bounded_call(tick)
assert(files[live_path] == tombstone, "live scan must not publish its first batch")
local complete = finish_bounded(live_path)
assert(complete:find('"sequence":0', 1, true) and complete:find('"chest:20"', 1, true))
-- Retain the last complete heartbeat while the next scan is running.
now = now + 2
bounded_call(tick)
assert(files[live_path] == complete)
-- A destination switch must discard the in-progress folder scan.
current.live_transport = "api"
bounded_call(tick)
assert(files[live_path] == tombstone and files[api_path] == tombstone)
local api_complete = finish_bounded(api_path)
assert(api_complete:find('"transport":"api"', 1, true))
now = now + 2
bounded_call(tick)
current.live_export = false
bounded_call(tick)
for _ = 1, 100 do bounded_call(tick) end
assert(files[live_path] == tombstone and files[api_path] == tombstone)

-- Never finish a manual job using another world's/source's IDs or old radius.
for _, change in ipairs({"world", "source", "host", "radius"}) do
  current, files, logs = large_fixture(false), {}, {}
  reload(); bounded_call(command, {})
  if change == "world" then current.session = 2
  elseif change == "source" then
    in_callback = true; world_data(world, ""); in_callback = false
  elseif change == "host" then current.host = 8
  else current.radius = 6 end
  for _ = 1, 100 do bounded_call(tick) end
  assert(not files[manual_path], "published an invalidated " .. change .. " scan")
  assert(table.concat(logs, "\n"):find("cancelled", 1, true), "missing cancellation diagnostic")
end
-- The same invalidation applies to live scans, which can retry with fresh context.
current, files, logs = large_fixture(false), {}, {}
current.live_export = true
reload(); bounded_call(tick)
current.session = 2
bounded_call(tick)
assert(files[live_path] == tombstone, "published a mixed-world live scan")
assert(table.concat(logs, "\n"):find("cancelled", 1, true))
now = now + 2
local restarted = finish_bounded(live_path)
assert(restarted:find('"sequence":0', 1, true) and restarted:find('world%-1:2:'))

-- A missing inventory late in the scan must discard earlier batches and recover.
current, files, logs = large_fixture(false), {}, {}
current.components[1020].Inventory = nil
reload(); bounded_call(command, {})
for _ = 1, 20 do bounded_call(tick) end
assert(not files[manual_path] and table.concat(logs, "\n"):find("Inventory 1020 is unavailable", 1, true))
current.components[1020].Inventory = inventory({{202, 17}})
bounded_call(command, {})
finish_bounded(manual_path)
read_limit = nil
io.stderr:write("Lua bounded scan checks passed: large manual/live worlds, late altar, expiring proxies/worlds, no partial publication, destination/disable and context cancellation\n")

-- Losing the selected altar or host after earlier batches must abort publication.
for _, missing in ipairs({"altar", "host"}) do
  current, files, logs = large_fixture(true), {}, {}
  reload(); bounded_call(command, {})
  -- Finish altar lookup and start reading containers, but leave several batches.
  for _ = 1, 4 do bounded_call(tick) end
  if missing == "altar" then current.components[60].BaseIdComponent.wasAbandoned = true
  else current.components[7].PlayerState = nil end
  for _ = 1, 20 do bounded_call(tick) end
  assert(not files[manual_path], "published after losing the " .. missing)
  assert(table.concat(logs, "\n"):find("unavailable", 1, true), "missing abort reason")
  current.components[60].BaseIdComponent.wasAbandoned = false
  current.components[7].PlayerState = {}
  bounded_call(command, {})
  finish_bounded(manual_path)
end

-- Selection and its error reporter can both fail without pausing any callback.
current, files, logs = large_fixture(true), {}, {}
current.entities = {7, 60}
reload()
bounded_call(key_pressed)
assert(window_def, "altar picker did not open")
current.save_throw, current.log_error = true, true
bounded_call(function(w) window_click(w, {kind = "click", key = "nearby"}) end)
assert(current.world_data == "altar:" .. base_id .. "\n", "failed save changed the selected source")
current.save_throw, current.log_error = nil, nil
bounded_call(function(w) window_click(w, {kind = "click", key = "nearby"}) end)
assert(current.world_data == "", "picker did not recover after save failure")

-- A picker from another world or selection cannot change the current source.
for _, change in ipairs({"token", "session", "selection"}) do
  current, files, logs = large_fixture(true), {}, {}
  current.entities = {7, 60}
  reload(); bounded_call(key_pressed)
  if change == "token" then current.token = "another-game"
  elseif change == "session" then current.session = 99
  else bounded_call(function(w) world_data(w, current.world_data) end) end
  bounded_call(function(w) window_click(w, {kind = "click", key = "nearby"}) end)
  assert(current.world_data == "altar:" .. base_id .. "\n", "stale picker changed the selected source")
  assert(table.concat(logs, "\n"):find("reopen the altar picker", 1, true), "missing stale-picker error")
  bounded_call(key_pressed)
  bounded_call(function(w) window_click(w, {kind = "click", key = "nearby"}) end)
  assert(current.world_data == "", "fresh picker did not recover")
end

-- Picking, selecting, and inspecting altars need the same bounds as exports.
current, files, logs = large_fixture(true), {}, {}
read_limit = 3000
reload(); window_def = nil
bounded_call(key_pressed)
assert(not window_def, "large picker scan was not batched")
for _ = 1, 20 do bounded_call(tick) end
assert(window_def and window_def.rows[2].button == base_id, "batched picker did not finish")
bounded_call(function(w) window_click(w, {kind = "click", key = base_id}) end)
assert(current.world_data == "altar:" .. base_id .. "\n", "selection failed in a large world")
replies, logs = {}, {}
bounded_call(altar_command, {})
for _ = 1, 20 do bounded_call(tick) end
local diagnostic_result = table.concat(replies, "\n") .. table.concat(logs, "\n")
assert(diagnostic_result:find("Altar diagnostics complete: 1 base entities", 1, true), diagnostic_result)
assert(next(reads) == nil, "altar operations must not read inventory")
read_limit = nil
io.stderr:write("Lua recovery checks passed: lost host/altar, throwing selection save and logger, stale pickers, bounded picker/selection/diagnostics\n")

-- Planner link: the link transport, every active altar in the snapshot, and the
-- commands the planner_link DLL renames into the export folder.
read_limit = nil
quiet_live = true
local link_path = emf.dir .. "\\export\\inventory-link.json"
local command_path = emf.dir .. "\\export\\link-command.txt"
local abandoned_id = "99999999-8888-7777-6666-555555555555"
local function altar(id, baseId, position, abandoned)
  current.entities[#current.entities + 1] = id
  current.positions[id] = position
  current.components[id] = {BaseIdComponent = {baseId = baseId, wasAbandoned = abandoned or false,
    buildZoneSize = {x = 0, y = 0, z = 0}},
    TriggerShape = {shape = 1, rangeX = 50, rangeY = 50, rangeZ = 50,
      offset = {localOffset = {x = 0, y = 0, z = 0}, worldOffset = {x = 0, y = 0, z = 0}}}}
end
current, files, logs = fixture(), {}, {}
current.entities = {7, 20, 21}
-- The far altar is listed first by ID but must sort after the nearer one.
altar(60, base_id, {10, 20, 2030.04})
altar(61, other_id, {13, 24, 30})
altar(62, abandoned_id, {10, 20, 31}, true)
current.live_export, current.live_transport = true, "link"
reload()
step(0, true)
local link_snapshot = files[link_path]
assert(files[live_path] == tombstone and files[api_path] == tombstone, "link mode must invalidate the other files")
assert(link_snapshot:find('"transport":"link"', 1, true) and link_snapshot:find(":link:", 1, true))
local altars_json = link_snapshot:match('"altars":(%b[])')
local listed = {}
for distance, id, name in altars_json:gmatch('{"distance":([%d.]+),"id":"([^"]+)","name":"([^"]+)"}') do
  listed[#listed + 1] = {tonumber(distance), id, name}
end
assert(#listed == 2, altars_json)
assert(listed[1][1] == 5 and listed[1][2] == other_id and listed[1][3] == "Altar at (13, 24, 30)", altars_json)
-- 2000.04 m rounds to one decimal place.
assert(listed[2][1] == 2000 and listed[2][2] == base_id and listed[2][3] == "Altar at (10, 20, 2030)", altars_json)

-- "sync" scans one second early; the next scan then waits a full interval again.
files[command_path] = "sync\n"
step(1, true)
assert(files[command_path] == nil, "a read command must be removed")
step(1, false); step(1, true)

-- Choosing a listed altar saves it like the F8 picker and changes the source at once.
local before_session = link_snapshot:match('"session":"([^"]+)"')
files[command_path] = "altar " .. base_id .. "\n"
step(1, true)
assert(current.world_data == "altar:" .. base_id .. "\n", "planner altar choice was not saved")
assert(files[link_path]:find('"base":{', 1, true) and files[link_path]:find(base_id, 1, true))
local altar_session = files[link_path]:match('"session":"([^"]+)"')
assert(altar_session ~= before_session, "a planner source change must start a new session")
assert(logs[#logs]:find("changed from the planner to Altar at (10, 20, 2030)", 1, true), logs[#logs])

-- Abandoned, unknown, malformed, and client-world commands change nothing and are not retried.
-- A long interval keeps scheduled heartbeats out of these checks.
current.live_interval = 60
step(1, true)
for _, command in ipairs({"altar " .. abandoned_id .. "\n", "altar 12345678-aaaa-bbbb-cccc-dddddddddddd\n",
  "altar " .. other_id, "rm -rf /\n", "sync\nsync\n"}) do
  files[command_path] = command
  step(1, false)
  assert(files[command_path] == nil and current.world_data == "altar:" .. base_id .. "\n", command)
  assert(logs[#logs]:find("Planner command failed", 1, true), logs[#logs])
end
current.server = false
files[command_path] = "altar nearby\n"
step(1, false)
assert(current.world_data == "altar:" .. base_id .. "\n" and logs[#logs]:find("Host a world", 1, true), logs[#logs])
current.server = true

-- "altar nearby" restores player-radius mode; the snapshot then has no base.
files[command_path] = "altar nearby\n"
step(1, true)
assert(current.world_data == "" and not files[link_path]:find('"base":', 1, true))
assert(files[link_path]:match('"session":"([^"]+)"') ~= altar_session)

-- Leaving link mode invalidates the link file before the folder heartbeat.
current.live_transport = "folder"
step(2, true)
assert(files[link_path] == tombstone)
io.stderr:write("Lua link checks passed: link transport and tombstones, sorted active altars, sync now, planner altar and radius choices, rejected commands\n")

-- Friends' backpacks: every other connected player's bag and action bar, wherever they
-- stand, only when the host turns it on. Their equipment is never read.
local function friends_fixture(on)
  local f = fixture()
  f.friend_backpacks = on
  f.entities = {7, 8, 9, 10, 11, 12, 20}
  f.character_names = {[8] = "Ember", [10] = ""}
  f.platform_names = {[9] = "steam_bjorn"}
  -- 8 stands 5 km away with an equipped backpack (Virtual link to a Generic row).
  f.components[8] = {PlayerState = {}, InventorySetup = setup({81, 82, 83}, {4, 2, 5})}
  f.positions[8] = {5010, 20, 30}
  f.components[81] = {Inventory = inventory({{101, 4}, {606, 1}})}
  f.components[82] = {Inventory = inventory({{909, 82}})}
  f.components[83] = {InventorySetup = setup({85}, {4})}
  f.components[85] = {Inventory = inventory({{101, 6}})}
  -- 9 and 10 stand beside the host; 9 has only a platform name, 10 has none.
  f.components[9] = {PlayerState = {}, InventorySetup = setup({91}, {4})}
  f.positions[9] = {10, 20, 30}
  f.components[91] = {Inventory = inventory({{202, 5}})}
  f.components[10] = {PlayerState = {}, InventorySetup = setup({}, {})}
  f.positions[10] = {10, 20, 30}
  -- 11 is still joining; 12 links an inventory that is not loaded. Neither stops the export.
  f.components[11] = {PlayerState = {}, InventorySetup = setup({111}, {4})}
  f.components[11].InventorySetup.isInitialized = false
  f.positions[11] = {10, 20, 30}
  f.components[12] = {PlayerState = {}, InventorySetup = setup({121}, {4})}
  f.positions[12] = {10, 20, 30}
  for _, id in ipairs({81, 85, 91, 121}) do f.allowed[id] = true end
  return f
end
current, files, timestamp = nil, {}, "2026-12-31T23:59:59Z"
local off_json, off_message = run(friends_fixture(nil))
assert(off_json and not off_json:find('"friend"', 1, true) and not off_json:find("backpack:8", 1, true), off_message)
assert(off_message:find("Exported host bag and 1 loaded", 1, true), off_message)
local friends_json, friends_message = run(friends_fixture(true))
assert(friends_json and friends_message:find("Exported host bag, 3 friends' bags and 1 loaded", 1, true), friends_message)
original_print((friends_json:gsub("\n$", "")))
io.stderr:write("Lua friends' backpack checks passed: opt-in setting, distance ignored, names, joining and unloaded players\n")
