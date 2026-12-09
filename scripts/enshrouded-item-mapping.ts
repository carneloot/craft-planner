/** Wiki page titles that differ from build 1287369's English item labels.
 * Values are catalog internal names, never guessed numeric IDs.
 * Plant-pot size/shape is significant: the game reuses labels such as "Fern".
 */
export const wikiItems: Record<string, string> = {
	'Aloe Plant Pot': 'Flower_Pot_Medium_Aloe',
	'Alpine Rose Pot': 'Flower_Pot_Round_Large_Alpinrose',
	'Aureolin Plant Pot': 'Flower_Pot_Medium_StJohnswort',
	'Bamboo Plant Pot': 'Flower_Pot_Medium_Bamboo',
	'Banana Plant Pot': 'Flower_Pot_Round_Large_Banana',
	Beehive: 'Prop_Production_T4_Beehive',
	'Big Bronze Statue Snake': 'Prop_Decoration_T4_Statue_Snake',
	'Big furry straw mat': 'Prop_Decoration_Comfort_T3_Floor_FurStraw_big',
	'Big straw mat': 'Prop_Decoration_Comfort_T1_Floor_Plantfibre_big',
	'Boar At Home': 'Prop_Decoration_Comfort_T4_Wall_Painting_7',
	'Calla Luna Plant Pot': '_Flower_Pot_Medium_T3_NightFlower',
	'Capybara Food Bait': 'Food_T6_Capybara_Bait',
	'Chamomile Plant Pot': 'Flower_Pot_Medium_Chamomile',
	'Crestflame Boots': 'Armor_T7_Warrior_Tank_Boots',
	// Cargo _pageName is "Diamond Wall Emblem I" despite this CraftedItem.
	'Diamond Wall Emblem (Swords)': 'Prop_Decoration_T4_WallEmblem_Diamond_01',
	"Diver's Endurance Flask":
		'Consumable_Potion_Flask_SwimSprintStaminaReductionMod_T6',
	'Daylily Plant Pot': 'Flower_Pot_Round_Large_Daylily',
	'Epic Fishing Bait': 'Material_T6_04EPIC_FishingBait_Improved',
	'Ethereal Plane': 'Ward_T4',
	'Fern Pot': 'Empty_Flower_Pot_CNY_Fern_01',
	'Fired Brick': 'Material_T2_Fired_Brick',
	'Flax Plant Pot': 'Flower_Pot_Medium_Flax',
	'Floor Drain': 'Prop_WaterDrain_Stone_Floor',
	'Flower Snake': 'Prop_Decoration_Comfort_T4_Wall_Painting_3',
	'Flower Vase': 'Prop_Decoration_Comfort_T4_Wall_Painting_6',
	'Furry straw mat': 'Prop_Decoration_Comfort_T3_Floor_FurStraw_small',
	'Gentian Plant Pot': 'Flower_Pot_Medium_Gentian',
	'Ghostly Shield': 'Ward_T2',
	'Ginger Plant Pot': 'Flower_Pot_Round_Large_Ginger',
	'Gleam Root Plant Pot': '_Flower_Pot_Large_T6_NightFlower_02',
	'Glimmer Gentian Plant Pot': '_Flower_Pot_Large_T5_NightFlower_01',
	'Gloomberry Flower Pot': '_Flower_Pot_Medium_T2_NightFlower',
	'Golden Bulwark Chest Plate': 'Armor_T6_Warrior_Tank_Chest',
	'Grapple Plant Flower Pot': 'Flower_Pot_Medium_DevilsClaw',
	'Heather Flower Plant Pot': 'Flower_Pot_Low_Large_Heatherbush',
	'Hunter Boots': 'Armor_T3_Ranger_Archer_DPS_Boots',
	'Hunter Boots (Cosmetic)': 'Vanity_TX_Hunter_Boots',
	'Indigo Plant': 'Material_T2_Indigo_Plant',
	'Invisible Barrier': 'Ward_T5',
	'Iron Floor Drain': 'Prop_WaterDrain_Metal_Floor',
	'Iron Wall Drain': 'Prop_WaterDrain_Metal_Wall',
	'Large Brittlebush Plant Pot': 'Flower_Pot_Round_Large_DesertFlower',
	'Large Cactus Plant Pot': 'Flower_Pot_Round_Large_Cactus',
	'Large Coconut Plant Pot': 'Flower_Pot_Round_Large_Coconut',
	'Large Indigo Plant Pot': 'Flower_Pot_Round_Large_Indigo',
	'Large Throneroom Brazier':
		'Prop_Decoration_Comfort_T6_IlluminationFloor_Throneroom_Brazier_large',
	'Licuala Plant Pot': 'Flower_Pot_Round_Large_Licuala',
	'Long Pink Flower Pot': 'Flower_Pot_Long_Ground_Pink',
	'Long Pink Wall Flower Pot': 'Flower_Pot_Long_Wall_Pink',
	'Long Red Flower Pot': 'Flower_Pot_Long_Ground_Red',
	'Long Red Wall Flower Pot': 'Flower_Pot_Long_Wall_Red',
	'Long White Flower Pot': 'Flower_Pot_Long_Ground_White',
	'Long White Wall Flower Pot': 'Flower_Pot_Long_Wall_White',
	'Long Yellow Flower Pot': 'Flower_Pot_Long_Ground_Yellow',
	'Long Yellow Wall Flower Pot': 'Flower_Pot_Long_Wall_Yellow',
	'Magnificent Granite Table': 'Prop_Decoration_Comfort7_T5_Table_Magnificent',
	'Mannequin Back Off': 'Prop_Collection_Mannequin_Armor_pose03',
	'Mannequin Here I Come': 'Prop_Collection_Mannequin_Armor_pose04',
	'Mannequin Let Me Serve You': 'Prop_Collection_Mannequin_Armor_pose06',
	'Mannequin Look At Me': 'Prop_Collection_Mannequin_Armor_pose02',
	'Mannequin Strike A Pose': 'Prop_Collection_Mannequin_Armor_pose05',
	'Mannequin Victory': 'Prop_Collection_Mannequin_Armor_pose01',
	'Medium Cactus Plant Pot': 'Flower_Pot_Medium_Cactus',
	'Medium Fern Pot': 'Flower_Pot_Medium_Fern',
	'Medium Grass Pot': 'Flower_Pot_Medium_Gras',
	'Medium Monstera Pot': 'Flower_Pot_Medium_Monstera',
	'Medium Pink Flower Pot': 'Flower_Pot_Medium_Pink',
	'Medium Red Flower Pot': 'Flower_Pot_Medium_Red',
	'Medium White Flower Pot': 'Flower_Pot_Medium_White',
	'Medium Yellow Flower Pot': 'Flower_Pot_Medium_Yellow',
	'Midnight Lily Plant Pot': '_Flower_Pot_Medium_T1_NightFlower',
	Mycelium: 'Material_T1_FogTerrain_Mycelium',
	'Mycelium (Material)': 'Material_T1_FogTerrain_Mycelium',
	'Mycelium (Overgrowth Material)': 'Material_T3_Overgrowth_Mycelium',
	'Natural Water Dispenser':
		'Prop_WaterDispenser_Stone_spillUntilCovered_nature',
	// Cargo _pageName is "Paper Lantern I" despite this CraftedItem.
	'Paper Lantern (Short)':
		'Prop_Decoration_Comfort_T1_IlluminationCeiling_CNY_1',
	'Party Hat (Blue)': 'Vanity_TX_PartyHat_01',
	'Party Hat (Pink)': 'Vanity_TX_PartyHat_02_Tint_WIP',
	'Party Hat (Red)': 'Vanity_TX_PartyHat_03',
	'Party Hat (Yellow)': 'Vanity_TX_PartyHat_04_Tint_WIP',
	'Passionflower Plant Pot': '_Flower_Pot_Large_T6_NightFlower_01',
	'Pink Lily Flower Pot': 'Empty_Flower_Pot_CNY_Lily_01',
	'Room Divider Dragon': 'Prop_Decoration_T5_CNY_Divider_04',
	'Room Divider Fish': 'Prop_Decoration_T5_CNY_Divider_02',
	'Room Divider Flower': 'Prop_Decoration_T5_CNY_Divider_01',
	'Room Divider Snake': 'Prop_Decoration_T5_CNY_Divider_03',
	'Round-Billed Sailer On One Leg':
		'Prop_Decoration_Comfort_T4_Wall_Painting_4',
	'Saffron Plant Pot': 'Flower_Pot_Medium_Saffron',
	'Sage Plant Pot': 'Flower_Pot_Medium_Sage',
	Sand: 'Build_TerrainMaterial_T4_Dirt_Desert_sand',
	'Sandstone Fence Corner': 'Prop_Decoration_T4_Fence_SandStone_01_Corner',
	Scarecrow: 'Prop_NPC_T3_Scarecrow_ONLY_DECO_FOR_NOW',
	'Scholar Of The Young Flame Boots': 'Vanity_TX_PactSun_Boots',
	'Scholar Of The Young Flame Cloak': 'Vanity_TX_PactSun_Chest',
	'Scholar Of The Young Flame Gloves': 'Vanity_TX_PactSun_Gloves',
	'Scholar Of The Young Flame Helmet': 'Vanity_TX_PactSun_Helmet',
	'Scholar Of The Young Flame Pants': 'Vanity_TX_PactSun_Legs',
	'Shadowbloom Plant Pot': '_Flower_Pot_Large_T4_NightFlower',
	'Siren Seeker Boots': 'Vanity_T6_BeachAttire_Boots',
	// Cargo _pageName identifies these separately as Small / Big Decorated Tree.
	'Small Decorated Tree I': 'Prop_Decoration_T1_WinterProps_ChristmasTree01',
	'Small Decorated Tree II': 'Prop_Decoration_T1_WinterProps_ChristmasTree02',
	'Small Fern Pot': 'Flower_Pot_Small_Ground_Fern',
	'Small Grass Pot': 'Flower_Pot_Small_Ground_Gras',
	'Small Monstera Flower Pot': 'Flower_Pot_Small_Monstera',
	'Small Pink Flower Pot': 'Flower_Pot_Small_Ground_Pink',
	'Small Pink Wall Pot': 'Flower_Pot_Small_Wall_Pink',
	'Small Red Flower Pot': 'Flower_Pot_Small_Ground_Red',
	'Small Red Wall Flower Pot': 'Flower_Pot_Small_Wall_Red',
	'Small Throneroom Brazier':
		'Prop_Decoration_Comfort_T6_IlluminationFloor_Throneroom_Brazier_small',
	'Small White Flower Pot': 'Flower_Pot_Small_Ground_White',
	'Small White Wall Flower Pot': 'Flower_Pot_Small_Wall_White',
	'Small Yellow Flower Pot': 'Flower_Pot_Small_Ground_Yellow',
	'Small Yellow Wall Flower Pot': 'Flower_Pot_Small_Wall_Yellow',
	'Square Fern Pot': 'Flower_Pot_Square_Fern',
	'Square Grass Pot': 'Flower_Pot_Square_Gras',
	'Square Pink Flower Pot': 'Flower_Pot_Square_Pink',
	'Square Red Flower Pot': 'Flower_Pot_Square_Red',
	'Square White Flower Pot': 'Flower_Pot_Square_White',
	'Square Yellow Flower Pot': 'Flower_Pot_Square_Yellow',
	'Stapelia Starflower Plant Pot': '_Flower_Pot_Large_T5_NightFlower_02',
	'Still Life': 'Prop_Decoration_Comfort_T4_Wall_Painting_1',
	'Straw mat': 'Prop_Decoration_Comfort_T1_Floor_Plantfibre_small',
	'Taro Plant Pot': 'Flower_Pot_Medium_Taro',
	'Temple Landscape': 'Prop_Decoration_Comfort_T4_Wall_Painting_2',
	'Throneroom Floor Lamp':
		'Prop_Decoration_Comfort_T6_IlluminationFloor_Throneroom',
	'Throneroom Wall Brazier':
		'Prop_Decoration_Comfort_T6_IlluminationWall_Throneroom_Brazier_small',
	'Throneroom Wall Lamp':
		'Prop_Decoration_Comfort_T6_IlluminationWall_Throneroom',
	'Tiny Pink Flower Pot': 'Flower_Pot_Tiny_Pink',
	'Tiny Red Flower Pot': 'Flower_Pot_Tiny_Red',
	'Tiny White Flower Pot': 'Flower_Pot_Tiny_White',
	'Tiny Yellow Flower Pot': 'Flower_Pot_Tiny_Yellow',
	'Tombstone Always Loved': 'Prop_Decoration_T3_Tombstone4',
	'Tombstone Forever In Our Hearts': 'Prop_Decoration_T3_Tombstone6',
	'Tombstone In Loving Memory': 'Prop_Decoration_T3_Tombstone10',
	'Tombstone Together Again': 'Prop_Decoration_T3_Tombstone9',
	'Tombstone Until We Meet Again': 'Prop_Decoration_T3_Tombstone5',
	'Tower In The Night': 'Prop_Decoration_Comfort_T4_Wall_Painting_5',
	'Two-colored Lily Flower Pot': 'Empty_Flower_Pot_CNY_Lily_03',
	'Wall Drain': 'Prop_WaterDrain_Stone_Wall',
	'Wall Lantern I': 'Prop_Decoration_Comfort_T4_IlluminationWall',
	'Wall Lantern II': '_Prop_Decoration_Comfort_T2_Lantern_01_A_Wall',
	'Water Dispenser': 'Prop_WaterDispenser_Metal_spillUntilCovered',
	'White Cymbidum Flower Pot': 'Empty_Flower_Pot_CNY_Cymbidum_02',
	"Wolf's Choir": 'Prop_Decoration_Comfort_T4_Wall_Painting_8',
	'Wolfsbane Plant Pot': 'Flower_Pot_Medium_Wolfsbane',
	'Wood Banister IV': 'Prop_Decoration_T1_Mines_Banister_4m_04',
	'Yellow Cymbidum Flower Pot': 'Empty_Flower_Pot_CNY_Cymbidum_01',
	'Yellow Lily Flower Pot': 'Empty_Flower_Pot_CNY_Lily_02',
}

/** Deliberate non-native placeholders. Do not substitute a vaguely similar
 * older item just to make the import appear complete.
 */
export const wikiUnresolved: Record<string, string> = {
	'Cylindrical Pillow I':
		'1.0 pillow variant absent from the pinned catalog; the older single Cylindrical Pillow does not identify this variant',
	'Cylindrical Pillow II':
		'1.0 pillow variant absent from the pinned catalog; the older single Cylindrical Pillow does not identify this variant',
	'Cylindrical Pillow III':
		'1.0 pillow variant absent from the pinned catalog; the older single Cylindrical Pillow does not identify this variant',
	'Pillow I': '1.0 pillow variant absent from the pinned catalog',
	'Pillow II': '1.0 pillow variant absent from the pinned catalog',
	'Pillow III': '1.0 pillow variant absent from the pinned catalog',
	'Pillow Roll I': '1.0 pillow variant absent from the pinned catalog',
	'Pillow Roll II': '1.0 pillow variant absent from the pinned catalog',
	'Pillow Roll III': '1.0 pillow variant absent from the pinned catalog',
	'Ornamental Wallpaper':
		'no matching wallpaper item or recipe output in the pinned catalog',
	'Piglet Food':
		'no matching pig food item or recipe output in the pinned catalog',
	'Red Curtain Long':
		'no curtain items or recipe outputs in the pinned catalog',
	'Red Curtain Short':
		'no curtain items or recipe outputs in the pinned catalog',
	'Red Curtain Toppiece I':
		'no curtain items or recipe outputs in the pinned catalog',
	'Red Curtain Toppiece II':
		'no curtain items or recipe outputs in the pinned catalog',
	'Temple Door':
		'obsolete wiki page marked for deletion; Stone recipe differs from Blackmire Temple Door and does not establish its native identity',
	'Transcendental Screen':
		'old ward page with a Monstrous Ribs recipe; current Transcendental Ward uses Shroud Gelatin, so the catalog cannot verify whether the old recipe refers to the same native item',
}

/** Verified against each wiki page's ordered "Level N" crafting sections on
 * 2026-12-07 and the catalog's recipe outputs. T1..T7 correspond to levels
 * 6, 11, 16, 21, 26, 36, 46. Keep tiers separate, including the Serpent
 * recipes whose highest tiers currently list identical wiki ingredients.
 * This is importer-only identity data, not engine recipe-output mappings.
 */
export const wikiWeaponVariants: Record<
	string,
	{ internal: string; tiers: number[] }
> = {
	'Ancestral Star': {
		internal: 'Craft_Weapon_T{tier}_2H_Lore_Hammer_townsfolk_male_01_hint_01',
		tiers: [5, 6, 7],
	},
	'Blessed Club': {
		internal: 'Craft_Weapon_T{tier}_2H_Lore_Hammer_ministory_31',
		tiers: [5, 6, 7],
	},
	'Bow Of The Serpent': {
		internal: 'Craft_Weapon_T{tier}_2H_BowEpic_chineseNewYear_01',
		tiers: [3, 4, 5, 6, 7],
	},
	'Circus Knives': {
		internal: 'Craft_Weapon_T{tier}_2H_Lore_Daggers_DPS_ministory_02',
		tiers: [5, 6, 7],
	},
	'Cryptic Wand': {
		internal: 'Craft_Weapon_T{tier}_1H_Lore_WandEpic_Ministory_09_Lightning',
		tiers: [2, 3, 4, 5, 6, 7],
	},
	"Darya's Staff": {
		internal: 'Craft_Weapon_T{tier}_2H_Lore_Staff_ministory_29',
		tiers: [5, 6, 7],
	},
	"Darya's Wand": {
		internal: 'Craft_Weapon_T{tier}_1H_Lore_Wand_ministory_29_Fog',
		tiers: [5, 6, 7],
	},
	'Dimweald Axe': {
		internal: 'Craft_Weapon_T{tier}_1H_Lore_Axe_ministory_33',
		tiers: [5, 6, 7],
	},
	'Dimweald Hammer': {
		internal: 'Craft_Weapon_T{tier}_1H_Lore_Hammer_ministory_33',
		tiers: [5, 6, 7],
	},
	'Draconian Bow': {
		internal: 'Craft_Weapon_T{tier}_2H_Lore_BowEpic_ministory_19',
		tiers: [4, 5, 6, 7],
	},
	'Dragon Sword': {
		internal: 'Craft_Weapon_T{tier}_1H_Lore_SwordEpic_ministory_29',
		tiers: [3, 4, 5, 6, 7],
	},
	"Dragon's Wing": {
		internal: 'Craft_Weapon_T{tier}_2H_Lore_BowEpic_ministory_39',
		tiers: [5, 6, 7],
	},
	Dragonsbane: {
		internal: 'Craft_Weapon_T{tier}_1H_Lore_AxeEpic_ministory_30',
		tiers: [5, 6, 7],
	},
	Dreadbane: {
		internal: 'Craft_Weapon_T{tier}_2H_Lore_HammerEpic_ministory_14',
		tiers: [4, 5, 6, 7],
	},
	"Fenrig's Axe": {
		internal: 'Craft_Weapon_T{tier}_1H_Lore_Axe_Ministory_10',
		tiers: [1, 2, 3, 4, 5, 6, 7],
	},
	'Golden Recruit Axe': {
		internal: 'Craft_Weapon_T{tier}_2H_Lore_GreatAxeEpic_outpost',
		tiers: [6, 7],
	},
	'Golden War Hero Axe': {
		internal: 'Craft_Weapon_T{tier}_2H_Lore_GreatAxeLeg_forge',
		tiers: [6, 7],
	},
	'Greater Golden Twinflame Sword': {
		internal: 'Craft_Weapon_T{tier}_1H_Lore_SwordEpic_ministory_28',
		tiers: [5, 6, 7],
	},
	'Guard Of The North Sword': {
		internal: 'Craft_Weapon_T{tier}_2H_Lore_GreatSwordEpic_Ministory_20',
		tiers: [6, 7],
	},
	Hailscourge: {
		internal: 'Craft_Weapon_T{tier}_1H_Lore_SwordEpic_Ministory_04',
		tiers: [2, 3, 4, 5, 6, 7],
	},
	"Jezmina's Apotheosis": {
		internal: 'Craft_Weapon_T{tier}_1H_Lore_AxeEpic_Ministory_02',
		tiers: [3, 4, 5, 6, 7],
	},
	'Lesser Golden Twinflame Sword': {
		internal: 'Craft_Weapon_T{tier}_1H_Lore_Sword_ministory_28',
		tiers: [5, 6, 7],
	},
	"Lupa's Scalper": {
		internal: 'Craft_Weapon_T{tier}_2H_Lore_DaggersEpic_DPS_hunter_hint04',
		tiers: [3, 4, 5, 6, 7],
	},
	"Reaper's Wand": {
		internal: 'Craft_Weapon_T{tier}_1H_Lore_Wand_Ministory_02_Lightning',
		tiers: [1, 2, 3, 4, 5, 6, 7],
	},
	'Sacrificial Vukah Dagger': {
		internal:
			'Craft_Weapon_T{tier}_2H_Lore_Daggers_townsfolk_female_02_hint_01',
		tiers: [1, 2, 3, 4, 5, 6, 7],
	},
	'Shroud Weaver': {
		internal: 'Craft_Weapon_T{tier}_2H_Lore_StaffEpic_ministory_17',
		tiers: [4, 5, 6, 7],
	},
	Soothsayer: {
		internal: 'Craft_Weapon_T{tier}_2H_Lore_HammerEpic_ministory_19',
		tiers: [3, 4, 5, 6, 7],
	},
	'Staff Of The Serpent': {
		internal: 'Craft_Weapon_T{tier}_2H_StaffEpic_chineseNewYear_01',
		tiers: [1, 2, 3, 4, 5, 6, 7],
	},
	'Sword Of The Serpent': {
		internal: 'Craft_Weapon_T{tier}_1H_SwordEpic_chineseNewYear_01',
		tiers: [2, 3, 4, 5, 6, 7],
	},
	"Talion's Bow": {
		internal: 'Craft_Weapon_T{tier}_2H_Lore_BowEpic_Ministory_15',
		tiers: [2, 3, 4, 5, 6, 7],
	},
	'Valor Heart Daggers': {
		internal: 'Craft_Weapon_T{tier}_2H_Lore_DaggersEpic_Parry_bard_Hint02',
		tiers: [2, 3, 4, 5, 6, 7],
	},
	'Wailing Blade': {
		internal: 'Craft_Weapon_T{tier}_1H_Lore_SwordEpic_Ministory_09',
		tiers: [1, 2, 3, 4, 5, 6, 7],
	},
	"Wolf's Hydra": {
		internal: 'Craft_Weapon_T{tier}_1H_Lore_Mace_ministory_04',
		tiers: [3, 4, 5, 6, 7],
	},
}

/** Memberships verified against the Official Enshrouded Wiki,
 * https://enshrouded.wiki.gg/wiki/Alternative_Crafting_Ingredients?oldid=61766
 * on 2026-12-07. Values are exact internal names from the pinned Kiln catalog.
 * Sand deliberately excludes the obsolete Z_Material_Sand_DEPRECATED item.
 * Batch costs are native-item amounts for one recipe batch at the keyed
 * logical group quantity, not ratios or aggregate quantities across crafts.
 * Wiki revisions: Chitin Powder 58481; Gold Bars 58597; Poisoned Celestium
 * Arrow 60783; Goalpost 61994; Lever With Indicator 61990; Light 61993;
 * Projectile Launcher (Lightning Trap output) 61999; Shootable Button 61992;
 * Sparkworks Switchbox 61986; Sparkworks Tool 61985; Workbench 61997.
 * https://enshrouded.wiki.gg/wiki/Sparkworks_Workbench?oldid=61997
 * Switch Button's wiki revision 61988 omits tier costs; these are explicitly
 * corroborated by https://enshrouded.th.gl/crafting/item_1197163938 and
 * https://wikily.gg/enshrouded/building/switch-button on 2026-12-07.
 */
export const wikiIngredientGroups: Readonly<
	Record<
		string,
		| { mode: 'oneKind'; members: readonly string[] }
		| {
				mode: 'batches'
				costs: Readonly<
					Record<string, readonly { item: string; qty: number }[]>
				>
		  }
	>
> = {
	'group:any-common-lockpick-material': {
		mode: 'oneKind',
		members: ['Material_T5_Obsidian', 'Material_T1_Metal_Scraps'],
	},
	'group:any-dirt': {
		mode: 'oneKind',
		members: [
			'Build_TerrainMaterial_T1_Dirt_Grassland',
			'Build_TerrainMaterial_T2_Dirt_DeepForest',
			'Build_TerrainMaterial_T3_Dirt_Steppes',
			'Build_TerrainMaterial_T5_Dirt_ColdHeights',
			'Build_TerrainMaterial_T6_Dirt_Wetlands',
			'Build_TerrainMaterial_T2_Dirt_Talltrees',
			'Build_TerrainMaterial_T7_Dirt_AncientLand',
		],
	},
	'group:any-ectoplasm': {
		mode: 'oneKind',
		members: [
			'Material_T1-T2_Green_Essence',
			'Material_T3_Green_Essence',
			'Material_T4_Green_Essence',
			'Material_T5_Green_Essence',
			'Material_T6_Green_Essence',
		],
	},
	'group:any-fiber': {
		mode: 'oneKind',
		members: ['Material_T1_Plant_Fibre', 'Material_T6_PaperReed'],
	},
	'group:any-common-fish': {
		mode: 'oneKind',
		members: [
			'_Food_raw_bad_T1_fish_common_01',
			'_Food_raw_bad_T1_fish_common_02',
			'_Food_raw_T3_fish_common_03',
		],
	},
	'group:any-epic-fish': {
		mode: 'oneKind',
		members: [
			'_Food_raw_bad_T6_fish_epic_01',
			'_Food_raw_T6_fish_epic_02',
			'_Food_raw_bad_T6_fish_epic_03',
			'_Food_raw_bad_T7_fish_epic_04',
			'_Food_raw_bad_T7_fish_epic_05',
		],
	},
	'group:any-fishing-junk': {
		mode: 'oneKind',
		members: [
			'_Material_TX_Damaged_FurBoot_Fishing',
			'Material_T1_Animal_Fur_Patch',
		],
	},
	'group:any-fish-parts': {
		mode: 'oneKind',
		members: ['Material_T6_Fish_Teeth', 'Material_T6_Fish_Bones'],
	},
	'group:any-rare-fish': {
		mode: 'oneKind',
		members: [
			'_Food_raw_T5_fish_rare_03',
			'_Food_raw_bad_T4_fish_rare_01',
			'_Food_raw_bad_T4_fish_rare_02',
			'_Food_raw_bad_T5_fish_rare_04',
		],
	},
	'group:any-uncommon-fish': {
		mode: 'oneKind',
		members: [
			'_Food_raw_bad_T2_fish_uncommon_01',
			'_Food_raw_bad_T2_fish_uncommon_02',
			'_Food_raw_T3_fish_uncommon_03',
		],
	},
	'group:any-milk': {
		mode: 'oneKind',
		members: [
			'Food_T1_raw_hydration_Milk',
			'Food_T2_raw_bad_hydration_CatdeerMilk',
			'Food_T5_raw_hydration_MountaingoatMilk',
		],
	},
	'group:any-blue-palette': {
		mode: 'oneKind',
		members: [
			'ColorPalette_T2_ColorPalette_04',
			'ColorPalette_T2_ColorPalette_Reward_01',
			'ColorPalette_T2_ColorPalette_Reward_02',
			'ColorPalette_T6_ColorPalette_Reward_02',
			'ColorPalette_T2_ColorPalette_03',
			'ColorPalette_T6_ColorPalette_03',
			'ColorPalette_T6_ColorPalette_07',
			'ColorPalette_T6_ColorPalette_night_01',
		],
	},
	'group:any-red-palette': {
		mode: 'oneKind',
		members: [
			'ColorPalette_T1_ColorPalette_Reward_01',
			'ColorPalette_T4_ColorPalette_02',
			'ColorPalette_T4_ColorPalette_03',
			'ColorPalette_T6_ColorPalette_04',
			'ColorPalette_T6_ColorPalette_05',
			'ColorPalette_T6_ColorPalette_06',
			'ColorPalette_T6_ColorPalette_Reward_01',
			'ColorPalette_T6_ColorPalette_night_02',
		],
	},
	'group:any-paper': {
		mode: 'oneKind',
		members: ['Material_T1_OldBooks', 'Material_T4_Paper'],
	},
	// Each craft takes the full amount from one sand type, e.g. Glass needs
	// 40 of a single sand, so owned types never add up across a craft.
	'group:any-sand': {
		mode: 'oneKind',
		members: [
			'Build_TerrainMaterial_T4_Dirt_Desert_sand',
			'Build_TerrainMaterial_T4_Dirt_Desert_fine_sand',
			'Build_TerrainMaterial_T6_Dirt_Wetlands_Sand',
			'Build_TerrainMaterial_T7_Dirt_AncientLand_Sand',
		],
	},
	'group:any-stone': {
		mode: 'oneKind',
		members: [
			'Build_TerrainMaterial_T1_Stone',
			'Build_TerrainMaterial_T3_Stone_Steppes_Limestone',
			'Build_TerrainMaterial_T4_Sandstone',
			'Build_TerrainMaterial_T5_Granite',
			'Build_TerrainMaterial_T6_Wetlands_Stone_Limestone_Shells',
			'Build_TerrainMaterial_T2_Stone_DeepForest',
			'Build_TerrainMaterial_T2_Stone_Talltree',
			'Build_TerrainMaterial_T7_AncientLand_Stone',
		],
	},
	'group:any-wood': {
		mode: 'oneKind',
		members: [
			'Material_T1_Wood_Logs',
			'Material_T2_Wood_Hardwood',
			'Material_T4_Wood_Logs_Palm',
			'Material_T5_Wood_Logs_Pine',
			'Material_T6_Wood_Logs_Tropical',
			'Material_T6_Wood_Logs_Bamboo',
		],
	},
	'group:any-critter-parts': {
		mode: 'batches',
		costs: {
			'3': [
				{ item: 'Material_T1_CritterParts', qty: 8 },
				{ item: 'Material_T5_CritterParts_CritterCarapace', qty: 3 },
			],
		},
	},
	'group:any-gold-source': {
		mode: 'batches',
		costs: {
			'20': [
				{ item: 'Material_T6_Gold_Ore', qty: 20 },
				{ item: 'Material_T7_Archaic_Shards', qty: 16 },
			],
		},
	},
	'group:any-venom': {
		mode: 'batches',
		costs: {
			'2': [
				{ item: 'Material_T6_Poison_Sting', qty: 4 },
				{ item: 'Material_T7_Fish_Poison_Gland', qty: 2 },
			],
		},
	},
	'group:any-archaic-essence': {
		mode: 'batches',
		costs: {
			'1': [
				{ item: 'Material_T1_Fognest_Ressource', qty: 5 },
				{ item: 'Material_T2_Fognest_Ressource', qty: 4 },
				{ item: 'Material_T3_Fognest_Ressource', qty: 4 },
				{ item: 'Material_T4_Fognest_Ressource', qty: 3 },
				{ item: 'Material_T5_Fognest_Ressource', qty: 3 },
				{ item: 'Material_T6_Fognest_Ressource', qty: 2 },
				{ item: 'Material_T7_Fognest_Ressource', qty: 1 },
			],
			'2': [
				{ item: 'Material_T1_Fognest_Ressource', qty: 9 },
				{ item: 'Material_T2_Fognest_Ressource', qty: 8 },
				{ item: 'Material_T3_Fognest_Ressource', qty: 7 },
				{ item: 'Material_T4_Fognest_Ressource', qty: 6 },
				{ item: 'Material_T5_Fognest_Ressource', qty: 5 },
				{ item: 'Material_T6_Fognest_Ressource', qty: 4 },
				{ item: 'Material_T7_Fognest_Ressource', qty: 2 },
			],
		},
	},
}

/** Only groups without verified membership remain unresolved. */
export const wikiIngredientGroupsUnresolved: Readonly<Record<string, string>> =
	{
		'group:any-trophy-fish':
			'https://enshrouded.wiki.gg/wiki/Alternative_Crafting_Ingredients?oldid=61766: empty section; Sushi oldid=52781 requires this group but gives no members; older Fresh/Back Fish groups are not proof of Trophy Fish membership',
	}
