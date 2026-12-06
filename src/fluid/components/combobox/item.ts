/** `V` is the flavour's view type for the icon. */
export interface Item<V = unknown> {
  readonly value: string;
  readonly label: string;
  readonly icon?: V;
  readonly disabled?: boolean;
}
export type ItemData<V = unknown> = string | Item<V>;
export const itemLabel = (item: string | { readonly label: string }): string =>
  typeof item === 'string' ? item : item.label;
export const itemValue = (item: ItemData): string => (typeof item === 'string' ? item : item.value);
export const itemDisabled = (item: ItemData): boolean =>
  typeof item !== 'string' && !!item.disabled;
