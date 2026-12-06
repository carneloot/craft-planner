import { cn } from '../../lib/utils';
import { shapeClass, type Radius } from '../shape';
type Look = {
  size?: 'compact' | 'default';
  radius?: Radius;
  variant?: 'bordered' | 'borderless';
  error?: string;
};
export const field = 'flex flex-col gap-1 min-w-0';
const text = (p: Look) =>
  p.size === 'compact'
    ? 'text-[length:var(--fs-body-compact,12px)] leading-[var(--lh-body-compact,18px)]'
    : 'text-[length:var(--fs-body,13px)] leading-[var(--lh-body,20px)]';
export const root = 'relative group/combobox data-[open]:z-[var(--z-popover,60)]';
export const wrapper = (p: Look, multi: boolean) =>
  cn(
    'group flex items-center ring-1 cursor-text',
    'transition-[color,background-color,border-radius,box-shadow,opacity] duration-80',
    'data-[disabled]:opacity-50 data-[disabled]:pointer-events-none',
    p.variant === 'borderless'
      ? 'ring-transparent bg-transparent hover:bg-muted/50 hover:ring-border focus-within:bg-card focus-within:ring-border'
      : 'ring-border bg-transparent hover:bg-muted/50 focus-within:bg-card',
    multi && '!items-start',
    multi
      ? p.size === 'compact'
        ? 'min-h-7 py-1'
        : 'min-h-9 py-1.5'
      : p.size === 'compact'
        ? 'h-7'
        : 'h-9',
    p.size === 'compact' ? 'gap-1' : 'gap-2',
    p.size === 'compact' ? 'px-2' : 'px-2.5',
    p.size === 'compact' ? 'min-w-[128px]' : 'min-w-[160px]',
    shapeClass(p.radius),
    p.error && 'ring-destructive/50 hover:ring-destructive/50 focus-within:ring-destructive/50',
  );
export const input = (p: Look, multi: boolean) =>
  cn(
    'min-w-0 flex-1 rounded-none bg-transparent text-foreground placeholder:text-muted-foreground outline-none font-[inherit]',
    text(p),
    'pointer-coarse:text-[16px]',
    p.size === 'compact' ? 'leading-5' : 'leading-6',
    multi && (p.size === 'compact' ? 'h-5' : 'h-6'),
  );
export const icon = (p: Look, multi: boolean) =>
  cn(
    'flex shrink-0 items-center text-muted-foreground transition-[color,stroke-width] duration-80 group-focus-within:text-foreground [&_svg]:stroke-[1.5] group-focus-within:[&_svg]:stroke-[2]',
    p.size === 'compact' ? '[&_svg]:size-3.5' : '[&_svg]:size-4',
    multi && (p.size === 'compact' ? 'h-5' : 'h-6'),
  );
const button =
  'flex shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none transition-colors duration-80 hover:text-foreground focus-visible:ring-1 focus-visible:ring-[color:var(--focus-ring,#6B97FF)] disabled:pointer-events-none';
const controlSize = (p: Look) =>
  p.size === 'compact' ? 'size-5 [&_svg]:size-3.5' : 'size-6 [&_svg]:size-4';
export const clearSlot = (p: Look) =>
  cn('flex shrink-0 items-center justify-center', controlSize(p));
export const clear = (p: Look) =>
  cn(
    button,
    'hover:bg-hover active:bg-active transition-[color,background-color]',
    shapeClass(p.radius, 'rounded-md', 'rounded-full'),
    '[&[hidden]]:invisible [&[hidden]]:flex',
    controlSize(p),
    'relative before:absolute before:-inset-x-0.5',
    p.size === 'compact' ? 'before:-inset-y-1' : 'before:-inset-y-1.5',
  );
export const toggle = (p: Look) => cn(button, controlSize(p), '[&_svg]:stroke-2');
export const chips =
  'relative flex min-w-0 flex-1 flex-wrap items-center gap-1 data-[has-selection=true]:data-[has-icon=false]:-ml-1';
export const chip = (p: Look) =>
  cn(
    'inline-flex max-w-full shrink-0 items-center gap-0.5 bg-hover pl-2 pr-0.5 text-foreground',
    shapeClass(p.radius, 'rounded-md', 'rounded-full'),
    p.size === 'compact' ? 'h-5' : 'h-6',
    p.size === 'compact'
      ? 'text-[length:var(--fs-caption-compact,11px)] leading-[var(--lh-caption-compact,14px)]'
      : 'text-[length:var(--fs-caption,12px)] leading-[var(--lh-caption,16px)]',
    'relative origin-left outline-none focus-visible:ring-1 focus-visible:ring-[color:var(--focus-ring,#6B97FF)]',
  );
export const remove = (p: Look) =>
  cn(
    button,
    'relative rounded hover:bg-active before:absolute before:-inset-0.5',
    shapeClass(p.radius, 'rounded', 'rounded-full'),
    p.size === 'compact' ? 'size-4 [&_svg]:size-2.5' : 'size-5 [&_svg]:size-3',
  );
export const popup =
  'min-w-[var(--button-width,var(--anchor-width,160px))] max-h-[min(300px,var(--available-height,calc(100vh_-_16px)))] [&>[data-popup-viewport]:has(>[data-slot=combobox-empty])]:p-0';
export const empty = (p: Look) =>
  cn('my-auto px-3 text-center text-muted-foreground [&:not(:empty)]:py-6', text(p));
export const error =
  'text-[length:var(--fs-caption,12px)] leading-[var(--lh-caption,16px)] text-destructive pl-3';
