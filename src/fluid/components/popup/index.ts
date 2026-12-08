import * as popupStyle from './classes';
import { Check } from 'lucide';
import type { View } from 'effect/ui';
import type { Html } from 'effect/ui/html';
import { domMount } from '../dom-mount';
import { KeyCaps } from '../key-cap';
import { Icon } from '../icons';
import { mountPopup } from './behaviour';

/** Lucide's check with a unit path length, so CSS can draw it in. Its path
 * runs right to left, so `popupStyle.check` hides it at offset -1 to draw
 * it in from the left. */
const drawnCheck = Check.map(
  ([tag, attrs]) => [tag, { ...attrs, pathLength: 1 }] as (typeof Check)[number],
);

/** Scroll tracks, hover, selection and focus ring on a popup's viewport. */
export const PopupVisuals = domMount('PopupVisuals', mountPopup);

export interface RowContentProps<Msg> {
  readonly label: string;
  readonly destructive?: boolean;
  readonly icon?: View.Content<Msg>;
  readonly leading?: View.Content<Msg>;
  readonly check?: boolean;
  readonly trailing?: View.Content<Msg>;
  readonly shortcut?: string | readonly string[];
}

/** A popup row's content; the enclosing primitive supplies role and state. */
export function RowContent<Msg>(h: Html.H<Msg>, props: RowContentProps<Msg>) {
  return h.span
    .attr('data-popup-row-content', '')
    .class(popupStyle.content)
    .attr('data-destructive', props.destructive ? '' : undefined)
    .children(
      props.leading
        ? h.span
            .attr('data-popup-row-leading', '')
            .class(popupStyle.leading)
            .children(props.leading)
        : null,
      props.icon
        ? h.span
            .attr('data-popup-row-icon', '')
            .class(popupStyle.icon(props.destructive))
            .attr('aria-hidden', 'true')
            .children(props.icon)
        : null,
      h.span
        .attr('data-popup-row-label', '')
        .class(popupStyle.label)
        .children(
          h.span
            .class(popupStyle.reserve)
            .style({ fontVariationSettings: "'wght' 550, 'opsz' 18" })
            .attr('aria-hidden', 'true')
            .attr('data-label', props.label),
          h.span.class(popupStyle.visible(props.destructive)).children(props.label),
        ),
      props.trailing
        ? h.span
            .attr('data-popup-row-icon', '')
            .attr('data-popup-row-trailing', '')
            .class(popupStyle.icon())
            .attr('aria-hidden', 'true')
            .children(props.trailing)
        : null,
      props.check
        ? h.span
            .attr('data-popup-row-check', '')
            .class(popupStyle.check)
            .attr('aria-hidden', 'true')
            .children(
              Icon<Msg>(drawnCheck).attr('stroke-width', '2'),
            )
        : null,
      props.shortcut?.length
        ? KeyCaps(h, { keys: props.shortcut }).attr('aria-hidden', 'true')
        : null,
    );
}
