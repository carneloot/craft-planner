import { untitled, lucide, type Definitions } from './data';
import { tabler, phosphor, phosphorRegular, hugeicons } from './additional-data';
export const iconLibraries = ['Lucide', 'Tabler', 'Phosphor', 'HugeIcons', 'Untitled UI'] as const;
export type IconLibrary = (typeof iconLibraries)[number];
export const iconDefinitions: Readonly<Record<string, Definitions>> = {
  Lucide: lucide,
  Tabler: tabler,
  Phosphor: phosphor,
  HugeIcons: hugeicons,
  'Untitled UI': untitled,
};
export { phosphorRegular, untitled };
export type { IconName } from './data';

export const iconStroke = (library?: string) =>
  library === 'Lucide' || library === 'Tabler'
    ? 'stroke-2'
    : library === 'HugeIcons' || library === 'Phosphor'
      ? undefined
      : 'stroke-1';
