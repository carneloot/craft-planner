import type { IconNode } from 'lucide';
import { circle, ellipse, line, path, polygon, polyline, rect, svg } from '../svg';

const shapes = { path, circle, rect, line, polyline, polygon, ellipse };

/** A Lucide icon, such as `Icon(Search)` with `Search` imported from
 * `lucide`. Returns the `<svg>` builder, so callers can add classes or
 * attributes. */
export function Icon<Msg = never>(node: IconNode, options: { readonly className?: string } = {}) {
  return svg<Msg>()
    .attrs({
      viewBox: '0 0 24 24',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': '1.5',
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      'aria-hidden': 'true',
    })
    .class(options.className)
    .children(
      node.map(([tag, attrs]) =>
        shapes[tag as keyof typeof shapes]<Msg>().attrs(attrs as Record<string, string>),
      ),
    );
}
