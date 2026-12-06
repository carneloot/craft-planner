import * as Cloudflare from '@alchemy.run/cloudflare'
import * as Alchemy from 'alchemy'
import * as Effect from 'effect/Effect'

export default Alchemy.Stack(
	'CraftPlanner',
	{
		providers: Cloudflare.providers(),
		state: Cloudflare.state(),
	},
	Effect.gen(function* () {
		const site = yield* Cloudflare.Website.EffectUI('Website', {
			name: 'craft-planner',
			domain: 'craft.carneloot.com',
			workersDev: false,
		})
		return { url: site.url }
	})
)
