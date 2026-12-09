import './index.css'
import { GetGame } from '#queries/GetGame'
import { GetPlan } from '#queries/GetPlan'
import { Effect, Layer } from 'effect'
import { FetchHttpClient } from 'effect/http'
import { AtomRegistry } from 'effect/reactivity'
import { Component, Router } from 'effect/ui'
import { BrowserHost, BrowserRouter } from 'effect/ui/html'

import { App } from './App.ts'
import { GetPlanGraph, GetVisibleGraph } from './components/graphPlan.ts'
import { ReadInventory } from './components/InventoryImport.ts'
import { LayoutGraph } from './components/LayoutGraph.ts'
import { ComparePlans } from './components/PlanWorkspace.ts'
import { AppRoute } from './routes.ts'

const root = document.getElementById('root')
if (!root) throw new Error('Missing root element')

const fiber = BrowserHost.mount(
	App.pipe(
		Component.provide([
			Layer.mergeAll(
				ComparePlans.layer,
				GetVisibleGraph.layer.pipe(Layer.provideMerge(GetPlanGraph.layer))
			).pipe(
				Layer.provideMerge(GetPlan.layer),
				Layer.provideMerge(GetGame.layer)
			),
			ReadInventory.layer,
			LayoutGraph.layer,
		])
	),
	Router.props(AppRoute),
	root
).pipe(
	Layer.provide([
		FetchHttpClient.layer,
		AtomRegistry.layer,
		BrowserRouter.layer({ routes: AppRoute }),
	]),
	Layer.launch,
	Effect.runFork
)
if (import.meta.hot) import.meta.hot.dispose(() => fiber.interruptUnsafe())
