import { Schema } from 'effect'

import { GameData } from '../src/domain/Recipe.ts'

// Grounded 2 only. The original game lives in Template:Recipe.
const API = 'https://grounded.wiki.gg/api.php'
const REVISIONS = {
	'Template:Recipe/G2': 61247,
	'Template:Recipe:Smoothie/G2': 58067,
	'Smoothie Station': 59923,
	'Smithing Station': 57068,
	'Template:Augment Crafting/G2': 53538,
	'Template:Armor Upgrade/G2': 55577,
	'Weapons & Tools (Grounded 2)': 61376,
	'Damage Augments': 61035,
	'Template:Armor Set/Grounded 2/Autofill': 60630,
	'Template:Armor Piece/Head/G2': 59322,
	'Template:Armor Piece/Legs/G2': 58245,
} as const

async function download(title: keyof typeof REVISIONS) {
	const params = new URLSearchParams({
		action: 'query',
		prop: 'revisions',
		revids: String(REVISIONS[title]),
		rvprop: 'ids|content|timestamp',
		format: 'json',
		formatversion: '2',
	})
	const response = await fetch(`${API}?${params}`, {
		headers: { 'User-Agent': 'craft-planner/0.1 (Grounded 2 recipe importer)' },
	})
	if (!response.ok) throw new Error(`${title}: HTTP ${response.status}`)
	const body = (await response.json()) as {
		query?: {
			pages: {
				title: string
				revisions: { revid: number; content: string; timestamp: string }[]
			}[]
		}
	}
	const page = body.query?.pages[0]
	const revision = page?.revisions[0]
	if (page?.title !== title || revision?.revid !== REVISIONS[title])
		throw new Error(`${title}: missing pinned revision`)
	return revision
}

const [source, smoothie, smoothieStation] = await Promise.all([
	download('Template:Recipe/G2'),
	download('Template:Recipe:Smoothie/G2'),
	download('Smoothie Station'),
])
// The station page names the effect of each base. Grub Sludge is the plain one.
const bases = [
	{ prefix: '', item: 'Grub Sludge', label: 'Normal Smoothie' },
	{ prefix: 'Chunky ', item: 'Chocolate Chunk', label: 'Chunky Smoothie' },
	{ prefix: 'Sticky ', item: 'Gum Nugget', label: 'Sticky Smoothie' },
	{ prefix: 'Beefy ', item: "Pumpin' Seed", label: 'Beefy Smoothie' },
]
const stationBases = smoothieStation.content.split('Grounded 2 =')[1] ?? ''
for (const base of bases) {
	if (
		!smoothie.content.includes(`[[File:${base.item}.png|`) ||
		!stationBases.includes(`{{Icon|${base.item}|50px|4=bottom}}`) ||
		!stationBases.includes(`'''${base.label}'''`)
	)
		throw new Error(`Unverified smoothie base: ${base.item}`)
}

const items: Record<string, { name: string }> = {}
const recipes: {
	id: string
	output: { item: string; qty: number }
	inputs: { item: string; qty: number }[]
	stations: string[]
	explicitOnly?: boolean
	upgrade?: { base: string; previous: string; level: number; path: string }
}[] = []
// The source pads some names with doubled spaces.
const clean = (name: string) => name.replace(/\s+/g, ' ').trim()
// Wiki identities, not native engine IDs. Display labels stay separate.
const itemId = (raw: string) => {
	const name = clean(raw)
	if (!name || /[{}[\]<>|]/.test(name))
		throw new Error(`Unsupported item name: ${name}`)
	const id = `wiki:${name}`
	items[id] = { name }
	return id
}
const positiveInteger = (value: string | undefined, context: string) => {
	// Raw Science costs are written in thousands, such as 2.5K.
	const thousands = value?.match(/^(\d+(?:\.\d+)?)K$/)
	const qty = thousands ? Number(thousands[1]) * 1000 : Number(value)
	if (
		!value ||
		(!thousands && !/^[1-9]\d*$/.test(value)) ||
		!Number.isSafeInteger(qty) ||
		qty < 1
	)
		throw new Error(`Invalid quantity for ${context}: ${value}`)
	return qty
}
const entries = [
	...source.content.matchAll(
		/^\|\s*([^=\n]+?)\s*=\s*\{\{(Recipe:(?:Item|Smoothie)\/G2)\|([^{}]+)\}\}/gm
	),
]
if (entries.length !== [...source.content.matchAll(/\{\{Recipe:/g)].length)
	throw new Error('Unparsed recipe templates')
// Known source typos, keyed by recipe key and the parameter as written.
const strayParameters = new Set([
	'Stuffed Northern Scorpion|Northern Scorpion Stinger',
])
const fieldAliases: Record<string, string> = {
	Materia3Quantity: 'Material3Quantity',
}
const seen = new Map<string, string>()
for (const [, rawKey, template, body] of entries) {
	const key = clean(rawKey!)
	const fields: Record<string, string> = {}
	for (const parameter of body!.split('|')) {
		const separator = parameter.indexOf('=')
		if (separator < 1) {
			if (strayParameters.has(`${key}|${parameter.trim()}`)) continue
			throw new Error(`${key}: unsupported parameter ${parameter}`)
		}
		const raw = parameter.slice(0, separator).trim()
		let name = fieldAliases[raw] ?? raw
		// Discord repeats its Material3 pair; Weapons & Tools lists it as the 4th.
		if (
			key === 'Discord' &&
			name.startsWith('Material3') &&
			Object.hasOwn(fields, name)
		)
			name = name.replace('3', '4')
		if (
			!/^(Item|Amount|Station|Smoothie|Ingredient[1-3]|Material[1-5](Quantity)?)$/.test(
				name
			) ||
			Object.hasOwn(fields, name)
		)
			throw new Error(`${key}: unsupported or repeated field ${raw}`)
		fields[name] = parameter.slice(separator + 1).trim()
	}
	const signature = JSON.stringify(fields)
	if (seen.has(key)) {
		// MediaWiki's #switch uses the first matching case.
		if (seen.get(key) !== signature)
			console.warn(`${key}: ignoring shadowed duplicate, as the wiki does`)
		continue
	}
	seen.set(key, signature)
	const isSmoothie = template === 'Recipe:Smoothie/G2'
	let name = clean(fields.Item ?? fields.Smoothie ?? '')
	if (!name) throw new Error(`${key}: missing output`)
	// Omni-tool tiers share a name in the source but unlock separately.
	const tier = key.match(/^(Omni-\w+) T(\d)$/)
	if (tier) {
		if (tier[1] !== name) throw new Error(`${key}: unexpected tier output`)
		name = `${name} (Tier ${tier[2]})`
	}
	// This key names its own roof, but its Item repeats a different recipe's.
	if (key === 'Feather Quarter Flat Roof') name = key
	const station = fields.Station ?? (isSmoothie ? 'Smoothie Station' : '')
	if (!station) throw new Error(`${key}: missing station`)
	const amount = fields.Amount?.match(/^\(x([1-9]\d*)\)$/)
	if (fields.Amount && !amount) throw new Error(`${key}: unsupported yield`)
	const qty = fields.Amount ? positiveInteger(amount?.[1], key) : 1
	const inputs: { item: string; qty: number }[] = []
	for (let slot = 1; slot <= 5; slot++) {
		const material = fields[`Material${slot}`] ?? fields[`Ingredient${slot}`]
		const quantity = fields[`Material${slot}Quantity`]
		if (!material && !quantity) continue
		if (!material) throw new Error(`${key}: missing material ${slot}`)
		inputs.push({
			item: itemId(material),
			qty: isSmoothie
				? 1
				: positiveInteger(quantity, `${key} material ${slot}`),
		})
	}
	if (!inputs.length) throw new Error(`${key}: no ingredients`)
	// Smoothie bases change the product's effects, so they are separate items.
	for (const base of isSmoothie ? bases : [undefined]) {
		recipes.push({
			id: `wiki:${key}${base?.prefix ? `:${base.prefix.trim().toLowerCase()}` : ''}`,
			output: { item: itemId(`${base?.prefix ?? ''}${name}`), qty },
			inputs: [
				...inputs,
				...(base ? [{ item: itemId(base.item), qty: 1 }] : []),
			],
			stations: [station],
			// Keep gathering fiber as the default over grinding plants into it.
			...(name === 'Plant Fiber' ? { explicitOnly: true } : {}),
		})
	}
}

// Every level is a distinct item. Consuming the preceding level preserves the
// irreversible path choice and lets inventory skip upgrades already paid for.
const [
	smithing,
	augments,
	armorUpgrades,
	weapons,
	elements,
	armorSets,
	head,
	legs,
] = await Promise.all([
	download('Smithing Station'),
	download('Template:Augment Crafting/G2'),
	download('Template:Armor Upgrade/G2'),
	download('Weapons & Tools (Grounded 2)'),
	download('Damage Augments'),
	download('Template:Armor Set/Grounded 2/Autofill'),
	download('Template:Armor Piece/Head/G2'),
	download('Template:Armor Piece/Legs/G2'),
])
const costs = (text: string, first: number, last: number) => {
	const rows = [
		...text.matchAll(
			/\|\s*style="text-align:center"?\s*\|\s*([1-9]\d*)\s*\n\|\s*(\d+) \{\{Icon\|([^|]+)\|/g
		),
	]
	if (
		rows.length !== last - first + 1 ||
		rows.some((row, i) => Number(row[1]) !== first + i)
	)
		throw new Error(
			`Unparsed equipment upgrade costs for levels ${first}–${last}`
		)
	return rows.map((row) => ({
		name: row[3]!,
		qty: positiveInteger(row[2], 'upgrade'),
	}))
}
const paths = (text: string) =>
	Object.fromEntries(
		[
			...text.matchAll(
				/^([A-Za-z]+)=\n([\s\S]*?)(?=^[A-Za-z]+=\n|<\/tabber>)/gm
			),
		].map((match) => [match[1]!, costs(match[2]!, 4, 5)])
	)
const smithingG2 = smithing.content.split('Grounded 2 =')[1]!
const standard = costs(
	smithingG2.split('===Weapon Enhancement===')[1]!.split('After level 3')[0]!,
	1,
	3
)
const plating = costs(
	smithingG2.split('===Armor Enhancements===')[1]!.split('After level 3')[0]!,
	1,
	3
)
const weaponPaths = paths(augments.content)
const armorPaths = paths(armorUpgrades.content)
for (const [table, expected] of [
	[weaponPaths, ['Mighty', 'Fresh', 'Salty', 'Sour', 'Spicy']],
	[armorPaths, ['Bulky', 'Sleek']],
] as const)
	if (
		JSON.stringify(Object.keys(table).sort()) !==
		JSON.stringify([...expected].sort())
	)
		throw new Error(`Unexpected upgrade paths: ${Object.keys(table)}`)
const addUpgrades = (
	name: string,
	baseCosts: { name: string; qty: number }[],
	branches: Record<string, { name: string; qty: number }[]>
) => {
	const addLevel = (
		level: number,
		cost: { name: string; qty: number },
		path = ''
	) => {
		const label = (n: number) =>
			n === 0
				? name
				: `${name} (${n > baseCosts.length ? `${path} ` : ''}+${n})`
		const output = itemId(label(level))
		recipes.push({
			id: output,
			output: { item: output, qty: 1 },
			inputs: [
				{ item: itemId(label(level - 1)), qty: 1 },
				{ item: itemId(cost.name), qty: cost.qty },
			],
			stations: ['Smithing Station'],
			upgrade: {
				base: itemId(name),
				previous: itemId(label(level - 1)),
				level,
				path,
			},
		})
	}
	baseCosts.forEach((cost, i) => addLevel(i + 1, cost))
	for (const [path, branchCosts] of Object.entries(branches))
		branchCosts.forEach((cost, i) =>
			addLevel(i + baseCosts.length + 1, cost, path)
		)
}
// Pre-augmented weapons keep their element and can only follow Mighty.
const preAugmented = new Set(
	[
		...elements.content
			.split('Grounded 2 =')[1]!
			.split('==Pre-Augmented Weapons==')[1]!
			.split('==Manual Augmentation==')[0]!
			.matchAll(/\{\{Icon(?:\/G2)?\|([^|]+)\|/g),
	].map((match) => match[1]!)
)
if (!preAugmented.has('Ice Sickles'))
	throw new Error('Unparsed pre-augmented list')
const smithingMightyOnly = ['Crimson Reapers', 'Dusk Blades', 'Pinch Whacker']
for (const name of smithingMightyOnly)
	if (!smithingG2.includes(`[[${name}]]`))
		throw new Error(`${name}: unverified Mighty-only weapon`)
const sections = weapons.content.split(/^==+\s*([^=\n]+?)\s*==+\s*$/gm)
const upgradable = new Set<string>()
for (let i = 1; i < sections.length; i += 2) {
	const category = sections[i]!
	if (category.startsWith('Turret Ammo') || category === 'Mechanics') continue
	// Bows and greatbows are ranged weapons. Staves take every path unless
	// they are pre-augmented.
	const ranged = /Bow/.test(category)
	for (const row of sections[i + 1]!.matchAll(/^\|\{\{Icon\|([^|]+)\|50px/gm)) {
		const name = row[1]!
		// Ammunition and the Splotcher paint tool are not upgradable.
		if (/Arrow|Shot$|Bolt$/.test(name) || name === 'Splotcher') continue
		upgradable.add(name)
		addUpgrades(
			name,
			standard,
			ranged || preAugmented.has(name) || smithingMightyOnly.includes(name)
				? { Mighty: weaponPaths.Mighty! }
				: weaponPaths
		)
	}
}
const armor = new Set([
	...[
		...armorSets.content.matchAll(
			/^\|\s*(?:headpiece|upperpiece|lowerpiece)\s*=\s*(.+?)\s*$/gm
		),
	].map((match) => match[1]!),
	...[head, legs].flatMap((page) =>
		[...page.content.matchAll(/\{\{Icon\|([^|]+)\|100px\|4=bottom/g)].map(
			(match) => match[1]!
		)
	),
])
for (const name of armor) {
	upgradable.add(name)
	addUpgrades(name, plating, armorPaths)
}
const uncraftable = [...upgradable].filter(
	(name) => !recipes.some(({ output }) => output.item === `wiki:${clean(name)}`)
)
if (uncraftable.length)
	console.warn(`Upgradable without a recipe: ${uncraftable.join(', ')}`)

// Prefer the ordinary recipe over an alternate listed earlier in the source.
recipes.sort(
	(a, b) => Number(b.id === b.output.item) - Number(a.id === a.output.item)
)
if (new Set(recipes.map(({ id }) => id)).size !== recipes.length)
	throw new Error('Duplicate generated recipe IDs')
const game = Schema.decodeUnknownSync(GameData)({
	id: 'grounded-2',
	name: 'Grounded 2',
	source: {
		name: 'Grounded Wiki',
		url: `https://grounded.wiki.gg/wiki/Template:Recipe/G2?oldid=${REVISIONS['Template:Recipe/G2']}`,
		license: 'CC BY-SA 4.0',
	},
	importedAt: source.timestamp,
	items: Object.fromEntries(
		Object.entries(items).sort(([a], [b]) => a.localeCompare(b, 'en'))
	),
	recipes,
})
await Bun.write(
	new URL('../public/games/grounded-2.json', import.meta.url),
	`${JSON.stringify(Schema.encodeSync(GameData)(game), null, '\t')}\n`
)
const upgrades = recipes.filter(({ upgrade }) => upgrade).length
console.log(
	`Imported ${recipes.length} Grounded 2 recipes (${recipes.length - upgrades} crafts, ${upgrades} upgrade steps) and ${Object.keys(items).length} items`
)
