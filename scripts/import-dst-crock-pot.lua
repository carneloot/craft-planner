-- Dishes without verified groups use one concrete four-slot combination.
-- Prefer the game's recipe cards; these examples cover dishes without cards.
local examples = {
	mandrakesoup = { { "mandrake", 1 }, { "carrot", 3 } },
	ratatouille = { { "carrot", 1 }, { "ice", 3 } },
	jammypreserves = { { "berries", 4 } },
	fruitmedley = { { "pomegranate", 3 }, { "twigs", 1 } }, -- Avoid a tie with Fist Full of Jam.
	waffles = { { "butter", 1 }, { "berries", 1 }, { "bird_egg", 2 } },
	monsterlasagna = { { "monstermeat", 2 }, { "berries", 2 } },
	unagi = { { "eel", 1 }, { "kelp", 1 }, { "carrot", 2 } },
	wetgoop = { { "nightmarefuel", 4 } },
	flowersalad = { { "cactus_flower", 1 }, { "carrot", 3 } },
	watermelonicle = { { "watermelon", 1 }, { "ice", 2 }, { "twigs", 1 } },
	potatotornado = { { "potato", 1 }, { "twigs", 2 }, { "berries", 1 } },
	mashedpotatoes = { { "potato", 2 }, { "garlic", 1 }, { "ice", 1 } },
	vegstinger = { { "asparagus", 1 }, { "carrot", 2 }, { "ice", 1 } },
	frozenbananadaiquiri = { { "cave_banana", 1 }, { "ice", 3 } },
	bananajuice = { { "cave_banana", 2 }, { "berries", 2 } },
	ceviche = { { "fishmeat", 2 }, { "ice", 2 } },
	salsa = { { "tomato", 1 }, { "onion", 1 }, { "ice", 2 } },
	seafoodgumbo = { { "eel", 3 }, { "berries", 1 } }, -- Lower meat value excludes Surf 'n' Turf.
	surfnturf = { { "fishmeat", 2 }, { "meat", 1 }, { "berries", 1 } },
	lobsterbisque = { { "wobster_sheller_land", 1 }, { "ice", 3 } },
	lobsterdinner = { { "wobster_sheller_land", 1 }, { "butter", 1 }, { "twigs", 2 } },
	barnaclepita = { { "barnacle", 1 }, { "carrot", 1 }, { "ice", 2 } },
	barnaclinguine = { { "barnacle", 2 }, { "carrot", 2 } },
	leafloaf = { { "plantmeat", 2 }, { "berries", 2 } },
	leafymeatburger = { { "plantmeat", 1 }, { "onion", 1 }, { "carrot", 1 }, { "berries", 1 } },
	leafymeatsouffle = { { "plantmeat", 2 }, { "honey", 2 } },
	shroomcake = { { "moon_cap", 1 }, { "red_cap", 1 }, { "blue_cap", 1 }, { "green_cap", 1 } },
	koalefig_trunk = { { "trunk_summer", 1 }, { "fig", 1 }, { "berries", 2 } },
	figatoni = { { "fig", 1 }, { "carrot", 2 }, { "berries", 1 } },
	frognewton = { { "fig", 1 }, { "froglegs", 1 }, { "berries", 2 } },
	justeggs = { { "bird_egg", 3 }, { "ice", 1 } },
	veggieomlet = { { "bird_egg", 1 }, { "carrot", 1 }, { "ice", 2 } },
	talleggs = { { "tallbirdegg", 1 }, { "carrot", 1 }, { "ice", 2 } },
	beefalotreat = { { "forgetmelots", 1 }, { "acorn", 1 }, { "twigs", 2 } },
	shroombait = { { "moon_cap", 2 }, { "monstermeat", 1 }, { "berries", 1 } },
	nightmarepie = { { "nightmarefuel", 2 }, { "potato", 1 }, { "onion", 1 } },
	glowberrymousse = { { "wormlight", 1 }, { "berries", 3 } },
	frogfishbowl = { { "froglegs", 2 }, { "fishmeat", 1 }, { "berries", 1 } },
	dragonchilisalad = { { "dragonfruit", 1 }, { "pepper", 1 }, { "berries", 2 } },
	gazpacho = { { "asparagus", 2 }, { "ice", 2 } },
	potatosouffle = { { "potato", 2 }, { "bird_egg", 1 }, { "berries", 1 } },
	monstertartare = { { "monstermeat", 2 }, { "berries", 2 } },
	freshfruitcrepes = { { "pomegranate", 1 }, { "berries", 1 }, { "butter", 1 }, { "honey", 1 } },
	bonesoup = { { "boneshard", 2 }, { "onion", 1 }, { "berries", 1 } },
	moqueca = { { "fishmeat", 1 }, { "onion", 1 }, { "tomato", 1 }, { "berries", 1 } },
	batnosehat = { { "batnose", 1 }, { "kelp", 1 }, { "goatmilk", 1 }, { "berries", 1 } },
	dustmeringue = { { "refined_dust", 1 }, { "berries", 3 } },
}

-- These groups are intentionally narrower than the game's food tags. Every mix
-- within each four-slot template must produce the same dish, without ties.
local groups = {
	["group:dst-berries"] = {
		name = "Berries (raw or cooked)",
		mode = "units",
		members = { "berries", "berries_cooked", "berries_juicy", "berries_juicy_cooked" },
	},
	["group:dst-berries-or-ice"] = {
		name = "Berries or Ice",
		mode = "units",
		members = { "berries", "berries_cooked", "berries_juicy", "berries_juicy_cooked", "ice" },
	},
	["group:dst-large-meat"] = {
		name = "Regular Meat (raw, cooked or dried)",
		mode = "units",
		members = { "meat", "cookedmeat", "meat_dried" },
	},
	["group:dst-hearty-meat"] = {
		name = "Meat or Monster Meat",
		members = { "meat", "cookedmeat", "meat_dried", "monstermeat", "cookedmonstermeat", "monstermeat_dried" },
	},
	["group:dst-meat"] = {
		name = "Meat, Monster Meat or Morsels",
		members = {
			"meat",
			"cookedmeat",
			"meat_dried",
			"monstermeat",
			"cookedmonstermeat",
			"monstermeat_dried",
			"smallmeat",
			"cookedsmallmeat",
			"smallmeat_dried",
		},
	},
	["group:dst-egg"] = { name = "Bird Egg (raw or cooked)", mode = "units", members = { "bird_egg", "bird_egg_cooked" } },
	["group:dst-pierogi-vegetable"] = {
		name = "Pierogi Vegetable",
		members = {
			"carrot",
			"carrot_cooked",
			"red_cap",
			"red_cap_cooked",
			"green_cap",
			"green_cap_cooked",
			"blue_cap",
			"blue_cap_cooked",
			"kelp",
			"kelp_cooked",
			"kelp_dried",
		},
	},
	["group:dst-dragonfruit"] = {
		name = "Dragon Fruit (raw or cooked)",
		members = { "dragonfruit", "dragonfruit_cooked" },
	},
	["group:dst-fish"] = {
		name = "Fish Meat or Eel (raw or cooked)",
		members = { "fishmeat", "fishmeat_cooked", "fishmeat_small", "fishmeat_small_cooked", "eel", "eel_cooked" },
	},
	["group:dst-corn"] = { name = "Corn (raw or cooked)", members = { "corn", "corn_cooked" } },
	["group:dst-pumpkin"] = { name = "Pumpkin (raw or cooked)", members = { "pumpkin", "pumpkin_cooked" } },
	["group:dst-birchnut"] = { name = "Birchnut (raw or roasted)", mode = "units", members = { "acorn", "acorn_cooked" } },
	["group:dst-dairy"] = { name = "Milk, Milky Whites or Butter", members = { "goatmilk", "milkywhites", "butter" } },
}

local grouped = {
	meatballs = { { "group:dst-hearty-meat", 1 }, { "group:dst-berries-or-ice", 3 } },
	perogies = {
		{ "group:dst-egg", 1 },
		{ "group:dst-meat", 1 },
		{ "group:dst-pierogi-vegetable", 1 },
		{ "group:dst-berries-or-ice", 1 },
	},
	bonestew = { { "group:dst-large-meat", 3 }, { "group:dst-berries-or-ice", 1 } },
	baconeggs = { { "group:dst-egg", 2 }, { "group:dst-large-meat", 1 }, { "group:dst-meat", 1 } },
	fishsticks = { { "group:dst-fish", 1 }, { "twigs", 1 }, { "group:dst-berries-or-ice", 2 } },
	fishtacos = { { "group:dst-fish", 1 }, { "group:dst-corn", 1 }, { "group:dst-berries-or-ice", 2 } },
	dragonpie = { { "group:dst-dragonfruit", 1 }, { "group:dst-berries-or-ice", 3 } },
	honeynuggets = { { "honey", 1 }, { "group:dst-meat", 1 }, { "group:dst-berries-or-ice", 2 } },
	honeyham = { { "honey", 1 }, { "group:dst-large-meat", 2 }, { "group:dst-berries-or-ice", 1 } },
	taffy = { { "honey", 3 }, { "group:dst-berries-or-ice", 1 } },
	pumpkincookie = { { "group:dst-pumpkin", 1 }, { "honey", 2 }, { "group:dst-berries-or-ice", 1 } },
	trailmix = { { "group:dst-birchnut", 2 }, { "group:dst-berries", 2 } },
	jellybean = { { "royal_jelly", 1 }, { "group:dst-berries-or-ice", 3 } },
	icecream = { { "group:dst-dairy", 1 }, { "honey", 1 }, { "ice", 2 } },
	voltgoatjelly = { { "lightninggoathorn", 1 }, { "honey", 2 }, { "group:dst-berries-or-ice", 1 } },
}

function extract_crock_pot(names, json, foods_source, warly_source, nonfoods_source, cooking_source)
	local env = {
		pairs = pairs,
		ipairs = ipairs,
		table = table,
		math = math,
		-- Nutrition and callback constants do not affect ingredient tests.
		TUNING = setmetatable({}, {
			__index = function()
				return 0
			end,
		}),
		FOODTYPE = setmetatable({}, {
			__index = function(_, key)
				return key
			end,
		}),
		STRINGS = { UI = { COOKBOOK = {} }, WET_PREFIX = {} },
	}
	local foods = assert(load(foods_source, "preparedfoods.lua", "t", env))()
	local warly = assert(load(warly_source, "preparedfoods_warly.lua", "t", env))()
	local nonfoods = assert(load(nonfoods_source, "preparednonfoods.lua", "t", env))()
	local modules = {
		tuning = {},
		preparedfoods = foods,
		preparedfoods_warly = warly,
		preparednonfoods = nonfoods,
		spicedfoods = {},
		-- No example uses a live ocean fish. Their individual tags are unnecessary.
		["prefabs/oceanfishdef"] = { fish = {} },
	}
	env.require = function(module)
		return assert(modules[module], module)
	end
	local cooking = assert(load(cooking_source, "cooking.lua", "t", env))()
	local aliases = {
		cookedmeat = "meat_cooked",
		cookedmonstermeat = "monstermeat_cooked",
		cookedsmallmeat = "smallmeat_cooked",
	}
	for id, group in pairs(groups) do
		print(json({ "name", id, group.name }))
		print(json({ "group", id, group.members, group.mode or "oneKind" }))
		for _, item in ipairs(group.members) do
			assert(cooking.ingredients[aliases[item] or item], "Unknown cooking ingredient: " .. item)
			print(json({ "name", item, assert(names[string.upper(item)], "Missing name: " .. item) }))
		end
	end

	local function emit(recipes, cooker, technology, character)
		local ids = {}
		for id in pairs(recipes) do
			ids[#ids + 1] = id
		end
		table.sort(ids)
		for _, id in ipairs(ids) do
			local recipe = recipes[id]
			local inputs = grouped[id] or (recipe.card_def and recipe.card_def.ingredients) or examples[id]
			assert(inputs, "Missing Crock Pot example: " .. id)
			local slots = {}
			for _, input in ipairs(inputs) do
				local item, qty = input[1], input[2]
				assert(qty > 0 and qty % 1 == 0, id)
				for _ = 1, qty do
					slots[#slots + 1] = groups[item] and groups[item].members or { item }
				end
			end
			assert(#slots == 4, "Expected four cooking slots: " .. id)
			local chosen = {}
			local function validate(slot)
				if slot <= #slots then
					for _, item in ipairs(slots[slot]) do
						chosen[slot] = aliases[item] or item
						validate(slot + 1)
					end
					return
				end
				local ingredients = { names = {}, tags = {} }
				for _, item in ipairs(chosen) do
					local data = assert(cooking.ingredients[item], "Unknown cooking ingredient: " .. item)
					ingredients.names[item] = (ingredients.names[item] or 0) + 1
					for tag, value in pairs(data.tags) do
						ingredients.tags[tag] = (ingredients.tags[tag] or 0) + value
					end
				end
				-- Check every mix, including different members in repeated group slots.
				local candidates = env.GetCandidateRecipes(cooker, ingredients)
				assert(
					#candidates == 1 and candidates[1].name == id,
					"Invalid or ambiguous combination for " .. id .. ": " .. table.concat(chosen, ", ")
				)
			end
			validate(1)
			for _, input in ipairs(inputs) do
				local group = groups[input[1]]
				local name = group and group.name or assert(names[string.upper(input[1])], "Missing name: " .. input[1])
				print(json({ "name", input[1], name }))
			end
			print(json({ "name", id, assert(names[string.upper(id)], "Missing dish name: " .. id) }))
			local station = grouped[id] and technology .. "_GROUPS" or technology
			print(json({ "crockpot:" .. id, id, recipe.stacksize or 1, station, character, "", inputs, {} }))
		end
	end
	emit(foods, "cookpot", "COOKPOT", "")
	emit(nonfoods, "cookpot", "COOKPOT", "")
	emit(warly, "portablecookpot", "PORTABLECOOKPOT", "masterchef")
	-- spicedfoods.lua generates these four variants of foods and Warly dishes,
	-- never nonfoods. It clears stacksize, so even Jellybeans season one at a time.
	for _, recipes in ipairs({ foods, warly }) do
		local ids = {}
		for id in pairs(recipes) do ids[#ids + 1] = id end
		table.sort(ids)
		for _, id in ipairs(ids) do
			for _, spice in ipairs({ "spice_garlic", "spice_sugar", "spice_chili", "spice_salt" }) do
				local product = id .. "_" .. spice
				local name = assert(names[string.upper(spice) .. "_FOOD"]):gsub("{food}", assert(names[string.upper(id)]))
				print(json({ "name", spice, assert(names[string.upper(spice)]) }))
				print(json({ "name", product, name }))
				print(json({ "season:" .. product, product, 1, "SEASONING", "masterchef", "", {{ id, 1 }, { spice, 1 }}, {} }))
			end
		end
	end
end
