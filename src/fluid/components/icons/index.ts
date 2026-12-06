import type { Definitions, IconName } from './data';
import { iconDefinitions, phosphorRegular, untitled } from './catalog';
import { circle, ellipse, g, line, path, polygon, polyline, rect, svg } from '../svg';
import { lightClass, regularClass, svgWeightClass } from './classes';
export { iconLibraries, type IconLibrary, type IconName } from './catalog';

const shapes = { path, circle, rect, line, polyline, polygon, ellipse };
const geometry = <Msg>(nodes: Definitions[IconName]) =>
  nodes.map(([tag, attrs]) => shapes[tag]<Msg>().attrs(attrs));

/** A licensed source glyph. Returns the `<svg>` builder, so callers can add
 * classes or attributes. Phosphor draws its light and regular weights and
 * lets CSS pick one. */
export function Icon<Msg = never>(
  name: IconName,
  set?: string,
  options: { readonly className?: string } = {},
) {
  const definitions = iconDefinitions[set ?? 'Untitled UI'] ?? untitled;
  const filled = set === 'Phosphor';
  const root = svg<Msg>()
    .attrs({
      ...(filled ? { 'data-icon-library': 'phosphor' } : {}),
      viewBox: filled ? '0 0 256 256' : '0 0 24 24',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': '1.5',
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      'aria-hidden': 'true',
    })
    .class(filled && svgWeightClass, options.className);
  if (!filled) return root.children(geometry<Msg>(definitions[name]));
  const weight = (className: string, nodes: Definitions[IconName]) =>
    g<Msg>()
      .class(className)
      .attrs({
        fill: 'currentColor',
        stroke: 'none',
        ...(className === regularClass ? { display: 'none', 'data-icon-weight': 'regular' } : {}),
      })
      .children(geometry<Msg>(nodes));
  return root.children(
    weight(lightClass, definitions[name]),
    weight(regularClass, phosphorRegular[name]),
  );
}
