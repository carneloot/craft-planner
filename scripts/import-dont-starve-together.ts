import { Schema } from 'effect'

import { GameData, type IngredientGroup } from '../src/domain/Recipe.ts'

// Pin the game-script mirror so refreshes are reviewable and reproducible.
const REVISION = '7694d4153717dcda97d4eb8ce59726c1f8fff0a0'
const SOURCE = `https://github.com/LetsStarveTogether/dst-scripts/tree/${REVISION}`
const RAW = `https://raw.githubusercontent.com/LetsStarveTogether/dst-scripts/${REVISION}`

const download = async (file: string) => {
	const response = await fetch(`${RAW}/${file}`)
	if (!response.ok) throw new Error(`${file}: HTTP ${response.status}`)
	return response.text()
}

const [recipes, strings, tuning, foods, warly, nonfoods, cooking] =
	await Promise.all(
		[
			'recipes.lua',
			'strings.lua',
			'tuning.lua',
			'preparedfoods.lua',
			'preparedfoods_warly.lua',
			'preparednonfoods.lua',
			'cooking.lua',
		].map(download)
	)
if (
	!recipes ||
	!strings ||
	!tuning ||
	!foods ||
	!warly ||
	!nonfoods ||
	!cooking
)
	throw new Error('Missing source files')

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
        local result = {id, product, config.numtogive or 1, tech,
            config.builder_tag or '', config.builder_skill or '', {}, {}}
        -- Manufactured proxies can produce random items rather than their named output.
        -- Transmutations would turn gathered resources into automatic crafting cycles.
        if config.manufactured or id:match('^transmute_')
            or (config.actionstr and config.actionstr:find('SHOP')) then return {} end
        for _, input in ipairs(inputs) do
            if input[1] == 'sculpting_material' then return {} end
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
        local name = assert(names[string.upper(name_id)], 'Missing output name: ' .. product)
        print(json({'name', product, name}))
        print(json(result))
        return {}
    end
    assert(load(recipe_source, 'recipes.lua', 't', env))()
    return names
end
`
const effigyCost = tuning.match(/EFFIGY_HEALTH_PENALTY\s*=\s*(\d+)/)?.[1]
if (!effigyCost) throw new Error('Missing health cost')
const quoteLua = (source: string) => `[====[${source}]====]`
const crockPotExtractor = await Bun.file(
	new URL('./import-dst-crock-pot.lua', import.meta.url)
).text()
const process = Bun.spawnSync(['lua5.4', '-'], {
	stdin: new TextEncoder().encode(
		`${extract}
${crockPotExtractor}
local names = extract(${quoteLua(recipes)}, ${quoteLua(strings)}, ${effigyCost})
extract_crock_pot(names, json, ${quoteLua(foods)}, ${quoteLua(warly)}, ${quoteLua(nonfoods)}, ${quoteLua(cooking)})`
	),
})
if (process.exitCode !== 0) throw new Error(process.stderr.toString())

const technologies: Record<string, string> = {
	NONE: '',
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
const items: Record<string, { name: string }> = {
	'stat:health': { name: 'Health' },
	'stat:sanity': { name: 'Sanity' },
	'stat:max-health': { name: 'Maximum health' },
	'stat:max-sanity': { name: 'Maximum sanity' },
}
type Row = [
	string,
	string,
	number,
	string,
	string,
	string,
	[string, number][],
	string[],
]
const rows: Row[] = []
const ingredientGroups: Record<string, IngredientGroup> = {}
for (const line of process.stdout.toString().trim().split('\n')) {
	const row = JSON.parse(line)
	if (row[0] === 'name') items[row[1]] = { name: row[2] }
	else if (row[0] === 'group')
		ingredientGroups[row[1]] = { mode: 'units', members: row[2] }
	else rows.push(row)
}
// Prefer ordinary recipes over character-only alternatives for the same product.
rows.sort(
	(a, b) => Number(Boolean(a[4] || a[5])) - Number(Boolean(b[4] || b[5]))
)
const game = {
	id: 'dont-starve-together',
	name: "Don't Starve Together",
	source: {
		name: "Don't Starve Together game scripts (Klei Entertainment)",
		url: SOURCE,
		license: 'Game data © Klei Entertainment. Unofficial fan project.',
	},
	importedAt: new Date().toISOString(),
	items,
	ingredientGroups,
	recipes: rows.map(([id, product, qty, tech, tag, skill, inputs, tools]) => ({
		id,
		output: { item: product, qty },
		inputs: inputs.map(([item, qty]) => {
			if (!items[item])
				throw new Error(`Missing ingredient name: ${item} in ${id}`)
			return { item, qty }
		}),
		stations: [
			...new Set(
				[
					technologies[tech] ?? title(tech),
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
	})),
}
Schema.decodeUnknownSync(GameData)(game)
await Bun.write(
	new URL('../public/games/dont-starve-together.json', import.meta.url),
	`${JSON.stringify(game, null, '\t')}\n`
)
console.log(
	`Imported ${game.recipes.length} recipes and ${Object.keys(items).length} items`
)
