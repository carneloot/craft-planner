import { RoomId } from '#domain/room'
import { CreateRoom, roomConnection, Rooms } from '#state/Rooms'
import { SavedPlans } from '#state/SavedPlans'
import * as Clipboard from '@effect/platform-browser/Clipboard'
import { Effect, Schema } from 'effect'
import { Command, Subscription, UiSchema } from 'effect/ui'
import { Html } from 'effect/ui/html'

import { Button } from '../fluid/components/button'
import { Input } from '../fluid/components/input'
import { AppRoute } from '../routes.ts'

const Message = UiSchema.TaggedEnum({
	ClickedCreate: {},
	Created: {
		id: Schema.NullOr(Schema.String),
		error: Schema.NullOr(Schema.String),
	},
	ClickedJoin: {},
	UpdatedInvite: { value: Schema.String },
	SubmittedJoin: {},
	ClickedLeave: {},
	ClickedReconnect: {},
	ClickedCopy: {},
	Copied: { ok: Schema.Boolean },
})

const Events = UiSchema.TaggedEnum({
	ChangedRoom: { id: Schema.NullOr(Schema.String) },
})

const CopyInvite = Command.make(
	'CopyRoomInvite',
	{ args: { gameId: Schema.String, id: Schema.String } },
	({ gameId, id }) =>
		Effect.gen(function* () {
			const clipboard = yield* Clipboard.Clipboard
			yield* clipboard.writeString(
				new URL(
					AppRoute.Planner.href({
						params: { gameId },
						search: { room: id },
					}),
					location.origin
				).href
			)
			return true
		}).pipe(
			Effect.orElseSucceed(() => false),
			Effect.provide(Clipboard.layer)
		)
)

/** Room membership is independent of the source of its inventory. */
export const RoomPanel = Html.component({
	name: 'RoomPanel',
	props: Schema.Struct({
		gameId: Schema.String,
		roomId: Schema.NullOr(Schema.String),
	}),
	model: Schema.Struct({
		joining: Schema.Boolean,
		invite: Schema.String,
		busy: Schema.Boolean,
		error: Schema.NullOr(Schema.String),
		copied: Schema.Boolean,
		attempt: Schema.Number,
	}),
	message: Message,
	events: Events,
	reads: {
		room: { provider: Rooms, select: (_model, props) => props.gameId },
		saved: { provider: SavedPlans, select: (_model, props) => props.gameId },
	},
}).make({
	init: () => ({
		joining: false,
		invite: '',
		busy: false,
		error: null,
		copied: false,
		attempt: 0,
	}),
	subscriptions: ({ props, model }) => [
		props.roomId !== null &&
			Subscription.make(
				'RoomConnection',
				[props.gameId, props.roomId, model.attempt],
				([gameId, id]) => roomConnection(gameId, id)
			),
	],
	update: ($, message) => {
		switch (message._tag) {
			case 'ClickedCreate':
				if ($.model.busy || $.props.roomId) return $.model
				return $.evolve({ busy: true, error: null }).run(
					CreateRoom.make({
						gameId: $.props.gameId,
						inventory: $.reads.saved.inventory,
					}).pipe(Command.map((result) => Message.Created(result)))
				)
			case 'Created': {
				const step = $.evolve({
					busy: false,
					error: message.error,
					copied: false,
				})
				return message.id
					? step.emit(Events.ChangedRoom({ id: message.id }))
					: step
			}
			case 'ClickedJoin':
				return $.evolve({ joining: !$.model.joining, error: null })
			case 'UpdatedInvite':
				return $.evolve({ invite: message.value, error: null })
			case 'SubmittedJoin': {
				let id = $.model.invite.trim()
				try {
					id = new URL(id).searchParams.get('room') ?? ''
				} catch {
					/* A bare room code is accepted too. */
				}
				if (!Schema.is(RoomId)(id)) {
					return $.evolve({
						error: 'Paste a room invite link or its 32-character room code.',
					})
				}
				return $.evolve({
					joining: false,
					invite: '',
					error: null,
					copied: false,
				}).emit(Events.ChangedRoom({ id }))
			}
			case 'ClickedLeave':
				return $.evolve({ error: null, copied: false }).emit(
					Events.ChangedRoom({ id: null })
				)
			case 'ClickedReconnect':
				return $.evolve({ attempt: $.model.attempt + 1 })
			case 'ClickedCopy':
				return $.props.roomId
					? $.run(
							CopyInvite.make({
								gameId: $.props.gameId,
								id: $.props.roomId,
							}).pipe(Command.map((ok) => Message.Copied({ ok })))
						)
					: $.model
			case 'Copied':
				return $.evolve({
					copied: message.ok,
					error: message.ok
						? null
						: 'Copy the room URL from your address bar instead.',
				})
		}
	},
	view: (h, model) => {
		const room = h.reads.room
		const active = h.props.roomId !== null
		const error = model.error ?? room.error
		const inviteInput = Input(h, {
			id: 'room-invite',
			value: model.invite,
			autoComplete: 'off',
			onInput: (value) => Message.UpdatedInvite({ value }),
			invalid: model.error !== null,
			describedBy: error ? 'room-error' : undefined,
		})
		const actions = active
			? [
					room.status === 'disconnected' &&
						Button(h, {
							children: 'Reconnect',
							size: 'compact',
							onPress: Message.ClickedReconnect(),
						}),
					Button(h, {
						children: model.copied ? 'Invite copied' : 'Copy invite',
						size: 'compact',
						variant: 'secondary',
						onPress: Message.ClickedCopy(),
					}),
					Button(h, {
						children: 'Leave room',
						size: 'compact',
						variant: 'ghost',
						onPress: Message.ClickedLeave(),
					}),
				]
			: [
					Button(h, {
						children: model.busy ? 'Creating room…' : 'Create room',
						size: 'compact',
						variant: 'secondary',
						disabled: model.busy,
						onPress: Message.ClickedCreate(),
					}),
					Button(h, {
						children: model.joining ? 'Cancel' : 'Join room',
						size: 'compact',
						variant: 'ghost',
						disabled: model.busy,
						'aria-expanded': model.joining,
						onPress: Message.ClickedJoin(),
					}),
				]
		return h.section
			.attr('aria-label', 'Inventory room')
			.class(
				'flex shrink-0 flex-col gap-3 border-b border-border bg-surface-3 px-4 py-3'
			)
			.children(
				h.div
					.class('flex flex-wrap items-center justify-between gap-x-6 gap-y-2')
					.children(
						h.div.class('flex flex-col gap-1').children(
							h.p
								.class('text-sm font-medium')
								.children(active ? 'Shared inventory' : 'Solo inventory'),
							h.p
								.attr('role', 'status')
								.class('text-xs text-muted-foreground')
								.children(
									active
										? room.status === 'connected'
											? room.liveSync
												? room.hosting
													? 'You host live sync · Manual edits locked for everyone'
													: 'Live sync active · Manual edits locked for everyone'
												: room.pending
													? 'Saving shared counts…'
													: 'Connected · Everyone in this room can edit stock'
											: room.status === 'disconnected'
												? 'Disconnected · Showing last known counts'
												: 'Connecting to room…'
										: 'Share stock with friends. Your crafting targets stay personal.'
								)
						),
						h.div.class('flex flex-wrap items-center gap-2').children(actions)
					),
				!active &&
					model.joining &&
					h.form
						.class('flex max-w-xl flex-col gap-2')
						.on('submit', Message.SubmittedJoin(), { preventDefault: true })
						.children(
							h.label
								.attr('for', 'room-invite')
								.class('text-sm')
								.children('Room invite link or code'),
							h.div.class('flex items-center gap-2').children(
								h.div.class('min-w-0 flex-1').children(inviteInput),
								Button<typeof Message.Type>(h, {
									children: 'Join',
									type: 'submit',
									size: 'compact',
								})
							)
						),
				error &&
					h.p
						.id('room-error')
						.attr('role', 'alert')
						.class('text-sm text-ember')
						.children(error),
				active &&
					h.p
						.class('text-xs text-muted-foreground')
						.children(
							'Only share this invite with people you trust. Leaving restores your solo stock.'
						)
			)
	},
})
