import * as React from "react"
import { Select as SelectPrimitive } from "@base-ui/react/select"

import { cn } from "@/lib/utils"
import { ChevronDownIcon, CheckIcon, ChevronUpIcon } from "lucide-react"

interface SelectLabelsContextValue {
  getLabel: (val: any) => string | undefined;
  registerLabel: (val: string, label: string) => void;
}

const SelectLabelsContext = React.createContext<SelectLabelsContextValue | null>(null);

function looksLikeFirestoreId(val: any): boolean {
  if (typeof val !== 'string') return false;
  // Firestore auto-generated document IDs are typically 20 alphanumeric chars, e.g. "CiQUIsakv5yqjSRaciKX"
  return /^[a-zA-Z0-9_-]{18,32}$/.test(val.trim());
}

function extractTextFromNode(node: React.ReactNode): string {
  if (node === null || node === undefined || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) {
    return node
      .map(extractTextFromNode)
      .filter(Boolean)
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
  }
  if (React.isValidElement(node) && (node.props as any)?.children !== undefined) {
    return extractTextFromNode((node.props as any).children);
  }
  return '';
}

function collectSelectItems(node: React.ReactNode, map: Map<string, string>): void {
  if (!node) return;
  if (Array.isArray(node)) {
    node.forEach((child) => collectSelectItems(child, map));
    return;
  }
  if (React.isValidElement(node)) {
    const props = node.props as any;
    const isItem =
      node.type === SelectItem ||
      (node.type as any)?.displayName === 'SelectItem' ||
      props?.['data-slot'] === 'select-item';
    if (isItem && props && props.value !== undefined) {
      const valKey = String(props.value);
      const label =
        props.label ||
        (typeof props.children === 'string'
          ? props.children
          : extractTextFromNode(props.children));
      if (label) {
        map.set(valKey, label);
      }
    }
    if (props && props.children) {
      collectSelectItems(props.children, map);
    }
  }
}

function Select({ children, items, ...props }: SelectPrimitive.Root.Props<any>) {
  const dynamicLabelsRef = React.useRef<Map<string, string>>(new Map());
  const [, forceUpdate] = React.useState(0);

  const staticLabelsMap = React.useMemo(() => {
    const map = new Map<string, string>();
    if (!items) {
      collectSelectItems(children, map);
    }
    return map;
  }, [children, items]);

  const staticLabelsMapRef = React.useRef(staticLabelsMap);
  staticLabelsMapRef.current = staticLabelsMap;

  const registerLabel = React.useCallback((val: string, label: string) => {
    if (!label) return;
    if (staticLabelsMapRef.current.get(val) === label || dynamicLabelsRef.current.get(val) === label) {
      return;
    }
    dynamicLabelsRef.current.set(val, label);
    forceUpdate((n) => n + 1);
  }, []);

  const getLabel = React.useCallback(
    (val: any): string | undefined => {
      if (val === null || val === undefined) return undefined;
      const key = String(val);
      return staticLabelsMap.get(key) ?? dynamicLabelsRef.current.get(key);
    },
    [staticLabelsMap]
  );

  const prevResolvedItemsRef = React.useRef<Record<string, string>>({});

  const resolvedItems = React.useMemo(() => {
    if (items) return items;
    const obj: Record<string, string> = {};
    dynamicLabelsRef.current.forEach((v, k) => {
      obj[k] = v;
    });
    staticLabelsMap.forEach((v, k) => {
      obj[k] = v;
    });
    const prev = prevResolvedItemsRef.current;
    const prevKeys = Object.keys(prev);
    const nextKeys = Object.keys(obj);
    if (prevKeys.length === nextKeys.length && nextKeys.every((k) => prev[k] === obj[k])) {
      return prev;
    }
    prevResolvedItemsRef.current = obj;
    return obj;
  }, [items, staticLabelsMap]);

  const ctxValue = React.useMemo(
    () => ({ getLabel, registerLabel }),
    [getLabel, registerLabel]
  );

  return (
    <SelectLabelsContext.Provider value={ctxValue}>
      <SelectPrimitive.Root items={resolvedItems} {...props}>
        {children}
      </SelectPrimitive.Root>
    </SelectLabelsContext.Provider>
  );
}

function SelectGroup({ className, ...props }: SelectPrimitive.Group.Props) {
  return (
    <SelectPrimitive.Group
      data-slot="select-group"
      className={cn("scroll-my-1 p-1", className)}
      {...props}
    />
  )
}

function SelectValue({ className, children, placeholder, ...props }: SelectPrimitive.Value.Props) {
  const labelsCtx = React.useContext(SelectLabelsContext);

  return (
    <SelectPrimitive.Value
      data-slot="select-value"
      className={cn("flex flex-1 text-left truncate", className)}
      placeholder={placeholder}
      {...props}
    >
      {typeof children === 'function'
        ? children
        : (val: any) => {
            if (children) return children;
            if (val === null || val === undefined || val === '') {
              return placeholder ? (
                <span className="text-muted-foreground">{placeholder}</span>
              ) : null;
            }
            const mappedLabel = labelsCtx?.getLabel(val);
            if (mappedLabel) {
              return mappedLabel;
            }
            if (looksLikeFirestoreId(val)) {
              return placeholder || 'Selected';
            }
            return String(val);
          }}
    </SelectPrimitive.Value>
  )
}

function SelectTrigger({
  className,
  size = "default",
  children,
  ...props
}: SelectPrimitive.Trigger.Props & {
  size?: "sm" | "default"
}) {
  return (
    <SelectPrimitive.Trigger
      data-slot="select-trigger"
      data-size={size}
      className={cn(
        "flex w-full items-center justify-between gap-1.5 rounded-lg border border-input bg-transparent py-2 pr-2 pl-2.5 text-sm whitespace-nowrap transition-[border-color,background-color,box-shadow,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.99] outline-none select-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 data-placeholder:text-muted-foreground data-[size=default]:h-8 data-[size=sm]:h-7 data-[size=sm]:rounded-[min(var(--radius-md),10px)] *:data-[slot=select-value]:line-clamp-1 *:data-[slot=select-value]:flex *:data-[slot=select-value]:items-center *:data-[slot=select-value]:gap-1.5 dark:bg-input/30 dark:hover:bg-input/50 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
        className
      )}
      {...props}
    >
      {children}
      <SelectPrimitive.Icon
        render={
          <ChevronDownIcon className="pointer-events-none size-4 text-muted-foreground transition-transform duration-200 ease-[cubic-bezier(0.23,1,0.32,1)] in-data-[popup-open]:rotate-180" />
        }
      />
    </SelectPrimitive.Trigger>
  )
}

function SelectContent({
  className,
  children,
  side = "bottom",
  sideOffset = 6,
  align = "start",
  alignOffset = 0,
  alignItemWithTrigger = false,
  ...props
}: SelectPrimitive.Popup.Props &
  Pick<
    SelectPrimitive.Positioner.Props,
    "align" | "alignOffset" | "side" | "sideOffset" | "alignItemWithTrigger"
  >) {
  return (
    <SelectPrimitive.Portal>
      <SelectPrimitive.Positioner
        side={side}
        sideOffset={sideOffset}
        align={align}
        alignOffset={alignOffset}
        alignItemWithTrigger={alignItemWithTrigger}
        className="isolate z-[120]"
      >
        <SelectPrimitive.Popup
          data-slot="select-content"
          data-align-trigger={alignItemWithTrigger}
          className={cn("relative isolate z-[120] max-h-[min(20rem,var(--available-height))] w-(--anchor-width) min-w-36 origin-(--transform-origin) overflow-x-hidden overflow-y-auto rounded-lg bg-popover text-popover-foreground shadow-md ring-1 ring-foreground/10 duration-200 ease-[cubic-bezier(0.23,1,0.32,1)] data-[align-trigger=true]:animate-none data-[side=bottom]:slide-in-from-top-2 data-[side=inline-end]:slide-in-from-left-2 data-[side=inline-start]:slide-in-from-right-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95", className )}
          {...props}
        >
          <SelectScrollUpButton />
          <SelectPrimitive.List>{children}</SelectPrimitive.List>
          <SelectScrollDownButton />
        </SelectPrimitive.Popup>
      </SelectPrimitive.Positioner>
    </SelectPrimitive.Portal>
  )
}

function SelectLabel({
  className,
  ...props
}: SelectPrimitive.GroupLabel.Props) {
  return (
    <SelectPrimitive.GroupLabel
      data-slot="select-label"
      className={cn("px-1.5 py-1 text-xs text-muted-foreground", className)}
      {...props}
    />
  )
}

function SelectItem({
  className,
  children,
  label,
  ...props
}: SelectPrimitive.Item.Props) {
  const labelsCtx = React.useContext(SelectLabelsContext);
  const derivedLabel = label || (typeof children === 'string' ? children : extractTextFromNode(children));

  React.useEffect(() => {
    if (props.value !== undefined && derivedLabel) {
      labelsCtx?.registerLabel(String(props.value), derivedLabel);
    }
  }, [props.value, derivedLabel, labelsCtx]);

  return (
    <SelectPrimitive.Item
      data-slot="select-item"
      label={derivedLabel || undefined}
      className={cn(
        "relative flex w-full cursor-default items-center gap-1.5 rounded-md py-1 pr-8 pl-1.5 text-sm outline-hidden select-none transition-colors duration-150 focus:bg-accent focus:text-accent-foreground not-data-[variant=destructive]:focus:**:text-accent-foreground data-disabled:pointer-events-none data-disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4 *:[span]:last:flex *:[span]:last:items-center *:[span]:last:gap-2",
        className
      )}
      {...props}
    >
      <SelectPrimitive.ItemText className="flex flex-1 shrink-0 gap-2 whitespace-nowrap">
        {children}
      </SelectPrimitive.ItemText>
      <SelectPrimitive.ItemIndicator
        render={
          <span className="pointer-events-none absolute right-2 flex size-4 items-center justify-center" />
        }
      >
        <CheckIcon className="pointer-events-none" />
      </SelectPrimitive.ItemIndicator>
    </SelectPrimitive.Item>
  )
}
SelectItem.displayName = "SelectItem"

function SelectSeparator({
  className,
  ...props
}: SelectPrimitive.Separator.Props) {
  return (
    <SelectPrimitive.Separator
      data-slot="select-separator"
      className={cn("pointer-events-none -mx-1 my-1 h-px bg-border", className)}
      {...props}
    />
  )
}

function SelectScrollUpButton({
  className,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.ScrollUpArrow>) {
  return (
    <SelectPrimitive.ScrollUpArrow
      data-slot="select-scroll-up-button"
      className={cn(
        "top-0 z-10 flex w-full cursor-default items-center justify-center bg-popover py-1 [&_svg:not([class*='size-'])]:size-4",
        className
      )}
      {...props}
    >
      <ChevronUpIcon
      />
    </SelectPrimitive.ScrollUpArrow>
  )
}

function SelectScrollDownButton({
  className,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.ScrollDownArrow>) {
  return (
    <SelectPrimitive.ScrollDownArrow
      data-slot="select-scroll-down-button"
      className={cn(
        "bottom-0 z-10 flex w-full cursor-default items-center justify-center bg-popover py-1 [&_svg:not([class*='size-'])]:size-4",
        className
      )}
      {...props}
    >
      <ChevronDownIcon
      />
    </SelectPrimitive.ScrollDownArrow>
  )
}

export {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectScrollDownButton,
  SelectScrollUpButton,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
}
