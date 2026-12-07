-- Run via validate.py so Python also parses every exported JSON document independently.
local root = assert(arg[1], "pass the mod directory")
local original_print = print
local utc_date = os.date
local command, output, reply, opens, reads, current, files, last_path
local tick, in_callback, scans, logs = nil, false, 0, {}
local now = 1798761599
os.time = function() return now end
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
  return setmetatable(proxy, {
    __index = function(_, key)
      assert(value[key] ~= nil, "unknown ECS field " .. tostring(key))
      return readonly(value[key])
    end,
    __len = function() return #value end,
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
  for _, id in ipairs({7, 73, 74, 75, 76}) do
    c.components[id] = c.components[id] or {}
    c.components[id].Inventory = inventory({{909, 9000 + id}})
  end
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
  c.allowed = {[71] = true, [72] = true, [20] = true, [1020] = true, [21] = true, [1021] = true}
  return c
end

local world = {}
function world:is_server() assert(in_callback, "world read outside callback"); return current.server end
function world:get(component, id)
  assert(in_callback, "world read outside callback")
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

emf = setmetatable({
  dir = "C:\\Game\\emf\\mods\\planner_inventory",
  command = function(name, _, fn, options)
    assert(name == "export" and options == nil, "command must not be public")
    command = fn
  end,
  sender = function() return current.sender end,
  local_player = function() return current.host end,
  setting = function(key)
    if key == "live_export" then return current.live_export end
    if key == "live_transport" then return current.live_transport or "folder" end
    if key == "live_interval" then return current.live_interval or 2 end
    assert(key == "radius"); return current.radius
  end,
  on_tick = function(fn) tick = fn end,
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
  reply = function(text) reply = text end,
}, {__index = function(_, key) error("Unapproved emf API: " .. key) end})

io.open = function(path, mode)
  local live = path == emf.dir .. "\\export\\inventory-live.json" or path == emf.dir .. "\\export\\inventory-api.json"
  local generation = path == emf.dir .. "\\export\\inventory-live-generation.txt"
  assert(live or generation or path:match("^C:\\Game\\emf\\mods\\planner_inventory\\export\\inventory%-20261231T235959Z[%-0-9]*%.json$"), path)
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

dofile(root .. "/main.lua")
local function run(c, args, keep_files)
  current, output, reply, opens, reads = c, nil, nil, 0, {}
  if not keep_files then files = {} end
  in_callback = true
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
c.components[71].Inventory = inventory({}); c.components[72].Inventory = inventory({})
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
  assert(pcall(tick, world), "live callback escaped and would pause the mod")
  in_callback = false
  if expected then
    assert(output and output ~= tombstone and last_path == (current.live_transport == "api" and api_path or live_path), logs[#logs])
    assert(scans == before + 1, "heartbeat must scan exactly once")
    live_count = live_count + 1
    original_print((output:gsub("\n$", "")))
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
current.live_export = false; step(2, false); assert(opens == 2)
assert(files[live_path] == tombstone and files[api_path] == tombstone)
current.live_export = true
step(-20, false) -- wall clock rollback must rebase, not scan in a loop or wait for the old deadline
step(1, false); step(1, true)

-- Generation state cannot silently reuse a reload identity after permission/corruption failures.
reload(); current.generation_read_error = true; step(2, false); assert(opens == 2)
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
