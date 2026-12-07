import * as styles from './classes';
import * as popupStyle from '../popup/classes';
import { weightClass } from '../icons/classes';
import { Component, UiSchema, type View } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { Combobox as KitCombobox } from 'effect/ui/kit';
import { ComboboxChangeReason } from 'effect/ui/kit/Combobox';
import { Schema } from 'effect';
import { Icon } from '../icons';
import { createCandidate } from '../options';
import { PopupVisuals, RowContent } from '../popup';
import { path, svg } from '../svg';
import { domMount } from '../dom-mount';
import { mountCaretAfterInsert } from './behaviour';
import { matches, type Filter } from './filter';

export const ComboboxItem = Schema.Struct({
  value: Schema.String,
  label: Schema.String,
  disabled: Schema.optional(Schema.Boolean),
});
export type ComboboxItem = typeof ComboboxItem.Type;

export const FluidComboboxProps = Schema.Struct({
  items: Schema.Array(ComboboxItem),
  /** Pre-ranked visible choices; items still supplies labels for selected chips. */
  filteredItems: Schema.optional(Schema.Array(ComboboxItem)),
  open: Schema.optional(Schema.Boolean),
  /** The single value; '' for none. */
  value: Schema.optional(Schema.String),
  defaultValue: Schema.optional(Schema.Union([Schema.String, Schema.Array(Schema.String)])),
  inputValue: Schema.optional(Schema.String),
  filter: Schema.optional(
    Schema.declare((value): value is Filter<ComboboxItem> => typeof value === 'function'),
  ),
  /** Set for a multiple combobox: the chosen values, drawn as chips. */
  values: Schema.optional(Schema.Array(Schema.String)),
  hideSelected: Schema.optional(Schema.Boolean),
  allSelectedLabel: Schema.optional(Schema.String),
  label: Schema.String,
  placeholder: Schema.optional(Schema.String),
  emptyLabel: Schema.optional(Schema.String),
  clearable: Schema.optional(Schema.Boolean),
  disabled: Schema.optional(Schema.Boolean),
  readOnly: Schema.optional(Schema.Boolean),
  error: Schema.optional(Schema.String),
  size: Schema.optional(Schema.Literals(['default', 'compact'])),
  radius: Schema.optional(Schema.Literals(['rounded', 'pill', 'sharp'])),
  variant: Schema.optional(Schema.Literals(['bordered', 'borderless'])),
  name: Schema.optional(Schema.String),
  creatable: Schema.optional(Schema.Boolean),
});
export type FluidComboboxProps = typeof FluidComboboxProps.Type;

const FluidComboboxMessage = UiSchema.TaggedEnum({
  RequestedOpenCombobox: {},
  RequestedCloseCombobox: { reason: ComboboxChangeReason },
  RequestedComboboxText: { inputValue: Schema.String, reason: ComboboxChangeReason },
  PickedCombobox: {
    value: Schema.NullOr(Schema.Union([Schema.String, Schema.Array(Schema.String)])),
  },
});
export const FluidComboboxEvents = UiSchema.TaggedEnum({
  /** A single combobox picked a value, or '' when cleared. */
  Picked: { value: Schema.String },
  /** A multiple combobox's chosen values changed. */
  Changed: { values: Schema.Array(Schema.String) },
  /** The "Create" row asked for its query. */
  Created: { query: Schema.String },
  /** The user typed into the input. */
  Typed: { text: Schema.String, reason: ComboboxChangeReason },
  /** The list opened or closed, by any cause. */
  OpenChanged: { open: Schema.Boolean, reason: Schema.optional(ComboboxChangeReason) },
});

const candidate = (items: readonly ComboboxItem[], query: string) =>
  createCandidate(items, query, (value) => value.toLocaleLowerCase());

/** The rows to draw and the "Create" row, from the props and the text. */
export function comboboxRows(props: FluidComboboxProps, query: string) {
  const multiple = props.values !== undefined;
  const selected = props.items.find((item) => item.value === props.value);
  const shown = (props.filteredItems ?? matches(props.items, query, props.filter, selected?.label)).filter(
    (item) => !multiple || !props.hideSelected || !props.values!.includes(item.value),
  );
  const label = props.creatable ? candidate(props.items, query) : undefined;
  let value = '\u0000ff-combobox-create';
  while (props.items.some((item) => item.value === value)) value += ':';
  return { shown, selected, create: label ? { value, query: label } : undefined };
}

function selectionProps(
  props: FluidComboboxProps,
  selection: NonNullable<FluidComboboxProps['defaultValue']> | null,
): FluidComboboxProps {
  if (props.value !== undefined || props.values !== undefined || props.defaultValue === undefined) {
    return props;
  }
  return typeof selection === 'string'
    ? { ...props, value: selection }
    : { ...props, values: selection ?? [] };
}

/** Owns whether the list is open and the text being typed; the caller owns
 * the value or values. */
export const FluidCombobox = Html.component({
  name: 'FluidCombobox',
  props: FluidComboboxProps,
  model: Schema.Struct({
    open: Schema.Boolean,
    selection: Schema.NullOr(Schema.Union([Schema.String, Schema.Array(Schema.String)])),
    text: Schema.String,
    editing: Schema.Boolean,
    /** Just after a multi pick: the kit then clears the text and closes,
     * which Base UI and Foldkit don't; both requests are held off. */
    held: Schema.Boolean,
  }),
  message: FluidComboboxMessage,
  events: FluidComboboxEvents,
}).make({
  init: ({ props }) => ({
    open: false,
    selection: props.defaultValue ?? null,
    text: '',
    editing: false,
    held: false,
  }),
  update: ($, message) =>
    FluidComboboxMessage.match(message, {
      RequestedOpenCombobox: () =>
        $.evolve({ open: true, held: false }).emit(FluidComboboxEvents.OpenChanged({ open: true })),
      RequestedCloseCombobox: ({ reason }) =>
        $.model.held
          ? $.evolve({ held: false })
          : $.evolve({ open: false, text: '', editing: false }).emit(
              FluidComboboxEvents.OpenChanged({ open: false, reason }),
            ),
      RequestedComboboxText: ({ inputValue, reason }) =>
        $.model.held && inputValue === ''
          ? $.model
          : $.evolve({ text: inputValue, editing: true, held: false }).emit(
              FluidComboboxEvents.Typed({ text: inputValue, reason }),
            ),
      PickedCombobox: ({ value }) => {
        const props = selectionProps($.props, $.model.selection);
        const { create } = comboboxRows(
          props,
          props.inputValue ?? ($.model.editing ? $.model.text : ''),
        );
        const values = Array.isArray(value) ? value : value === null ? [] : [value];
        // Several picks keep the list open on the query, as Base UI and
        // Foldkit do; one pick settles the field.
        const multiple = props.values !== undefined;
        if (create && values.includes(create.value))
          return $.evolve(multiple ? { held: true } : { text: '', editing: false }).emit(
            FluidComboboxEvents.Created({ query: create.query }),
          );
        return multiple
          ? $.evolve({ held: true, selection: values }).emit(
              FluidComboboxEvents.Changed({ values }),
            )
          : $.evolve({ editing: false, selection: values[0] ?? '' }).emit(
              FluidComboboxEvents.Picked({ value: values[0] ?? '' }),
            );
      },
    }),
  parts: (p, model) => {
    const props = selectionProps(p.props, model.selection);
    const multiple = props.values !== undefined;
    const query = props.inputValue ?? (model.editing ? model.text : '');
    const text = props.inputValue ?? (multiple || model.editing ? model.text : undefined);
    const rows = comboboxRows(props, query);
    const filtered = [
      ...rows.shown,
      ...(rows.create ? [{ value: rows.create.value, label: rows.create.query }] : []),
    ];
    return p.child(KitCombobox, {
      props: {
        open: props.open ?? model.open,
        inputValue: text ?? rows.selected?.label ?? '',
        items: [
          ...props.items,
          ...(rows.create ? [{ value: rows.create.value, label: rows.create.query }] : []),
        ],
        filteredItems: filtered,
        value: multiple ? props.values : props.value || null,
        multiple,
        placeholder: multiple && props.values!.length ? '' : (props.placeholder ?? 'Search…'),
        disabled: props.disabled,
        readOnly: props.readOnly,
        name: props.name,
        modal: false,
        openOnInputClick: true,
        // Typing highlights the first match, so Enter picks it (Foldkit's).
        // On open the kit highlights the current pick, as its Select does.
        autoHighlight: true,
        sideOffset: 6,
        collisionPadding: 8,
        side: 'bottom',
        align: 'start',
      },
      onEmit: {
        RequestedOpen: () => FluidComboboxMessage.RequestedOpenCombobox(),
        RequestedClose: ({ reason }) => FluidComboboxMessage.RequestedCloseCombobox({ reason }),
        RequestedInputValue: ({ inputValue, reason }) =>
          FluidComboboxMessage.RequestedComboboxText({ inputValue, reason }),
        Picked: ({ value }) => FluidComboboxMessage.PickedCombobox({ value }),
        Highlighted: () => undefined,
        Settled: () => undefined,
      },
      parts: (combobox) => ({
        ...combobox,
        rows,
        value: props.value,
        values: props.values,
        popupId: p.id('popup'),
        text: text ?? rows.selected?.label ?? '',
      }),
    });
  },
});

type ComboboxParts = Component.Headless.Parts<typeof FluidCombobox>;

export interface ComboboxOptions<Msg> {
  readonly key?: string;
  readonly props: FluidComboboxProps;
  readonly onPick?: (value: string) => Msg | undefined;
  readonly onChange?: (values: readonly string[]) => Msg;
  readonly onCreate?: (query: string) => Msg | undefined;
  /** Hears each edit of the input's text. */
  readonly onType?: (text: string, reason: ComboboxChangeReason) => Msg | undefined;
  /** Hears the list open and close. */
  readonly onOpenChange?: (open: boolean, reason?: ComboboxChangeReason) => Msg | undefined;
  readonly icon?: View.Content<Msg>;
  readonly icons?: string;
  readonly itemIcon?: (item: ComboboxItem) => View.Content<Msg> | undefined;
  readonly createLabel?: (query: string) => string;
  readonly createIcon?: View.Content<Msg>;
  readonly footer?: View.Content<Msg>;
}

const chevron = <Msg>() =>
  svg<Msg>()
    .attrs({
      viewBox: '0 0 24 24',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': '2',
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      'aria-hidden': 'true',
    })
    .children(path<Msg>().attr('d', 'm6 9 6 6 6-6'));

/** Keeps the caret after typed text; see `mountCaretAfterInsert`. */
export const CaretAfterInsert = domMount('CaretAfterInsert', mountCaretAfterInsert);

function layout<Msg>(h: Html.H<Msg>, combobox: ComboboxParts, options: ComboboxOptions<Msg>) {
  const props = { ...options.props, value: combobox.value, values: combobox.values };
  const multiple = props.values !== undefined;
  const { rows } = combobox;
  const allSelected =
    multiple &&
    props.hideSelected &&
    !combobox.text &&
    props.items.length > 0 &&
    !rows.shown.length;
  const input = combobox.input(
    h.input
      .class(styles.input(props, multiple))
      .attr('data-slot', 'combobox-input')
      .attrs({
        'aria-label': props.label,
        'aria-describedby': props.error ? `${combobox.popupId}-error` : undefined,
        'aria-invalid': props.error ? 'true' : undefined,
        'data-invalid': props.error ? '' : undefined,
        // The kit takes the placeholder but leaves the input's attribute to us.
        placeholder:
          multiple && props.values!.length ? undefined : (props.placeholder ?? 'Search…'),
        size: multiple ? String(Math.max(1, combobox.text.length + 1)) : undefined,
      }),
  );
  const chips = multiple
    ? combobox
        .chips(
          h.div
            .class(styles.chips)
            .attr('data-slot', 'combobox-chips')
            .attrs({
              'data-has-selection': String(!!props.values!.length),
              'data-has-icon': String(!!options.icon),
            }),
        )
        .children(
          props.values!.map((value) => {
            const label = props.items.find((item) => item.value === value)?.label ?? value;
            return combobox
              .chip({
                element: h.div.class(styles.chip(props)).attr('data-slot', 'combobox-chip').attrs({
                  'aria-label': label,
                  'data-combobox-chip': '',
                  'data-value': value,
                }),
                value,
              })
              .children(
                h.span.class('truncate').attr('data-slot', 'combobox-chip-label').children(label),
                combobox
                  .chipRemove({
                    element: h.button
                      .class(styles.remove(props))
                      .attr('data-slot', 'combobox-chip-remove')
                      .attrs({
                        'aria-label': `Remove ${label}`,
                        'data-chip-remove': '',
                      }),
                    value,
                  })
                  .children(Icon<Msg>('x', options.icons).attr('stroke-width', '2')),
              );
          }),
          h.span
            .key('input')
            .class('flex min-w-6 flex-auto')
            .attr('data-slot', 'combobox-chip-input')
            .children(input),
        )
    : input;
  const clear = props.clearable
    ? combobox.clear({
        element: h.button
          .class(styles.clear(props))
          .attr('data-slot', 'combobox-clear')
          .attr('aria-label', 'Clear'),
        keepMounted: true,
      })
    : undefined;
  return h.div
    .class(styles.field)
    .attr('data-slot', 'combobox-field')
    .onMount(CaretAfterInsert({}))
    .children(
      h.div
        .class(styles.root)
        .attr('data-slot', 'combobox')
        .attrs({
          'data-size': props.size ?? 'default',
          'data-radius': props.radius ?? 'rounded',
          'data-variant': props.variant ?? 'bordered',
          'data-multiple': String(multiple),
          'data-invalid': props.error ? '' : undefined,
          'data-disabled': props.disabled ? '' : undefined,
        })
        .children(
          combobox
            .inputGroup(
              h.div
                .id(`${combobox.popupId}-anchor`)
                .class(styles.wrapper(props, multiple))
                .attr('data-slot', 'combobox-input-wrapper'),
            )
            .children(
              h.span
                .class('contents')
                .children(
                  options.icon
                    ? h.span
                        .class(styles.icon(props, multiple))
                        .attr('data-slot', 'combobox-icon')
                        .attr('aria-hidden', 'true')
                        .children(options.icon)
                    : null,
                ),
              chips,
              props.clearable
                ? h.span
                    .class(styles.clearSlot(props))
                    .attr('data-slot', 'combobox-clear-slot')
                    .children(
                      clear
                        ? clear
                            .attr(
                              'hidden',
                              !combobox.text && !(multiple ? props.values!.length : props.value)
                                ? ''
                                : undefined,
                            )
                            .children(Icon<Msg>('x', options.icons))
                        : null,
                    )
                : null,
              combobox
                .trigger(
                  h.button
                    .attr('data-slot', 'combobox-toggle')
                    .class(styles.toggle(props), weightClass.regular)
                    .attrs({ 'aria-label': 'Open', tabindex: '-1' }),
                )
                .children(chevron<Msg>()),
            ),
        ),
      combobox.backdrop?.(
        h.div
          .attr('data-popup-backdrop', '')
          .class(popupStyle.shield)
          .attrs({
            'aria-hidden': 'true',
            'data-slot': 'popup-shield',
            'data-shield-for': combobox.popupId,
            'data-shield-anchor': `${combobox.popupId}-anchor`,
          }),
      ) ?? null,
      combobox
        .positioner(h.div.attr('data-popup-positioner', '').class(popupStyle.positioner))
        .children(
          combobox
            .popup(
              h.div
                .attr('data-popup', '')
                .attr('data-combobox-popup', '')
                .class(popupStyle.panel, styles.popup)
                .attrs({
                  'data-shield-key': combobox.popupId,
                  'data-size': props.size ?? 'default',
                  'data-radius': props.radius === 'sharp' ? 'sharp' : 'rounded',
                  'data-selection': multiple ? 'multiple' : 'single',
                }),
            )
            .children(
              combobox
                .list(
                  h.div
                    .attr('data-popup-viewport', '')
                    .class(popupStyle.viewport, 'scroll-fade')
                    .onMount(PopupVisuals({})),
                )
                .children(
                  combobox.items.map((item) => {
                    const create = rows.create && item.value === rows.create.value;
                    return combobox
                      .item({
                        // A press on a row keeps focus in the input, as
                        // Foldkit's does: otherwise focus moves to the nearest
                        // focusable ancestor, and that blur closes the list
                        // after a multi pick.
                        element: h.div
                          .attr('data-popup-row', '')
                          .class(popupStyle.row)
                          .on('mousedown', () => undefined, { preventDefault: true }),
                        value: item.value,
                      })
                      .children(
                        RowContent(h, {
                          label: create
                            ? (options.createLabel?.(item.label) ?? `Create “${item.label}”`)
                            : item.label,
                          icon: create
                            ? (options.createIcon ?? Icon<Msg>('plus', options.icons))
                            : options.itemIcon?.(item),
                          check: true,
                        }),
                      );
                  }),
                ),
              // Like Foldkit, the empty status shows only while nothing matches.
              combobox.items.length
                ? null
                : combobox
                    .empty(
                      h.div
                        .class(styles.empty(props))
                        .attr('data-slot', 'combobox-empty')
                        .attrs({ role: 'status', 'aria-live': 'polite' }),
                    )
                    .children(
                      allSelected
                        ? (props.allSelectedLabel ?? props.emptyLabel ?? 'No results found.')
                        : (props.emptyLabel ?? 'No results found.'),
                    ),
              options.footer,
            ),
        ),
      props.error
        ? h.span
            .id(`${combobox.popupId}-error`)
            .class(styles.error)
            .attr('data-slot', 'combobox-error')
            .children(props.error)
        : null,
    );
}

/** A Fluid combobox: a text field that filters a list and picks one value,
 * or, with `values`, several shown as chips. */
export function Combobox<Msg>(h: Html.H<Msg>, options: ComboboxOptions<Msg>) {
  return FluidCombobox(h, {
    key: options.key,
    props: options.props,
    onEmit: {
      Picked: ({ value }) => options.onPick?.(value),
      Changed: ({ values }) => options.onChange?.(values),
      Created: ({ query }) => options.onCreate?.(query),
      Typed: ({ text, reason }) => options.onType?.(text, reason),
      OpenChanged: ({ open, reason }) => options.onOpenChange?.(open, reason),
    },
    view: (combobox) => layout(h, combobox, options),
  });
}
