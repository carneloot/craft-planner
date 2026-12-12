import { GameId } from '#domain/Recipe'
import { RoomId, ValidRoomId } from '#domain/room'
import { CreateRoom, RoomAttempts, roomConnection, Rooms } from '#state/Rooms'
import { SavedPlans } from '#state/SavedPlans'
import * as Clipboard from '@effect/platform-browser/Clipboard'
import { Effect, Schema } from 'effect'
import { Command, Subscription, UiSchema } from 'effect/ui'
import { Html } from 'effect/ui/html'
import { Popover } from 'effect/ui/kit'
import { User, Users } from 'lucide'

import { Button } from '../fluid/components/button'
import { Icon } from '../fluid/components/icons'
import { Input } from '../fluid/components/input'
import { AppRoute } from '../routes.ts'
import { railButton } from './AppRail.ts'

const Message = UiSchema.TaggedEnum({
	ClickedCreate: {},
	Created: {
		id: Schema.NullOr(RoomId),
		error: Schema.NullOr(Schema.String),
	},
	ClickedJoin: {},
	UpdatedInvite: { value: Schema.String },
	SubmittedJoin: {},
	ClickedLeave: {},
	ClickedReconnect: {},
	ClickedCopy: {},
	Copied: { ok: Schema.Boolean },
	RequestedOpen: {},
	RequestedClose: {},
})

const Events = UiSchema.TaggedEnum({
	ChangedRoom: { id: Schema.NullOr(RoomId) },
})

const CopyInvite = Command.make(
	'CopyRoomInvite',
	{ args: { gameId: GameId, id: RoomId } },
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
		gameId: GameId,
		roomId: Schema.NullOr(RoomId),
	}),
	model: Schema.Struct({
		joining: Schema.Boolean,
		invite: Schema.String,
		busy: Schema.Boolean,
		error: Schema.NullOr(Schema.String),
		copied: Schema.Boolean,
		open: Schema.Boolean,
	}),
	message: Message,
	events: Events,
	reads: {
		room: { provider: Rooms, select: (_model, props) => props.gameId },
		attempts: {
			provider: RoomAttempts,
			select: (_model, props) => props.gameId,
		},
		saved: { provider: SavedPlans, select: (_model, props) => props.gameId },
	},
}).make({
	init: () => ({
		joining: false,
		invite: '',
		busy: false,
		error: null,
		copied: false,
		open: false,
	}),
	subscriptions: ({ props }) => [
		props.roomId !== null &&
			Subscription.make(
				'RoomConnection',
				[props.gameId, props.roomId],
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
				if (!Schema.is(ValidRoomId)(id)) {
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
				return $.run(RoomAttempts.set($.props.gameId, $.reads.attempts + 1))
			case 'ClickedCopy':
				return $.props.roomId
					? $.run(
							CopyInvite.make({
								gameId: $.props.gameId,
								id: $.props.roomId,
							}).pipe(Command.map((ok) => Message.Copied({ ok })))
						)
					: $.model
			case 'RequestedOpen':
				return $.evolve({ open: true })
			case 'RequestedClose':
				return $.evolve({ open: false })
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
		const status = active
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
		const title = active ? 'Shared inventory' : 'Solo inventory'
		return Popover(h, {
			props: { open: model.open, side: 'right', align: 'end', sideOffset: 8 },
			onEmit: {
				RequestedOpen: () => Message.RequestedOpen(),
				RequestedClose: () => Message.RequestedClose(),
				Settled: () => undefined,
			},
			view: (popover) =>
				h.div.children(
					popover
						.trigger({ element: h.button })
						.attrs({
							type: 'button',
							'aria-label': `Inventory room: ${title}`,
							title,
						})
						.class('relative', railButton)
						.children(
							Icon(active ? Users : User, { className: 'size-5' }),
							(active || error) &&
								h.span
									.attr('aria-hidden', 'true')
									.class(
										'absolute top-1.5 right-1.5 size-2 rounded-full',
										error || room.status === 'disconnected'
											? 'bg-ember'
											: room.status === 'connected'
												? 'bg-moss'
												: 'bg-muted-foreground'
									)
						),
					popover.portal(h.div)?.children(
						popover.positioner(h.div).children(
							popover
								.popup(
									h.div.class(
										'flex w-80 max-w-[calc(100vw-5rem)] flex-col gap-3 rounded-lg border border-border bg-background p-4 shadow-xl'
									)
								)
								.children(
									h.div
										.class('flex flex-col gap-1')
										.children(
											popover
												.title(h.h2.class('text-sm font-medium'))
												.children(title),
											popover
												.description(h.p.class('text-xs text-muted-foreground'))
												.attr('role', 'status')
												.children(status)
										),
									h.div
										.class('flex flex-wrap items-center gap-2')
										.children(actions),
									!active &&
										model.joining &&
										h.form
											.class('flex flex-col gap-2')
											.on('submit', Message.SubmittedJoin(), {
												preventDefault: true,
											})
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
						)
					)
				),
		})
	},
})
