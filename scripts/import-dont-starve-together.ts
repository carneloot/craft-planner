import { Console, DateTime, Effect, Schema, Stream } from 'effect'
import { ChildProcess, ChildProcessSpawner } from 'effect/process'

import { GameData, type IngredientGroup } from '../src/domain/Recipe.ts'
import {
	ImportError,
	readText,
	runImport,
	sourceClient,
	writeJson,
} from './lib/importer.ts'

// Pin the game-script mirror so refreshes are reviewable and reproducible.
const REVISION = '7694d4153717dcda97d4eb8ce59726c1f8fff0a0'
const SOURCE = `https://github.com/LetsStarveTogether/dst-scripts/tree/${REVISION}`
const RAW = `https://raw.githubusercontent.com/LetsStarveTogether/dst-scripts/${REVISION}`

// Lua evaluates loops, aliases and arithmetic without a partial Lua parser.
// The downloaded code only sees this data-only environment, with no IO or require.
const extract = String.raw`
local function json(value)
    if type(value) == "string" then
        return '"' .. value:gsub('[%z\1-\31\\"]', function(c)
            return string.format('\\u%04x', string.byte(c))
        end) .. '"'
    elseif type(value) == "number" then
        return tostring(value)
    end
    local entries = {}
    for _, entry in ipairs(value) do entries[#entries + 1] = json(entry) end
    return '[' .. table.concat(entries, ',') .. ']'
end

local function extract(recipe_source, string_source, effigy_cost)
    local names_source = assert(string_source:match('\n    NAMES =%s*(%b{})'))
    local names = assert(load('return ' .. names_source, 'names', 't', {}))()
    -- SetPrefabNameOverride in the corresponding prefabs uses these base names.
    local aliases = {
        winona_catapult_item = 'winona_catapult',
        winona_spotlight_item = 'winona_spotlight',
        winona_battery_low_item = 'winona_battery_low',
        winona_battery_high_item = 'winona_battery_high',
        wx78_drone_delivery_item = 'wx78_drone_delivery',
        wx78_drone_delivery_small_item = 'wx78_drone_delivery',
    }
    local env = {
        pairs = pairs, ipairs = ipairs, type = type, tostring = tostring,
        assert = assert, math = math,
        require = function() end,
        AllRecipes = {},
        RECIPETABS = {},
        STRINGS = { UI = { CRAFTING_STATION_FILTERS = {} } },
        TECH = setmetatable({}, { __index = function(_, key) return key end }),
        TECH_INGREDIENT = { SCULPTING = 'sculpting_material' },
        CHARACTER_INGREDIENT = {
            HEALTH = 'stat:health', SANITY = 'stat:sanity',
            MAX_SANITY = 'stat:max-sanity', MAX_HEALTH = 'stat:max-health',
        },
        TUNING = { EFFIGY_HEALTH_PENALTY = effigy_cost,
            SHADOWWAXWELL_SANITY_PENALTY = {
                SHADOWLUMBER = .2, SHADOWMINER = .2, SHADOWDIGGER = .2, SHADOWDUELIST = .35,
            },
        },
        NUM_HALLOWEEN_PUMPKINCARVERS = 3,
        Ingredient = function(item, qty) return {item, qty} end,
        Recipe = function() return {} end, -- Deprecated pre-refresh recipes.
        DeconstructRecipe = function() return {} end, -- Hammer returns are not crafts.
    }
    env.Recipe2 = function(id, inputs, tech, config)
        config = config or {}
        local product = config.product or id
        -- These proxies have fixed products. Mad Science experiments instead
        -- roll both the product and stack size, so cannot be exact recipes.
        if config.manufactured and not (id:match('^shellweaver_')
            or id:match('^hermitcrabtea_') or id:match('^wintercooking_')) then return {} end
        if id:match('^wintercooking_') then product = id:gsub('^wintercooking_', '') end
        local shop = config.actionstr and config.actionstr:find('SHOP')
        local explicit = (shop or id:match('^transmute_') or id:match('^shellweaver_')) and 1 or 0
        if id:match('^hermitcrabtea_') then tech = 'TEASHOP_' .. id:match('_(%d+)$')
        elseif config.actionstr == 'WANDERINGTRADERSHOP' then tech = 'WANDERINGTRADERSHOP'
        elseif shop and tech == 'LOST' then tech = config.actionstr end
        local result = {id, product, config.numtogive or 1, tech,
            config.builder_tag or '', config.builder_skill or '', {}, {}, explicit}
        for _, input in ipairs(inputs) do
            if input[1] == 'sculpting_material' then
                -- The technology level 2 is not two consumed blocks. The wheel
                -- transforms its one loaded block, plus the recipe's rocks.
                local base = id:gsub('_builder$', '')
                for _, material in ipairs({{'marble', 'marble'}, {'cutstone', 'stone'}, {'moonglass', 'moonglass'}}) do
                    local costs = {{material[1], 1}}
                    for _, cost in ipairs(inputs) do
                        if cost[1] ~= 'sculpting_material' then costs[#costs + 1] = cost end
                    end
                    local variant = {}
                    for key, value in pairs(config) do variant[key] = value end
                    variant.product = base .. '_' .. material[2]
                    variant.nameoverride = id
                    variant.display_prefix = names[string.upper(material[1])] .. ' '
                    env.Recipe2(id .. ':' .. material[2], costs, tech, variant)
                end
                return {}
            end
        end
        for _, input in ipairs(inputs) do
            assert(type(input[1]) == 'string' and type(input[2]) == 'number', id)
            if input[2] > 0 then
                table.insert(result[7], input)
            else
                table.insert(result[8], input[1]) -- Required tool, not consumed.
            end
        end
        for _, item in ipairs(inputs) do
            local name = names[string.upper(item[1])]
            if name then print(json({'name', item[1], name})) end
        end
        local name_id = config.nameoverride or aliases[product] or product
        if product:match('^carnivalgame_golf_shape_') then
            name_id = 'carnivalgame_golf_shape'
        end
        local name = names[string.upper(name_id)]
        if not name and product:match('_blueprint$') then
            local base = product:gsub('_blueprint$', '')
            name = assert(names[string.upper(base)], base) .. ' Blueprint'
        end
        name = (config.display_prefix or '') .. assert(name, 'Missing output name: ' .. product)
        print(json({'name', product, name}))
        print(json(result))
        return {}
    end
    assert(load(recipe_source, 'recipes.lua', 't', env))()

    -- Prefab replacement stages verified in the corresponding construction
    -- callbacks. Keep the original world entity in the chain, not just costs.
    local transitions = {
        {'multiplayer_portal_moonrock_constr', 'multiplayer_portal_moonrock'},
        {'mermthrone_construction', 'mermthrone'},
        {'hermithouse_construction1', 'hermithouse_construction2'},
        {'hermithouse_construction2', 'hermithouse_construction3'},
        {'hermithouse_construction3', 'hermithouse'},
        {'hermithouse', 'hermithouse2'},
        {'hermithotspring_constr', 'hermithotspring'},
        {'moon_device_construction1', 'moon_device_construction2'},
        {'moon_device_construction2', 'moon_device'},
        {'cotl_tabernacle_level1', 'cotl_tabernacle_level2'},
        {'cotl_tabernacle_level2', 'cotl_tabernacle_level3'},
        {'wagboss_robot_constructionsite', 'wagboss_robot'},
        {'vault_pillar_guard_constr', 'vault_pillar_guard_dormant'},
    }
    -- Construction prefabs inherit base display names in-game. Distinguish
    -- progress here so owned stages and intermediate targets are unambiguous.
    local stage_names = {
        multiplayer_portal_moonrock_constr = 'Celestial Portal (construction site)',
        mermthrone_construction = 'Royal Tapestry (construction site)',
        hermithouse_construction1 = 'Hermit Home (initial)',
        hermithouse_construction2 = 'Hermit Home (upgrade 1)',
        hermithouse_construction3 = 'Hermit Home (upgrade 2)',
        hermithouse2 = "Pearl's Place (final upgrade)",
        hermithotspring_constr = 'Hot Spring (construction site)',
        vault_pillar_guard_dormant = 'Ancient Guard Tower (dormant)',
    }
    for id, name in pairs(stage_names) do names[string.upper(id)] = name end
    env.Recipe2('construction:portal-plan', {
        {'multiplayer_portal', 1}, {'multiplayer_portal_moonrock_constr_plans', 1},
    }, 'CONSTRUCTION', {product = 'multiplayer_portal_moonrock_constr'})
    for _, pair in ipairs(transitions) do
        local inputs = {{pair[1], 1}}
        for _, cost in ipairs(assert(env.CONSTRUCTION_PLANS[pair[1]], pair[1])) do
            inputs[#inputs + 1] = cost
        end
        env.Recipe2('construction:' .. pair[1], inputs, 'CONSTRUCTION', {product = pair[2]})
    end
    return names
end

-- Curated fixed cookable/dryable products from prefabs at REVISION above.
-- Keep native inputs separate so the planner can choose alternate sources.
local function extract_processing(names, json, tuning_source, num_trinkets)
    local function recipe(method, input, output, technology, explicit, qty)
        for _, item in ipairs({input, output}) do
            print(json({'name', item, assert(names[string.upper(item)], 'Missing processing name: ' .. item)}))
        end
        print(json({method .. ':' .. input, output, qty or 1,
            technology or (method == 'cook' and 'FIRE' or 'DRYING'), '', '', {{input, 1}}, {}, explicit or 0}))
    end
    local function group(id, label, members, mode)
        if #members == 1 then return members[1] end
        names[string.upper(id)] = label
        print(json({'name', id, label}))
        for _, item in ipairs(members) do
            print(json({'name', item, assert(names[string.upper(item)], 'Missing group member: ' .. item)}))
        end
        print(json({'group', id, members, mode or 'oneKind'}))
        return id
    end

    -- prefabs/veggies.lua: MakeVeggie; all fresh vegetables cook to *_cooked.
    local vegetables = {
        'cave_banana', 'carrot', 'corn', 'pumpkin', 'eggplant', 'durian',
        'pomegranate', 'dragonfruit', 'berries', 'berries_juicy', 'fig',
        'cactus_meat', 'watermelon', 'kelp', 'tomato', 'potato', 'asparagus',
        'onion', 'garlic', 'pepper',
    }
    local seedless = {berries=true, cave_banana=true, cactus_meat=true,
        berries_juicy=true, fig=true, kelp=true}
    for _, item in ipairs(vegetables) do
        recipe('cook', item, item .. '_cooked')
        if not seedless[item] then recipe('cook', item .. '_seeds', 'seeds_cooked') end
    end

    -- prefabs/meats.lua, then the individual food/creature prefabs.
    local cooking = {
        {'meat', 'cookedmeat'}, {'monstermeat', 'cookedmonstermeat'},
        {'smallmeat', 'cookedsmallmeat'}, {'humanmeat', 'humanmeat_cooked'},
        {'drumstick', 'drumstick_cooked'}, {'fishmeat', 'fishmeat_cooked'},
        {'fishmeat_small', 'fishmeat_small_cooked'}, {'batwing', 'batwing_cooked'},
        {'plantmeat', 'plantmeat_cooked'}, {'barnacle', 'barnacle_cooked'},
        {'batnose', 'batnose_cooked'}, {'mitegland', 'mitegland_cooked'},
        {'froglegs', 'froglegs_cooked'}, {'eel', 'eel_cooked'}, {'fish', 'fish_cooked'},
        {'bird_egg', 'bird_egg_cooked'}, {'tallbirdegg', 'tallbirdegg_cooked'},
        {'tallbirdegg_cracked', 'tallbirdegg_cooked'},
        {'trunk_summer', 'trunk_cooked'}, {'trunk_winter', 'trunk_cooked'},
        {'red_cap', 'red_cap_cooked'}, {'green_cap', 'green_cap_cooked'},
        {'blue_cap', 'blue_cap_cooked'}, {'moon_cap', 'moon_cap_cooked'},
        {'acorn', 'acorn_cooked'}, {'seeds', 'seeds_cooked'},
        {'mandrake', 'cookedmandrake'},
        {'rock_avocado_fruit_ripe', 'rock_avocado_fruit_ripe_cooked'},
        {'ancientfruit_nightvision', 'ancientfruit_nightvision_cooked'},
        {'pondfish', 'fishmeat_small_cooked'}, {'pondeel', 'eel_cooked'},
        {'lightcrab', 'fishmeat_small_cooked'}, {'mole', 'cookedsmallmeat'},
        {'carrat', 'plantmeat_cooked'},
        {'crow', 'cookedsmallmeat'}, {'robin', 'cookedsmallmeat'},
        {'robin_winter', 'cookedsmallmeat'}, {'canary', 'cookedsmallmeat'},
        {'puffin', 'cookedsmallmeat'},
        {'wobster_sheller_land', 'wobster_sheller_dead_cooked'},
        {'wobster_sheller_dead', 'wobster_sheller_dead_cooked'},
    }
    for _, pair in ipairs(cooking) do recipe('cook', pair[1], pair[2]) end

    -- prefabs/oceanfish.lua uses the cooking_product in prefabs/oceanfishdef.lua.
    -- Popperfish and Corn Cod cook to Popcorn; Bloomfin/Tenderloin to Leafy Meat.
    for i = 1, 9 do
        local product = i == 5 and 'corn_cooked'
            or (i == 6 or i == 7) and 'plantmeat_cooked' or 'fishmeat_small_cooked'
        recipe('cook', 'oceanfish_small_' .. i .. '_inv', product)
    end
    for i = 1, 9 do
        recipe('cook', 'oceanfish_medium_' .. i .. '_inv', i == 5 and 'corn_cooked' or 'fishmeat_cooked')
    end

    -- prefabs/meats.lua, froglegs.lua, fish.lua, eel.lua, veggies.lua.
    local drying = {
        {'meat', 'meat_dried'}, {'monstermeat', 'monstermeat_dried'},
        {'smallmeat', 'smallmeat_dried'}, {'humanmeat', 'humanmeat_dried'},
        {'drumstick', 'smallmeat_dried'}, {'batwing', 'smallmeat_dried'},
        {'batnose', 'smallmeat_dried'}, {'froglegs', 'smallmeat_dried'},
        {'fishmeat', 'fishmeat_dried'}, {'fishmeat_small', 'fishmeat_small_dried'},
        {'fish', 'fishmeat_small_dried'}, {'eel', 'fishmeat_small_dried'},
        {'kelp', 'kelp_dried'},
        -- Each corresponding plant prefab defines its dryable product.
        {'petals', 'petals_dried'}, {'petals_evil', 'petals_evil_dried'},
        {'foliage', 'foliage_dried'}, {'moon_tree_blossom', 'moon_tree_blossom_dried'},
        {'succulent_picked', 'succulent_picked_dried'}, {'firenettles', 'firenettles_dried'},
        {'tillweed', 'tillweed_dried'}, {'forgetmelots', 'forgetmelots_dried'},
    }
    for _, pair in ipairs(drying) do recipe('dry', pair[1], pair[2]) end

    -- birdcage.lua: one fresh crop produces its matching seed; a normal bird
    -- converts edible MEAT to an egg. Keep conversions opt-in for food plans.
    for _, item in ipairs(vegetables) do
        if not seedless[item] then recipe('bird', item, item .. '_seeds', 'BIRDCAGE', 1) end
    end
    local bird_meats = {
        'meat', 'cookedmeat', 'meat_dried',
        'monstermeat', 'cookedmonstermeat', 'monstermeat_dried',
        'smallmeat', 'cookedsmallmeat', 'smallmeat_dried',
        'humanmeat', 'humanmeat_cooked', 'humanmeat_dried',
        'drumstick', 'drumstick_cooked', 'batwing', 'batwing_cooked',
        'plantmeat', 'plantmeat_cooked', 'barnacle', 'barnacle_cooked',
        'fishmeat', 'fishmeat_cooked', 'fishmeat_dried',
        'fishmeat_small', 'fishmeat_small_cooked', 'fishmeat_small_dried',
        'batnose', 'batnose_cooked', 'mitegland', 'mitegland_cooked',
    }
    for _, item in ipairs(bird_meats) do recipe('bird', item, 'bird_egg', 'BIRDCAGE', 1) end
    recipe('ferment', 'soil_amender', 'soil_amender_fermented', 'FERMENTATION')

    -- pigking.lua consumes one offering and returns its prefab's goldvalue.
    -- Group only equal yields; trinkets.lua defaults unlisted values to three.
    local gold_values = assert(load('return ' .. assert(tuning_source:match('GOLD_VALUES%s*=%s*(%b{})')),
        'gold_values', 't', {}))()
    local gold_inputs = {}
    local function gold(item, qty)
        gold_inputs[qty] = gold_inputs[qty] or {}
        table.insert(gold_inputs[qty], item)
    end
    local antlion_inputs = {'bird_egg'}
    for i = 1, num_trinkets do
        local item = 'trinket_' .. i
        gold(item, gold_values.TRINKETS[i] or 3)
        antlion_inputs[#antlion_inputs + 1] = item
    end
    -- meats.lua's common constructor sets MEAT; these six prefabs override it.
    local no_gold = {humanmeat=true, humanmeat_cooked=true,
        monstermeat=true, cookedmonstermeat=true, barnacle=true, barnacle_cooked=true}
    for _, item in ipairs(bird_meats) do
        if not no_gold[item] then gold(item, gold_values.MEAT) end
    end
    for _, item in ipairs({'fish', 'pondfish', 'bird_egg', 'bird_egg_cooked',
        'pigskin', 'manrabbit_tail', 'slurper_pelt', 'trunk_summer', 'trunk_winter',
        'trunk_cooked', 'wobster_sheller_dead', 'wobster_sheller_dead_cooked'}) do
        gold(item, gold_values.MEAT * (item == 'manrabbit_tail' and 2 or 1))
    end
    for _, item in ipairs({'eel', 'pondeel'}) do gold(item, gold_values.RAREMEAT) end
    for _, size in ipairs({'small', 'medium'}) do
        for i = 1, 9 do gold('oceanfish_' .. size .. '_' .. i .. '_inv', gold_values.MEAT) end
    end
    gold('antliontrinket', gold_values.ANTLION)
    gold('cotl_trinket', gold_values.COTL_TRINKET)
    gold('hermithouse_ornament', gold_values.HERMITHOUSE_ORNAMENT)
    for _, style in ipairs({'war', 'doll', 'festive', 'nature', 'robot', 'ice', 'formal', 'victorian', 'beast'}) do
        gold('yotb_beefalo_doll_' .. style, gold_values.YOTB_BEEFALO_DOLL)
    end
    local guard_gold = assert(tonumber(tuning_source:match('VAULT_PILLAR_GUARD_PIECE_GOLD_VALUE%s*=%s*(%d+)')))
    for i = 1, 3 do
        local item = 'vault_pillar_guard_piece_' .. i
        gold(item, guard_gold)
        antlion_inputs[#antlion_inputs + 1] = item
    end
    -- pairs order is unspecified, so sort tiers for reproducible recipe choices.
    local yields = {}
    for qty in pairs(gold_inputs) do yields[#yields + 1] = qty end
    table.sort(yields)
    for _, qty in ipairs(yields) do
        local input = group('group:dst-pig-king-gold-' .. qty,
            'Pig King offering (' .. qty .. ' Gold Nuggets)', gold_inputs[qty])
        recipe('pigking', input, 'goldnugget', 'PIGKING', 1, qty)
    end
    -- antlion.lua: positive rocktribute AND goldvalue produce one Desert Stone.
    -- Beach Toy and Red Crown instead award blueprints; Thermal Stones can fight.
    local offerings = group('group:dst-antlion-offerings', 'Antlion offering', antlion_inputs)
    recipe('antlion', offerings, 'townportaltalisman', 'ANTLION', 1)

    -- pigman.lua: only VEGGIE food makes Manure, not RAW foods such as Acorns.
    local pig_food = {'petals', 'petals_evil', 'foliage'}
    for _, item in ipairs(vegetables) do
        pig_food[#pig_food + 1] = item
        pig_food[#pig_food + 1] = item .. '_cooked'
    end
    local feed = group('group:dst-pig-food', 'Pig vegetable or petals', pig_food)
    recipe('feedpig', feed, 'poop', 'PIGFEEDING', 1)

    -- compostingbin.lua accepts two edible/forced compostables per Compost.
    -- Include verified food types and forced compostables, excluding banned types.
    local compostables = {'cutgrass', 'twigs', 'petals', 'petals_evil'}
    for _, item in ipairs(vegetables) do
        compostables[#compostables + 1] = item
        compostables[#compostables + 1] = item .. '_cooked'
    end
    for _, item in ipairs(bird_meats) do compostables[#compostables + 1] = item end
    -- Append substitutions so existing plans keep their default crafted member.
    for _, item in ipairs({'hambat', 'log', 'cutreeds', 'foliage', 'seeds', 'seeds_cooked',
        'pinecone', 'twiggy_nut', 'palmcone_seed', 'acorn', 'acorn_cooked', 'spoiled_food', 'rottenegg'}) do
        compostables[#compostables + 1] = item
    end
    for _, item in ipairs(vegetables) do
        if not seedless[item] then compostables[#compostables + 1] = item .. '_seeds' end
    end
    local compost_group = group('group:dst-compostables', 'Compostable plant or food', compostables, 'units')
    print(json({'name', 'compost', assert(names.COMPOST)}))
    print(json({'compost', 'compost', 1, 'COMPOSTING', '', '', {{compost_group, 2}}, {}}))
end
`
const quoteLua = (source: string) => `[====[${source}]====]`

const technologies: Record<string, string> = {
	NONE: '',
	FIRE: 'Fire',
	DRYING: 'Drying Rack',
	CONSTRUCTION: 'World construction (empty site; previous stage required)',
	SEWING: 'Sewing Machine (Year of the Beefalo)',
	SEASONING: 'Portable Seasoning Station',
	BIRDCAGE: 'Birdcage (normal bird)',
	FERMENTATION: 'Passive fermentation (growth time required)',
	COMPOSTING: 'Composting Bin',
	PIGKING: 'Pig King (not Wurt; gold reward only)',
	ANTLION: 'Antlion (summer; peaceful; reward cooldown)',
	PIGFEEDING: 'Feed a pig (vegetables; feeding cooldown)',
	HERMITCRABSHOP_ONE: 'Pearl shop (friendship 1)',
	HERMITCRABSHOP_THREE: 'Pearl shop (friendship 3)',
	HERMITCRABSHOP_FIVE: 'Pearl shop (friendship 5)',
	HERMITCRABSHOP_SEVEN: 'Pearl shop (friendship 7)',
	HERMITCRABSHOP: 'Pearl shop (final house upgrade)',
	TEASHOP_1: 'Pearl tea shop (level 1)',
	TEASHOP_2: 'Pearl tea shop (level 2)',
	TEASHOP_3: 'Pearl tea shop (level 3)',
	SHELLWEAVER_ONE: 'Shellweaver (level 1)',
	SHELLWEAVER_THREE: 'Shellweaver (level 3)',
	RABBITKINGSHOP_TWO: 'Rabbit King shop',
	WANDERINGTRADERSHOP: 'Wandering Trader (limited stock)',
	CARNIVAL_HOSTSHOP_ONE: 'Cawnival host (event shop)',
	CARNIVAL_HOSTSHOP_THREE: 'Cawnival host (event shop, tier 3)',
	CARNIVAL_PRIZESHOP_ONE: 'Cawnival prize booth (event shop)',
	WINTERSFEASTCOOKING_ONE: "Masonry Oven (Winter's Feast)",
	COOKPOT: 'Crock Pot (example combination)',
	PORTABLECOOKPOT: 'Portable Crock Pot (example combination)',
	COOKPOT_GROUPS: 'Crock Pot (ingredient groups)',
	PORTABLECOOKPOT_GROUPS: 'Portable Crock Pot (ingredient groups)',
	LOST: 'Blueprint / special unlock',
	SCIENCE_ONE: 'Science Machine',
	SCIENCE_TWO: 'Alchemy Engine',
	SCIENCE_THREE: 'Science level 3',
	MAGIC_TWO: 'Prestihatitator',
	MAGIC_THREE: 'Shadow Manipulator',
	ANCIENT_TWO: 'Broken Ancient Pseudoscience Station',
	ANCIENT_FOUR: 'Ancient Pseudoscience Station',
	CELESTIAL_ONE: 'Celestial Orb',
	CELESTIAL_THREE: 'Celestial Altar',
	SEAFARING_ONE: 'Think Tank',
	SEAFARING_TWO: 'Think Tank',
	FISHING_ONE: 'Tackle Receptacle',
	FOODPROCESSING_ONE: 'Portable Grinding Mill',
	BOOKCRAFT_ONE: 'Bookcase',
	ROBOTMODULECRAFT_ONE: 'WX-78',
	SPIDERCRAFT_ONE: 'Webber',
	LUNARFORGING_TWO: 'Brightsmithy',
	SHADOWFORGING_TWO: 'Shadowcraft Plinth',
	CARPENTRY_TWO: 'Sawhorse',
	CARPENTRY_THREE: 'Sawhorse',
	TURFCRAFTING_TWO: 'Terra Firma Tamper',
	MASHTURFCRAFTING_TWO: 'Terra Firma Tamper',
	CARTOGRAPHY_TWO: "Cartographer's Desk",
	SCULPTING_ONE: "Potter's Wheel",
	ORPHANAGE_ONE: 'Rock Den',
	WAGPUNK_WORKSTATION_TWO: 'Notional Fabricator',
	VAULT_REFINE_ONE: 'Sanctum Smithy',
	PERDOFFERING_ONE: 'Gobbler Shrine',
	PERDOFFERING_THREE: 'Gobbler Shrine',
	WARGOFFERING_THREE: 'Varg Shrine',
	PIGOFFERING_THREE: 'Pig Shrine',
	CARRATOFFERING_THREE: 'Carrat Shrine',
	BEEFOFFERING_THREE: 'Beefalo Shrine',
	CATCOONOFFERING_THREE: 'Catcoon Shrine',
	RABBITOFFERING_THREE: 'Bunnyman Shrine',
	DRAGONOFFERING_THREE: 'Dragonfly Shrine',
	WORMOFFERING_THREE: 'Depths Worm Shrine',
	KNIGHTOFFERING_THREE: 'Clockwork Knight Shrine',
	CARNIVAL_GOLFPROPS_ONE: 'Cawnival mini-golf',
	WINTERS_FEAST: "Winter's Feast event",
	HALLOWED_NIGHTS: 'Hallowed Nights event',
	YOTP: 'Year of the Pig event',
	YOTC: 'Year of the Carrat event',
	YOTB: 'Year of the Beefalo event',
	YOT_CATCOON: 'Year of the Catcoon event',
	YOTR: 'Year of the Bunnyman event',
	YOTD: 'Year of the Dragonfly event',
	YOTS: 'Year of the Depths Worm event',
	YOTH: 'Year of the Knight event',
}
const characters: Record<string, string> = {
	pyromaniac: 'Willow',
	ghostlyfriend: 'Wendy',
	elixirbrewer: 'Wendy',
	masterchef: 'Warly',
	professionalchef: 'Warly',
	merm_builder: 'Wurt',
	werehuman: 'Woodie',
	cancarveboards: 'Woodie',
	valkyrie: 'Wigfrid',
	battlesinger: 'Wigfrid',
	pebblemaker: 'Walter',
	pinetreepioneer: 'Walter',
	bookbuilder: 'Wickerbottom',
	clockmaker: 'Wanda',
	balloonomancer: 'Wes',
	upgrademoduleowner: 'WX-78',
	shadowmagic: 'Maxwell',
	plantkin: 'Wormwood',
	spiderwhisperer: 'Webber',
	strongman: 'Wolfgang',
	handyperson: 'Winona',
	portableengineer: 'Winona',
}
const title = (value: string) =>
	value
		.toLowerCase()
		.split('_')
		.map((word) => word.charAt(0).toUpperCase() + word.slice(1))
		.join(' ')
type Row = [
	string,
	string,
	number,
	string,
	string,
	string,
	[string, number][],
	string[],
	number?,
]

const program = Effect.gen(function* () {
	const client = yield* sourceClient(
		RAW,
		"craft-planner/0.1 (Don't Starve Together importer)"
	)
	const download = (file: string) =>
		client.get(file).pipe(Effect.flatMap((response) => response.text))

	const [
		recipes,
		strings,
		tuning,
		foods,
		warly,
		nonfoods,
		cooking,
		costumes,
		constants,
	] = yield* Effect.forEach(
		[
			'recipes.lua',
			'strings.lua',
			'tuning.lua',
			'preparedfoods.lua',
			'preparedfoods_warly.lua',
			'preparednonfoods.lua',
			'cooking.lua',
			'yotb_costumes.lua',
			'constants.lua',
		],
		download,
		{ concurrency: 'unbounded' }
	)
	if (
		!recipes ||
		!strings ||
		!tuning ||
		!foods ||
		!warly ||
		!nonfoods ||
		!cooking ||
		!costumes ||
		!constants
	)
		return yield* new ImportError({ message: 'Missing source files' })

	const effigyCost = tuning.match(/EFFIGY_HEALTH_PENALTY\s*=\s*(\d+)/)?.[1]
	if (!effigyCost)
		return yield* new ImportError({ message: 'Missing health cost' })
	const numTrinkets = constants.match(/NUM_TRINKETS\s*=\s*(\d+)/)?.[1]
	if (!numTrinkets)
		return yield* new ImportError({ message: 'Missing trinket count' })
	const crockPotExtractor = yield* readText(
		new URL('./import-dst-crock-pot.lua', import.meta.url)
	)
	const script = `${extract}
${crockPotExtractor}
local names = extract(${quoteLua(recipes)}, ${quoteLua(strings)}, ${effigyCost})
extract_crock_pot(names, json, ${quoteLua(foods)}, ${quoteLua(warly)}, ${quoteLua(nonfoods)}, ${quoteLua(cooking)})
extract_processing(names, json, ${quoteLua(tuning)}, ${numTrinkets})
local costumes = assert(load(${quoteLua(costumes)}, 'yotb_costumes.lua', 't', {pairs=pairs, string=string, TUNING={}}))().costumes
-- Enumerate the ten unordered three-fragment combinations and use the game's
-- predicates to admit only unique, valid sewing products.
for a = 0, 3 do
    for b = 0, 3-a do
        local counts = {a, b, 3-a-b}
        local ingredients, inputs, matches = {}, {}, {}
        for i, qty in ipairs(counts) do
            if qty > 0 then
                local item = 'yotb_pattern_fragment_' .. i
                ingredients[item] = qty
                inputs[#inputs + 1] = {item, qty}
                print(json({'name', item, assert(names[string.upper(item)])}))
            end
        end
        for _, costume in pairs(costumes) do
            if costume.test(ingredients) then matches[#matches + 1] = costume.prefab_name end
        end
        assert(#matches <= 1, 'Ambiguous sewing combination')
        if #matches == 1 then
            local product = matches[1]
            print(json({'name', product, assert(names[string.upper(product)])}))
            print(json({'sew:' .. product, product, 1, 'SEWING', '', '', inputs, {}}))
        end
    end
end`
	const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
	const lua = yield* Effect.scoped(
		Effect.gen(function* () {
			const handle = yield* spawner.spawn(
				ChildProcess.make('lua5.4', ['-'], {
					stdin: Stream.make(new TextEncoder().encode(script)),
				})
			)
			return yield* Effect.all(
				{
					stdout: Stream.mkString(Stream.decodeText(handle.stdout)),
					stderr: Stream.mkString(Stream.decodeText(handle.stderr)),
					exitCode: handle.exitCode,
				},
				{ concurrency: 'unbounded' }
			)
		})
	)
	if (lua.exitCode !== 0) return yield* new ImportError({ message: lua.stderr })

	const items: Record<string, { name: string }> = {
		'stat:health': { name: 'Health' },
		'stat:sanity': { name: 'Sanity' },
		'stat:max-health': { name: 'Maximum health' },
		'stat:max-sanity': { name: 'Maximum sanity' },
	}
	const rows: Row[] = []
	const ingredientGroups: Record<string, IngredientGroup> = {}
	for (const line of lua.stdout.trim().split('\n')) {
		const row = JSON.parse(line)
		if (row[0] === 'name') items[row[1]] = { name: row[2] }
		else if (row[0] === 'group')
			ingredientGroups[row[1]] = { mode: row[3], members: row[2] }
		else rows.push(row)
	}
	// Preserve gathered resources and prefer ordinary crafts over special options.
	rows.sort(
		(a, b) =>
			(a[8] ?? 0) - (b[8] ?? 0) ||
			Number(Boolean(a[4] || a[5])) - Number(Boolean(b[4] || b[5]))
	)
	const gameRecipes = []
	for (const [
		id,
		product,
		qty,
		tech,
		tag,
		skill,
		inputs,
		tools,
		explicit,
	] of rows) {
		for (const [item] of inputs)
			if (!items[item])
				return yield* new ImportError({
					message: `Missing ingredient name: ${item} in ${id}`,
				})
		gameRecipes.push({
			id,
			...(explicit ? { explicitOnly: true } : {}),
			output: { item: product, qty },
			inputs: inputs.map(([item, qty]) => ({ item, qty })),
			stations: [
				...new Set(
					[
						tech === 'FIRE' || tech === 'DRYING' || tech === 'BIRDCAGE'
							? `${technologies[tech]} (from ${items[inputs[0]![0]]!.name})`
							: (technologies[tech] ?? title(tech)),
						tag ? (characters[tag] ?? title(tag)) : '',
						skill
							? `${skill.startsWith('wathgrithr_') ? 'Wigfrid' : title(skill.split('_')[0]!)} skill: ${skill}`
							: '',
						...tools.map(
							(item) => `Requires ${items[item]?.name ?? item} (not consumed)`
						),
					].filter(Boolean)
				),
			],
		})
	}
	// Lua visits tables in random order, so sort by ID to keep the file stable.
	const byId = <A>(record: Record<string, A>) =>
		Object.fromEntries(
			Object.entries(record).sort(([a], [b]) => a.localeCompare(b, 'en'))
		)
	const game = yield* Schema.decodeUnknownEffect(GameData)({
		id: 'dont-starve-together',
		name: "Don't Starve Together",
		source: {
			name: "Don't Starve Together game scripts (Klei Entertainment)",
			url: SOURCE,
			license: 'Game data © Klei Entertainment. Unofficial fan project.',
		},
		importedAt: DateTime.formatIso(yield* DateTime.now),
		items: byId(items),
		ingredientGroups: byId(ingredientGroups),
		recipes: gameRecipes,
	})
	yield* writeJson(
		new URL('../public/games/dont-starve-together.json', import.meta.url),
		GameData,
		game
	)

	yield* Console.log(
		`Imported ${game.recipes.length} recipes and ${Object.keys(items).length} items`
	)
})

runImport(program)
