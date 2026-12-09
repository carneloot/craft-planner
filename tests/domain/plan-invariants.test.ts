import { groupMembers } from '#domain/ingredients'
import {
	Plan,
	planCrafting as planCraftingResult,
	type PlanOptions,
} from '#domain/plan'
import { Catalog, catalogOf } from '#domain/planning/catalog'
import { GameData, type ItemId, type Stack } from '#domain/Recipe'
import { Schema, Result } from 'effect'
import { expect, it } from 'vitest'

import dontStarveTogether from '../../public/games/dont-starve-together.json'
import enshrouded from '../../public/games/enshrouded.json'

const planCrafting = (...args: Parameters<typeof planCraftingResult>) =>
	Result.getOrThrow(planCraftingResult(...args))

const close = (a: number, b: number) => Math.abs(a - b) < 1e-6

/** Rules every plan keeps, whatever the recipes, choices, and stock. */
function violations(
	plan: Plan,
	targets: ReadonlyArray<Stack>,
	options: PlanOptions,
	groups: GameData['ingredientGroups'] = {}
): string[] {
	const found: string[] = []
	const sum = (stacks: ReadonlyArray<Stack>, item: string) =>
		stacks
			.filter((stack) => stack.item === item)
			.reduce((total, stack) => total + stack.qty, 0)
	const reserved = new Map<ItemId, number>()
	const reserve = (item: ItemId, qty: number) =>
		reserved.set(item, (reserved.get(item) ?? 0) + qty)
	for (const node of plan.nodes) {
		if ((node.kind === 'group') !== Object.hasOwn(groups, node.item))
			found.push(`${node.item}: ${node.kind} node`)
		const gather = node.kind === 'craft' ? 0 : node.gather
		if (node.kind === 'craft') {
			const made = node.crafts * node.recipe.output.qty - node.surplus
			if (!Number.isInteger(node.crafts) || node.crafts < 0)
				found.push(`${node.item}: ${node.crafts} crafts`)
			if (node.surplus < 0 || node.surplus >= node.recipe.output.qty)
				found.push(`${node.item}: surplus ${node.surplus}`)
			if (
				!close(
					made + node.fromInventory + (node.fromInProgress ?? 0),
					node.needed
				)
			)
				found.push(`${node.item}: crafts and stock miss demand`)
		} else {
			const supplied =
				node.fromInventory +
				(node.fromInProgress ?? 0) +
				(node.kind === 'group' ? node.fromCrafting : 0) +
				gather
			if (!close(supplied, node.needed))
				found.push(`${node.item}: supplied ${supplied} of ${node.needed}`)
		}
		if (gather < -1e-9) found.push(`${node.item}: gathers ${gather}`)
		if (node.kind === 'group') {
			const total = (field: 'needed' | 'fromInventory' | 'fromCrafting') =>
				node.uses.reduce((sum, use) => sum + use[field], 0)
			for (const field of ['needed', 'fromInventory', 'fromCrafting'] as const)
				if (!close(total(field), node[field]))
					found.push(`${node.item}: uses' ${field} ${total(field)}`)
		}
		if (node.kind === 'group')
			for (const stock of node.inventoryUsed) reserve(stock.item, stock.qty)
		else reserve(node.item, node.fromInventory)
		// Demand that reaches an item is either its own need or gathered at a cycle.
		const demand =
			sum(targets, node.item) +
			plan.edges
				.filter((edge) => edge.from === node.item)
				.reduce((total, edge) => total + edge.qty, 0)
		const cyclic = sum(plan.raw, node.item) - Math.max(0, gather)
		if (cyclic < -1e-9 || !close(demand, node.needed + cyclic))
			found.push(`${node.item}: demand ${demand}, needed ${node.needed}`)
	}
	for (const [item, qty] of reserved)
		if (qty > Math.max(0, options.inventory[item] ?? 0) + 1e-9)
			found.push(`${item}: reserves ${qty} of ${options.inventory[item] ?? 0}`)
	for (const [index, stack] of plan.raw.entries())
		if (stack.qty <= 0 || (index > 0 && stack.qty > plan.raw[index - 1]!.qty))
			found.push(`raw ${stack.item}: out of order or empty`)
	return found
}

function random(seed: number) {
	return () => {
		seed = (seed + 0x6d2b79f5) | 0
		let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296
	}
}

it.each([
	['Enshrouded', enshrouded],
	["Don't Starve Together", dontStarveTogether],
])('keeps plan invariants for every %s recipe', (_, bundled) => {
	const game = Schema.decodeUnknownSync(GameData)(bundled)
	const groups = game.ingredientGroups ?? {}
	const catalog = catalogOf(game.recipes, groups)
	expect(Schema.is(Catalog)(catalog)).toBe(true)
	const next = random(game.recipes.length)
	const found: string[] = []
	for (const item of catalog.recipes.keys()) {
		const targets = [{ item, qty: 1 + Math.floor(next() * 5) }]
		const empty: PlanOptions = { recipeChoice: {}, gather: [], inventory: {} }
		const first = planCrafting(catalog, targets, empty)
		// Own a random share of everything the plan touches, members included.
		const inventory: Record<string, number> = {}
		for (const node of first.nodes)
			for (const owned of [node.item, ...groupMembers(groups[node.item])])
				if (next() < 0.5)
					inventory[owned] = Math.floor(next() * (node.needed + 3) * 1.5)
		const stocked: PlanOptions = { ...empty, inventory }
		for (const [plan, options] of [
			[first, empty],
			[planCrafting(catalog, targets, stocked), stocked],
		] as const) {
			if (!Schema.is(Plan)(plan)) found.push(`${item}: not a Plan`)
			for (const problem of violations(plan, targets, options, groups))
				found.push(
					`${item} with ${JSON.stringify(options.inventory)}: ${problem}`
				)
		}
	}
	expect(found.slice(0, 5)).toEqual([])
})
