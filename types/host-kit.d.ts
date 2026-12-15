/**
 * Types of the host kit: the generic shadcn/ui (Base UI) components and utilities the host registry
 * exposes as `components:<name>` / `utilities:<name>` (packages/portal-host/src/components/ui/*.jsx,
 * plain JSX). Hand-maintained (first drafted from the JSX: exports, destructured props and their
 * defaults, cva variants). The API reference (`npm run docs:api`) is generated from these
 * declarations; `npm run docs:api -- --check` fails when a registry module or one of its exports
 * has no declaration here.
 *
 * Props marked `extends RpHostAttributes` pass the rest to the underlying element (or Base UI part).
 */

/** The HTML attributes a kit component passes through (minus the props the kit redefines). */
type RpHostAttributes = Omit<
    import('react').HTMLAttributes<HTMLElement>,
    'title' | 'onClick' | 'onChange' | 'onSelect' | 'defaultValue' | 'color' | 'content' | 'prefix'
> & {
    /** Other props go to the underlying element or Base UI part (open, onOpenChange, render…). */
    [prop: string]: unknown;
};
/**
 * Exports: `Badge` (`variant`: default, secondary, destructive (solid), destructive-soft, outline, ghost, link), `badgeVariants`
 */
declare module 'components:badge' {
    import type { ReactNode, ReactElement, CSSProperties, HTMLAttributes, ComponentType } from 'react';

    export interface BadgeProps extends RpHostAttributes {
        className?: string;
        /** @default 'default' */
        variant?: 'default' | 'secondary' | 'destructive' | 'destructive-soft' | 'outline' | 'ghost' | 'link';
        render?: ReactElement;
    }
    export function Badge(props: BadgeProps): ReactElement;

    /** cva class builder. */
    export function badgeVariants(opts?: {
        variant?: 'default' | 'secondary' | 'destructive' | 'destructive-soft' | 'outline' | 'ghost' | 'link';
        className?: string;
    }): string;
}

/**
 * Exports: `Button` (`variant`: default, outline, secondary, ghost, destructive (solid), destructive-soft, link; `size`: default, xs, sm, lg, icon, icon-xs, icon-sm, icon-lg; `render`), `buttonVariants`
 */
declare module 'components:button' {
    import type { ReactNode, ReactElement, CSSProperties, HTMLAttributes, ComponentType } from 'react';

    export interface ButtonProps extends RpHostAttributes {
        className?: string;
        /** @default 'default' */
        variant?: 'default' | 'outline' | 'secondary' | 'ghost' | 'destructive' | 'destructive-soft' | 'link';
        /** @default 'default' */
        size?: 'default' | 'xs' | 'sm' | 'lg' | 'icon' | 'icon-xs' | 'icon-sm' | 'icon-lg';
        /** Render another element as the button (Base UI render prop), e.g. a Link. */
        render?: ReactElement;
        disabled?: boolean;
        type?: 'button' | 'submit' | 'reset';
        onClick?: (event: MouseEvent) => void;
        children?: ReactNode;
    }
    /** shadcn's Button on Base UI, styled with the theme tokens. */
    export function Button(props: ButtonProps): ReactElement;

    /** cva class builder. */
    export function buttonVariants(opts?: {
        variant?: 'default' | 'outline' | 'secondary' | 'ghost' | 'destructive' | 'destructive-soft' | 'link';
        size?: 'default' | 'xs' | 'sm' | 'lg' | 'icon' | 'icon-xs' | 'icon-sm' | 'icon-lg';
        className?: string;
    }): string;
}

/**
 * Exports: `Card`, `CardHeader`, `CardTitle`, `CardDescription`, `CardAction`, `CardContent`, `CardFooter`
 */
declare module 'components:card' {
    import type { ReactNode, ReactElement, CSSProperties, HTMLAttributes, ComponentType } from 'react';

    export interface CardProps extends RpHostAttributes {
        className?: string;
        /** @default 'default' */
        size?: string;
    }
    export function Card(props: CardProps): ReactElement;

    export interface CardHeaderProps extends RpHostAttributes {
        className?: string;
    }
    export function CardHeader(props: CardHeaderProps): ReactElement;

    export interface CardFooterProps extends RpHostAttributes {
        className?: string;
    }
    export function CardFooter(props: CardFooterProps): ReactElement;

    export interface CardTitleProps extends RpHostAttributes {
        className?: string;
    }
    export function CardTitle(props: CardTitleProps): ReactElement;

    export interface CardActionProps extends RpHostAttributes {
        className?: string;
    }
    export function CardAction(props: CardActionProps): ReactElement;

    export interface CardDescriptionProps extends RpHostAttributes {
        className?: string;
    }
    export function CardDescription(props: CardDescriptionProps): ReactElement;

    export interface CardContentProps extends RpHostAttributes {
        className?: string;
    }
    export function CardContent(props: CardContentProps): ReactElement;
}

/**
 * Exports: `DropdownMenu`, `…Trigger`, `…Content`, `…Group`, `…Label`, `…Item`, `…Sub`, `…SubTrigger`, `…SubContent`, `…CheckboxItem`, `…RadioGroup`, `…RadioItem`, `…Separator`, `…Shortcut`, `…Portal`
 */
declare module 'components:dropdown-menu' {
    import type { ReactNode, ReactElement, CSSProperties, HTMLAttributes, ComponentType } from 'react';

    export interface DropdownMenuProps extends RpHostAttributes {}
    export function DropdownMenu(props: DropdownMenuProps): ReactElement;

    export interface DropdownMenuPortalProps extends RpHostAttributes {}
    export function DropdownMenuPortal(props: DropdownMenuPortalProps): ReactElement;

    export interface DropdownMenuTriggerProps extends RpHostAttributes {}
    export function DropdownMenuTrigger(props: DropdownMenuTriggerProps): ReactElement;

    export interface DropdownMenuContentProps extends RpHostAttributes {
        /** @default 'start' */
        align?: 'start' | 'center' | 'end';
        /** @default 0 */
        alignOffset?: number;
        /** @default 'bottom' */
        side?: 'top' | 'right' | 'bottom' | 'left';
        /** @default 4 */
        sideOffset?: number;
        className?: string;
    }
    export function DropdownMenuContent(props: DropdownMenuContentProps): ReactElement;

    export interface DropdownMenuGroupProps extends RpHostAttributes {}
    export function DropdownMenuGroup(props: DropdownMenuGroupProps): ReactElement;

    export interface DropdownMenuLabelProps extends RpHostAttributes {
        className?: string;
        inset?: boolean;
    }
    export function DropdownMenuLabel(props: DropdownMenuLabelProps): ReactElement;

    export interface DropdownMenuItemProps extends RpHostAttributes {
        className?: string;
        inset?: boolean;
        /** @default 'default' */
        variant?: string;
    }
    export function DropdownMenuItem(props: DropdownMenuItemProps): ReactElement;

    export interface DropdownMenuCheckboxItemProps extends RpHostAttributes {
        className?: string;
        children?: ReactNode;
        checked?: unknown;
        inset?: boolean;
    }
    export function DropdownMenuCheckboxItem(props: DropdownMenuCheckboxItemProps): ReactElement;

    export interface DropdownMenuRadioGroupProps extends RpHostAttributes {}
    export function DropdownMenuRadioGroup(props: DropdownMenuRadioGroupProps): ReactElement;

    export interface DropdownMenuRadioItemProps extends RpHostAttributes {
        className?: string;
        children?: ReactNode;
        inset?: boolean;
    }
    export function DropdownMenuRadioItem(props: DropdownMenuRadioItemProps): ReactElement;

    export interface DropdownMenuSeparatorProps extends RpHostAttributes {
        className?: string;
    }
    export function DropdownMenuSeparator(props: DropdownMenuSeparatorProps): ReactElement;

    export interface DropdownMenuShortcutProps extends RpHostAttributes {
        className?: string;
    }
    export function DropdownMenuShortcut(props: DropdownMenuShortcutProps): ReactElement;

    export interface DropdownMenuSubProps extends RpHostAttributes {}
    export function DropdownMenuSub(props: DropdownMenuSubProps): ReactElement;

    export interface DropdownMenuSubTriggerProps extends RpHostAttributes {
        className?: string;
        inset?: boolean;
        children?: ReactNode;
    }
    export function DropdownMenuSubTrigger(props: DropdownMenuSubTriggerProps): ReactElement;

    export interface DropdownMenuSubContentProps extends RpHostAttributes {
        /** @default 'start' */
        align?: 'start' | 'center' | 'end';
        /** @default -3 */
        alignOffset?: number;
        /** @default 'right' */
        side?: 'top' | 'right' | 'bottom' | 'left';
        /** @default 0 */
        sideOffset?: number;
        className?: string;
    }
    export function DropdownMenuSubContent(props: DropdownMenuSubContentProps): ReactElement;
}

/**
 * Exports: `Popover`, `PopoverTrigger`, `PopoverContent`, `PopoverHeader`, `PopoverTitle`, `PopoverDescription`
 */
declare module 'components:popover' {
    import type { ReactNode, ReactElement, CSSProperties, HTMLAttributes, ComponentType } from 'react';

    export interface PopoverProps extends RpHostAttributes {}
    export function Popover(props: PopoverProps): ReactElement;

    export interface PopoverContentProps extends RpHostAttributes {
        className?: string;
        /** @default 'center' */
        align?: 'start' | 'center' | 'end';
        /** @default 0 */
        alignOffset?: number;
        /** @default 'bottom' */
        side?: 'top' | 'right' | 'bottom' | 'left';
        /** @default 4 */
        sideOffset?: number;
    }
    export function PopoverContent(props: PopoverContentProps): ReactElement;

    export interface PopoverDescriptionProps extends RpHostAttributes {
        className?: string;
    }
    export function PopoverDescription(props: PopoverDescriptionProps): ReactElement;

    export interface PopoverHeaderProps extends RpHostAttributes {
        className?: string;
    }
    export function PopoverHeader(props: PopoverHeaderProps): ReactElement;

    export interface PopoverTitleProps extends RpHostAttributes {
        className?: string;
    }
    export function PopoverTitle(props: PopoverTitleProps): ReactElement;

    export interface PopoverTriggerProps extends RpHostAttributes {}
    export function PopoverTrigger(props: PopoverTriggerProps): ReactElement;
}

/**
 * Exports: `Separator`
 */
declare module 'components:separator' {
    import type { ReactNode, ReactElement, CSSProperties, HTMLAttributes, ComponentType } from 'react';

    export interface SeparatorProps extends RpHostAttributes {
        className?: string;
        /** @default 'horizontal' */
        orientation?: 'horizontal' | 'vertical';
    }
    export function Separator(props: SeparatorProps): ReactElement;
}

/**
 * Exports: `Sheet`, `SheetTrigger`, `SheetClose`, `SheetContent` (`side`, `showCloseButton`), `SheetHeader`, `SheetFooter`, `SheetTitle`, `SheetDescription`
 */
declare module 'components:sheet' {
    import type { ReactNode, ReactElement, CSSProperties, HTMLAttributes, ComponentType } from 'react';

    export interface SheetProps extends RpHostAttributes {}
    export function Sheet(props: SheetProps): ReactElement;

    export interface SheetTriggerProps extends RpHostAttributes {}
    export function SheetTrigger(props: SheetTriggerProps): ReactElement;

    export interface SheetCloseProps extends RpHostAttributes {}
    export function SheetClose(props: SheetCloseProps): ReactElement;

    /** Overlay panel from one edge; renders into the overlay layer (usePortalContainer). */
    export interface SheetContentProps extends RpHostAttributes {
        className?: string;
        children?: ReactNode;
        /** @default 'right' */
        side?: 'top' | 'right' | 'bottom' | 'left';
        /** @default true */
        showCloseButton?: boolean;
    }
    export function SheetContent(props: SheetContentProps): ReactElement;

    export interface SheetHeaderProps extends RpHostAttributes {
        className?: string;
    }
    export function SheetHeader(props: SheetHeaderProps): ReactElement;

    export interface SheetFooterProps extends RpHostAttributes {
        className?: string;
    }
    export function SheetFooter(props: SheetFooterProps): ReactElement;

    export interface SheetTitleProps extends RpHostAttributes {
        className?: string;
    }
    export function SheetTitle(props: SheetTitleProps): ReactElement;

    export interface SheetDescriptionProps extends RpHostAttributes {
        className?: string;
    }
    export function SheetDescription(props: SheetDescriptionProps): ReactElement;
}

/**
 * Exports: shadcn's Sidebar, wired to `useSidebar()` (below)
 *
 * shadcn's Sidebar (Base UI flavour), adapted to React Portal:
 * - the state is the portal shell's useSidebar() (@portal/runtime), so a trigger in the header
 * widget and the sidebar widget share it; there is no SidebarProvider to render;
 * - the sidebar is in flow, filling the layout's sidebar slot (h-full), not position: fixed to
 * the viewport (the portal lives inside the Next Experience page);
 * - mobile is the portal frame's width (useSidebar().isMobile), not a viewport media query, so
 * the designer's device frames behave like the real device; on mobile it is a Sheet in the
 * overlay layer (usePortalContainer).
 */
declare module 'components:sidebar' {
    import type { ReactNode, ReactElement, CSSProperties, HTMLAttributes, ComponentType } from 'react';

    /** <Sidebar side? variant? collapsible? width? iconWidth?> variant      'sidebar' (bg-sidebar + border) | 'floating' (card) | 'inset' (transparent, padded: sits on the page background next to an inset main) collapsible  'offcanvas' (slides out) | 'icon' (icon rail with tooltips) | 'none' */
    export interface SidebarProps extends RpHostAttributes {
        /** @default 'left' */
        side?: 'top' | 'right' | 'bottom' | 'left';
        /** @default 'sidebar' */
        variant?: 'default' | 'outline';
        /** @default 'offcanvas' */
        collapsible?: string;
        /** @default SIDEBAR_WIDTH */
        width?: number | string;
        /** @default SIDEBAR_WIDTH_ICON */
        iconWidth?: unknown;
        /** @default SIDEBAR_WIDTH_MOBILE */
        mobileWidth?: unknown;
        /** @default 'Sidebar' */
        label?: ReactNode;
        className?: string;
        style?: CSSProperties;
        children?: ReactNode;
    }
    export function Sidebar(props: SidebarProps): ReactElement;

    export interface SidebarContentProps extends RpHostAttributes {
        className?: string;
    }
    export function SidebarContent(props: SidebarContentProps): ReactElement;

    export interface SidebarFooterProps extends RpHostAttributes {
        className?: string;
    }
    export function SidebarFooter(props: SidebarFooterProps): ReactElement;

    export interface SidebarGroupProps extends RpHostAttributes {
        className?: string;
    }
    export function SidebarGroup(props: SidebarGroupProps): ReactElement;

    export interface SidebarGroupActionProps extends RpHostAttributes {
        className?: string;
        render?: ReactElement;
    }
    export function SidebarGroupAction(props: SidebarGroupActionProps): ReactElement;

    export interface SidebarGroupContentProps extends RpHostAttributes {
        className?: string;
    }
    export function SidebarGroupContent(props: SidebarGroupContentProps): ReactElement;

    export interface SidebarGroupLabelProps extends RpHostAttributes {
        className?: string;
        render?: ReactElement;
    }
    export function SidebarGroupLabel(props: SidebarGroupLabelProps): ReactElement;

    export interface SidebarHeaderProps extends RpHostAttributes {
        className?: string;
    }
    export function SidebarHeader(props: SidebarHeaderProps): ReactElement;

    export interface SidebarInputProps extends RpHostAttributes {
        className?: string;
    }
    export function SidebarInput(props: SidebarInputProps): ReactElement;

    /** The main column next to an inset sidebar (optional: layouts usually own this). */
    export interface SidebarInsetProps extends RpHostAttributes {
        className?: string;
    }
    export function SidebarInset(props: SidebarInsetProps): ReactElement;

    export interface SidebarMenuProps extends RpHostAttributes {
        className?: string;
    }
    export function SidebarMenu(props: SidebarMenuProps): ReactElement;

    export interface SidebarMenuActionProps extends RpHostAttributes {
        className?: string;
        render?: ReactElement;
        /** @default false */
        showOnHover?: boolean;
    }
    export function SidebarMenuAction(props: SidebarMenuActionProps): ReactElement;

    export interface SidebarMenuBadgeProps extends RpHostAttributes {
        className?: string;
    }
    export function SidebarMenuBadge(props: SidebarMenuBadgeProps): ReactElement;

    /** <SidebarMenuButton isActive? tooltip? render={<Link to=… />}>: the tooltip shows only while the sidebar is icon-collapsed (desktop). Active items get data-active and aria-current="page". */
    export interface SidebarMenuButtonProps extends RpHostAttributes {
        render?: ReactElement;
        /** @default false */
        isActive?: boolean;
        /** @default 'default' */
        variant?: 'default' | 'outline';
        /** @default 'default' */
        size?: 'default' | 'sm' | 'lg';
        tooltip?: unknown;
        className?: string;
    }
    export function SidebarMenuButton(props: SidebarMenuButtonProps): ReactElement;

    export interface SidebarMenuItemProps extends RpHostAttributes {
        className?: string;
    }
    export function SidebarMenuItem(props: SidebarMenuItemProps): ReactElement;

    export interface SidebarMenuSkeletonProps extends RpHostAttributes {
        className?: string;
        /** @default false */
        showIcon?: boolean;
    }
    export function SidebarMenuSkeleton(props: SidebarMenuSkeletonProps): ReactElement;

    export interface SidebarMenuSubProps extends RpHostAttributes {
        className?: string;
    }
    export function SidebarMenuSub(props: SidebarMenuSubProps): ReactElement;

    export interface SidebarMenuSubButtonProps extends RpHostAttributes {
        render?: ReactElement;
        /** @default 'md' */
        size?: 'default' | 'sm' | 'lg';
        /** @default false */
        isActive?: boolean;
        className?: string;
    }
    export function SidebarMenuSubButton(props: SidebarMenuSubButtonProps): ReactElement;

    export interface SidebarMenuSubItemProps extends RpHostAttributes {
        className?: string;
    }
    export function SidebarMenuSubItem(props: SidebarMenuSubItemProps): ReactElement;

    /** Thin hover strip on the sidebar's inner edge that toggles it (mouse only, like shadcn). */
    export interface SidebarRailProps extends RpHostAttributes {
        className?: string;
    }
    export function SidebarRail(props: SidebarRailProps): ReactElement;

    export interface SidebarSeparatorProps extends RpHostAttributes {
        className?: string;
    }
    export function SidebarSeparator(props: SidebarSeparatorProps): ReactElement;

    /** Toggles the shell's sidebar (desktop: expanded/collapsed; mobile: the sheet). Hidden while no collapsible sidebar is mounted, unless `force`. */
    export interface SidebarTriggerProps extends RpHostAttributes {
        className?: string;
        onClick?: (event: MouseEvent) => void;
        children?: ReactNode;
        /** @default false */
        force?: boolean;
    }
    export function SidebarTrigger(props: SidebarTriggerProps): ReactElement;

    /** cva class builder. */
    export function sidebarMenuButtonVariants(opts?: {
        variant?: 'default' | 'outline';
        size?: 'default' | 'sm' | 'lg';
        className?: string;
    }): string;

    export function useSidebar(): import('@portal/runtime').SidebarState;
}

/**
 * components:side-panel: composable chrome for a slide-in side surface (header / body / footer). No
 * domain logic: the runtime's <SidePanelRegion> (@portal/runtime) composes these around a portal side
 * panel, and a layout that wants its own frame can use them directly.
 * Ported from ChannelGuide's @airwave/ui side-panel (itself from BasicTimeTracker, whose header layout
 * follows Twenty's record side panel: close on the LEFT, the title next to it, meta on the right).
 * <SidePanelHeader>
 * <SidePanelClose onClick={close} />
 * <SidePanelHeaderTitle>INC0010023</SidePanelHeaderTitle>
 * <SidePanelHeaderMeta>Updated 2h ago</SidePanelHeaderMeta>
 * </SidePanelHeader>
 * <SidePanelBody>…</SidePanelBody>                 variant "full": no padding, the content scrolls itself
 * <SidePanelFooter><Button>Open</Button></SidePanelFooter>
 */
declare module 'components:side-panel' {
    import type { ReactNode, ReactElement, CSSProperties, HTMLAttributes, ComponentType } from 'react';

    /** components:side-panel: composable chrome for a slide-in side surface (header / body / footer). No domain logic: the runtime's <SidePanelRegion> (@portal/runtime) composes these around a portal side panel, and a layout that wants its own frame can use them directly. Ported from ChannelGuide's @airwave/ui side-panel (itself from BasicTimeTracker, whose header layout follows Twenty's record side panel: close on the LEFT, the title next to it, meta on the right). <SidePanelHeader> <SidePanelClose onClick={close} /> <SidePanelHeaderTitle>INC0010023</SidePanelHeaderTitle> <SidePanelHeaderMeta>Updated 2h ago</SidePanelHeaderMeta> </SidePanelHeader> <SidePanelBody>…</SidePanelBody>                 variant "full": no padding, the content scrolls itself <SidePanelFooter><Button>Open</Button></SidePanelFooter> */
    export interface SidePanelHeaderProps extends RpHostAttributes {
        className?: string;
        children?: ReactNode;
    }
    export function SidePanelHeader(props: SidePanelHeaderProps): ReactElement;

    export interface SidePanelHeaderTitleProps extends RpHostAttributes {
        className?: string;
        children?: ReactNode;
    }
    export function SidePanelHeaderTitle(props: SidePanelHeaderTitleProps): ReactElement;

    export interface SidePanelHeaderMetaProps extends RpHostAttributes {
        className?: string;
        children?: ReactNode;
    }
    export function SidePanelHeaderMeta(props: SidePanelHeaderMetaProps): ReactElement;

    export interface SidePanelHeaderActionsProps extends RpHostAttributes {
        className?: string;
    }
    export function SidePanelHeaderActions(props: SidePanelHeaderActionsProps): ReactElement;

    export interface SidePanelCloseProps extends RpHostAttributes {
        className?: string;
        /** @default 'Close panel' */
        label?: ReactNode;
    }
    export function SidePanelClose(props: SidePanelCloseProps): ReactElement;

    /** variant 'default': padded and scrolling; 'full': no padding, each child fills the body and manages its own scroll. */
    export interface SidePanelBodyProps extends RpHostAttributes {
        className?: string;
        /** @default 'default' */
        variant?: string;
    }
    export function SidePanelBody(props: SidePanelBodyProps): ReactElement;

    export interface SidePanelFooterProps extends RpHostAttributes {
        className?: string;
    }
    export function SidePanelFooter(props: SidePanelFooterProps): ReactElement;
}

/**
 * components:chat: generic chat chrome (no conversation semantics, no platform calls). The record
 * primitives (components:app/conversation-view, app/message, app/composer) compose these over
 * utilities:app/conversation; any other chat-like surface can use them directly.
 * <ChatLog label="Conversation" onReachTop={loadEarlier}>
 * <ChatDayDivider>Today</ChatDayDivider>
 * <ChatMessage align="start" avatar={<UserAvatar name="Virtual Agent" size="sm" />} author="Virtual Agent">
 * <ChatBubble>Hi, how can I help?</ChatBubble>
 * </ChatMessage>
 * <ChatMessage align="end" time="9:41"><ChatBubble tone="primary">My laptop won't boot</ChatBubble></ChatMessage>
 * <ChatNotice>Beth Anglin joined</ChatNotice>
 * <ChatTypingIndicator label="Beth is typing" />
 * </ChatLog>
 * <ChatSuggestions><ChatSuggestion onClick>Report an issue</ChatSuggestion></ChatSuggestions>
 * <ChatComposer value onValueChange onSubmit placeholder="Type a message…" />
 * ChatLog sticks to the bottom while the reader is at the bottom (new content scrolls into view), stops
 * when they scroll up (a "Jump to latest" pill appears when more arrives), and calls onReachTop near the
 * top. role="log" + aria-live="polite": screen readers hear appended messages, not re-renders.
 * ChatComposer: an autosizing textarea; Enter sends, Shift+Enter is a newline, IME composition is safe.
 */
declare module 'components:chat' {
    import type {
        ReactNode,
        ReactElement,
        CSSProperties,
        HTMLAttributes,
        ComponentType,
        Ref,
        KeyboardEvent,
    } from 'react';

    export interface ChatLogProps extends RpHostAttributes {
        className?: string;
        children?: ReactNode;
        /** The log's accessible name. @default 'Conversation' */
        label?: string;
        /** Called once each time the reader scrolls near the top (load earlier messages); their place is kept. */
        onReachTop?: () => unknown;
        /** @default 'Jump to latest' */
        jumpLabel?: ReactNode;
    }
    export function ChatLog(props: ChatLogProps): ReactElement;

    /** One message row: avatar column, author line, the bubbles, a time / status line. align 'end' = mine. */
    export interface ChatMessageProps extends RpHostAttributes {
        className?: string;
        /** @default 'start' */
        align?: 'start' | 'end';
        avatar?: ReactNode;
        author?: ReactNode;
        time?: ReactNode;
        status?: ReactNode;
        /** A follow-up from the same author: no avatar or author line. @default false */
        grouped?: boolean;
        children?: ReactNode;
    }
    export function ChatMessage(props: ChatMessageProps): ReactElement;

    /** tone 'default' (the other side), 'primary' (mine), 'muted' (quiet / system), 'destructive' (failed). */
    export interface ChatBubbleProps extends RpHostAttributes {
        className?: string;
        /** @default 'default' */
        tone?: 'default' | 'primary' | 'muted' | 'destructive';
        children?: ReactNode;
    }
    export function ChatBubble(props: ChatBubbleProps): ReactElement;

    export interface ChatTimestampProps extends RpHostAttributes {
        className?: string;
        children?: ReactNode;
    }
    export function ChatTimestamp(props: ChatTimestampProps): ReactElement;

    export interface ChatDayDividerProps extends RpHostAttributes {
        className?: string;
        children?: ReactNode;
    }
    export function ChatDayDivider(props: ChatDayDividerProps): ReactElement;

    /** A centred system line ("Beth Anglin joined", "Chat ended"). tone 'info' | 'warning' | 'error'. */
    export interface ChatNoticeProps extends RpHostAttributes {
        className?: string;
        /** @default 'info' */
        tone?: 'info' | 'warning' | 'error';
        children?: ReactNode;
    }
    export function ChatNotice(props: ChatNoticeProps): ReactElement;

    /** Three bouncing dots (still under prefers-reduced-motion) and a visually hidden label. */
    export interface ChatTypingIndicatorProps extends RpHostAttributes {
        className?: string;
        /** @default 'Typing' */
        label?: string;
    }
    export function ChatTypingIndicator(props: ChatTypingIndicatorProps): ReactElement;

    export interface ChatSuggestionsProps extends RpHostAttributes {
        className?: string;
        children?: ReactNode;
    }
    export function ChatSuggestions(props: ChatSuggestionsProps): ReactElement;

    export interface ChatSuggestionProps extends RpHostAttributes {
        className?: string;
        /** @default false */
        selected?: boolean;
        disabled?: boolean;
        onClick?: () => void;
        children?: ReactNode;
    }
    export function ChatSuggestion(props: ChatSuggestionProps): ReactElement;

    /**
     * An autosizing textarea with a send button. Controlled: value + onValueChange. onSubmit(value) runs on
     * Enter (not Shift+Enter, not during IME composition) and on the button; it isn't called for blank text
     * unless allowEmpty. `start` / `end` slots hold extra buttons (attach, emoji).
     */
    export interface ChatComposerProps extends RpHostAttributes {
        className?: string;
        /** @default '' */
        value?: string;
        onValueChange?: (value: string) => void;
        onSubmit?: (value: string) => void;
        /** @default 'Type a message…' */
        placeholder?: string;
        /** @default false */
        disabled?: boolean;
        /** Sending: the button is disabled, typing isn't. @default false */
        busy?: boolean;
        /** @default 6 */
        maxRows?: number;
        /** @default false */
        allowEmpty?: boolean;
        /** @default 'Send' */
        submitLabel?: string;
        /** The textarea's accessible name (default: the placeholder). */
        label?: string;
        start?: ReactNode;
        end?: ReactNode;
        /** @default false */
        autoFocus?: boolean;
        inputRef?: Ref<HTMLTextAreaElement>;
        onKeyDown?: (event: KeyboardEvent<HTMLTextAreaElement>) => void;
    }
    export function ChatComposer(props: ChatComposerProps): ReactElement;
}

/**
 * Exports: `Tooltip`, `TooltipTrigger`, `TooltipContent`, `TooltipProvider`
 */
declare module 'components:tooltip' {
    import type { ReactNode, ReactElement, CSSProperties, HTMLAttributes, ComponentType } from 'react';

    export interface TooltipProps extends RpHostAttributes {}
    export function Tooltip(props: TooltipProps): ReactElement;

    export interface TooltipTriggerProps extends RpHostAttributes {}
    export function TooltipTrigger(props: TooltipTriggerProps): ReactElement;

    export interface TooltipContentProps extends RpHostAttributes {
        className?: string;
        /** @default 'top' */
        side?: 'top' | 'right' | 'bottom' | 'left';
        /** @default 4 */
        sideOffset?: number;
        /** @default 'center' */
        align?: 'start' | 'center' | 'end';
        /** @default 0 */
        alignOffset?: number;
        children?: ReactNode;
    }
    export function TooltipContent(props: TooltipContentProps): ReactElement;

    export interface TooltipProviderProps extends RpHostAttributes {
        /** @default 0 */
        delay?: number;
    }
    export function TooltipProvider(props: TooltipProviderProps): ReactElement;
}

/**
 * Exports: `Collapsible`, `CollapsibleTrigger`, `CollapsibleContent` (alias `CollapsiblePanel`)
 */
declare module 'components:collapsible' {
    import type { ReactNode, ReactElement, CSSProperties, HTMLAttributes, ComponentType } from 'react';

    export interface CollapsibleProps extends RpHostAttributes {}
    export function Collapsible(props: CollapsibleProps): ReactElement;

    export interface CollapsibleTriggerProps extends RpHostAttributes {}
    export function CollapsibleTrigger(props: CollapsibleTriggerProps): ReactElement;

    export interface CollapsibleContentProps extends RpHostAttributes {
        className?: string;
    }
    export function CollapsibleContent(props: CollapsibleContentProps): ReactElement;

    export interface CollapsiblePanelProps extends RpHostAttributes {
        className?: string;
    }
    export function CollapsiblePanel(props: CollapsiblePanelProps): ReactElement;
}

/**
 * Exports: `Tabs` (`value` / `defaultValue` / `onValueChange`, `orientation`), `TabsList` (`variant`: default, line), `TabsTrigger` (`value`, `disabled`), `TabsContent` / `TabsPanel` (`value`, `keepMounted`), `tabsListVariants`
 *
 * shadcn/ui Tabs on Base UI Tabs: roving focus with arrow keys / Home / End (loopFocus), aria-selected,
 * aria-controls / aria-labelledby wiring and data-active on the selected tab come from Base UI.
 * <Tabs value onValueChange>
 * <TabsList variant="default" | "line"> <TabsTrigger value>…</TabsTrigger> </TabsList>
 * <TabsContent value keepMounted?>…</TabsContent>
 * </Tabs>
 */
declare module 'components:tabs' {
    import type { ReactNode, ReactElement, CSSProperties, HTMLAttributes, ComponentType } from 'react';

    /** shadcn/ui Tabs on Base UI Tabs: roving focus with arrow keys / Home / End (loopFocus), aria-selected, aria-controls / aria-labelledby wiring and data-active on the selected tab come from Base UI. <Tabs value onValueChange> <TabsList variant="default" | "line"> <TabsTrigger value>…</TabsTrigger> </TabsList> <TabsContent value keepMounted?>…</TabsContent> </Tabs> */
    export interface TabsProps extends RpHostAttributes {
        className?: string;
        /** @default 'horizontal' */
        orientation?: 'horizontal' | 'vertical';
    }
    export function Tabs(props: TabsProps): ReactElement;

    export interface TabsListProps extends RpHostAttributes {
        className?: string;
        /** @default 'default' */
        variant?: 'default' | 'line';
    }
    export function TabsList(props: TabsListProps): ReactElement;

    export interface TabsTriggerProps extends RpHostAttributes {
        className?: string;
    }
    export function TabsTrigger(props: TabsTriggerProps): ReactElement;

    export interface TabsContentProps extends RpHostAttributes {
        className?: string;
    }
    export function TabsContent(props: TabsContentProps): ReactElement;

    export interface TabsPanelProps extends RpHostAttributes {
        className?: string;
    }
    export function TabsPanel(props: TabsPanelProps): ReactElement;

    /** cva class builder. */
    export function tabsListVariants(opts?: { variant?: 'default' | 'line'; className?: string }): string;
}

/**
 * Exports: `Dialog`, `DialogTrigger`, `DialogContent` (`showCloseButton`), `DialogHeader`, `DialogTitle`, `DialogDescription`, `DialogFooter`, `DialogClose`, `DialogOverlay`, `DialogPortal` (below)
 *
 * shadcn/ui Dialog on Base UI Dialog, rendered into the overlay layer (usePortalContainer, inside the
 * host's shadow root). Base UI supplies the modal focus trap, Escape / outside-click dismissal, focus
 * return to the trigger, aria-modal and the title / description wiring.
 * <Dialog open onOpenChange> <DialogContent> <DialogHeader><DialogTitle/><DialogDescription/></DialogHeader>
 * … <DialogFooter><DialogClose render={<Button variant="outline" />}>Cancel</DialogClose> …</DialogFooter>
 * </DialogContent> </Dialog>
 */
declare module 'components:dialog' {
    import type { ReactNode, ReactElement, CSSProperties, HTMLAttributes, ComponentType } from 'react';

    /** shadcn/ui Dialog on Base UI Dialog, rendered into the overlay layer (usePortalContainer, inside the host's shadow root). Base UI supplies the modal focus trap, Escape / outside-click dismissal, focus return to the trigger, aria-modal and the title / description wiring. <Dialog open onOpenChange> <DialogContent> <DialogHeader><DialogTitle/><DialogDescription/></DialogHeader> … <DialogFooter><DialogClose render={<Button variant="outline" />}>Cancel</DialogClose> …</DialogFooter> </DialogContent> </Dialog> */
    export interface DialogProps extends RpHostAttributes {}
    export function Dialog(props: DialogProps): ReactElement;

    export interface DialogCloseProps extends RpHostAttributes {}
    export function DialogClose(props: DialogCloseProps): ReactElement;

    export interface DialogContentProps extends RpHostAttributes {
        className?: string;
        children?: ReactNode;
        /** @default true */
        showCloseButton?: boolean;
    }
    export function DialogContent(props: DialogContentProps): ReactElement;

    export interface DialogDescriptionProps extends RpHostAttributes {
        className?: string;
    }
    export function DialogDescription(props: DialogDescriptionProps): ReactElement;

    export interface DialogFooterProps extends RpHostAttributes {
        className?: string;
        /** @default false */
        showCloseButton?: boolean;
        children?: ReactNode;
    }
    export function DialogFooter(props: DialogFooterProps): ReactElement;

    export interface DialogHeaderProps extends RpHostAttributes {
        className?: string;
    }
    export function DialogHeader(props: DialogHeaderProps): ReactElement;

    export interface DialogOverlayProps extends RpHostAttributes {
        className?: string;
    }
    export function DialogOverlay(props: DialogOverlayProps): ReactElement;

    export interface DialogPortalProps extends RpHostAttributes {}
    export function DialogPortal(props: DialogPortalProps): ReactElement;

    export interface DialogTitleProps extends RpHostAttributes {
        className?: string;
    }
    export function DialogTitle(props: DialogTitleProps): ReactElement;

    export interface DialogTriggerProps extends RpHostAttributes {}
    export function DialogTrigger(props: DialogTriggerProps): ReactElement;
}

/**
 * Exports: `AlertDialog` (`open` / `defaultOpen` / `onOpenChange`), `AlertDialogTrigger`, `AlertDialogContent` (`size`: default, sm), `AlertDialogHeader`, `AlertDialogMedia`, `AlertDialogTitle`, `AlertDialogDescription`, `AlertDialogFooter`, `AlertDialogCancel` (`variant`, `size`; closes), `AlertDialogAction` (a `Button`: `variant="destructive"`…), `AlertDialogOverlay`, `AlertDialogPortal` (below)
 */
declare module 'components:alert-dialog' {
    import type { ReactNode, ReactElement, CSSProperties, HTMLAttributes, ComponentType } from 'react';

    /** shadcn/ui Alert Dialog (base-nova) on Base UI Alert Dialog, rendered into the overlay layer (usePortalContainer, inside the host's shadow root). Unlike components:dialog it blocks until a choice: an outside click doesn't close it (Escape still cancels), it's role="alertdialog" with aria-modal, the focus trap and focus return to the trigger. <AlertDialog open onOpenChange> <AlertDialogContent size="sm"> <AlertDialogHeader><AlertDialogMedia/><AlertDialogTitle/><AlertDialogDescription/></AlertDialogHeader> <AlertDialogFooter><AlertDialogCancel>Cancel</AlertDialogCancel> <AlertDialogAction variant="destructive" onClick={…}>Delete</AlertDialogAction></AlertDialogFooter> </AlertDialogContent> </AlertDialog> AlertDialogCancel closes; AlertDialogAction is a plain Button, so close it from its onClick (set open to false, or render it as <AlertDialogPrimitive.Close>) once the action is done. */
    export interface AlertDialogProps extends RpHostAttributes {}
    export function AlertDialog(props: AlertDialogProps): ReactElement;

    export interface AlertDialogActionProps extends RpHostAttributes {
        className?: string;
    }
    export function AlertDialogAction(props: AlertDialogActionProps): ReactElement;

    export interface AlertDialogCancelProps extends RpHostAttributes {
        className?: string;
        /** @default 'outline' */
        variant?: string;
        /** @default 'default' */
        size?: string;
    }
    export function AlertDialogCancel(props: AlertDialogCancelProps): ReactElement;

    export interface AlertDialogContentProps extends RpHostAttributes {
        className?: string;
        /** @default 'default' */
        size?: string;
    }
    export function AlertDialogContent(props: AlertDialogContentProps): ReactElement;

    export interface AlertDialogDescriptionProps extends RpHostAttributes {
        className?: string;
    }
    export function AlertDialogDescription(props: AlertDialogDescriptionProps): ReactElement;

    export interface AlertDialogFooterProps extends RpHostAttributes {
        className?: string;
    }
    export function AlertDialogFooter(props: AlertDialogFooterProps): ReactElement;

    export interface AlertDialogHeaderProps extends RpHostAttributes {
        className?: string;
    }
    export function AlertDialogHeader(props: AlertDialogHeaderProps): ReactElement;

    export interface AlertDialogMediaProps extends RpHostAttributes {
        className?: string;
    }
    export function AlertDialogMedia(props: AlertDialogMediaProps): ReactElement;

    export interface AlertDialogOverlayProps extends RpHostAttributes {
        className?: string;
    }
    export function AlertDialogOverlay(props: AlertDialogOverlayProps): ReactElement;

    export interface AlertDialogPortalProps extends RpHostAttributes {}
    export function AlertDialogPortal(props: AlertDialogPortalProps): ReactElement;

    export interface AlertDialogTitleProps extends RpHostAttributes {
        className?: string;
    }
    export function AlertDialogTitle(props: AlertDialogTitleProps): ReactElement;

    export interface AlertDialogTriggerProps extends RpHostAttributes {}
    export function AlertDialogTrigger(props: AlertDialogTriggerProps): ReactElement;
}

/**
 * Exports: `Select` (`value` / `defaultValue` / `onValueChange`, `items`, `disabled`, `required`, `name`, `multiple`), `SelectTrigger` (`size`: default, sm), `SelectValue` (`placeholder`), `SelectContent` (`side`, `align`, `alignItemWithTrigger`), `SelectGroup`, `SelectLabel`, `SelectItem` (`value`, `disabled`), `SelectSeparator`, `SelectScrollUpButton`, `SelectScrollDownButton` (below)
 */
declare module 'components:select' {
    import type { ReactNode, ReactElement, CSSProperties, HTMLAttributes, ComponentType } from 'react';

    /** shadcn/ui Select (base-nova) on Base UI Select, rendered into the overlay layer (usePortalContainer, inside the host's shadow root), so it opens above dialogs and side panels. Base UI supplies the listbox roles, typeahead, arrow / Home / End keys, disabled items, the hidden form input and the controlled (value / onValueChange) or uncontrolled (defaultValue) state. <Select items={items} value onValueChange> <SelectTrigger size="sm"><SelectValue placeholder="Pick one" /></SelectTrigger> <SelectContent> <SelectGroup><SelectLabel/><SelectItem value="a">A</SelectItem></SelectGroup> <SelectSeparator/> … </SelectContent> </Select> Pass `items` (an object or [{ label, value }]) so <SelectValue> shows the label, not the raw value. */
    /** Props of the Select root. */
    export interface SelectProps extends RpHostAttributes {
        value?: unknown;
        defaultValue?: unknown;
        /** null clears it. */
        onValueChange?: (value: any) => void;
        /** { value: label } or [{ value, label }]: SelectValue shows the label. */
        items?: Record<string, ReactNode> | { value: unknown; label: ReactNode }[];
        disabled?: boolean;
        required?: boolean;
        /** Adds a hidden input for forms. */
        name?: string;
        multiple?: boolean;
        open?: boolean;
        defaultOpen?: boolean;
        onOpenChange?: (open: boolean) => void;
        children?: ReactNode;
    }
    /** shadcn's Select on Base UI: a styled listbox (not a native select), rendered in the overlay layer. */
    export function Select(props: SelectProps): ReactElement;

    export interface SelectContentProps extends RpHostAttributes {
        className?: string;
        children?: ReactNode;
        /** @default 'bottom' */
        side?: 'top' | 'right' | 'bottom' | 'left';
        /** @default 4 */
        sideOffset?: number;
        /** @default 'center' */
        align?: 'start' | 'center' | 'end';
        /** @default 0 */
        alignOffset?: number;
        /** @default true */
        alignItemWithTrigger?: boolean;
    }
    export function SelectContent(props: SelectContentProps): ReactElement;

    export interface SelectGroupProps extends RpHostAttributes {
        className?: string;
    }
    export function SelectGroup(props: SelectGroupProps): ReactElement;

    export interface SelectItemProps extends RpHostAttributes {
        className?: string;
        children?: ReactNode;
    }
    export function SelectItem(props: SelectItemProps): ReactElement;

    export interface SelectLabelProps extends RpHostAttributes {
        className?: string;
    }
    export function SelectLabel(props: SelectLabelProps): ReactElement;

    export interface SelectScrollDownButtonProps extends RpHostAttributes {
        className?: string;
    }
    export function SelectScrollDownButton(props: SelectScrollDownButtonProps): ReactElement;

    export interface SelectScrollUpButtonProps extends RpHostAttributes {
        className?: string;
    }
    export function SelectScrollUpButton(props: SelectScrollUpButtonProps): ReactElement;

    export interface SelectSeparatorProps extends RpHostAttributes {
        className?: string;
    }
    export function SelectSeparator(props: SelectSeparatorProps): ReactElement;

    export interface SelectTriggerProps extends RpHostAttributes {
        className?: string;
        /** @default 'default' */
        size?: string;
        children?: ReactNode;
    }
    export function SelectTrigger(props: SelectTriggerProps): ReactElement;

    export interface SelectValueProps extends RpHostAttributes {
        className?: string;
        /** The selected value's label, or a function that formats the value (`(value) => …`). */
        children?: ReactNode | ((value: any) => ReactNode);
        /** Shown while nothing is selected (overridden by children, or by a null item's label in `items`). */
        placeholder?: ReactNode;
    }
    export function SelectValue(props: SelectValueProps): ReactElement;
}

/**
 * Exports: `HoverCard` (`open` / `defaultOpen` / `onOpenChange`, `handle`), `HoverCardTrigger` (`href`, `delay` 600, `closeDelay` 300, `touchOpen`), `HoverCardContent` (`side`, `align`, `sideOffset`, `alignOffset`) (below)
 */
declare module 'components:hover-card' {
    import type { ReactNode, ReactElement, CSSProperties, HTMLAttributes, ComponentType } from 'react';

    export interface HoverCardProps extends RpHostAttributes {
        handle?: unknown;
    }
    export function HoverCard(props: HoverCardProps): ReactElement;

    export interface HoverCardTriggerProps extends RpHostAttributes {
        id?: string;
        /** @default true */
        touchOpen?: boolean;
        onPointerDown?: (...args: any[]) => void;
        onClick?: (event: MouseEvent) => void;
    }
    export function HoverCardTrigger(props: HoverCardTriggerProps): ReactElement;

    export interface HoverCardContentProps extends RpHostAttributes {
        className?: string;
        /** @default 'bottom' */
        side?: 'top' | 'right' | 'bottom' | 'left';
        /** @default 4 */
        sideOffset?: number;
        /** @default 'center' */
        align?: 'start' | 'center' | 'end';
        /** @default 4 */
        alignOffset?: number;
    }
    export function HoverCardContent(props: HoverCardContentProps): ReactElement;
}

/**
 * components:scroll-row: a horizontal, scroll-snapping row of cards (shelves, carousels without
 * auto-rotate). Native scrolling (touch, trackpad, Shift+wheel), Previous / Next buttons that page by
 * the visible width, and ← / → on the focused row. The buttons can sit anywhere inside <ScrollRow>
 * (e.g. a shelf header):
 * <ScrollRow label="Popular">
 * <div className="flex justify-between"><h2>Popular</h2><ScrollRowPrevious /><ScrollRowNext /></div>
 * <ScrollRowViewport>{items.map((i) => <ScrollRowItem key={i.id} className="w-60">…</ScrollRowItem>)}</ScrollRowViewport>
 * </ScrollRow>
 * Edge state is written as data attributes (data-can-prev / data-can-next) rather than class swaps,
 * so scrolling never restyles the page.
 */
declare module 'components:scroll-row' {
    import type { ReactNode, ReactElement, CSSProperties, HTMLAttributes, ComponentType } from 'react';

    export interface ScrollRowProps extends RpHostAttributes {
        className?: string;
        label?: ReactNode;
        children?: ReactNode;
    }
    export function ScrollRow(props: ScrollRowProps): ReactElement;

    export interface ScrollRowViewportProps extends RpHostAttributes {
        className?: string;
        children?: ReactNode;
    }
    export function ScrollRowViewport(props: ScrollRowViewportProps): ReactElement;

    export interface ScrollRowItemProps extends RpHostAttributes {
        className?: string;
    }
    export function ScrollRowItem(props: ScrollRowItemProps): ReactElement;

    export interface ScrollRowPreviousProps extends RpHostAttributes {}
    export function ScrollRowPrevious(props: ScrollRowPreviousProps): ReactElement;

    export interface ScrollRowNextProps extends RpHostAttributes {}
    export function ScrollRowNext(props: ScrollRowNextProps): ReactElement;

    export function useScrollRow(): {
        ref: (el: HTMLElement | null) => void;
        canScrollStart: boolean;
        canScrollEnd: boolean;
        scrollBy(direction: -1 | 1): void;
    };
}

/**
 * Exports: `Calendar`, `weekStartFor`, `parseYmd`, `toYmd` (below)
 *
 * shadcn-style Calendar with no date library: dates are 'YYYY-MM-DD' strings and all math is in UTC,
 * so the user's time zone never shifts a day. Month and weekday names come from Intl in `locale`,
 * and the first day of the week from Intl.Locale weekInfo unless `weekStartsOn` says otherwise.
 * <Calendar value="2026-11-19" onSelect={(ymd) => …} min max isDisabled locale weekStartsOn today
 * defaultMonth="2026-11" onMonthChange={(ym) => …} autoFocus footer={…} />
 * Ranges (components:date-range-picker): rangeStart / rangeEnd mark both ends as selected and the
 * days between as in range; onDayHover(ymd) reports the pointed or focused day (a range preview).
 * Keyboard (WAI-ARIA date grid, roving tabindex): arrows move a day or a week, Home / End go to the
 * start / end of the week, PageUp / PageDown change the month (Shift: the year), Enter / Space pick.
 * The caption button switches to a month grid, then a year grid (12 years a page); Escape in those
 * views goes back one level. Pure UI: no time zones, no glide values.
 */
declare module 'components:calendar' {
    import type { ReactNode, ReactElement, CSSProperties, HTMLAttributes, ComponentType } from 'react';

    /** First day of the week for a locale: 0 = Sunday … 6 = Saturday. */
    /** The locale's first day of the week (0 = Sunday … 6 = Saturday). */
    export function weekStartFor(locale?: string): number;

    export interface CalendarProps extends RpHostAttributes {
        value?: unknown;
        onSelect?: (...args: any[]) => void;
        defaultMonth?: unknown;
        onMonthChange?: (...args: any[]) => void;
        min?: number;
        max?: number;
        isDisabled?: (ymd: string) => boolean;
        locale?: string;
        weekStartsOn?: 0 | 1 | 2 | 3 | 4 | 5 | 6;
        today?: unknown;
        autoFocus?: boolean;
        className?: string;
        footer?: ReactNode;
        rangeStart?: unknown;
        rangeEnd?: unknown;
        onDayHover?: (...args: any[]) => void;
    }
    export function Calendar(props: CalendarProps): ReactElement;

    /** 'YYYY-MM-DD' → a UTC Date, or null when invalid. */
    export function parseYmd(value: string | null | undefined): Date | null;

    /** A Date (UTC) → 'YYYY-MM-DD'. */
    export function toYmd(date: Date | number): string;
}

/**
 * Exports: `RichText` (read-only, sanitised), `sanitizeHtml`, `safeUrl`, `openUrl`, `htmlToText`, `isHtmlEmpty`, `findUnsupportedHtml` (below)
 *
 * components:rich-text: a read-only HTML renderer and the allow-list sanitiser behind it (also used
 * by components:rich-text-editor on paste and on output). Generic: no record or field logic.
 * <RichText html={value} />                 sanitised, themed (rp-prose) block
 * <RichText trustedHtml={clean} />          HTML you already sanitised, shown as it is
 * sanitizeHtml(html, options?)              allow-listed tags/attributes, safe URLs, safe links
 * htmlToText(html) / isHtmlEmpty(html)      plain text (lists, counters) / "nothing to show"
 * findUnsupportedHtml(html)                 formatting the editor's schema would drop
 * The sanitiser parses with DOMParser (an inert document: no scripts run, no images load, no event
 * handlers fire), walks the tree and serialises what survives. It never uses innerHTML on a live
 * element with untrusted input.
 * Tags kept as they are (attributes still filtered).
 */
declare module 'components:rich-text' {
    import type { ReactNode, ReactElement, CSSProperties, HTMLAttributes, ComponentType } from 'react';

    /** Normalise and check a URL attribute. Returns the safe URL, or null to drop the attribute. Relative URLs are allowed; absolute ones need an allowed scheme (no javascript:, vbscript:, data: except base64 raster images in img src, file:, blob:…). */
    /** The URL when its scheme is allowed for `kind`, else null. 'href' (alias 'link', the default): http(s), mailto, tel, relative. 'src' (alias 'image'): http(s), relative, base64 raster data: images unless `allowDataImages: false`. */
    export function safeUrl(
        value: unknown,
        kind?: 'href' | 'src' | 'link' | 'image',
        options?: { allowDataImages?: boolean }
    ): string | null;

    /** Navigate from code (window.location.assign / window.open) only when safeUrl allows the URL as a link: http(s), mailto, tel or relative. javascript:, data:, vbscript:… do nothing. Use it for every imperative navigation to a URL that isn't a literal (record values, search hits, redirect URLs); JSX hrefs don't need it. Returns true when it navigated.
     * @example openUrl(item.url, { newTab: true }) */
    export function openUrl(url: string, options?: { newTab?: boolean }): boolean;

    /** Sanitise untrusted HTML for rendering or storing. - Tags: an allow-list (text, headings, lists, quotes, code, tables, images, links). Unknown tags are unwrapped (their text stays); script, style, iframe, object, embed, form controls, svg, math, media… are removed with their content. Comments are removed. - Attributes: an allow-list per tag. Every on* handler, class, id, style (except text-align), data-* and aria-* attribute is dropped. - URLs: href allows http(s), mailto, tel and relative URLs; img src allows http(s), relative and base64 raster data: images (`allowDataImages: false` to refuse). javascript:, vbscript:, other data:, file:, blob:… are dropped. Relative platform URLs (`sys_attachment.do?…`) become root-relative. - Links: rel="noopener noreferrer" always; target="_blank" only for absolute http(s) links (`linkTarget: 'keep'` keeps the author's target instead, `'none'` removes it). options: { allowImages?: true, allowDataImages?: true, allowTables?: true, linkTarget?: 'external'|'keep'|'none' } */
    /** Allow-list sanitizer (tags, attributes, URL schemes): the HTML RichText renders. */
    export function sanitizeHtml(html: string, options?: Record<string, unknown>): string;

    /** Plain text of an HTML value (block boundaries become spaces / newlines), for lists and counters. */
    /** Plain text of an HTML string (block elements become line breaks). */
    export function htmlToText(html: string, options?: { maxLength?: number }): string;

    /** True when the HTML shows nothing (no text, no images): '', '<p></p>', '<p><br></p>', '&nbsp;'. */
    /** True when the HTML has no text and no media. */
    export function isHtmlEmpty(html: string | null | undefined): boolean;

    /** Formatting in `html` that the rich-text editor's schema can't represent (so editing would drop it). Returns human labels, e.g. ['tables', 'text colours and fonts']; [] when nothing is lost. */
    /** The tags and attributes sanitizeHtml would drop (to warn before editing). */
    export function findUnsupportedHtml(html: string): string[];

    /** Read-only rich text: sanitised HTML in the theme's prose styles. Links open safely; images are capped at the container width. <RichText html={value} />                         block <RichText html={value} size="sm" className="…" /> <RichText trustedHtml={clean} />                  shown as it is: only for output of sanitizeHtml(…) */
    export interface RichTextProps extends RpHostAttributes {
        html?: unknown;
        /** @default 'div' */
        as?: string;
        /** @default 'default' */
        size?: string;
        className?: string;
        /** HTML you already sanitized with sanitizeHtml(…), shown as it is. Use `html` for everything else. */
        trustedHtml?: string;
        sanitizeOptions?: unknown;
    }
    export function RichText(props: RichTextProps): ReactElement;
}

/**
 * Exports: `RichTextEditor`, `RichTextToolbar`, `useRichTextEditor`, `loadRichTextEngine`, `isRichTextEngineLoaded`, plus `sanitizeHtml` and `findUnsupportedHtml` re-exported (below)
 *
 * components:rich-text-editor: a shadcn-styled TipTap editor with an HTML value.
 * <RichTextEditor value={html} onChange={(html) => …} onBlur={(html, { changed }) => …} />
 * useRichTextEditor(options)     the editor without the frame (build your own toolbar)
 * <RichTextToolbar editor />     the toolbar on its own
 * loadRichTextEngine()           the lazily loaded TipTap chunk (portal-rte.jsdbx)
 * TipTap / ProseMirror are NOT in the main host bundle: they live in the portal-rte chunk, fetched
 * with import() the first time an editor mounts (cached for the page). Until it arrives the editor
 * shows its value read-only under a disabled toolbar, so nothing jumps when it becomes editable.
 * Generic: no record or field logic (app/html-field adds that).
 */
declare module 'components:rich-text-editor' {
    import type { ReactNode, ReactElement, CSSProperties, HTMLAttributes, ComponentType } from 'react';

    /**
     * TipTap's building blocks, for components that extend the editor. Widgets can't import `@tiptap/*`
     * (one copy of the engine per page, in the portal-rte chunk), so custom marks, nodes and ProseMirror
     * plugins are built from these: the same class instances the editor uses. Typed loosely: see the
     * TipTap 3 / ProseMirror docs for each.
     */
    export interface RichTextTiptap {
        /** The bundled TipTap version, e.g. '3.34.0'. */
        version: string;
        Editor: any;
        /** `Extension.create({ name, addProseMirrorPlugins() {…}, addKeyboardShortcuts() {…} })` */
        Extension: any;
        /** `Mark.create({ name, parseHTML() {…}, renderHTML({ HTMLAttributes }) {…} })` */
        Mark: any;
        /** `Node.create({ name, group, content, parseHTML() {…}, renderHTML() {…} })` */
        Node: any;
        mergeAttributes: (...attributes: Record<string, any>[]) => Record<string, any>;
        getSchema: (extensions: unknown[]) => any;
        StarterKit: any;
        Image: any;
        /** prosemirror-state */
        Plugin: any;
        PluginKey: any;
        TextSelection: any;
        /** prosemirror-view */
        Decoration: any;
        DecorationSet: any;
    }

    /** Options shared by `useRichTextEditor` and the engine's `createEditor` that extend the editor. */
    export interface RichTextExtendOptions {
        /** Extra TipTap extensions: an array, or a function given the `tiptap` namespace. Read when the editor is created. */
        extensions?: unknown[] | ((tiptap: RichTextTiptap) => unknown[]);
        /**
         * StarterKit options merged over the host's per key, e.g. `{ undoRedo: false, link: false,
         * heading: { levels: [1, 2, 3, 4, 5, 6] } }`. A `link` object is merged over the host's link
         * options and the host's URL check still applies.
         */
        starterKit?: Record<string, unknown>;
        /** `false` leaves out the host's Image node (when an extension brings its own). */
        image?: boolean;
        /**
         * Extra ProseMirror editor props. The host's paste / drop image-file handling runs first;
         * pasted HTML is sanitised after your `transformPastedHTML`.
         */
        editorProps?: Record<string, unknown>;
    }

    /** The lazily loaded engine module (portal-rte.jsdbx). */
    export interface RichTextEngine {
        ENGINE: 'tiptap';
        ENGINE_VERSION: string;
        tiptap: RichTextTiptap;
        /** A plain TipTap Editor (no React): `content` is HTML or ProseMirror JSON. */
        createEditor(
            options: RichTextExtendOptions & {
                element: HTMLElement;
                content?: string | Record<string, unknown>;
                editable?: boolean;
                placeholder?: string;
                autofocus?: boolean | 'start' | 'end' | number;
                attributes?: Record<string, string>;
                sanitize?: (html: string) => string;
                isAllowedUri?: (url: string) => boolean;
                onImageFiles?: (files: File[], at: { pos: number }) => boolean | void;
                onShortcut?: (name: 'link' | 'toolbar') => void;
                onUpdate?: (event: { editor: any }) => void;
                onSelectionUpdate?: (event: { editor: any }) => void;
                onTransaction?: (event: { editor: any }) => void;
                onFocus?: (event: { editor: any }) => void;
                onBlur?: (event: { editor: any }) => void;
            }
        ): any;
        [name: string]: unknown;
    }

    /** Load the TipTap chunk once per page (retries after a failure). Resolves with the engine (`createEditor`, `tiptap`…). */
    export function loadRichTextEngine(): Promise<RichTextEngine>;

    /** True once the TipTap chunk has loaded on this page. */
    export function isRichTextEngineLoaded(): boolean;

    export interface UseRichTextEditorOptions extends RichTextExtendOptions {
        /** HTML; a value that differs from what the editor last emitted replaces the content. */
        value?: string;
        /** Sanitised HTML on every change. Without it the editor skips serialising (read `getHtml()`). */
        onChange?: (html: string) => void;
        onFocus?: () => void;
        /** @default true */
        editable?: boolean;
        placeholder?: string;
        autofocus?: boolean | 'start' | 'end' | number;
        /** Attributes for the contenteditable (id, role, aria-*, class). */
        attributes?: Record<string, string>;
        onImageFiles?: (files: File[], at: { pos: number }) => boolean | void;
        onShortcut?: (name: 'link' | 'toolbar') => void;
        /** ProseMirror JSON (or HTML) to start from instead of `value` (for nodes HTML can't carry). */
        initialContent?: string | Record<string, unknown>;
        /** Called once with the TipTap Editor after it is created. */
        onCreate?: (editor: any) => void;
    }
    export interface RichTextEditorHandle {
        /** Put on an empty element: `<div ref={rte.mountRef} />`. */
        mountRef: (node: HTMLElement | null) => void;
        /** The TipTap Editor, null until the engine has loaded. */
        editor: any;
        status: 'loading' | 'ready' | 'error';
        error: unknown;
        retry(): void;
        /** True once the user edited since the last external value. */
        readonly changed: boolean;
        markSaved(): void;
        /** The current HTML, sanitised ('' when empty). */
        getHtml(): string;
        focus(): void;
    }
    /**
     * The editor, headless (build your own toolbar). Mount it with `ref={rte.mountRef}` on an empty element.
     * `value` is controlled loosely: a value that differs from what the editor last emitted replaces the
     * content (without firing onChange). `changed` is true once the user edited since the last external
     * value, so callers can avoid writing back a merely normalized copy of the original HTML.
     */
    export function useRichTextEditor(options?: UseRichTextEditorOptions): RichTextEditorHandle;

    /** The formatting toolbar (role=toolbar, one Tab stop, arrow keys / Home / End between items). `onDialog(name)` opens the link or image dialog; `disabled` renders it inert (while loading). */
    export interface RichTextToolbarProps extends RpHostAttributes {
        editor?: unknown;
        disabled?: boolean;
        onDialog?: (...args: any[]) => void;
        /** @default 'Formatting' */
        label?: ReactNode;
        /** @default [] */
        hide?: unknown;
        className?: string;
    }
    export function RichTextToolbar(props: RichTextToolbarProps): ReactElement;

    /** Rich-text editor with an HTML value. Props: value, onChange(html)           HTML in / out ('' when empty); output is sanitised onBlur(html, { changed })       focus left the editor (toolbar and its dialogs count as inside) onFocus() readOnly                        render the value (components:rich-text), no toolbar disabled                        inert editor and toolbar placeholder, autoFocus, invalid, required id, aria-label, aria-labelledby, aria-describedby   wired to the contenteditable (role=textbox) minHeight / maxHeight           content area bounds (CSS lengths; default 8rem / 32rem) onUploadImage(file) → Promise<{ src, alt? }>   paste / drop / Upload images; without it images are URL-only toolbarHide                     item keys to hide ('block', 'bold', …, 'image', 'undo') notice                          extra content above the toolbar (e.g. "editing simplifies tables") className, contentClassName */
    export interface RichTextEditorProps extends RpHostAttributes {}
    export function RichTextEditor(props: RichTextEditorProps): ReactElement;

    export function findUnsupportedHtml(html: string): string[];

    export function sanitizeHtml(html: string, options?: Record<string, unknown>): string;
}

/**
 * Exports: `Icon` and helpers (below)
 *
 * components:icon: every lucide icon by name (<Icon name="layout-dashboard" />).
 * Names are lucide kebab-case; PascalCase and lucide's own aliases work too.
 * - A curated set (below) is bundled and renders instantly.
 * - Any other name loads the full lucide sprite once (GET /api/x_312987_portal/rp/icons/lucide,
 * ~420 KB JSON, cached in memory, in localStorage per lucide version, and by the browser via
 * ETag) and renders from it. While it loads, an empty box of the same size holds the space.
 * - Unknown names (or a failed load) render the fallback: a neutral circle by default,
 * `fallback={false}` renders nothing, or pass any element (e.g. a letter tile).
 * Menu data (navigation icons) stores these names. The curated set is additive.
 */
declare module 'components:icon' {
    import type { ReactNode, ReactElement, CSSProperties, HTMLAttributes, ComponentType } from 'react';

    /** <Icon name="inbox" className? size? fallback? />: decorative (aria-hidden) unless `label` is given. */
    export interface IconProps extends RpHostAttributes {
        name?: string;
        label?: ReactNode;
        /** @default true */
        fallback?: boolean;
    }
    export function Icon(props: IconProps): ReactElement;

    /** The component for a name, or null. Curated names return lucide-react's component. Other names return a sprite-backed component (it renders once the sprite has loaded); null once the sprite is known not to have the name. Use hasIcon() / loadIcons() to know for sure. */
    /** The icon component for a Lucide name (or alias), or null. */
    export function getIcon(name: string): ComponentType<{ className?: string }> | null;

    /** true / false once known (curated set, or the sprite has loaded); undefined while the sprite hasn't loaded yet (await loadIcons() to find out). */
    export function hasIcon(name: string): boolean;

    /** Load the full lucide set (once). Resolves to true when it's available. */
    /** Load the full Lucide sprite (GET /icons/lucide); resolves once every name renders. */
    export function loadIcons(): Promise<void>;

    /** Every lucide name once the sprite has loaded, else the curated names. */
    /** Every icon name (after loadIcons()). */
    export function allIconNames(): string[];

    /** The bundled icons (no sprite needed), by name. */
    export const icons: Record<string, ComponentType<{ className?: string }>>;

    /** Names of the bundled icons. */
    export const iconNames: string[];
}

/**
 * Exports: `Skeleton`: a pulsing placeholder block, sized with classes (`h-4 w-32`, `size-9 rounded-lg`)
 *
 * shadcn Skeleton: a pulsing placeholder block. Size it with classes (h-4 w-32, size-10 rounded-full…).
 */
declare module 'components:skeleton' {
    import type { ReactNode, ReactElement, CSSProperties, HTMLAttributes, ComponentType } from 'react';

    /** shadcn Skeleton: a pulsing placeholder block. Size it with classes (h-4 w-32, size-10 rounded-full…). */
    export interface SkeletonProps extends RpHostAttributes {
        className?: string;
    }
    export function Skeleton(props: SkeletonProps): ReactElement;
}

/**
 * Exports: `Empty`, `EmptyHeader`, `EmptyMedia` (`variant`: default, icon), `EmptyTitle`, `EmptyDescription`, `EmptyContent`, `emptyMediaVariants`: shadcn's empty state (no data, no results, no access). Sizes with its container, not the viewport
 *
 * shadcn Empty: an empty state (no data, no results, no access, not configured).
 * <Empty><EmptyHeader><EmptyMedia variant="icon"><Icon name="inbox" /></EmptyMedia>
 * <EmptyTitle>Nothing here</EmptyTitle><EmptyDescription>…</EmptyDescription></EmptyHeader>
 * <EmptyContent><Button>…</Button></EmptyContent></Empty>
 * Sizes with the container, not the viewport (widgets live in narrow slots too).
 */
declare module 'components:empty' {
    import type { ReactNode, ReactElement, CSSProperties, HTMLAttributes, ComponentType } from 'react';

    /** shadcn Empty: an empty state (no data, no results, no access, not configured). <Empty><EmptyHeader><EmptyMedia variant="icon"><Icon name="inbox" /></EmptyMedia> <EmptyTitle>Nothing here</EmptyTitle><EmptyDescription>…</EmptyDescription></EmptyHeader> <EmptyContent><Button>…</Button></EmptyContent></Empty> Sizes with the container, not the viewport (widgets live in narrow slots too). */
    export interface EmptyProps extends RpHostAttributes {
        className?: string;
    }
    export function Empty(props: EmptyProps): ReactElement;

    export interface EmptyHeaderProps extends RpHostAttributes {
        className?: string;
    }
    export function EmptyHeader(props: EmptyHeaderProps): ReactElement;

    export interface EmptyTitleProps extends RpHostAttributes {
        className?: string;
    }
    export function EmptyTitle(props: EmptyTitleProps): ReactElement;

    export interface EmptyDescriptionProps extends RpHostAttributes {
        className?: string;
    }
    export function EmptyDescription(props: EmptyDescriptionProps): ReactElement;

    export interface EmptyContentProps extends RpHostAttributes {
        className?: string;
    }
    export function EmptyContent(props: EmptyContentProps): ReactElement;

    export interface EmptyMediaProps extends RpHostAttributes {
        className?: string;
        /** @default 'default' */
        variant?: 'default' | 'icon';
    }
    export function EmptyMedia(props: EmptyMediaProps): ReactElement;

    /** cva class builder. */
    export function emptyMediaVariants(opts?: { variant?: 'default' | 'icon'; className?: string }): string;
}

/**
 * Exports: `Kbd`, `KbdGroup`: keyboard key hints (`<Kbd>/</Kbd>`, `<KbdGroup><Kbd>Ctrl</Kbd><Kbd>K</Kbd></KbdGroup>`)
 *
 * shadcn Kbd: a keyboard key hint (<Kbd>/</Kbd>, <KbdGroup><Kbd>Ctrl</Kbd><Kbd>K</Kbd></KbdGroup>).
 */
declare module 'components:kbd' {
    import type { ReactNode, ReactElement, CSSProperties, HTMLAttributes, ComponentType } from 'react';

    /** shadcn Kbd: a keyboard key hint (<Kbd>/</Kbd>, <KbdGroup><Kbd>Ctrl</Kbd><Kbd>K</Kbd></KbdGroup>). */
    export interface KbdProps extends RpHostAttributes {
        className?: string;
    }
    export function Kbd(props: KbdProps): ReactElement;

    export interface KbdGroupProps extends RpHostAttributes {
        className?: string;
    }
    export function KbdGroup(props: KbdGroupProps): ReactElement;
}

/**
 * Exports: `Logomark`, `Wordmark`, `Lockup` (`variant`: color, on-dark, mono; `colors` `{ primary, secondary, wordmark }` or the single props; `title`, `decorative`, `height`), `LOGO_COLORS`, `LOGO_COLORS_ON_DARK`, `resolveLogoColors`
 *
 * components:logo: React Portal's own logo as inline SVG (no image request, themeable).
 * <Lockup className="h-7" colors={{ wordmark: 'currentColor' }} />
 * <Logomark className="size-5" decorative />
 * <Logomark variant="mono" className="h-4 text-muted-foreground" />
 * Colors default to the brand (primary #2563eb outer, secondary #102a43 inner, wordmark #102a43); on-dark
 * keeps the blue outer and makes the inner shape and wordmark white. Values are any CSS color; a bare token like '--primary' becomes var(--primary). Size with a height class (width follows).
 * The geometry is generated from brand/source by `npm run brand`.
 */
declare module 'components:logo' {
    import type { ReactElement, CSSProperties } from 'react';

    /** The three logo fills: any CSS color ('#fff', 'currentColor', 'var(--foreground)') or a bare token ('--primary'). */
    export interface LogoColors {
        primary?: string;
        secondary?: string;
        wordmark?: string;
    }

    interface LogoBaseProps extends RpHostAttributes {
        /** 'color' = the brand colors; 'on-dark' = blue outer, white inner shape and wordmark; 'mono' = everything currentColor. @default 'color' */
        variant?: 'color' | 'on-dark' | 'mono';
        /** Per-part colors, layered over the variant. */
        colors?: LogoColors;
        /** The accessible name (an SVG <title>). @default 'React Portal' */
        title?: string;
        /** Hide it from assistive tech (when visible text already names it). @default false */
        decorative?: boolean;
        /** CSS height (number = px); otherwise size with a height class (default h-6). Width follows the aspect ratio. */
        height?: number | string;
        className?: string;
        style?: CSSProperties;
    }

    /** The blue / navy "P" portal mark. */
    export interface LogomarkProps extends LogoBaseProps {
        primary?: string;
        secondary?: string;
    }
    export function Logomark(props: LogomarkProps): ReactElement;

    /** The outlined "React Portal" lettering. */
    export interface WordmarkProps extends LogoBaseProps {
        wordmark?: string;
    }
    export function Wordmark(props: WordmarkProps): ReactElement;

    /** The mark and the wordmark side by side. */
    export interface LockupProps extends LogoBaseProps {
        primary?: string;
        secondary?: string;
        wordmark?: string;
    }
    export function Lockup(props: LockupProps): ReactElement;

    /** The brand colors: { primary: '#2563eb', secondary: '#102a43', wordmark: '#102a43' }. */
    export const LOGO_COLORS: { primary: string; secondary: string; wordmark: string };

    /** The on-dark colors (variant="on-dark"): { primary: '#2563eb', secondary: '#ffffff', wordmark: '#ffffff' }. */
    export const LOGO_COLORS_ON_DARK: { primary: string; secondary: string; wordmark: string };

    /** The resolved fills for a variant with `colors` / single props layered on top. */
    export function resolveLogoColors(opts: {
        variant?: 'color' | 'on-dark' | 'mono';
        colors?: LogoColors;
        primary?: string;
        secondary?: string;
        wordmark?: string;
    }): { primary: string; secondary: string; wordmark: string };
}

/**
 * Exports: `Avatar` (`size`: xs, sm, default, lg, xl), `AvatarImage`, `AvatarFallback`, `AvatarBadge` (`status`: online, away, busy, offline; or an icon child), `AvatarGroup` (`max`, `size`, `renderCount`), `AvatarGroupCount`, `UserAvatar` (`name`, `src`, `initials`, `status`, `size`, `labelled`), `initialsOf`, `splitOverflow`, `avatarVariants` (below)
 *
 * components:avatar: shadcn Avatar on Base UI (the image shows once it has loaded, the fallback
 * until then or when it fails), plus a presence dot, a stacked group with a "+N" count and a
 * one-line UserAvatar convenience.
 * <Avatar size="lg"><AvatarImage src alt="" /><AvatarFallback>BA</AvatarFallback>
 * <AvatarBadge status="online" /></Avatar>
 * <UserAvatar name="Beth Anglin" src={photo} status="away" size="sm" />
 * <AvatarGroup max={3} size="sm">{people.map((p) => <UserAvatar key … />)}</AvatarGroup>
 * Generic: no user records or photo URLs here (callers pass `src`). Sizes: xs 20, sm 24,
 * default 32, lg 40, xl 48 px. Presence colours follow app/highlighted-value's tones.
 */
declare module 'components:avatar' {
    import type { ReactNode, ReactElement, CSSProperties, HTMLAttributes, ComponentType } from 'react';

    export interface AvatarProps extends RpHostAttributes {
        className?: string;
        /** @default 'default' */
        size?: 'xs' | 'sm' | 'default' | 'lg' | 'xl';
    }
    export function Avatar(props: AvatarProps): ReactElement;

    export interface AvatarImageProps extends RpHostAttributes {
        className?: string;
    }
    export function AvatarImage(props: AvatarImageProps): ReactElement;

    export interface AvatarFallbackProps extends RpHostAttributes {
        className?: string;
    }
    export function AvatarFallback(props: AvatarFallbackProps): ReactElement;

    /** A dot (or a small icon) at the avatar's bottom-right corner. `status` picks a presence colour and an sr-only label ("Online"); pass `label` to override it, or children for an icon badge. */
    export interface AvatarBadgeProps extends RpHostAttributes {
        className?: string;
        status?: string;
        label?: ReactNode;
        children?: ReactNode;
    }
    export function AvatarBadge(props: AvatarBadgeProps): ReactElement;

    /** Overlapping avatars. `max` keeps the stack short: the rest collapse into an AvatarGroupCount ("+3", with an sr-only "3 more"). `size` applies to every child Avatar that has none. `renderCount(count, hidden)` replaces the default count chip (e.g. a tooltip or popover trigger). */
    export interface AvatarGroupProps extends RpHostAttributes {
        className?: string;
        children?: ReactNode;
        max?: number;
        /** @default 'default' */
        size?: 'xs' | 'sm' | 'default' | 'lg' | 'xl';
        renderCount?: unknown;
    }
    export function AvatarGroup(props: AvatarGroupProps): ReactElement;

    /** The "+N" chip at the end of a group (also usable on its own). */
    export interface AvatarGroupCountProps extends RpHostAttributes {
        className?: string;
        /** @default 'default' */
        size?: 'xs' | 'sm' | 'default' | 'lg' | 'xl';
        children?: ReactNode;
    }
    export function AvatarGroupCount(props: AvatarGroupCountProps): ReactElement;

    /** One-line avatar: photo when `src` loads, else initials from `name` (or `initials`). Decorative by default (the name is usually printed next to it); `labelled` gives it role="img" with the name (and presence) as its accessible name, for avatar-only UIs. */
    export interface UserAvatarProps extends RpHostAttributes {
        name?: string;
        src?: string;
        initials?: unknown;
        status?: string;
        /** @default 'default' */
        size?: 'xs' | 'sm' | 'default' | 'lg' | 'xl';
        /** @default false */
        labelled?: boolean;
        className?: string;
        title?: ReactNode;
    }
    export function UserAvatar(props: UserAvatarProps): ReactElement;

    /** components:avatar: shadcn Avatar on Base UI (the image shows once it has loaded, the fallback until then or when it fails), plus a presence dot, a stacked group with a "+N" count and a one-line UserAvatar convenience. <Avatar size="lg"><AvatarImage src alt="" /><AvatarFallback>BA</AvatarFallback> <AvatarBadge status="online" /></Avatar> <UserAvatar name="Beth Anglin" src={photo} status="away" size="sm" /> <AvatarGroup max={3} size="sm">{people.map((p) => <UserAvatar key … />)}</AvatarGroup> Generic: no user records or photo URLs here (callers pass `src`). Sizes: xs 20, sm 24, default 32, lg 40, xl 48 px. Presence colours follow app/highlighted-value's tones. */
    /** cva class builder. */
    export function avatarVariants(opts?: { size?: 'xs' | 'sm' | 'default' | 'lg' | 'xl'; className?: string }): string;

    /** 'Beth Anglin' -> 'BA'; 'admin' -> 'AD'; '' -> '?'. */
    /** 'Beth Anglin' → 'BA'. */
    export function initialsOf(name: string): string;

    /** Split a list for "show N, then +rest": { visible, hidden, overflow } (max <= 0: no limit). */
    /** { visible, hidden } for a max count (AvatarGroup, PillList). */
    export function splitOverflow<T>(items: T[], max?: number): { visible: T[]; hidden: T[] };

    /** Presence status → { className, label } of the AvatarBadge dot. */
    export const avatarPresence: Record<'online' | 'away' | 'busy' | 'offline', { className: string; label: string }>;
}

/**
 * Exports: `Pill` (`variant`: default, secondary, outline, primary, destructive (tint), destructive-solid; `size`: sm, default, lg; `icon`, `onRemove`, `removeLabel`, `disabled`), `PillList` (`max`, `overflow`: expand, popover, count; `expanded` / `defaultExpanded` / `onExpandedChange`, `moreLabel`, `lessLabel`, `wrap`), `pillVariants` (below)
 *
 * components:pill: a compact token (a selected value, a filter, a tag), optionally removable,
 * and PillList: a row of pills that collapses past `max` into a "+N" control.
 * <Pill>Hardware</Pill>
 * <Pill variant="outline" icon={<Icon name="user" />} onRemove={() => remove(id)}>Beth Anglin</Pill>
 * <PillList max={3} overflow="expand" aria-label="Watch list">{watchers.map(… <Pill key …/>)}</PillList>
 * Keyboard: the remove button is a real button (Enter / Space, and Backspace / Delete while it
 * has focus); after a removal focus moves to the next pill's button (else the previous one).
 * Inside a PillList, Left / Right / Home / End move between the pills' buttons.
 * Generic: no record logic (app/list-field renders reference chips on it).
 */
declare module 'components:pill' {
    import type { ReactNode, ReactElement, CSSProperties, HTMLAttributes, ComponentType } from 'react';

    /** Pill props: variant, size, icon (leading element), onRemove(event), removeLabel (default "Remove <text>"), disabled, title. Children are the text (truncated, full text in the title when it's a string). */
    export interface PillProps extends RpHostAttributes {
        className?: string;
        /** @default 'default' */
        variant?: 'default' | 'secondary' | 'outline' | 'primary' | 'destructive' | 'destructive-solid';
        /** @default 'default' */
        size?: 'sm' | 'default' | 'lg';
        icon?: ReactNode | string;
        onRemove?: (...args: any[]) => void;
        removeLabel?: unknown;
        /** @default false */
        disabled?: boolean;
        children?: ReactNode;
        title?: ReactNode;
    }
    export function Pill(props: PillProps): ReactElement;

    /** PillList props: max           show at most this many entries (the "+N" control counts as one) overflow      'expand' (default: "+N" shows everything, then "Show less"), 'popover' (the rest in a popover), 'count' (a static "+N") expanded / defaultExpanded / onExpandedChange   control the expand state moreLabel(n)  accessible label of the "+N" control (default "Show n more") lessLabel     the collapse control's text (default "Show less") wrap          wrap onto several lines (default true); false keeps one line Renders role="list"; each child becomes a role="listitem". */
    export interface PillListProps extends RpHostAttributes {
        className?: string;
        children?: ReactNode;
        max?: number;
        /** @default 'expand' */
        overflow?: string;
        expanded?: boolean;
        /** @default false */
        defaultExpanded?: boolean;
        onExpandedChange?: (...args: any[]) => void;
        moreLabel?: unknown;
        /** @default 'Show less' */
        lessLabel?: string;
        /** @default true */
        wrap?: boolean;
        /** @default 'default' */
        size?: 'sm' | 'default' | 'lg';
    }
    export function PillList(props: PillListProps): ReactElement;

    /** components:pill: a compact token (a selected value, a filter, a tag), optionally removable, and PillList: a row of pills that collapses past `max` into a "+N" control. <Pill>Hardware</Pill> <Pill variant="outline" icon={<Icon name="user" />} onRemove={() => remove(id)}>Beth Anglin</Pill> <PillList max={3} overflow="expand" aria-label="Watch list">{watchers.map(… <Pill key …/>)}</PillList> Keyboard: the remove button is a real button (Enter / Space, and Backspace / Delete while it has focus); after a removal focus moves to the next pill's button (else the previous one). Inside a PillList, Left / Right / Home / End move between the pills' buttons. Generic: no record logic (app/list-field renders reference chips on it). */
    /** cva class builder. */
    export function pillVariants(opts?: {
        variant?: 'default' | 'secondary' | 'outline' | 'primary' | 'destructive' | 'destructive-solid';
        size?: 'sm' | 'default' | 'lg';
        className?: string;
    }): string;
}

/**
 * Exports: `Accordion` (`value` / `defaultValue` / `onValueChange` as arrays, `multiple`, `variant`: default, card), `AccordionItem` (`value`, `disabled`), `AccordionTrigger` (`headingLevel`, `hideChevron`), `AccordionContent` / `AccordionPanel`
 *
 * components:accordion: shadcn Accordion on Base UI. One item open at a time by default;
 * `multiple` lets several stay open. Values are arrays (Base UI): value / defaultValue /
 * onValueChange(values).
 * <Accordion defaultValue={['shipping']} multiple?>
 * <AccordionItem value="shipping">
 * <AccordionTrigger>Shipping</AccordionTrigger>
 * <AccordionContent>…</AccordionContent>
 * </AccordionItem>
 * </Accordion>
 * Base UI supplies the WAI-ARIA accordion pattern: each trigger is a button inside a heading
 * (h3), with aria-expanded / aria-controls and the panel's region role and labelling. Up / Down /
 * Home / End between triggers are added here (Base UI leaves them out; this also works in the
 * shadow root, where activeElement is the host). `variant="card"` gives bordered, separated items.
 */
declare module 'components:accordion' {
    import type { ReactNode, ReactElement, CSSProperties, HTMLAttributes, ComponentType } from 'react';

    export interface AccordionProps extends RpHostAttributes {
        className?: string;
        /** @default 'default' */
        variant?: string;
        onKeyDown?: (...args: any[]) => void;
    }
    export function Accordion(props: AccordionProps): ReactElement;

    export interface AccordionItemProps extends RpHostAttributes {
        className?: string;
    }
    export function AccordionItem(props: AccordionItemProps): ReactElement;

    /** The heading button. `headingLevel` (default 3) sets the wrapping h1–h6. */
    export interface AccordionTriggerProps extends RpHostAttributes {
        className?: string;
        children?: ReactNode;
        /** @default 3 */
        headingLevel?: number;
        /** @default false */
        hideChevron?: boolean;
    }
    export function AccordionTrigger(props: AccordionTriggerProps): ReactElement;

    export interface AccordionContentProps extends RpHostAttributes {
        className?: string;
        children?: ReactNode;
    }
    export function AccordionContent(props: AccordionContentProps): ReactElement;

    export interface AccordionPanelProps extends RpHostAttributes {
        className?: string;
        children?: ReactNode;
    }
    export function AccordionPanel(props: AccordionPanelProps): ReactElement;
}

/**
 * Exports: `Alert` (`variant`: default, info, success, warning, destructive (aliases error, danger), tip; `title`, `description`, `icon`, `action`, `onDismiss`, `dismissLabel`, `live`), `AlertTitle`, `AlertDescription`, `AlertAction`, `alertVariants`, `alertVariantOf` (below)
 *
 * components:alert: an inline status message (shadcn Alert, plus status variants, a default
 * icon per status, an action slot and a dismiss button).
 * <Alert variant="warning" title="Unsaved changes" onDismiss={…}
 * action={<Button size="sm" variant="outline">Reload</Button>}>
 * Someone else updated this record.
 * </Alert>
 * Composable too: <Alert variant="info"><InfoIcon /><AlertTitle>…</AlertTitle>
 * <AlertDescription>…</AlertDescription><AlertAction>…</AlertAction></Alert>
 * Variants: default (neutral), info, success, warning, destructive (alias error / danger),
 * tip. Tones use theme tokens for default / info (primary) / destructive, and emerald /
 * amber with dark variants for success / warning (as app/highlighted-value does).
 * Accessibility: role="alert" (assertive) for warning / destructive, role="status" (polite)
 * otherwise; override with `role`. Pass `live={false}` for a static notice that isn't announced.
 */
declare module 'components:alert' {
    import type { ReactNode, ReactElement, CSSProperties, HTMLAttributes, ComponentType } from 'react';

    /** Alert props: variant, title, description (or children), icon (element; `false` hides the default status icon; default: shown only when `title` / `description` props are used), action (buttons on the right, below on narrow containers), onDismiss + dismissLabel ("Dismiss"), live (announce, default true), role. */
    export interface AlertProps extends RpHostAttributes {
        className?: string;
        /** @default 'default' */
        variant?: 'default' | 'info' | 'success' | 'warning' | 'destructive' | 'tip';
        title?: ReactNode;
        description?: ReactNode;
        icon?: ReactNode | string;
        action?: ReactNode;
        onDismiss?: (...args: any[]) => void;
        /** @default 'Dismiss' */
        dismissLabel?: string;
        /** @default true */
        live?: boolean;
        role?: string;
        children?: ReactNode;
    }
    export function Alert(props: AlertProps): ReactElement;

    export interface AlertTitleProps extends RpHostAttributes {
        className?: string;
    }
    export function AlertTitle(props: AlertTitleProps): ReactElement;

    export interface AlertDescriptionProps extends RpHostAttributes {
        className?: string;
    }
    export function AlertDescription(props: AlertDescriptionProps): ReactElement;

    /** Buttons for the alert (below the text; use <Alert action> for the same). */
    export interface AlertActionProps extends RpHostAttributes {
        className?: string;
    }
    export function AlertAction(props: AlertActionProps): ReactElement;

    /** components:alert: an inline status message (shadcn Alert, plus status variants, a default icon per status, an action slot and a dismiss button). <Alert variant="warning" title="Unsaved changes" onDismiss={…} action={<Button size="sm" variant="outline">Reload</Button>}> Someone else updated this record. </Alert> Composable too: <Alert variant="info"><InfoIcon /><AlertTitle>…</AlertTitle> <AlertDescription>…</AlertDescription><AlertAction>…</AlertAction></Alert> Variants: default (neutral), info, success, warning, destructive (alias error / danger), tip. Tones use theme tokens for default / info (primary) / destructive, and emerald / amber with dark variants for success / warning (as app/highlighted-value does). Accessibility: role="alert" (assertive) for warning / destructive, role="status" (polite) otherwise; override with `role`. Pass `live={false}` for a static notice that isn't announced. */
    /** cva class builder. */
    export function alertVariants(opts?: {
        variant?: 'default' | 'info' | 'success' | 'warning' | 'destructive' | 'tip';
        className?: string;
    }): string;

    /** 'error' -> 'destructive', unknown -> 'default'. */
    /** Normalize aliases (error, danger → destructive). */
    export function alertVariantOf(
        variant?: string
    ): 'default' | 'info' | 'success' | 'warning' | 'destructive' | 'tip';
}

/**
 * Exports: `Breadcrumb`, `BreadcrumbList`, `BreadcrumbItem`, `BreadcrumbLink` (`render`), `BreadcrumbPage`, `BreadcrumbSeparator`, `BreadcrumbEllipsis`, `Breadcrumbs` (`items`, `maxItems`, `itemsBefore`, `separator`, `lastIsPage`), `collapseBreadcrumbs` (below)
 *
 * components:breadcrumb: shadcn Breadcrumb (nav aria-label="Breadcrumb" > ol, the current page
 * marked aria-current="page"), plus Breadcrumbs: an items-driven trail that collapses its middle
 * into an ellipsis menu.
 * <Breadcrumbs items={[{ label: 'Home', href: '/' }, { label: 'Incidents', render: <Link … /> },
 * { label: 'INC0010001' }]} maxItems={3} />
 * <Breadcrumb><BreadcrumbList>
 * <BreadcrumbItem><BreadcrumbLink render={<Link to="kb" />}>Knowledge</BreadcrumbLink></BreadcrumbItem>
 * <BreadcrumbSeparator />
 * <BreadcrumbItem><BreadcrumbPage>Article</BreadcrumbPage></BreadcrumbItem>
 * </BreadcrumbList></Breadcrumb>
 * BreadcrumbLink takes Base UI's `render` (e.g. the runtime's <Link>) instead of asChild.
 */
declare module 'components:breadcrumb' {
    import type { ReactNode, ReactElement, CSSProperties, HTMLAttributes, ComponentType } from 'react';

    /** components:breadcrumb: shadcn Breadcrumb (nav aria-label="Breadcrumb" > ol, the current page marked aria-current="page"), plus Breadcrumbs: an items-driven trail that collapses its middle into an ellipsis menu. <Breadcrumbs items={[{ label: 'Home', href: '/' }, { label: 'Incidents', render: <Link … /> }, { label: 'INC0010001' }]} maxItems={3} /> <Breadcrumb><BreadcrumbList> <BreadcrumbItem><BreadcrumbLink render={<Link to="kb" />}>Knowledge</BreadcrumbLink></BreadcrumbItem> <BreadcrumbSeparator /> <BreadcrumbItem><BreadcrumbPage>Article</BreadcrumbPage></BreadcrumbItem> </BreadcrumbList></Breadcrumb> BreadcrumbLink takes Base UI's `render` (e.g. the runtime's <Link>) instead of asChild. */
    export interface BreadcrumbProps extends RpHostAttributes {
        className?: string;
    }
    export function Breadcrumb(props: BreadcrumbProps): ReactElement;

    export interface BreadcrumbListProps extends RpHostAttributes {
        className?: string;
    }
    export function BreadcrumbList(props: BreadcrumbListProps): ReactElement;

    export interface BreadcrumbItemProps extends RpHostAttributes {
        className?: string;
    }
    export function BreadcrumbItem(props: BreadcrumbItemProps): ReactElement;

    export interface BreadcrumbLinkProps extends RpHostAttributes {
        className?: string;
        render?: ReactElement;
    }
    export function BreadcrumbLink(props: BreadcrumbLinkProps): ReactElement;

    export interface BreadcrumbPageProps extends RpHostAttributes {
        className?: string;
    }
    export function BreadcrumbPage(props: BreadcrumbPageProps): ReactElement;

    export interface BreadcrumbSeparatorProps extends RpHostAttributes {
        children?: ReactNode;
        className?: string;
    }
    export function BreadcrumbSeparator(props: BreadcrumbSeparatorProps): ReactElement;

    export interface BreadcrumbEllipsisProps extends RpHostAttributes {
        className?: string;
    }
    export function BreadcrumbEllipsis(props: BreadcrumbEllipsisProps): ReactElement;

    /** Items-driven breadcrumbs. items: [{ label, href?, render? (an element such as <Link>), onClick?, icon?, key? }]; the last item is the current page unless `lastIsPage={false}`. maxItems collapses the middle into an ellipsis button with a menu of the hidden items; itemsBefore keeps that many leading items (default 1). separator: a custom element. */
    export interface BreadcrumbsProps extends RpHostAttributes {
        items?: unknown[];
        /** @default 0 */
        maxItems?: number;
        /** @default 1 */
        itemsBefore?: number;
        separator?: unknown;
        /** @default true */
        lastIsPage?: boolean;
        className?: string;
    }
    export function Breadcrumbs(props: BreadcrumbsProps): ReactElement;

    /** Which items to show for a trail of `count` items with at most `maxItems` visible: { head, hidden, tail } index arrays. The first `itemsBefore` (1) and last `itemsAfter` (maxItems - itemsBefore - 1) stay; the middle collapses into one ellipsis. maxItems <= 0 or a short trail: nothing hidden. */
    /** Which item indexes to show around an ellipsis for maxItems. */
    export function collapseBreadcrumbs(
        count: number,
        maxItems: number,
        itemsBefore?: number
    ): { before: number[]; after: number[]; collapsed: number[] };
}

/**
 * Exports: `Checkbox` (`checked` / `defaultChecked` / `onCheckedChange`, `indeterminate`, `disabled`, `size`: sm, default, lg), `CheckboxLabel` (`label`, `description`), `useCheckboxGroupState(ids, selected, onChange)`
 *
 * components:checkbox: shadcn Checkbox on Base UI, with an indeterminate (mixed) state.
 * <Checkbox checked={on} onCheckedChange={setOn} aria-label="Select row" />
 * <Checkbox indeterminate={some && !all} checked={all} onCheckedChange={toggleAll} />
 * <CheckboxLabel label="Notify me" description="Email when this changes"><Checkbox … /></CheckboxLabel>
 * Base UI renders a role="checkbox" button (aria-checked true / false / "mixed", Space toggles)
 * plus a hidden native input, so it submits with forms and works with <label>. Data attributes:
 * data-checked, data-unchecked, data-indeterminate, data-disabled, data-invalid.
 * useCheckboxGroupState(ids, selected) gives the "select all" state for a list.
 */
declare module 'components:checkbox' {
    import type { ReactNode, ReactElement, CSSProperties, HTMLAttributes, ComponentType } from 'react';

    /** components:checkbox: shadcn Checkbox on Base UI, with an indeterminate (mixed) state. <Checkbox checked={on} onCheckedChange={setOn} aria-label="Select row" /> <Checkbox indeterminate={some && !all} checked={all} onCheckedChange={toggleAll} /> <CheckboxLabel label="Notify me" description="Email when this changes"><Checkbox … /></CheckboxLabel> Base UI renders a role="checkbox" button (aria-checked true / false / "mixed", Space toggles) plus a hidden native input, so it submits with forms and works with <label>. Data attributes: data-checked, data-unchecked, data-indeterminate, data-disabled, data-invalid. useCheckboxGroupState(ids, selected) gives the "select all" state for a list. */
    export interface CheckboxProps extends RpHostAttributes {
        className?: string;
        /** @default 'default' */
        size?: string;
    }
    export function Checkbox(props: CheckboxProps): ReactElement;

    /** A checkbox with a clickable label and an optional description, laid out like platform forms. Children: the <Checkbox>. The description is linked with aria-describedby. */
    export interface CheckboxLabelProps extends RpHostAttributes {
        className?: string;
        label?: ReactNode;
        description?: ReactNode;
        children?: ReactNode;
        disabled?: boolean;
    }
    export function CheckboxLabel(props: CheckboxLabelProps): ReactElement;

    /** "Select all" state for a list of ids: { all, some, none, checked, indeterminate, toggleAll() }. selected: a Set or array of ids; onChange(nextSelectedArray) is called by toggleAll. */
    /** Select-all state for a group: { checked, indeterminate, toggleAll }. */
    export function useCheckboxGroupState(
        ids: string[],
        selected: string[],
        onChange: (next: string[]) => void
    ): { checked: boolean; indeterminate: boolean; toggleAll(): void };
}

/**
 * Exports: `LabelValue` (`label`, `value` or children, `layout`, `emptyText`, `hint`, `wrap`, `span`), `LabelValueList` (`layout`: stacked, inline, grid; `items`, `columns`, `minColumnWidth`, `labelWidth`, `divided`), `isEmptyValue` (below)
 *
 * components:label-value: read-only label + value pairs (Next Experience's now-label-value-stacked
 * / -inline), as a description list.
 * <LabelValueList layout="grid" minColumnWidth="14rem">
 * <LabelValue label="Number">INC0010001</LabelValue>
 * <LabelValue label="Caller" value="Beth Anglin" />
 * <LabelValue label="Assigned to" />                      → "—" (emptyText)
 * </LabelValueList>
 * <LabelValueList layout="inline" items={[{ label: 'State', value: <HighlightedValue … /> }]} />
 * <LabelValue label="Opened" value="2026-11-20" />           standalone (outside a list)
 * Layouts: stacked (label above value), inline (label column + value column, collapses to
 * stacked in narrow containers), grid (stacked pairs flowing into as many columns as fit:
 * minColumnWidth, or a fixed `columns`). Inside a LabelValueList pairs render <dt>/<dd> in a
 * <dl>; standalone they render a group with the value labelled by the label.
 */
declare module 'components:label-value' {
    import type { ReactNode, ReactElement, CSSProperties, HTMLAttributes, ComponentType } from 'react';

    /** LabelValue props: label, value (or children), layout (overrides the list's), emptyText ('—'), hint (small text under the value), wrap (default true; false truncates with a title), span (grid columns to span; 'full' for the whole row), labelClassName, valueClassName. */
    export interface LabelValueProps extends RpHostAttributes {
        className?: string;
        label?: ReactNode;
        value?: unknown;
        children?: ReactNode;
        layout?: unknown;
        /** @default '—' */
        emptyText?: string;
        hint?: unknown;
        /** @default true */
        wrap?: boolean;
        span?: unknown;
        labelClassName?: string;
        valueClassName?: unknown;
    }
    export function LabelValue(props: LabelValueProps): ReactElement;

    /** LabelValueList props: layout ('stacked' | 'inline' | 'grid'), items ([{ label, value, key?, hint?, span? }]) or LabelValue children, columns (fixed grid columns), minColumnWidth (grid: '12rem'), labelWidth (inline: the label column, '30%'), divided (rules between inline rows), gap. */
    export interface LabelValueListProps extends RpHostAttributes {
        className?: string;
        /** @default 'stacked' */
        layout?: string;
        items?: unknown[];
        columns?: number;
        /** @default '12rem' */
        minColumnWidth?: string;
        labelWidth?: unknown;
        /** @default false */
        divided?: boolean;
        children?: ReactNode;
        style?: CSSProperties;
    }
    export function LabelValueList(props: LabelValueListProps): ReactElement;

    /** null, undefined, '' and empty arrays count as empty (LabelValue's emptyText). */
    export function isEmptyValue(value: unknown): boolean;
}

/**
 * Exports: `Stepper` (`steps`, `current`, `orientation`, `onStepClick`, `allowSkipAhead`, `compact`), `StepMarker`, `stepStatus`, `useStepper(count, initial)`
 *
 * components:stepper: progress through ordered steps (Next Experience's now-stepper): a wizard
 * header, an approval flow, a request's stages.
 * const steps = [{ label: 'Details' }, { label: 'Approval', description: 'Manager' }, { label: 'Done' }];
 * <Stepper steps={steps} current={1} onStepClick={(i) => setStep(i)} />
 * <Stepper steps={steps} current={1} orientation="vertical" />
 * Semantics: an <ol> labelled "Progress" (`aria-label`), the current step marked
 * aria-current="step", each step's state in sr-only text ("completed", "current", "error").
 * Steps are buttons only when onStepClick is set (and the step isn't disabled / upcoming
 * unless `allowSkipAhead`). Horizontal steppers fall back to a compact "Step 2 of 3" line in
 * containers narrower than ~28rem. Status per step: derived from `current`, or `status`
 * ('complete' | 'current' | 'upcoming' | 'error') on the step.
 * Status of step `index` given `current` (an explicit step.status wins).
 */
declare module 'components:stepper' {
    import type { ReactNode, ReactElement, CSSProperties, HTMLAttributes, ComponentType } from 'react';

    /** Stepper props: steps ([{ label, description?, status?, disabled?, key? }]), current (index), orientation ('horizontal' | 'vertical'), onStepClick(index), allowSkipAhead, aria-label ('Progress'), compact ('auto' (default): the narrow fallback; true: always; false: never). */
    export interface StepperProps extends RpHostAttributes {
        className?: string;
        steps?: unknown;
        /** @default 0 */
        current?: number;
        /** @default 'horizontal' */
        orientation?: 'horizontal' | 'vertical';
        onStepClick?: (...args: any[]) => void;
        /** @default false */
        allowSkipAhead?: boolean;
        /** @default 'auto' */
        compact?: string;
        /** @default 'Progress' */
        'aria-label'?: string;
    }
    export function Stepper(props: StepperProps): ReactElement;

    export interface StepMarkerProps extends RpHostAttributes {
        status?: string;
        index?: string;
    }
    export function StepMarker(props: StepMarkerProps): ReactElement;

    /** components:stepper: progress through ordered steps (Next Experience's now-stepper): a wizard header, an approval flow, a request's stages. const steps = [{ label: 'Details' }, { label: 'Approval', description: 'Manager' }, { label: 'Done' }]; <Stepper steps={steps} current={1} onStepClick={(i) => setStep(i)} /> <Stepper steps={steps} current={1} orientation="vertical" /> Semantics: an <ol> labelled "Progress" (`aria-label`), the current step marked aria-current="step", each step's state in sr-only text ("completed", "current", "error"). Steps are buttons only when onStepClick is set (and the step isn't disabled / upcoming unless `allowSkipAhead`). Horizontal steppers fall back to a compact "Step 2 of 3" line in containers narrower than ~28rem. Status per step: derived from `current`, or `status` ('complete' | 'current' | 'upcoming' | 'error') on the step. Status of step `index` given `current` (an explicit step.status wins). */
    export function stepStatus(
        step: { status?: string },
        index: number,
        current: number
    ): 'complete' | 'current' | 'upcoming' | 'error';

    /** Wizard state: { current, next(), prev(), goTo(i), isFirst, isLast, count }. */
    export function useStepper(
        count: number,
        initial?: number
    ): {
        current: number;
        count: number;
        isFirst: boolean;
        isLast: boolean;
        next(): void;
        prev(): void;
        goTo(i: number): void;
    };
}

/**
 * Exports: `Progress` (`value`, `null` = indeterminate; `min`, `max`, `label`, `showValue`, `format`, `variant`: default, success, warning, destructive; `size`: sm, default, lg), `ProgressCircle` (`value`, `size`, `strokeWidth`, `label`), `progressIndicatorVariants`
 *
 * components:progress: a progress bar on Base UI Progress (role="progressbar", aria-valuenow /
 * min / max / valuetext). `value={null}` is indeterminate (an animated stripe, no valuenow).
 * <Progress value={42} />
 * <Progress value={uploaded} max={total} label="Uploading report.pdf" showValue />
 * <Progress value={null} label="Loading" size="sm" />
 * Props: value (number | null), min, max, label (visible text; also the accessible name),
 * showValue (percentage on the right, Intl-formatted), format (Intl.NumberFormat options),
 * getAriaValueText, variant (default | success | warning | destructive), size (sm | default | lg).
 */
declare module 'components:progress' {
    import type { ReactNode, ReactElement, CSSProperties, HTMLAttributes, ComponentType } from 'react';

    export interface ProgressProps extends RpHostAttributes {
        className?: string;
        value?: unknown;
        /** @default 0 */
        min?: number;
        /** @default 100 */
        max?: number;
        label?: ReactNode;
        /** @default false */
        showValue?: boolean;
        format?: unknown;
        /** @default 'default' */
        variant?: 'default' | 'success' | 'warning' | 'destructive';
        /** @default 'default' */
        size?: string;
        trackClassName?: unknown;
        children?: ReactNode;
    }
    export function Progress(props: ProgressProps): ReactElement;

    /** A small circular progress (e.g. inside a button or a list row). Same value / min / max rules. */
    export interface ProgressCircleProps extends RpHostAttributes {
        className?: string;
        value?: unknown;
        /** @default 0 */
        min?: number;
        /** @default 100 */
        max?: number;
        /** @default 20 */
        size?: string;
        /** @default 2.5 */
        strokeWidth?: number;
        label?: ReactNode;
    }
    export function ProgressCircle(props: ProgressCircleProps): ReactElement;

    /** components:progress: a progress bar on Base UI Progress (role="progressbar", aria-valuenow / min / max / valuetext). `value={null}` is indeterminate (an animated stripe, no valuenow). <Progress value={42} /> <Progress value={uploaded} max={total} label="Uploading report.pdf" showValue /> <Progress value={null} label="Loading" size="sm" /> Props: value (number | null), min, max, label (visible text; also the accessible name), showValue (percentage on the right, Intl-formatted), format (Intl.NumberFormat options), getAriaValueText, variant (default | success | warning | destructive), size (sm | default | lg). */
    /** cva class builder. */
    export function progressIndicatorVariants(opts?: {
        variant?: 'default' | 'success' | 'warning' | 'destructive';
        className?: string;
    }): string;
}

/**
 * Exports: `SplitButton` (children, `onClick`, `variant`, `size`, `items` or `menu`, `menuLabel`, `align`, `disabled`, `menuDisabled`, `buttonProps`), `ButtonGroup` (`orientation`), `ButtonGroupSeparator`
 *
 * components:split-button: a primary action joined to a menu of related actions (Next
 * Experience's now-split-button), plus ButtonGroup (shadcn's joined buttons) it's built on.
 * <SplitButton onClick={save} items={[
 * { label: 'Save and close', onSelect: saveClose },
 * { type: 'separator' },
 * { label: 'Discard', onSelect: discard, variant: 'destructive', icon: <TrashIcon /> },
 * ]}>Save</SplitButton>
 * <ButtonGroup aria-label="Text alignment"><Button …/><Button …/></ButtonGroup>
 * Two real buttons: the action, and a menu button (aria-haspopup="menu", aria-expanded, label
 * `menuLabel`, default "More options") whose menu is Base UI's (arrow keys, typeahead, Escape
 * returns focus). Items: { label, onSelect, icon, disabled, variant: 'destructive', shortcut }
 * | { type: 'separator' } | { type: 'label', label }. `menu` replaces `items` with your own
 * DropdownMenu content.
 * Buttons joined into one control (shared borders, outer corners only).
 */
declare module 'components:split-button' {
    import type { ReactNode, ReactElement, CSSProperties, HTMLAttributes, ComponentType } from 'react';

    /** SplitButton props: children (the action's content), onClick, variant / size (Button's), disabled (both halves), menuDisabled, items | menu, menuLabel, align ('end'), type, className, buttonProps (extra props for the action button). */
    export interface SplitButtonProps extends RpHostAttributes {
        className?: string;
        children?: ReactNode;
        onClick?: (event: MouseEvent) => void;
        /** @default 'default' */
        variant?: string;
        /** @default 'default' */
        size?: string;
        /** @default false */
        disabled?: boolean;
        /** @default false */
        menuDisabled?: boolean;
        items?: unknown[];
        menu?: unknown;
        /** @default 'More options' */
        menuLabel?: string;
        /** @default 'end' */
        align?: 'start' | 'center' | 'end';
        /** @default 'button' */
        type?: string;
        buttonProps?: unknown;
    }
    export function SplitButton(props: SplitButtonProps): ReactElement;

    /** components:split-button: a primary action joined to a menu of related actions (Next Experience's now-split-button), plus ButtonGroup (shadcn's joined buttons) it's built on. <SplitButton onClick={save} items={[ { label: 'Save and close', onSelect: saveClose }, { type: 'separator' }, { label: 'Discard', onSelect: discard, variant: 'destructive', icon: <TrashIcon /> }, ]}>Save</SplitButton> <ButtonGroup aria-label="Text alignment"><Button …/><Button …/></ButtonGroup> Two real buttons: the action, and a menu button (aria-haspopup="menu", aria-expanded, label `menuLabel`, default "More options") whose menu is Base UI's (arrow keys, typeahead, Escape returns focus). Items: { label, onSelect, icon, disabled, variant: 'destructive', shortcut } | { type: 'separator' } | { type: 'label', label }. `menu` replaces `items` with your own DropdownMenu content. Buttons joined into one control (shared borders, outer corners only). */
    export interface ButtonGroupProps extends RpHostAttributes {
        className?: string;
        /** @default 'horizontal' */
        orientation?: 'horizontal' | 'vertical';
    }
    export function ButtonGroup(props: ButtonGroupProps): ReactElement;

    /** A thin divider between filled (non-outline) buttons of a group. */
    export interface ButtonGroupSeparatorProps extends RpHostAttributes {
        className?: string;
    }
    export function ButtonGroupSeparator(props: ButtonGroupSeparatorProps): ReactElement;
}

/**
 * Exports: `ToggleGroup` (`value` / `defaultValue` / `onValueChange` as arrays, `multiple`, `variant`: segmented, outline, default; `size`, `fullWidth`, `orientation`), `ToggleGroupItem` (`value`), `Toggle` (`pressed` / `onPressedChange`), `toggleVariants`, `useSingleToggle(value, onChange, { required })`
 *
 * components:toggle-group: a segmented control / grouped buttons (Next Experience's
 * now-grouped-button) on Base UI ToggleGroup + Toggle, and a standalone Toggle.
 * <ToggleGroup value={[view]} onValueChange={(v) => v.length && setView(v[0])} aria-label="View">
 * <ToggleGroupItem value="list"><Icon name="list" /> List</ToggleGroupItem>
 * <ToggleGroupItem value="grid">Grid</ToggleGroupItem>
 * </ToggleGroup>
 * <ToggleGroup multiple variant="outline" …>  several pressed at once
 * <Toggle pressed={bold} onPressedChange={setBold} aria-label="Bold"><BoldIcon /></Toggle>
 * Base UI: a role="group" with roving focus (arrow keys, Home / End; `loopFocus`), and each item
 * a button with aria-pressed. Values are arrays. useSingleToggle(value, onChange, { required })
 * adapts a single string value (and keeps one item always selected when `required`).
 */
declare module 'components:toggle-group' {
    import type { ReactNode, ReactElement, CSSProperties, HTMLAttributes, ComponentType } from 'react';

    export interface ToggleProps extends RpHostAttributes {
        className?: string;
        /** @default 'default' */
        variant?: 'default' | 'outline' | 'segmented';
        /** @default 'default' */
        size?: 'sm' | 'default' | 'lg';
    }
    export function Toggle(props: ToggleProps): ReactElement;

    /** ToggleGroup props: value / defaultValue / onValueChange (arrays), multiple, disabled, orientation, loopFocus, variant (segmented: default, a muted track with a raised selected segment; outline: joined bordered buttons; default: plain ghost buttons), size, fullWidth. */
    export interface ToggleGroupProps extends RpHostAttributes {
        className?: string;
        /** @default 'segmented' */
        variant?: 'default' | 'outline' | 'segmented';
        /** @default 'default' */
        size?: 'sm' | 'default' | 'lg';
        /** @default false */
        fullWidth?: boolean;
        children?: ReactNode;
    }
    export function ToggleGroup(props: ToggleGroupProps): ReactElement;

    export interface ToggleGroupItemProps extends RpHostAttributes {
        className?: string;
        /** @default 'default' */
        variant?: 'default' | 'outline' | 'segmented';
        /** @default 'default' */
        size?: 'sm' | 'default' | 'lg';
    }
    export function ToggleGroupItem(props: ToggleGroupItemProps): ReactElement;

    /** components:toggle-group: a segmented control / grouped buttons (Next Experience's now-grouped-button) on Base UI ToggleGroup + Toggle, and a standalone Toggle. <ToggleGroup value={[view]} onValueChange={(v) => v.length && setView(v[0])} aria-label="View"> <ToggleGroupItem value="list"><Icon name="list" /> List</ToggleGroupItem> <ToggleGroupItem value="grid">Grid</ToggleGroupItem> </ToggleGroup> <ToggleGroup multiple variant="outline" …>  several pressed at once <Toggle pressed={bold} onPressedChange={setBold} aria-label="Bold"><BoldIcon /></Toggle> Base UI: a role="group" with roving focus (arrow keys, Home / End; `loopFocus`), and each item a button with aria-pressed. Values are arrays. useSingleToggle(value, onChange, { required }) adapts a single string value (and keeps one item always selected when `required`). */
    /** cva class builder. */
    export function toggleVariants(opts?: {
        variant?: 'default' | 'outline' | 'segmented';
        size?: 'sm' | 'default' | 'lg';
        className?: string;
    }): string;

    /** Single-select adapter: ToggleGroup's array value <-> one string. With `required` (default true), clicking the pressed item keeps it selected, as a segmented control should. Returns props to spread on <ToggleGroup>: { value, onValueChange }. */
    /** Single-select adapter over the array-valued ToggleGroup. */
    export function useSingleToggle(
        value: string | null,
        onChange: (value: string | null) => void,
        options?: { required?: boolean }
    ): { value: string[]; onValueChange(next: string[]): void };
}

/**
 * Exports: `ResizablePanelGroup` (`direction`, `autoSaveId`, `onLayout`, `keyboardStep`), `ResizablePanel` (`defaultSize`, `minSize`, `maxSize`, `collapsible`, `collapsedSize`), `ResizableHandle` (`withHandle`, `disabled`, `aria-label`), `useResizableLayout(panels, options)` (below)
 *
 * components:resizable: resizable panes (Next Experience's now-resizable-panes), shadcn's
 * Resizable API without the react-resizable-panels dependency.
 * <ResizablePanelGroup direction="horizontal" autoSaveId="kb-split" className="min-h-80 rounded-lg border">
 * <ResizablePanel defaultSize={30} minSize={15}>…</ResizablePanel>
 * <ResizableHandle withHandle />
 * <ResizablePanel defaultSize={70}>…</ResizablePanel>
 * </ResizablePanelGroup>
 * Sizes are percentages of the group. Each handle is a focusable WAI-ARIA window splitter
 * (role="separator", aria-valuenow = the size of the panel before it, aria-valuemin / max,
 * aria-controls): Left / Right (Up / Down when vertical) move it by `keyboardStep` (5%, Shift:
 * 20%), Home / End go to the limits, Enter collapses the panel before it when it's
 * `collapsible` (and restores it). Pointer drag works with mouse, pen and touch.
 * autoSaveId keeps the layout in localStorage (`x_312987_portal.resizable.<id>`).
 * useResizableLayout gives the same state machine to custom splitters.
 */
declare module 'components:resizable' {
    import type { ReactNode, ReactElement, CSSProperties, HTMLAttributes, ComponentType } from 'react';

    /** ResizablePanelGroup props: direction ('horizontal' | 'vertical'), autoSaveId, onLayout(sizes), keyboardStep (5). Children: ResizablePanel and ResizableHandle, alternating. */
    export interface ResizablePanelGroupProps extends RpHostAttributes {
        className?: string;
        /** @default 'horizontal' */
        direction?: string;
        autoSaveId?: unknown;
        onLayout?: (...args: any[]) => void;
        /** @default 5 */
        keyboardStep?: number;
        children?: ReactNode;
    }
    export function ResizablePanelGroup(props: ResizablePanelGroupProps): ReactElement;

    /** ResizablePanel props: defaultSize, minSize, maxSize, collapsible, collapsedSize, id. */
    export interface ResizablePanelProps extends RpHostAttributes {
        className?: string;
        style?: CSSProperties;
        defaultSize?: unknown;
        minSize?: unknown;
        maxSize?: unknown;
        collapsible?: unknown;
        collapsedSize?: unknown;
        id?: string;
        children?: ReactNode;
    }
    export function ResizablePanel(props: ResizablePanelProps): ReactElement;

    /** ResizableHandle props: withHandle (a grip), disabled, aria-label ('Resize'). */
    export interface ResizableHandleProps extends RpHostAttributes {
        className?: string;
        /** @default false */
        withHandle?: boolean;
        /** @default false */
        disabled?: boolean;
        'aria-label'?: string;
    }
    export function ResizableHandle(props: ResizableHandleProps): ReactElement;

    /** The layout state machine: panels = [{ minSize, maxSize, collapsible, collapsedSize }]. Returns { sizes, setSizes, resize(handleIndex, delta), setAt(handleIndex, size), toggle(handleIndex) }. resize moves the boundary after panel `handleIndex` by `delta` percent, respecting both neighbours' limits. */
    export function useResizableLayout(
        panels: { id: string; defaultSize?: number; minSize?: number }[],
        options?: { autoSaveId?: string }
    ): { sizes: number[]; setSizes(sizes: number[]): void };
}

/**
 * Exports: `Tree` (`items`, `expanded` / `defaultExpanded` / `onExpandedChange`, `selected` / `defaultSelected` / `onSelect`, `renderLabel`, `size`), `flattenTree`, `useTreeState` (below)
 *
 * components:tree: an expandable, keyboard-navigable tree (Next Experience's now-content-tree),
 * the WAI-ARIA tree view pattern.
 * <Tree aria-label="Categories" items={[
 * { id: 'hw', label: 'Hardware', icon: <Icon name="cpu" />, children: [{ id: 'lap', label: 'Laptops' }] },
 * { id: 'sw', label: 'Software', hasChildren: true },           // lazy: children arrive later
 * ]} defaultExpanded={['hw']} selected={id} onSelect={(id, item) => …}
 * onExpandedChange={(ids, { id, expanded }) => expanded && load(id)} />
 * Keyboard: Up / Down move between visible items, Right opens a closed item or moves to its first
 * child, Left closes an open item or moves to its parent, Home / End, Enter / Space select, `*`
 * opens every sibling, and typing a letter jumps to the next item starting with it. One Tab stop
 * (roving tabindex). role="tree" / "treeitem" / "group", aria-expanded, aria-selected,
 * aria-level / -setsize / -posinset. Item: { id, label, icon?, children?, hasChildren?,
 * loading?, disabled?, badge?, title? }. `renderLabel(item)` customises the row's content.
 * flattenTree / useTreeState are exported for custom trees.
 * Visible rows in order: [{ item, level, parentId, index, setSize, expandable }].
 */
declare module 'components:tree' {
    import type { ReactNode, ReactElement, CSSProperties, HTMLAttributes, ComponentType } from 'react';

    /** One tree node. */
    export interface TreeItem {
        id: string;
        label: ReactNode;
        icon?: string;
        children?: TreeItem[];
        disabled?: boolean;
    }

    export interface TreeProps extends RpHostAttributes {
        className?: string;
        items?: unknown[];
        expanded?: boolean;
        defaultExpanded?: unknown;
        onExpandedChange?: (...args: any[]) => void;
        selected?: unknown;
        defaultSelected?: unknown;
        onSelect?: (...args: any[]) => void;
        renderLabel?: unknown;
        /** @default 'default' */
        size?: string;
    }
    export function Tree(props: TreeProps): ReactElement;

    /** components:tree: an expandable, keyboard-navigable tree (Next Experience's now-content-tree), the WAI-ARIA tree view pattern. <Tree aria-label="Categories" items={[ { id: 'hw', label: 'Hardware', icon: <Icon name="cpu" />, children: [{ id: 'lap', label: 'Laptops' }] }, { id: 'sw', label: 'Software', hasChildren: true },           // lazy: children arrive later ]} defaultExpanded={['hw']} selected={id} onSelect={(id, item) => …} onExpandedChange={(ids, { id, expanded }) => expanded && load(id)} /> Keyboard: Up / Down move between visible items, Right opens a closed item or moves to its first child, Left closes an open item or moves to its parent, Home / End, Enter / Space select, `*` opens every sibling, and typing a letter jumps to the next item starting with it. One Tab stop (roving tabindex). role="tree" / "treeitem" / "group", aria-expanded, aria-selected, aria-level / -setsize / -posinset. Item: { id, label, icon?, children?, hasChildren?, loading?, disabled?, badge?, title? }. `renderLabel(item)` customises the row's content. flattenTree / useTreeState are exported for custom trees. Visible rows in order: [{ item, level, parentId, index, setSize, expandable }]. */
    /** The visible rows of a tree (depth-first, expanded nodes only). */
    export function flattenTree(
        items: TreeItem[],
        expandedSet: Set<string>,
        level?: number,
        parentId?: string | null,
        out?: unknown[]
    ): { item: TreeItem; level: number; parentId: string | null }[];

    /** Controlled-or-uncontrolled expanded / selected state for a tree. */
    export function useTreeState(options?: { defaultExpanded?: string[]; defaultSelected?: string | null }): {
        expanded: string[];
        setExpanded(ids: string[]): void;
        selected: string | null;
        setSelected(id: string | null): void;
    };
}

/**
 * Exports: `Heading` (`level` 1–6, `size`: display, xl, lg, md, sm, xs; `variant`: default, muted, primary; `description`, `action`), `headingVariants`
 *
 * components:heading: a heading whose look is independent of its level (Next Experience's
 * now-heading). The document outline wants the right h1–h6; the design wants a size.
 * <Heading level={2} size="lg">Recent requests</Heading>
 * <Heading level={3} size="sm" variant="muted" description="Updated hourly">Activity</Heading>
 * size: display, xl, lg, md (default for h3+), sm, xs (an eyebrow: uppercase, tracked).
 * Defaults follow the level (h1 xl, h2 lg, h3 md, h4–h6 sm). `description` renders a muted line
 * under it; `action` sits on the right (buttons, links), both inside one header block.
 */
declare module 'components:heading' {
    import type { ReactNode, ReactElement, CSSProperties, HTMLAttributes, ComponentType } from 'react';

    export interface HeadingProps extends RpHostAttributes {
        className?: string;
        /** @default 2 */
        level?: number;
        /** @default 'md' */
        size?: 'display' | 'xl' | 'lg' | 'md' | 'sm' | 'xs';
        /** @default 'default' */
        variant?: 'default' | 'muted' | 'primary';
        description?: ReactNode;
        action?: ReactNode;
        children?: ReactNode;
    }
    export function Heading(props: HeadingProps): ReactElement;

    /** components:heading: a heading whose look is independent of its level (Next Experience's now-heading). The document outline wants the right h1–h6; the design wants a size. <Heading level={2} size="lg">Recent requests</Heading> <Heading level={3} size="sm" variant="muted" description="Updated hourly">Activity</Heading> size: display, xl, lg, md (default for h3+), sm, xs (an eyebrow: uppercase, tracked). Defaults follow the level (h1 xl, h2 lg, h3 md, h4–h6 sm). `description` renders a muted line under it; `action` sits on the right (buttons, links), both inside one header block. */
    /** cva class builder. */
    export function headingVariants(opts?: {
        size?: 'display' | 'xl' | 'lg' | 'md' | 'sm' | 'xs';
        variant?: 'default' | 'muted' | 'primary';
        className?: string;
    }): string;
}

/**
 * Exports: `Image` (`src`, `alt`, `aspectRatio`, `fit`, `fallback`, `fallbackSrc`, `placeholder`, `loading`, `onStatusChange`), `useImageStatus(src)`
 *
 * components:image: an <img> with a loading placeholder and a fallback (Next Experience's
 * now-image), so a broken or slow attachment never shows the browser's broken-image icon.
 * <Image src={url} alt="Router diagram" aspectRatio="16 / 9" className="rounded-lg" />
 * <Image src={photo} alt="" fallback={<Icon name="user" />} fit="contain" />
 * Props: src, alt (required: '' for decorative), aspectRatio (CSS value; reserves the space),
 * fit ('cover' | 'contain' | 'fill' | 'none'), fallback (element; default an "image unavailable"
 * icon with sr-only text), fallbackSrc (tried once before the fallback), placeholder
 * ('skeleton' (default) | 'none'), loading ('lazy' default), onStatusChange('loading' | 'loaded'
 * | 'error'). Other props go to the <img>. useImageStatus(src) is the loader on its own.
 * 'idle' | 'loading' | 'loaded' | 'error' for a URL, without rendering it.
 */
declare module 'components:image' {
    import type { ReactNode, ReactElement, CSSProperties, HTMLAttributes, ComponentType } from 'react';

    export interface ImageProps extends RpHostAttributes {
        className?: string;
        imgClassName?: unknown;
        src?: string;
        alt?: string;
        aspectRatio?: unknown;
        /** @default 'cover' */
        fit?: 'cover' | 'contain' | 'fill' | 'none' | 'scale-down';
        fallback?: unknown;
        fallbackSrc?: unknown;
        /** @default 'skeleton' */
        placeholder?: string;
        /** @default 'lazy' */
        loading?: string;
        onStatusChange?: (...args: any[]) => void;
        style?: CSSProperties;
        width?: number | string;
        height?: number;
    }
    export function Image(props: ImageProps): ReactElement;

    /** components:image: an <img> with a loading placeholder and a fallback (Next Experience's now-image), so a broken or slow attachment never shows the browser's broken-image icon. <Image src={url} alt="Router diagram" aspectRatio="16 / 9" className="rounded-lg" /> <Image src={photo} alt="" fallback={<Icon name="user" />} fit="contain" /> Props: src, alt (required: '' for decorative), aspectRatio (CSS value; reserves the space), fit ('cover' | 'contain' | 'fill' | 'none'), fallback (element; default an "image unavailable" icon with sr-only text), fallbackSrc (tried once before the fallback), placeholder ('skeleton' (default) | 'none'), loading ('lazy' default), onStatusChange('loading' | 'loaded' | 'error'). Other props go to the <img>. useImageStatus(src) is the loader on its own. 'idle' | 'loading' | 'loaded' | 'error' for a URL, without rendering it. */
    export function useImageStatus(src: string | null | undefined): 'idle' | 'loading' | 'loaded' | 'error';
}

/**
 * Exports: `DateRangePicker` (`value` / `onChange` as `{ start, end }`, `presets`, `placeholder`, `clearable`, `min`, `max`, `isDisabled`, `locale`), `DateRangeCalendar`, `defaultRangePresets(today?)`, `formatRange`, `normalizeRange`, `rangeLength` (below)
 *
 * components:date-range-picker: pick a start and an end day on components:calendar, with
 * presets (Next Experience's now-date-range-picker). Pure UI: 'YYYY-MM-DD' strings, no time
 * zones, no glide values (app/date-range-field binds it to a record's two date fields).
 * const [range, setRange] = useState({ start: '', end: '' });
 * <DateRangePicker value={range} onChange={setRange} presets={defaultRangePresets()} />
 * <DateRangeCalendar value={range} onChange={setRange} />      the panel without a trigger
 * Picking: the first click sets the start, the second the end (an earlier day swaps them);
 * hovering or focusing previews the range. Presets are buttons beside the calendar
 * ([{ label, range: () => ({ start, end }) }]). Keyboard: the calendar's date-grid keys;
 * Escape closes the popover and focus returns to the trigger.
 * A range with start <= end; '' for missing ends.
 */
declare module 'components:date-range-picker' {
    import type { ReactNode, ReactElement, CSSProperties, HTMLAttributes, ComponentType } from 'react';

    /** DateRangePicker props: value ({ start, end }), onChange(range), presets, placeholder ('Pick a date range'), clearable (true), disabled, invalid, locale, min, max, isDisabled, weekStartsOn, align, id, aria-label / aria-labelledby / aria-describedby (on the trigger), formatOptions (Intl options for the trigger text), className. */
    export interface DateRangePickerProps extends RpHostAttributes {
        className?: string;
        value?: unknown;
        onChange?: (value: any) => void;
        presets?: { label: string; range: { start: string; end: string } }[];
        /** @default 'Pick a date range' */
        placeholder?: string;
        /** @default true */
        clearable?: boolean;
        /** @default false */
        disabled?: boolean;
        /** @default false */
        invalid?: boolean;
        locale?: string;
        min?: number;
        max?: number;
        isDisabled?: (ymd: string) => boolean;
        weekStartsOn?: 0 | 1 | 2 | 3 | 4 | 5 | 6;
        /** @default 'start' */
        align?: 'start' | 'center' | 'end';
        formatOptions?: unknown;
        id?: string;
    }
    export function DateRangePicker(props: DateRangePickerProps): ReactElement;

    /** The picker panel: presets + calendar. Props: value, onChange(range), onComplete(range) (both ends picked), presets, min, max, isDisabled, locale, weekStartsOn, autoFocus. */
    export interface DateRangeCalendarProps extends RpHostAttributes {
        className?: string;
        value?: unknown;
        onChange?: (value: any) => void;
        onComplete?: (...args: any[]) => void;
        presets?: { label: string; range: { start: string; end: string } }[];
        min?: number;
        max?: number;
        isDisabled?: (ymd: string) => boolean;
        locale?: string;
        weekStartsOn?: 0 | 1 | 2 | 3 | 4 | 5 | 6;
        autoFocus?: boolean;
        footer?: ReactNode;
    }
    export function DateRangeCalendar(props: DateRangeCalendarProps): ReactElement;

    /** Common presets relative to `today` ('YYYY-MM-DD', default the local today): Today, Yesterday, Last 7 days, Last 30 days, This month, Last month, This year. */
    /** Today, last 7 / 30 days, this month, last month… relative to `today`. */
    export function defaultRangePresets(today?: string): { label: string; range: { start: string; end: string } }[];

    /** 'Nov 1 – 20, 2026' style text (Intl formatRange), '' when empty. */
    export function formatRange(
        range: { start?: string; end?: string } | null,
        locale?: string,
        options?: Intl.DateTimeFormatOptions
    ): string;

    /** components:date-range-picker: pick a start and an end day on components:calendar, with presets (Next Experience's now-date-range-picker). Pure UI: 'YYYY-MM-DD' strings, no time zones, no glide values (app/date-range-field binds it to a record's two date fields). const [range, setRange] = useState({ start: '', end: '' }); <DateRangePicker value={range} onChange={setRange} presets={defaultRangePresets()} /> <DateRangeCalendar value={range} onChange={setRange} />      the panel without a trigger Picking: the first click sets the start, the second the end (an earlier day swaps them); hovering or focusing previews the range. Presets are buttons beside the calendar ([{ label, range: () => ({ start, end }) }]). Keyboard: the calendar's date-grid keys; Escape closes the popover and focus returns to the trigger. A range with start <= end; '' for missing ends. */
    /** Swap start and end when reversed. */
    export function normalizeRange(
        range: { start?: string; end?: string } | null
    ): { start?: string; end?: string } | null;

    /** Number of days in the range, inclusive (0 when incomplete). */
    /** Days in the range, inclusive. */
    export function rangeLength(range: { start?: string; end?: string } | null): number;
}

/**
 * Exports: `CodeEditor` (`value`, `onChange`, `onBlur(text, { changed })`, `onSubmit`, `language`, `readOnly`, `disabled`, `invalid`, `placeholder`, `lineNumbers`, `tabSize`, `minLines`, `maxHeight`), `useCodeEditor`, `loadCodeEngine`, `isCodeEngineLoaded`, `codeLanguageForType` (below)
 *
 * components:code-editor: a CodeMirror 6 editor with a string value, themed from the portal's
 * tokens (light and dark follow the host), for script / JSON / CSS / XML / HTML values.
 * <CodeEditor value={code} onChange={setCode} language="javascript" aria-label="Script" />
 * <CodeEditor value={json} language="json" readOnly />
 * useCodeEditor(options)   the editor without the frame
 * loadCodeEngine()         the lazily loaded CodeMirror chunk (portal-code.jsdbx)
 * CodeMirror is NOT in the main host bundle: it lives in the portal-code chunk, fetched with
 * import() the first time an editor mounts (cached for the page). Until it arrives the value shows
 * in a same-sized monospace block, so nothing jumps; if the chunk fails, a plain textarea takes
 * over (with Retry), so the value stays editable. Tab indents; Escape then Tab leaves the editor.
 * Generic: no record or field logic (app/code-field adds that).
 */
declare module 'components:code-editor' {
    import type { ReactNode, ReactElement, CSSProperties, HTMLAttributes, ComponentType } from 'react';

    /** CodeEditor props: value, onChange(text), onBlur(text, { changed }), onFocus, onSubmit (Ctrl/⌘+Enter), language ('javascript' | 'typescript' | 'jsx' | 'tsx' | 'json' | 'css' | 'html' | 'xml' | 'text'), readOnly, disabled, invalid, required, placeholder, lineNumbers (true), tabSize (4), minLines (3), maxHeight (CSS, default '24rem'; the editor scrolls inside), id, aria-label / aria-labelledby / aria-describedby (on the role="textbox" content), className. */
    export interface CodeEditorProps extends RpHostAttributes {
        className?: string;
        /** @default '' */
        value?: unknown;
        onChange?: (value: any) => void;
        onBlur?: (...args: any[]) => void;
        onFocus?: (...args: any[]) => void;
        onSubmit?: (...args: any[]) => void;
        /** @default 'javascript' */
        language?: string;
        /** @default false */
        readOnly?: boolean;
        /** @default false */
        disabled?: boolean;
        /** @default false */
        invalid?: boolean;
        /** @default false */
        required?: boolean;
        placeholder?: string;
        /** @default true */
        lineNumbers?: boolean;
        /** @default 4 */
        tabSize?: number;
        /** @default 3 */
        minLines?: number;
        /** @default '24rem' */
        maxHeight?: string;
        id?: string;
        'aria-label'?: string;
        'aria-labelledby'?: string;
        'aria-describedby'?: string;
    }
    export function CodeEditor(props: CodeEditorProps): ReactElement;

    /** The editor, headless. Mount it with `ref={editor.mountRef}` on an empty element. options: { value, onChange(text), onFocus(), onBlur(text, { changed }), onSubmit(text), language, readOnly, placeholder, lineNumbers, tabSize, minLines, attributes } returns { mountRef, status: 'loading'|'ready'|'error', error, retry(), focus(), getValue(), changed } `value` is controlled loosely: a value that differs from what the editor last emitted replaces the content (without firing onChange). */
    /** A CodeMirror view bound to the host kit (null until the engine has loaded). */
    export function useCodeEditor(options?: {
        value?: string;
        onChange?: (text: string) => void;
        language?: string;
        readOnly?: boolean;
    }): unknown;

    /** Load the CodeMirror chunk once per page (retries after a failure). Resolves with { createCodeEditor }. */
    /** Load the CodeMirror chunk (lazily). */
    export function loadCodeEngine(): Promise<void>;

    /** True once the CodeMirror chunk has loaded on this page. */
    export function isCodeEngineLoaded(): boolean;

    /** Editor language for a glide field type ('script' → javascript, 'xml', 'css', 'json', …). */
    /** A field type (script, css, json, html_script…) → the editor language. */
    export function codeLanguageForType(type: string): 'javascript' | 'css' | 'json' | 'html' | 'text';
}

/**
 * Exports: shadcn chart: `ChartContainer` (`config`, children or `(R) => …` with the Recharts module), `ChartTooltip`, `ChartTooltipContent` (+ `valueFormatter`), `ChartLegend`, `ChartLegendContent`, `ChartStyle`, `useChart`; blocks `BarChart`, `LineChart`, `AreaChart`, `PieChart`, `RadialChart`, `Sparkline`, `Chart` (`type`); accessibility `ChartFigure`, `ChartDataTable`, `ChartViewToggle`, `describeChart`; engine `useRecharts`, `useChartEngine`, `loadChartEngine`, `isChartEngineLoaded`; `formatNumber`, `formatDuration`, `chartColor`. Recharts 3 is the lazily loaded portal-charts chunk ([Charts and dashboards](../primitives/charts.md))
 *
 * components:chart: shadcn's chart (ChartContainer, ChartTooltip(Content), ChartLegend(Content),
 * ChartStyle and the chart config → CSS variables) on Recharts 3, plus the chart engine loader and
 * the accessibility pieces every chart uses (text summary, data table fallback, view toggle). The
 * chart building blocks (BarChart, LineChart, AreaChart, PieChart, RadialChart, Sparkline) are in
 * chart-blocks.jsx and ship under the same module.
 * const config = { open: { label: 'Open', color: 'var(--chart-1)' } };
 * <ChartContainer config={config} className="h-64">
 * {(R) => (
 * <R.BarChart data={rows} accessibilityLayer>
 * <R.XAxis dataKey="month" tickLine={false} axisLine={false} />
 * <ChartTooltip content={<ChartTooltipContent />} />
 * <R.Bar dataKey="open" fill="var(--color-open)" radius={4} />
 * </R.BarChart>
 * )}
 * </ChartContainer>
 * Recharts is NOT in the main host bundle: it lives in the portal-charts chunk, fetched with
 * import() the first time a chart mounts (cached for the page). Until it arrives the container shows
 * a same-sized skeleton; if it fails, a message with Retry. `R` is the Recharts module (every export:
 * R.BarChart, R.Bar, R.Cell, …); useRecharts() returns it (or null while loading) anywhere.
 * The shadcn parts follow ui.shadcn.com's chart (MIT, the Recharts 3 version), adapted to the
 * lazily loaded engine and the shadow root (dark mode keys off :host(.dark)).
 */
declare module 'components:chart' {
    import type { ReactNode, ReactElement, CSSProperties, HTMLAttributes, ComponentType } from 'react';

    /** Series key → { label, color, icon }: drives colours (--color-<key>), tooltips and legends. */
    export type ChartConfig = Record<string, { label?: ReactNode; color?: string; icon?: string }>;

    /** shadcn's ChartContainer: the chart config as CSS variables (--color-<key>), the Recharts theme classes and a ResponsiveContainer. Children: Recharts elements, or a function (R) => elements that receives the Recharts module. Size it with a class (default aspect-video): h-64, aspect-square… */
    export interface ChartContainerProps extends RpHostAttributes {
        id?: string;
        className?: string;
        children?: ReactNode;
        config?: Record<string, { label?: ReactNode; color?: string; icon?: string }>;
        /** @default INITIAL_DIMENSION */
        initialDimension?: unknown;
    }
    export function ChartContainer(props: ChartContainerProps): ReactElement;

    /** Recharts' Tooltip (from the loaded engine). Use inside a ChartContainer. */
    export interface ChartTooltipProps extends RpHostAttributes {}
    export function ChartTooltip(props: ChartTooltipProps): ReactElement;

    /** shadcn's tooltip content. Extra (ours): valueFormatter(value, item) formats each value and keeps the row layout (shadcn's `formatter` replaces the whole row). */
    export interface ChartTooltipContentProps extends RpHostAttributes {
        active?: unknown;
        payload?: unknown[];
        className?: string;
        /** @default 'dot' */
        indicator?: string;
        /** @default false */
        hideLabel?: boolean;
        /** @default false */
        hideIndicator?: boolean;
        label?: ReactNode;
        labelFormatter?: unknown;
        labelClassName?: string;
        formatter?: (value: unknown) => string;
        valueFormatter?: (value: number) => string;
        color?: string;
        nameKey?: string;
        labelKey?: string;
    }
    export function ChartTooltipContent(props: ChartTooltipContentProps): ReactElement;

    /** Recharts' Legend (from the loaded engine). Use inside a ChartContainer. */
    export interface ChartLegendProps extends RpHostAttributes {}
    export function ChartLegend(props: ChartLegendProps): ReactElement;

    /** shadcn's legend content (wraps on narrow screens). */
    export interface ChartLegendContentProps extends RpHostAttributes {
        className?: string;
        /** @default false */
        hideIcon?: boolean;
        payload?: unknown[];
        /** @default 'bottom' */
        verticalAlign?: string;
        nameKey?: string;
    }
    export function ChartLegendContent(props: ChartLegendContentProps): ReactElement;

    /** The <style> with --color-<key> for each config entry, per theme (light and :host(.dark)). */
    export interface ChartStyleProps extends RpHostAttributes {
        id?: string;
        config?: Record<string, { label?: ReactNode; color?: string; icon?: string }>;
    }
    export function ChartStyle(props: ChartStyleProps): ReactElement;

    /** A chart's accessible frame: <figure> labelled by the title, described by the text summary (a visually hidden caption unless showSummary), with the chart or its data table. Controlled `view` ('chart' | 'table'), or uncontrolled with defaultView + the built-in toggle (toggle). */
    export interface ChartFigureProps extends RpHostAttributes {
        title?: ReactNode;
        summary?: ReactNode;
        /** @default false */
        showSummary?: boolean;
        view?: string;
        /** @default 'chart' */
        defaultView?: string;
        onViewChange?: (...args: any[]) => void;
        /** @default false */
        toggle?: boolean;
        table?: string;
        className?: string;
        children?: ReactNode;
    }
    export function ChartFigure(props: ChartFigureProps): ReactElement;

    /** The chart's data as a table (the "View as table" fallback). Rows can be buttons when onRowClick is given, so keyboard and screen reader users get the click-through too. */
    export interface ChartDataTableProps extends RpHostAttributes {
        data?: Record<string, unknown>[];
        index?: string;
        indexLabel?: string;
        series?: { key: string; label?: ReactNode; color?: string }[];
        config?: Record<string, { label?: ReactNode; color?: string; icon?: string }>;
        valueFormatter?: (value: number) => string;
        caption?: ReactNode;
        onRowClick?: (...args: any[]) => void;
        className?: string;
        /** @default 320 */
        maxHeight?: number;
    }
    export function ChartDataTable(props: ChartDataTableProps): ReactElement;

    /** "View as table" / "View as chart" button (aria-pressed), for a card header or toolbar. */
    export interface ChartViewToggleProps extends RpHostAttributes {
        /** @default 'chart' */
        view?: string;
        onViewChange?: (...args: any[]) => void;
        className?: string;
    }
    export function ChartViewToggle(props: ChartViewToggleProps): ReactElement;

    /** Same-sized placeholder while the engine loads (or the message when it fails). */
    export interface ChartPlaceholderProps extends RpHostAttributes {
        status?: string;
        error?: ReactNode;
        retry?: unknown;
    }
    export function ChartPlaceholder(props: ChartPlaceholderProps): ReactElement;

    /** { config, engine, id } of the nearest ChartContainer. */
    /** Inside ChartContainer: { config }. */
    export function useChart(): { config: ChartConfig };

    /** The chart engine for a component: { engine (the Recharts module, or null), status ('loading' | 'ready' | 'error'), error, retry }. Starts the load on mount. */
    /** { recharts, loading, error }: the lazily loaded portal-charts chunk. */
    export function useChartEngine(): { recharts: any; loading: boolean; error: unknown };

    /** The Recharts module (R.BarChart, R.Bar, …), or null while the chunk loads. */
    /** The Recharts module once loaded (null before). */
    export function useRecharts(): any;

    /** Load the Recharts chunk once per page (retries after a failure). Resolves with the Recharts module. */
    export function loadChartEngine(): Promise<any>;

    /** True once the Recharts chunk has loaded on this page. */
    export function isChartEngineLoaded(): boolean;

    /** A plain-language summary of a chart for screen readers (and the visible caption, if wanted): describeChart({ type: 'bar', title, data, index, series, valueFormatter }). Single series: total (unless total: false, e.g. for averages), highest and lowest. Several: per-series totals. Time series: first → last. */
    /** A text summary of a chart (for screen readers and "copy summary"). */
    export function describeChart(options?: {
        type?: string;
        data?: Record<string, unknown>[];
        series?: unknown[];
        index?: string;
    }): string;

    /** --------------------------------------------------------------------------------------------- Accessibility: text summary, data table fallback, chart / table toggle. --------------------------------------------------------------------------------------------- Series as [{ key, label, color }] from strings, objects or a chart config. */
    export function normalizeSeries(
        series: unknown,
        config?: ChartConfig
    ): { key: string; label: ReactNode; color: string }[];

    /** Chart config ({ key: { label, color } }) from normalized series. */
    export function configFromSeries(series: unknown): ChartConfig;

    /** Theme palette colour n (1-based, cycles through --chart-1…5). */
    /** 'var(--chart-N)' for a 1-based index (cycles 1…5). */
    export function chartColor(n: number): string;

    /** A config key as a CSS custom-property-safe name (keys come from data: "1 - Critical"). */
    /** A data key made safe for a CSS variable name. */
    export function chartKey(key: string): string;

    /** --------------------------------------------------------------------------------------------- Formatting helpers (shared by the blocks, the data-bound primitives and widgets). --------------------------------------------------------------------------------------------- Number formatter: formatNumber(1234.5) → "1,234.5"; { compact: true } → "1.2K"; { decimals }. */
    /** Intl number format with compact / percent / currency shortcuts. */
    export function formatNumber(value: number, options?: Intl.NumberFormatOptions & { compact?: boolean }): string;

    /** Seconds → "3d 4h", "5h 12m", "42m", "30s": the largest unit plus the next one when it isn't zero (maxUnits = 2); formatDuration(v, 1) → "3d" (axis ticks). */
    /** 3725 → '1h 2m'. */
    export function formatDuration(seconds: number, maxUnits?: number): string;

    /** True when the user asked for reduced motion (charts skip their animations). */
    export function prefersReducedMotion(): boolean;

    /** The config entry for a tooltip / legend payload item. */
    export function getPayloadConfigFromPayload(
        config: ChartConfig,
        payload: unknown,
        key: string
    ): { label?: ReactNode; color?: string; icon?: string } | undefined;

    /** Bar chart: vertical columns (default) or horizontal bars (orientation="horizontal"); grouped (several series side by side) or stacked; variant 'default' | 'gradient' | 'hatched'. */
    export interface BarChartProps extends RpHostAttributes {
        data?: Record<string, unknown>[];
        index?: string;
        indexLabel?: string;
        series?: { key: string; label?: ReactNode; color?: string }[];
        config?: Record<string, { label?: ReactNode; color?: string; icon?: string }>;
        /** @default 'vertical' */
        orientation?: 'horizontal' | 'vertical';
        /** @default false */
        stacked?: boolean;
        /** @default 'default' */
        variant?: string;
        /** @default 6 */
        radius?: number;
        /** @default true */
        hoverHighlight?: boolean;
        /** @default true */
        showGrid?: boolean;
        /** @default true */
        showValueAxis?: boolean;
        /** @default true */
        showCategoryAxis?: boolean;
        showLegend?: boolean;
        /** @default true */
        showTooltip?: boolean;
        /** @default false */
        showLabels?: boolean;
        /** @default 56 */
        maxBarSize?: number;
        categoryWidth?: unknown;
        valueFormatter?: (value: number) => string;
        valueTickFormatter?: (value: unknown) => string;
        tickFormatter?: (value: unknown) => string;
        onValueClick?: (...args: any[]) => void;
        summaryTotal?: unknown;
        /** @default false */
        timeSeries?: boolean;
        /** @default true */
        animate?: boolean;
        height?: number;
        className?: string;
        title?: ReactNode;
        summary?: ReactNode;
        showSummary?: boolean;
        /** @default 'chart' */
        view?: string;
        tableProps?: Record<string, unknown>;
        frameClassName?: string;
        children?: ReactNode;
    }
    export function BarChart(props: BarChartProps): ReactElement;

    /** Line chart: one line per series; curve 'monotone' | 'linear' | 'step' | 'natural'; dots; glow. */
    export interface LineChartProps extends RpHostAttributes {
        data?: Record<string, unknown>[];
        index?: string;
        indexLabel?: string;
        series?: { key: string; label?: ReactNode; color?: string }[];
        config?: Record<string, { label?: ReactNode; color?: string; icon?: string }>;
        /** @default 'monotone' */
        curve?: string;
        /** @default false */
        dots?: boolean;
        /** @default false */
        glow?: boolean;
        /** @default 2 */
        strokeWidth?: number;
        /** @default true */
        showGrid?: boolean;
        /** @default true */
        showXAxis?: boolean;
        /** @default true */
        showYAxis?: boolean;
        showLegend?: boolean;
        /** @default true */
        showTooltip?: boolean;
        valueFormatter?: (value: number) => string;
        valueTickFormatter?: (value: unknown) => string;
        tickFormatter?: (value: unknown) => string;
        onValueClick?: (...args: any[]) => void;
        /** @default true */
        animate?: boolean;
        /** @default true */
        timeSeries?: boolean;
        height?: number;
        className?: string;
        title?: ReactNode;
        summary?: ReactNode;
        showSummary?: boolean;
        /** @default 'chart' */
        view?: string;
        tableProps?: Record<string, unknown>;
        frameClassName?: string;
        children?: ReactNode;
    }
    export function LineChart(props: LineChartProps): ReactElement;

    /** Area chart: gradient fills (default) or solid; stacked; curve; optional glow on the strokes. */
    export interface AreaChartProps extends RpHostAttributes {
        data?: Record<string, unknown>[];
        index?: string;
        indexLabel?: string;
        series?: { key: string; label?: ReactNode; color?: string }[];
        config?: Record<string, { label?: ReactNode; color?: string; icon?: string }>;
        /** @default 'monotone' */
        curve?: string;
        /** @default true */
        gradient?: boolean;
        /** @default false */
        stacked?: boolean;
        /** @default false */
        glow?: boolean;
        /** @default 2 */
        strokeWidth?: number;
        /** @default true */
        showGrid?: boolean;
        /** @default true */
        showXAxis?: boolean;
        /** @default true */
        showYAxis?: boolean;
        showLegend?: boolean;
        /** @default true */
        showTooltip?: boolean;
        valueFormatter?: (value: number) => string;
        valueTickFormatter?: (value: unknown) => string;
        tickFormatter?: (value: unknown) => string;
        onValueClick?: (...args: any[]) => void;
        /** @default true */
        animate?: boolean;
        /** @default true */
        timeSeries?: boolean;
        height?: number;
        className?: string;
        title?: ReactNode;
        summary?: ReactNode;
        showSummary?: boolean;
        /** @default 'chart' */
        view?: string;
        tableProps?: Record<string, unknown>;
        frameClassName?: string;
        children?: ReactNode;
    }
    export function AreaChart(props: AreaChartProps): ReactElement;

    /** Pie / donut chart: one slice per row; centre label (donut) shows the total unless given. */
    export interface PieChartProps extends RpHostAttributes {
        data?: Record<string, unknown>[];
        index?: string;
        indexLabel?: string;
        /** @default 'value' */
        valueKey?: string;
        valueLabel?: ReactNode;
        config?: Record<string, { label?: ReactNode; color?: string; icon?: string }>;
        /** @default false */
        donut?: boolean;
        innerRadius?: number;
        centerLabel?: ReactNode;
        /** @default false */
        showLabels?: boolean;
        /** @default true */
        showLegend?: boolean;
        /** @default true */
        showTooltip?: boolean;
        /** @default true */
        hoverHighlight?: boolean;
        valueFormatter?: (value: number) => string;
        onValueClick?: (...args: any[]) => void;
        /** @default true */
        animate?: boolean;
        height?: number;
        className?: string;
        title?: ReactNode;
        summary?: ReactNode;
        showSummary?: boolean;
        /** @default 'chart' */
        view?: string;
        tableProps?: Record<string, unknown>;
        frameClassName?: string;
    }
    export function PieChart(props: PieChartProps): ReactElement;

    /** Radial chart. Gauge: value (+ max, default 100), label, color → one ring filled to value / max. Rings: data + index + valueKey → one ring per row (max = largest value unless given). */
    export interface RadialChartProps extends RpHostAttributes {
        value?: unknown;
        max?: number;
        label?: ReactNode;
        color?: string;
        data?: Record<string, unknown>[];
        /** @default 'name' */
        index?: string;
        indexLabel?: string;
        /** @default 'value' */
        valueKey?: string;
        valueLabel?: ReactNode;
        config?: Record<string, { label?: ReactNode; color?: string; icon?: string }>;
        showLegend?: boolean;
        showTooltip?: unknown;
        valueFormatter?: (value: number) => string;
        onValueClick?: (...args: any[]) => void;
        /** @default true */
        animate?: boolean;
        height?: number;
        className?: string;
        title?: ReactNode;
        summary?: ReactNode;
        showSummary?: boolean;
        /** @default 'chart' */
        view?: string;
        tableProps?: Record<string, unknown>;
        frameClassName?: string;
    }
    export function RadialChart(props: RadialChartProps): ReactElement;

    /** Sparkline: a tiny trend line / area / bar with no axes. data: numbers or rows (valueKey). Accessible as an image with a text label (first → last, min, max) unless ariaLabel is given. */
    export interface SparklineProps extends RpHostAttributes {
        data?: Record<string, unknown>[];
        /** @default 'value' */
        valueKey?: string;
        index?: string;
        /** @default 'line' */
        type?: string;
        /** @default 'var(--chart-1)' */
        color?: string;
        /** @default 36 */
        height?: number;
        /** @default 2 */
        strokeWidth?: number;
        /** @default 'monotone' */
        curve?: string;
        /** @default false */
        showTooltip?: boolean;
        /** @default true */
        showLastDot?: boolean;
        valueFormatter?: (value: number) => string;
        /** @default true */
        animate?: boolean;
        ariaLabel?: string;
        className?: string;
    }
    export function Sparkline(props: SparklineProps): ReactElement;

    /** One component for every chart type, for config-driven callers (charts/data-chart, chart-card): <Chart type="donut" data={rows} index="state" series={['count']} />. */
    export interface ChartProps extends RpHostAttributes {
        /** @default 'bar' */
        type?: string;
        series?: { key: string; label?: ReactNode; color?: string }[];
        valueKey?: unknown;
    }
    export function Chart(props: ChartProps): ReactElement;

    /** The block for a chart type name ('bar', 'bar-horizontal', 'line', 'area', 'pie', 'donut', 'radial'). */
    /** The chart types <Chart type> accepts. */
    export const CHART_TYPES: string[];
}

/**
 * components:chart-frame: the card shell for dashboard charts (the chart gallery's blocks use it),
 * plus the toolbar, KPI, legend, footer and export pieces that sit in it. Generic: no data, no Recharts.
 * <ChartCard title="Orders" description="Sep 30 vs Sep 29"
 * actions={<><PeriodSelect …/><ChartMoreMenu csv={{ rows, columns }} summary={text} /></>}
 * footer={<FooterMeta items={[{ dot: 'success', label: 'Updated 5 min ago' }]} end="Per 2 hours" />}>
 * <KpiStrip items={[{ label: 'Orders', value: '543', delta: 6.5 }]} />
 * <FramePanelSection>…chart…</FramePanelSection>
 * </ChartCard>
 * Frame, FramePanel, FrameHeader, FrameTitle, FrameDescription and FrameFooter are ported from
 * ReUI's Frame primitive (https://github.com/keenthemes/reui, registry-reui/bases/base/reui/frame.tsx):
 * MIT License. Copyright (c) 2025 Keenthemes Inc.
 * Permission is hereby granted, free of charge, to any person obtaining a copy of this software and
 * associated documentation files (the "Software"), to deal in the Software without restriction,
 * including without limitation the rights to use, copy, modify, merge, publish, distribute,
 * sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions: The above copyright notice and this
 * permission notice shall be included in all copies or substantial portions of the Software.
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED.
 * Changes: the per-style (vega / nova / luma …) radius rungs are reduced to the nova values the
 * portal theme uses. Everything below FrameFooter (ChartCard and the toolbar / KPI / export pieces)
 * is our own.
 */
declare module 'components:chart-frame' {
    import type { ReactNode, ReactElement, CSSProperties, HTMLAttributes, ComponentType } from 'react';

    export interface FrameProps extends RpHostAttributes {
        className?: string;
        /** @default 'default' */
        variant?: 'default' | 'inverse' | 'ghost';
        /** @default 'default' */
        spacing?: 'xs' | 'sm' | 'default' | 'lg';
        /** @default false */
        stacked?: boolean;
        /** @default false */
        dense?: boolean;
    }
    export function Frame(props: FrameProps): ReactElement;

    export interface FramePanelProps extends RpHostAttributes {
        className?: string;
        /** Size to the content instead of growing. @default false */
        fit?: boolean;
    }
    export function FramePanel(props: FramePanelProps): ReactElement;

    export interface FrameHeaderProps extends RpHostAttributes {
        className?: string;
    }
    export function FrameHeader(props: FrameHeaderProps): ReactElement;

    export interface FrameTitleProps extends RpHostAttributes {
        className?: string;
    }
    export function FrameTitle(props: FrameTitleProps): ReactElement;

    export interface FrameDescriptionProps extends RpHostAttributes {
        className?: string;
    }
    export function FrameDescription(props: FrameDescriptionProps): ReactElement;

    export interface FrameFooterProps extends RpHostAttributes {
        className?: string;
    }
    export function FrameFooter(props: FrameFooterProps): ReactElement;

    /** components:chart-frame: the card shell for dashboard charts (the chart gallery's blocks use it), plus the toolbar, KPI, legend, footer and export pieces that sit in it. Generic: no data, no Recharts. <ChartCard title="Orders" description="Sep 30 vs Sep 29" actions={<><PeriodSelect …/><ChartMoreMenu csv={{ rows, columns }} summary={text} /></>} footer={<FooterMeta items={[{ dot: 'success', label: 'Updated 5 min ago' }]} end="Per 2 hours" />}> <KpiStrip items={[{ label: 'Orders', value: '543', delta: 6.5 }]} /> <FramePanelSection>…chart…</FramePanelSection> </ChartCard> Frame, FramePanel, FrameHeader, FrameTitle, FrameDescription and FrameFooter are ported from ReUI's Frame primitive (https://github.com/keenthemes/reui, registry-reui/bases/base/reui/frame.tsx): MIT License. Copyright (c) 2025 Keenthemes Inc. Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions: The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software. THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED. Changes: the per-style (vega / nova / luma …) radius rungs are reduced to the nova values the portal theme uses. Everything below FrameFooter (ChartCard and the toolbar / KPI / export pieces) is our own. */
    /** cva class builder. */
    export function frameVariants(opts?: {
        variant?: 'default' | 'inverse' | 'ghost';
        spacing?: 'xs' | 'sm' | 'default' | 'lg';
        stacked?: boolean;
        dense?: boolean;
        className?: string;
    }): string;

    /** --------------------------------------------------------------------------------------------- Our pieces on top of the Frame. The dashboard chart card: Frame + a header row (title, description or a custom `subtitle` node, `actions` on the right, wrapping under the title on narrow cards) + children (FramePanel sections) + an optional footer row. `panel` (default true) wraps children in one FramePanel; pass false to lay out your own panels. `expanded` renders the card for the expand dialog. */
    export interface ChartCardProps extends RpHostAttributes {
        title?: ReactNode;
        description?: ReactNode;
        subtitle?: ReactNode;
        actions?: ReactNode;
        footer?: ReactNode;
        /** @default true */
        panel?: boolean;
        panelClassName?: string;
        className?: string;
        children?: ReactNode;
    }
    export function ChartCard(props: ChartCardProps): ReactElement;

    /** A padded section inside a ChartCard panel; sections after the first get a top border. */
    export interface ChartSectionProps extends RpHostAttributes {
        className?: string;
    }
    export function ChartSection(props: ChartSectionProps): ReactElement;

    /** Toolbar row: groups and buttons, 8px apart, wrapping on narrow cards. */
    export interface ChartToolbarProps extends RpHostAttributes {
        className?: string;
    }
    export function ChartToolbar(props: ChartToolbarProps): ReactElement;

    /** Joined toolbar buttons (shared borders). */
    export interface ToolbarGroupProps extends RpHostAttributes {
        className?: string;
    }
    export function ToolbarGroup(props: ToolbarGroupProps): ReactElement;

    /** A 28px outline toolbar button; `icon` renders a square icon button (pass `label` for its name). */
    export interface ToolbarButtonProps extends RpHostAttributes {
        icon?: ReactNode | string;
        label?: ReactNode;
        className?: string;
        children?: ReactNode;
    }
    export function ToolbarButton(props: ToolbarButtonProps): ReactElement;

    /** Joined segmented buttons (3D / 2D, Month / Quarter, Time / Distance): the pressed one is filled (background), the others transparent with muted text. Single choice, radio semantics. */
    export interface SegmentedControlProps extends RpHostAttributes {
        options?: Record<string, unknown>;
        value?: unknown;
        onValueChange?: (value: any) => void;
        label?: ReactNode;
        className?: string;
        /** @default 'sm' */
        size?: string;
    }
    export function SegmentedControl(props: SegmentedControlProps): ReactElement;

    /** A toolbar select that picks one option (period, range, scope): components:select with a trigger sized like the toolbar's sm buttons: icon + current label (+ an optional muted `count`, e.g. "3 / 3") + chevron. The list opens below the trigger. `options`: strings or { value, label, icon }. */
    export interface ToolbarSelectProps extends RpHostAttributes {
        options?: Record<string, unknown>;
        value?: unknown;
        onValueChange?: (value: any) => void;
        icon?: ReactNode | string;
        label?: ReactNode;
        count?: number;
        /** @default 'end' */
        align?: 'start' | 'center' | 'end';
        className?: string;
        menuLabel?: unknown;
    }
    export function ToolbarSelect(props: ToolbarSelectProps): ReactElement;

    /** A toolbar menu that toggles several options on / off (channels, sources): shows "n / total". */
    export interface ToolbarMultiSelectProps extends RpHostAttributes {
        options?: Record<string, unknown>;
        value?: unknown;
        onValueChange?: (value: any) => void;
        icon?: ReactNode | string;
        label?: ReactNode;
        /** @default 'end' */
        align?: 'start' | 'center' | 'end';
        className?: string;
    }
    export function ToolbarMultiSelect(props: ToolbarMultiSelectProps): ReactElement;

    /** The "…" menu: Export CSV (`csv`: { rows, columns, filename }), Copy summary (`summary`: text or () => text), then any extra `items` ({ label, icon, onSelect } | { type: 'separator' }). Each action confirms with a toast. */
    export interface ChartMoreMenuProps extends RpHostAttributes {
        title?: ReactNode;
        csv?: unknown;
        json?: unknown;
        summary?: ReactNode;
        items?: unknown[];
        /** @default 'More actions' */
        label?: ReactNode;
        /** @default 'end' */
        align?: 'start' | 'center' | 'end';
        className?: string;
    }
    export function ChartMoreMenu(props: ChartMoreMenuProps): ReactElement;

    /** Refresh + expand + more, joined (the right end of most chart toolbars). */
    export interface ChartActionsProps extends RpHostAttributes {
        onRefresh?: (...args: any[]) => void;
        onExpand?: (...args: any[]) => void;
        more?: unknown;
        children?: ReactNode;
    }
    export function ChartActions(props: ChartActionsProps): ReactElement;

    /** Renders `children` in a large dialog when `open` (the Expand button). */
    export interface ChartExpandDialogProps extends RpHostAttributes {
        open?: boolean;
        onOpenChange?: (open: boolean) => void;
        title?: ReactNode;
        children?: ReactNode;
    }
    export function ChartExpandDialog(props: ChartExpandDialogProps): ReactElement;

    /** [replayKey, replay]: bump the key on a chart to replay its entry animation (the Refresh button). */
    /** [key, replay]: bump `key` to replay a chart's entry animation. */
    export function useReplay(): [number, () => void];

    /** Rows → CSV text. `columns`: keys, or { key, label, value(row) }; default: the first row's keys. */
    export function rowsToCsv(rows: Record<string, unknown>[], columns?: { key: string; label?: string }[]): string;

    /** Download text as a file (CSV by default). */
    export function downloadText(filename: string, text: string, mime?: string): void;

    /** Copy text to the clipboard; resolves true / false. */
    export function copyText(text: string): Promise<boolean>;

    /** --- KPI, deltas, legend, footer -------------------------------------------------------------- Signed percent text: 6.5 → "+6.5%", -3.4 → "-3.4%"; `signed: false` drops the plus. */
    /** 0.124 → '+12.4%'. */
    export function formatDelta(value: number, options?: { percent?: boolean; digits?: number }): string;

    /** Trend delta: an arrow + percent. `variant` pill (tinted chip), plain (coloured text) or muted. `positive` overrides the colour (lower-is-better metrics); default: value >= 0. */
    export interface DeltaBadgeProps extends RpHostAttributes {
        value?: unknown;
        positive?: boolean;
        /** @default 'plain' */
        variant?: 'default' | 'inverse' | 'ghost';
        /** @default 1 */
        decimals?: number;
        signed?: unknown;
        className?: string;
        children?: ReactNode;
    }
    export function DeltaBadge(props: DeltaBadgeProps): ReactElement;

    /** A row of KPI tiles separated by vertical rules (a <dl>), 1 column on narrow cards, then 2, then `columns` (default: the item count). items: { label, value, delta, positive, note, dot, extra }. */
    export interface KpiStripProps extends RpHostAttributes {
        items?: unknown[];
        columns?: number;
        className?: string;
    }
    export function KpiStrip(props: KpiStripProps): ReactElement;

    /** One KPI: muted label, 24px semibold value, then delta pill + muted note (or a coloured dot + note). */
    export interface KpiStatProps extends RpHostAttributes {
        label?: ReactNode;
        value?: unknown;
        delta?: number;
        positive?: boolean;
        note?: ReactNode;
        dot?: boolean;
        extra?: ReactNode;
        className?: string;
    }
    export function KpiStat(props: KpiStatProps): ReactElement;

    /** A small round dot: `tone` (success / warning / danger / info / muted) or `color` (CSS). */
    export interface DotProps extends RpHostAttributes {
        tone?: string;
        color?: string;
        /** @default 6 */
        size?: string;
        className?: string;
    }
    export function Dot(props: DotProps): ReactElement;

    /** Status dot colours for the footer / legends. */
    /** Tone → dot class (success, warning, destructive, info, muted). */
    export const DOT_TONES: Record<string, string>;

    /** Footer meta: items joined by 4px muted dots on the left ({ label, dot: tone, color }), `end` on the right. Render inside ChartCard's `footer`. */
    export interface FooterMetaProps extends RpHostAttributes {
        items?: unknown[];
        end?: string;
    }
    export function FooterMeta(props: FooterMetaProps): ReactElement;

    /** Inline legend: dot / line / dashed swatch + label (+ bold value). `onToggle(key)` makes items buttons (aria-pressed) that hide / show a series; hidden items are dimmed. */
    export interface LegendListProps extends RpHostAttributes {
        items?: unknown[];
        onToggle?: (...args: any[]) => void;
        hidden?: boolean;
        className?: string;
        /** @default 'dot' */
        swatch?: string;
        /** @default false */
        chip?: boolean;
    }
    export function LegendList(props: LegendListProps): ReactElement;

    /** The card's tooltip surface (for custom Recharts tooltips that match ChartTooltipContent). */
    export interface ChartTooltipPanelProps extends RpHostAttributes {
        className?: string;
    }
    export function ChartTooltipPanel(props: ChartTooltipPanelProps): ReactElement;

    /** One tooltip row: swatch, label, value (right-aligned, tabular). */
    export interface ChartTooltipRowProps extends RpHostAttributes {
        color?: string;
        label?: ReactNode;
        value?: unknown;
        /** @default 'dot' */
        swatch?: string;
        muted?: boolean;
        className?: string;
    }
    export function ChartTooltipRow(props: ChartTooltipRowProps): ReactElement;
}

/**
 * Exports: `Frame` (`variant`: default, inverse, ghost; `spacing`: xs, sm, default, lg; `stacked`, `dense`), `FrameHeader`, `FrameTitle`, `FrameDescription`, `FramePanel` (`fit`), `FrameFooter`, `frameVariants`
 *
 * components:frame: ReUI's Frame (MIT): a muted shell with a border and radius-xl, an optional
 * header and footer on the shell, and white panels inside it whose radius nests in the shell's
 * corner. components:chart-frame builds its cards on it and re-exports these pieces; Studio's
 * Portals tiles use it too.
 * <Frame>
 *     <FrameHeader><FrameTitle>Orders</FrameTitle><FrameDescription>Sep 30</FrameDescription></FrameHeader>
 *     <FramePanel>…</FramePanel>
 *     <FrameFooter>…</FrameFooter>
 * </Frame>
 * Changes from ReUI: `stacked` and `dense` are written without :has() rules, and Frame always sets
 * data-spacing (default "default").
 */
declare module 'components:frame' {
    import type { ReactElement } from 'react';

    export interface FrameProps extends RpHostAttributes {
        className?: string;
        /** @default 'default' */
        variant?: 'default' | 'inverse' | 'ghost';
        /** @default 'default' */
        spacing?: 'xs' | 'sm' | 'default' | 'lg';
        /** Panels join into one stack (no gap; inner corners square). @default false */
        stacked?: boolean;
        /** No shell padding: the panels overlap the frame border. @default false */
        dense?: boolean;
    }
    export function Frame(props: FrameProps): ReactElement;

    export interface FramePanelProps extends RpHostAttributes {
        className?: string;
        /** Size to the content instead of growing to fill the frame. @default false */
        fit?: boolean;
    }
    /** A white panel inside the shell. */
    export function FramePanel(props: FramePanelProps): ReactElement;

    export interface FrameHeaderProps extends RpHostAttributes {
        className?: string;
    }
    /** The shell's header (a <header>), above the panels. */
    export function FrameHeader(props: FrameHeaderProps): ReactElement;

    export interface FrameTitleProps extends RpHostAttributes {
        className?: string;
    }
    export function FrameTitle(props: FrameTitleProps): ReactElement;

    export interface FrameDescriptionProps extends RpHostAttributes {
        className?: string;
    }
    export function FrameDescription(props: FrameDescriptionProps): ReactElement;

    export interface FrameFooterProps extends RpHostAttributes {
        className?: string;
    }
    /** The shell's footer (a <footer>), below the panels. */
    export function FrameFooter(props: FrameFooterProps): ReactElement;

    /** The cva of Frame's classes. */
    export function frameVariants(options?: {
        variant?: 'default' | 'inverse' | 'ghost';
        spacing?: 'xs' | 'sm' | 'default' | 'lg';
        stacked?: boolean;
        dense?: boolean;
    }): string;
}

/**
 * Exports: `Switch` (`checked` / `defaultChecked`, `onCheckedChange`, `size`: default, sm, `disabled`).
 *
 * components:switch: shadcn's Switch (base-nova) on Base UI Switch: a two-state toggle in two sizes.
 * <Switch checked={on} onCheckedChange={setOn} aria-label="First row is a header" />
 * <Switch size="sm" defaultChecked />
 * Base UI renders a role="switch" button (aria-checked, Space toggles) plus a hidden native input.
 * Data attributes: data-checked, data-unchecked, data-disabled.
 */
declare module 'components:switch' {
    import type { ReactElement } from 'react';

    /** Other props go to Base UI Switch.Root (name, required, readOnly, inputRef…). */
    export interface SwitchProps extends RpHostAttributes {
        className?: string;
        /** @default 'default' */
        size?: 'default' | 'sm';
        checked?: boolean;
        defaultChecked?: boolean;
        onCheckedChange?: (checked: boolean, event?: any) => void;
        disabled?: boolean;
    }
    export function Switch(props: SwitchProps): ReactElement;
}

/**
 * Exports: `RadioGroup` (`value` / `defaultValue`, `onValueChange`, `disabled`), `RadioGroupItem` (`value`, `disabled`).
 *
 * components:radio-group: shadcn's RadioGroup (base-nova) on Base UI RadioGroup / Radio: a single
 * choice among radio items (arrow keys move the choice).
 * <RadioGroup value={mode} onValueChange={setMode} aria-label="Duplicates">
 *     <RadioGroupItem value="skip" id="dup-skip" /> <Label htmlFor="dup-skip">Skip</Label>
 * </RadioGroup>
 */
declare module 'components:radio-group' {
    import type { ReactElement, ReactNode } from 'react';

    /** Other props go to Base UI RadioGroup (name, required, readOnly…). */
    export interface RadioGroupProps extends RpHostAttributes {
        className?: string;
        value?: any;
        defaultValue?: any;
        onValueChange?: (value: any, event?: any) => void;
        disabled?: boolean;
        children?: ReactNode;
    }
    export function RadioGroup(props: RadioGroupProps): ReactElement;

    /** Other props go to Base UI Radio.Root. */
    export interface RadioGroupItemProps extends RpHostAttributes {
        className?: string;
        value: any;
        disabled?: boolean;
    }
    export function RadioGroupItem(props: RadioGroupItemProps): ReactElement;
}

/**
 * Exports: `Slider` (`value` / `defaultValue` arrays, `onValueChange`, `min`, `max`, `step`, `orientation`), `SliderWithInput` (one number with a typed value and a unit)
 *
 * components:slider: shadcn's Slider (base-nova) on Base UI Slider. value / defaultValue are arrays
 * (one thumb per value); onValueChange(values). SliderWithInput (ours): one number, a slider plus a
 * typed value with a unit, for theme-style controls.
 * <Slider defaultValue={[25, 75]} max={100} step={5} />
 * <SliderWithInput label="Radius" value={0.5} onValueChange={setRadius} min={0} max={2} step={0.125} unit="rem" />
 */
declare module 'components:slider' {
    import type { ReactElement } from 'react';

    /** Other props go to Base UI Slider.Root (step, orientation, disabled, onValueCommitted, name…). */
    export interface SliderProps extends RpHostAttributes {
        className?: string;
        /** Controlled values, one thumb per value. */
        value?: number[];
        /** Uncontrolled initial values. Without value or defaultValue, two thumbs at min and max. */
        defaultValue?: number[];
        onValueChange?: (values: number[]) => void;
        /** @default 0 */
        min?: number;
        /** @default 100 */
        max?: number;
        step?: number;
        orientation?: 'horizontal' | 'vertical';
        disabled?: boolean;
    }
    export function Slider(props: SliderProps): ReactElement;

    /** SliderWithInput props. The input accepts any number; values outside min…max are clamped on blur / Enter. */
    export interface SliderWithInputProps {
        value?: number;
        onValueChange?: (value: number) => void;
        /** @default 0 */
        min?: number;
        /** @default 100 */
        max?: number;
        /** @default 1 */
        step?: number;
        /** Shown after the input ('rem', 'em', 'px', ''…). @default '' */
        unit?: string;
        label?: string;
        id?: string;
        disabled?: boolean;
        className?: string;
    }
    export function SliderWithInput(props: SliderWithInputProps): ReactElement;
}

/**
 * Exports: `Input`
 *
 * components:input: shadcn's Input (base-nova) on Base UI Input. Props are the input element's.
 */
declare module 'components:input' {
    import type { ReactElement, InputHTMLAttributes, Ref } from 'react';

    export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
        className?: string;
        type?: string;
        /** The input element (React 19: a plain prop, passed through). */
        ref?: Ref<HTMLInputElement>;
    }
    export function Input(props: InputProps): ReactElement;
}

/**
 * Exports: `Label`
 *
 * components:label: shadcn's Label (base-nova): a <label>. Dims with a disabled peer or group.
 */
declare module 'components:label' {
    import type { ReactElement, LabelHTMLAttributes, Ref } from 'react';

    export interface LabelProps extends LabelHTMLAttributes<HTMLLabelElement> {
        className?: string;
        /** The label element (React 19: a plain prop, passed through). */
        ref?: Ref<HTMLLabelElement>;
    }
    export function Label(props: LabelProps): ReactElement;
}

/**
 * Exports: `Textarea`
 *
 * components:textarea: shadcn's Textarea (base-nova). It grows with its content (field-sizing: content).
 */
declare module 'components:textarea' {
    import type { ReactElement, TextareaHTMLAttributes, Ref } from 'react';

    export interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
        className?: string;
        /** The textarea element (React 19: a plain prop, passed through). */
        ref?: Ref<HTMLTextAreaElement>;
    }
    export function Textarea(props: TextareaProps): ReactElement;
}

/**
 * Exports: `InputGroup`, `InputGroupAddon` (`align`: inline-start, inline-end, block-start, block-end), `InputGroupButton`, `InputGroupText`, `InputGroupInput`, `InputGroupTextarea`
 *
 * components:input-group: shadcn's InputGroup (base-nova): an input or textarea with inline or
 * block addons, buttons and text.
 * <InputGroup>
 *     <InputGroupAddon><SearchIcon /></InputGroupAddon>
 *     <InputGroupInput placeholder="Search" />
 *     <InputGroupAddon align="inline-end"><InputGroupButton size="icon-xs">…</InputGroupButton></InputGroupAddon>
 * </InputGroup>
 */
declare module 'components:input-group' {
    import type { ReactElement, InputHTMLAttributes, TextareaHTMLAttributes, Ref } from 'react';

    export interface InputGroupProps extends RpHostAttributes {
        className?: string;
    }
    export function InputGroup(props: InputGroupProps): ReactElement;

    export interface InputGroupAddonProps extends RpHostAttributes {
        className?: string;
        /** Clicking the addon (outside a button) focuses the input. @default 'inline-start' */
        align?: 'inline-start' | 'inline-end' | 'block-start' | 'block-end';
    }
    export function InputGroupAddon(props: InputGroupAddonProps): ReactElement;

    /** A kit Button sized for the group. */
    export interface InputGroupButtonProps extends RpHostAttributes {
        className?: string;
        /** @default 'button' */
        type?: 'button' | 'submit' | 'reset';
        /** A components:button variant. @default 'ghost' */
        variant?: string;
        /** @default 'xs' */
        size?: 'xs' | 'sm' | 'icon-xs' | 'icon-sm';
    }
    export function InputGroupButton(props: InputGroupButtonProps): ReactElement;

    export interface InputGroupTextProps extends RpHostAttributes {
        className?: string;
    }
    export function InputGroupText(props: InputGroupTextProps): ReactElement;

    export interface InputGroupInputProps extends InputHTMLAttributes<HTMLInputElement> {
        className?: string;
        /** The input element (React 19: a plain prop, passed through). */
        ref?: Ref<HTMLInputElement>;
    }
    export function InputGroupInput(props: InputGroupInputProps): ReactElement;

    export interface InputGroupTextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
        className?: string;
        /** The textarea element (React 19: a plain prop, passed through). */
        ref?: Ref<HTMLTextAreaElement>;
    }
    export function InputGroupTextarea(props: InputGroupTextareaProps): ReactElement;
}

/**
 * Exports: `Combobox` (Base UI Combobox.Root: `items`, `value` / `onValueChange`, `itemToStringLabel`, `multiple`…), `ComboboxInput` (`showTrigger`, `showClear`), `ComboboxContent`, `ComboboxList`, `ComboboxItem`, `ComboboxGroup`, `ComboboxLabel`, `ComboboxCollection`, `ComboboxEmpty`, `ComboboxSeparator`, `ComboboxChips`, `ComboboxChip`, `ComboboxChipsInput`, `ComboboxTrigger`, `ComboboxValue`, `useComboboxAnchor`
 *
 * components:combobox: shadcn's Combobox (base-nova) on Base UI Combobox, with the host's overlay
 * container so it opens inside previews and shadow roots too. For record fields use app/reference-field
 * or app/choice-field instead.
 * <Combobox items={fruits}>
 *     <ComboboxInput placeholder="Pick a fruit" />
 *     <ComboboxContent>
 *         <ComboboxEmpty>No match.</ComboboxEmpty>
 *         <ComboboxList>{(item) => <ComboboxItem key={item} value={item}>{item}</ComboboxItem>}</ComboboxList>
 *     </ComboboxContent>
 * </Combobox>
 */
declare module 'components:combobox' {
    import type { ReactElement, ReactNode, RefObject } from 'react';

    /** Base UI Combobox.Root: items, value / defaultValue, onValueChange, multiple, itemToStringLabel, isItemEqualToValue, onItemHighlighted, disabled… */
    export function Combobox(props: { [prop: string]: unknown; children?: ReactNode }): ReactElement;

    export interface ComboboxInputProps extends RpHostAttributes {
        className?: string;
        /** @default false */
        disabled?: boolean;
        /** The chevron button that opens the list. @default true */
        showTrigger?: boolean;
        /** A clear button. @default false */
        showClear?: boolean;
        placeholder?: string;
    }
    /** The text input in an InputGroup, with the trigger / clear buttons as an inline-end addon. */
    export function ComboboxInput(props: ComboboxInputProps): ReactElement;

    export interface ComboboxContentProps extends RpHostAttributes {
        className?: string;
        /** @default 'bottom' */
        side?: 'top' | 'bottom' | 'left' | 'right' | 'inline-start' | 'inline-end';
        /** @default 6 */
        sideOffset?: number;
        /** @default 'start' */
        align?: 'start' | 'center' | 'end';
        /** @default 0 */
        alignOffset?: number;
        /** Element to position against (chips: useComboboxAnchor()). */
        anchor?: unknown;
    }
    /** The popup, portaled into the host's overlay container. */
    export function ComboboxContent(props: ComboboxContentProps): ReactElement;

    /** The list; children may be a render function called per item (or per group). */
    export function ComboboxList(props: RpHostAttributes & { className?: string }): ReactElement;
    /** One option; `value` is the item. */
    export function ComboboxItem(props: RpHostAttributes & { className?: string; value?: unknown }): ReactElement;
    /** A group of items (`items` for grouped lists). */
    export function ComboboxGroup(props: RpHostAttributes & { className?: string; items?: unknown[] }): ReactElement;
    export function ComboboxLabel(props: RpHostAttributes & { className?: string }): ReactElement;
    /** Renders a group's items with a render function child. */
    export function ComboboxCollection(props: RpHostAttributes): ReactElement;
    /** Shown when nothing matches. */
    export function ComboboxEmpty(props: RpHostAttributes & { className?: string }): ReactElement;
    export function ComboboxSeparator(props: RpHostAttributes & { className?: string }): ReactElement;
    /** Chips container for `multiple` comboboxes (pass its ref from useComboboxAnchor() as ComboboxContent's anchor). */
    export function ComboboxChips(props: RpHostAttributes & { className?: string }): ReactElement;
    export function ComboboxChip(props: RpHostAttributes & { className?: string; showRemove?: boolean }): ReactElement;
    export function ComboboxChipsInput(props: RpHostAttributes & { className?: string }): ReactElement;
    export function ComboboxTrigger(props: RpHostAttributes & { className?: string }): ReactElement;
    export function ComboboxValue(props: RpHostAttributes): ReactElement;
    /** A ref for the chips container, to anchor the popup. */
    export function useComboboxAnchor(): RefObject<HTMLElement | null>;
}

/**
 * Exports: `NumberField` (Base UI NumberField.Root: `value` / `defaultValue`, `onValueChange`, `min`, `max`, `step`, `format`; `size`: sm, default, lg), `NumberFieldGroup`, `NumberFieldDecrement`, `NumberFieldInput`, `NumberFieldIncrement`, `NumberFieldScrubArea` (`label`; drag to change)
 *
 * components:number-field: ReUI's Number Field (base-nova, MIT) on Base UI NumberField.
 * <NumberField defaultValue={4} min={0} max={10}>
 *     <NumberFieldScrubArea label="Seats" />
 *     <NumberFieldGroup>
 *         <NumberFieldDecrement /><NumberFieldInput /><NumberFieldIncrement />
 *     </NumberFieldGroup>
 * </NumberField>
 */
declare module 'components:number-field' {
    import type { ReactElement } from 'react';

    type NumberFieldSize = 'sm' | 'default' | 'lg';

    /** Other props go to Base UI NumberField.Root (value, defaultValue, onValueChange, min, max, step, format, disabled…). */
    export interface NumberFieldProps extends RpHostAttributes {
        id?: string;
        className?: string;
        /** @default 'default' */
        size?: NumberFieldSize;
        value?: number | null;
        defaultValue?: number;
        onValueChange?: (value: number | null) => void;
        min?: number;
        max?: number;
        step?: number;
    }
    export function NumberField(props: NumberFieldProps): ReactElement;

    /** The bordered row holding the buttons and the input; size defaults to the NumberField's. */
    export function NumberFieldGroup(
        props: RpHostAttributes & { className?: string; size?: NumberFieldSize }
    ): ReactElement;
    export function NumberFieldDecrement(
        props: RpHostAttributes & { className?: string; size?: NumberFieldSize }
    ): ReactElement;
    export function NumberFieldIncrement(
        props: RpHostAttributes & { className?: string; size?: NumberFieldSize }
    ): ReactElement;
    export function NumberFieldInput(
        props: RpHostAttributes & { className?: string; size?: NumberFieldSize }
    ): ReactElement;
    /** A label to drag left / right to change the value. Must sit inside a NumberField. */
    export function NumberFieldScrubArea(
        props: RpHostAttributes & { className?: string; label?: string }
    ): ReactElement;
}

/**
 * Exports: `ColorPicker` (`value` / `defaultValue`, `onValueChange`, `onValueCommit`, `format`: hex, rgb, hsl, hsb, oklch; `alpha`, `swatches`, `open` / `onOpenChange`, `disabled`, `readOnly`, `name`, `i18n`), parts `ColorPickerTrigger`, `ColorPickerValue`, `ColorPickerContent`, `ColorPickerPanel`, `ColorPickerArea`, `ColorPickerSlider`, `ColorPickerWheel`, `ColorPickerFields`, `ColorPickerChannelInput`, `ColorPickerInput`, `ColorPickerSwatches`, `ColorPickerSwatchItem`, `ColorPickerSwatch`, `ColorPickerEyeDropper`, `ColorPickerCopy`, `ColorPickerClear`; `useColorPicker`, `parseColor`, `formatColor`, `isColorInSrgb`, `getContrastRatio`, `getForegroundColor`, `COLOR_PICKER_FORMATS`, `DEFAULT_COLOR_PICKER_I18N`, `mergeColorPickerI18n`
 *
 * components:color-picker: ReUI's Color Picker (base-nova, MIT): saturation area, hue / alpha /
 * channel sliders, hue wheel, HEX / RGB / HSL / HSB / OKLCH fields, swatches, eye dropper and an
 * sRGB gamut check. Host changes: id lookups use the element's root (shadow DOM), and the
 * checkerboard uses raw tokens. The value is a CSS color string written in `format`; themes store
 * OKLCH (normalize with utilities:color canonicalColor).
 * <ColorPicker value={color} onValueChange={setColor} format="oklch">
 *     <ColorPickerTrigger />
 *     <ColorPickerContent>
 *         <ColorPickerArea />
 *         <ColorPickerSlider channel="hue" />
 *         <ColorPickerFields />
 *     </ColorPickerContent>
 * </ColorPicker>
 */
declare module 'components:color-picker' {
    import type { ReactElement, ReactNode, Ref } from 'react';

    export type ColorPickerFormat = 'hex' | 'rgb' | 'hsl' | 'hsb' | 'oklch';
    /** A parsed color: { space, channels, alpha }. */
    export type ParsedColor = { space: string; channels: number[]; alpha: number };

    export interface ColorPickerProps {
        /** Controlled value: a CSS color string, or null for none. */
        value?: string | null;
        /** @default null */
        defaultValue?: string | null;
        onValueChange?: (value: string | null) => void;
        /** Called when a drag or edit ends. */
        onValueCommit?: (value: string | null) => void;
        /** The format values are written in. @default 'hex' */
        format?: ColorPickerFormat;
        /** Show the alpha slider and keep translucency. @default false */
        alpha?: boolean;
        swatches?: string[];
        open?: boolean;
        /** @default false */
        defaultOpen?: boolean;
        onOpenChange?: (open: boolean) => void;
        /** @default false */
        disabled?: boolean;
        /** @default false */
        readOnly?: boolean;
        /** @default false */
        invalid?: boolean;
        /** Form field name (a hidden input carries the value). */
        name?: string;
        form?: string;
        /** @default false */
        required?: boolean;
        inputRef?: Ref<HTMLInputElement>;
        id?: string;
        'aria-label'?: string;
        'aria-labelledby'?: string;
        'aria-describedby'?: string;
        /** Label and color-name overrides, merged over DEFAULT_COLOR_PICKER_I18N. */
        i18n?: { labels?: Record<string, string>; functions?: Record<string, unknown> };
        placeholder?: string;
        className?: string;
        children?: ReactNode;
    }
    export function ColorPicker(props: ColorPickerProps): ReactElement;

    /** The picker's state inside a ColorPicker: { value, color, format, open, setOpen, setValue(text), clear() }. */
    export function useColorPicker(): {
        value: string | null;
        color: ParsedColor | null;
        format: ColorPickerFormat;
        open: boolean;
        setOpen(open: boolean): void;
        setValue(value: string | null): void;
        clear(): void;
    };

    /** A swatch of `color` (default: the picker's color). @default shape 'square' */
    export function ColorPickerSwatch(
        props: RpHostAttributes & { color?: string; shape?: 'square' | 'circle'; className?: string }
    ): ReactElement;
    /** The value as text. */
    export function ColorPickerValue(
        props: RpHostAttributes & { placeholder?: string; className?: string }
    ): ReactElement;
    /** The button that opens the popover (swatch + value). @default variant 'outline' */
    export function ColorPickerTrigger(
        props: RpHostAttributes & { variant?: string; placeholder?: string; className?: string }
    ): ReactElement;
    /** A text input that takes any CSS color. */
    export function ColorPickerInput(
        props: RpHostAttributes & { placeholder?: string; className?: string }
    ): ReactElement;
    /** The popover with the panel. @default align 'start' */
    export function ColorPickerContent(
        props: RpHostAttributes & { align?: 'start' | 'center' | 'end'; className?: string }
    ): ReactElement;
    /** The editing surface; placed straight inside ColorPicker (no Content) it renders inline. */
    export function ColorPickerPanel(props: RpHostAttributes & { className?: string }): ReactElement;
    /** The 2-D saturation / brightness area. */
    export function ColorPickerArea(props: RpHostAttributes & { className?: string }): ReactElement;
    /** One channel slider ('hue', 'alpha', 'lightness', 'chroma', 'red'…). @default orientation 'horizontal' */
    export function ColorPickerSlider(
        props: RpHostAttributes & {
            channel: string;
            colorSpace?: 'rgb' | 'hsl' | 'hsv' | 'oklch';
            orientation?: 'horizontal' | 'vertical';
            className?: string;
        }
    ): ReactElement;
    /** A hue wheel. */
    export function ColorPickerWheel(props: RpHostAttributes & { className?: string }): ReactElement;
    /** Eye dropper button (shown only where the browser has EyeDropper). */
    export function ColorPickerEyeDropper(props: RpHostAttributes & { variant?: string; size?: string }): ReactElement;
    /** Copy the value (in `format`, default the picker's). */
    export function ColorPickerCopy(
        props: RpHostAttributes & { format?: ColorPickerFormat; variant?: string; size?: string }
    ): ReactElement;
    /** Clear the value. */
    export function ColorPickerClear(props: RpHostAttributes & { variant?: string; size?: string }): ReactElement;
    /** A typed input for one channel ('hex', 'red', 'hue', 'lightness'…). */
    export function ColorPickerChannelInput(
        props: RpHostAttributes & { channel: string; colorSpace?: 'rgb' | 'hsl' | 'hsv' | 'oklch'; className?: string }
    ): ReactElement;
    /** The channel inputs with a format menu. @default formats COLOR_PICKER_FORMATS */
    export function ColorPickerFields(
        props: RpHostAttributes & {
            format?: ColorPickerFormat;
            defaultFormat?: ColorPickerFormat;
            onFormatChange?: (format: ColorPickerFormat) => void;
            formats?: ColorPickerFormat[];
            className?: string;
        }
    ): ReactElement;
    /** A swatch grid of `colors` (or ColorPickerSwatchItem children). @default shape 'square' */
    export function ColorPickerSwatches(
        props: RpHostAttributes & { colors?: string[]; shape?: 'square' | 'circle'; className?: string }
    ): ReactElement;
    export function ColorPickerSwatchItem(
        props: RpHostAttributes & { value: string; label?: string; disabled?: boolean; className?: string }
    ): ReactElement;

    /** 'hex', 'rgb', 'hsl', 'hsb', 'oklch'. */
    export const COLOR_PICKER_FORMATS: ColorPickerFormat[];
    /** True when the color is inside sRGB. */
    export function isColorInSrgb(color: ParsedColor): boolean;
    /** Parse CSS color text (hex, rgb, hsl, hwb, lab, lch, oklab, oklch, color(), hsb / hsv); null for anything else (var() included). */
    export function parseColor(input: string): ParsedColor | null;
    /** Write a parsed color in a format. */
    export function formatColor(color: ParsedColor, format: ColorPickerFormat): string;
    /** WCAG 2 contrast ratio; null when either color doesn't parse. */
    export function getContrastRatio(foreground: string, background: string): number | null;
    /** The text color that reads better on a background. */
    export function getForegroundColor(background: string, options?: { light?: string; dark?: string }): string | null;
    export const DEFAULT_COLOR_PICKER_I18N: { labels: Record<string, string>; functions: Record<string, unknown> };
    export function mergeColorPickerI18n(overrides?: {
        labels?: Record<string, string>;
        functions?: Record<string, unknown>;
    }): { labels: Record<string, string>; functions: Record<string, unknown> };
}

/**
 * Exports: `ContrastBadge` (`fg`, `bg`: CSS colors or `var(--token)`; `kind`: text, ui; `showRatio`, `size`, `onFix`, `label`), `useContrast`
 *
 * components:contrast-badge: the WCAG contrast of a foreground on a background, as a small badge.
 * Text pairs need 4.5:1 (AA) and 7:1 (AAA); UI parts (input boundaries, focus rings, chart marks)
 * need 3:1. Translucent colors are composited first. A var(--token) is resolved against the badge's
 * own element, so a badge inside a themed preview measures that theme.
 * <ContrastBadge fg="oklch(0.98 0 0)" bg="var(--primary)" />
 * <ContrastBadge fg={muted} bg={card} kind="ui" onFix={applyFix} />
 */
declare module 'components:contrast-badge' {
    import type { ReactElement, RefObject } from 'react';

    export interface ContrastBadgeProps extends RpHostAttributes {
        /** Foreground: any CSS color, or var(--token). */
        fg?: string;
        /** Background: any CSS color, or var(--token). */
        bg?: string;
        /** 'text' needs 4.5:1, 'ui' needs 3:1. @default 'text' */
        kind?: 'text' | 'ui';
        /** @default true */
        showRatio?: boolean;
        /** @default 'default' */
        size?: 'sm' | 'default';
        /** Shows a Fix button when the pair fails; called with the fixed foreground. */
        onFix?: (fixedForeground: string) => void;
        /** Tooltip subject, e.g. "primary-foreground on primary". */
        label?: string;
        className?: string;
    }
    export function ContrastBadge(props: ContrastBadgeProps): ReactElement;

    /** The contrast of a pair; `ref` resolves var(--token) values against that element after mount. */
    export function useContrast(
        fg: string,
        bg: string,
        kind?: 'text' | 'ui',
        ref?: RefObject<HTMLElement | null>
    ): {
        ratio: number | null;
        level: 'AAA' | 'AA' | 'fail' | 'unknown';
        pass: boolean;
        target: number;
        foreground: string;
        background: string;
        /** The nearest foreground that reaches the AA target. */
        fix(): string;
    };
}

/**
 * Exports: `FontPicker` (`value` / `onValueChange` as family names, `category`: sans-serif, serif, monospace, all; `showSystem`), `fontStack`, `FONTS`
 *
 * components:font-picker: pick a font family from the host's curated, self-hosted list, on the kit
 * Combobox. Each option previews in its own face; a family loads when it's highlighted or selected,
 * never all at once. '' is the system font of the category.
 * <FontPicker category="sans-serif" value={family} onValueChange={setFamily} />
 * const stack = fontStack(family, 'sans-serif'); // "Inter, ui-sans-serif, system-ui, sans-serif"
 */
declare module 'components:font-picker' {
    import type { ReactElement } from 'react';

    export interface FontPickerProps {
        /** A family name ('Inter'); '' = the system font. @default '' */
        value?: string;
        onValueChange?: (family: string) => void;
        /** 'sans-serif' includes display faces; 'all' groups them. @default 'sans-serif' */
        category?: 'sans-serif' | 'serif' | 'monospace' | 'all';
        /** @default 'Choose a font' */
        placeholder?: string;
        /** @default false */
        disabled?: boolean;
        /** A "System font" option (value ''). @default true */
        showSystem?: boolean;
        className?: string;
        id?: string;
        'aria-label'?: string;
    }
    export function FontPicker(props: FontPickerProps): ReactElement;

    /** A family as a CSS stack with its category's system fallbacks; '' = the fallback stack alone. */
    export function fontStack(family: string, category?: string): string;

    /** The curated self-hosted families (runtime/fonts.json). */
    export const FONTS: Array<{
        key: string;
        family: string;
        category: 'sans-serif' | 'display' | 'serif' | 'monospace';
        [k: string]: unknown;
    }>;
}

/**
 * Exports: `CodeBlock` (`code`, `language`, `title` / `filename`, `showCopy`, `showDownload`, `lineNumbers`, `minLines`, `maxHeight`, `actions`), `useCopy`, `downloadText`
 *
 * components:code-block: read-only code with a title bar, copy and download, on the kit's CodeMirror
 * editor (components:code-editor; plain text until the lazy engine arrives).
 * <CodeBlock code={css} language="css" filename="index.css" />
 * <CodeBlock code={json} language="json" title="tokens.json" maxHeight="20rem" showDownload={false} />
 */
declare module 'components:code-block' {
    import type { ReactElement, ReactNode } from 'react';

    export interface CodeBlockProps extends RpHostAttributes {
        /** @default '' */
        code?: string;
        /** A components:code-editor language. @default 'text' */
        language?: string;
        /** Shown in the bar (falls back to filename, then the language). */
        title?: string;
        /** Shown in the bar and names the download. */
        filename?: string;
        /** @default true */
        showCopy?: boolean;
        /** Default: true when a filename is given. */
        showDownload?: boolean;
        /** @default true */
        lineNumbers?: boolean;
        /** @default 3 */
        minLines?: number;
        /** @default '24rem' */
        maxHeight?: string;
        /** Extra nodes in the bar. */
        actions?: ReactNode;
        className?: string;
    }
    export function CodeBlock(props: CodeBlockProps): ReactElement;

    /** Copy text to the clipboard: { copied, copy(text) }; copied stays true for 1.5 s. */
    export function useCopy(): { copied: boolean; copy(text: string): Promise<void> };

    /** Download text as a file (MIME from the language). */
    export function downloadText(text: string, filename?: string, language?: string): void;
}

/**
 * Exports: color maths on culori (parse, OKLCH normalizing, formats, gamut, WCAG contrast, fixes, OKLCH adjustments) and theme helpers (contrast pairs, CSS import / export, palette generation)
 *
 * utilities:color: the host's color utilities, built on culori. Any CSS color parses, plus Tailwind
 * v3 bare `h s% l%` triplets; var(), color-mix() and keywords pass through unchanged. Themes store
 * colors in the canonical OKLCH form (canonicalColor).
 * import { canonicalColor, contrastLevel, fixContrast } from 'utilities:color';
 */
declare module 'utilities:color' {
    /** A culori color object. */
    export type CuloriColor = { mode: string; alpha?: number; [channel: string]: unknown };
    /** A theme's token sets. */
    export type ThemeTokens = { light: Record<string, string>; dark: Record<string, string> };
    export type ContrastKind = 'text' | 'ui';
    export type ContrastResult = {
        ratio: number | null;
        level: 'AAA' | 'AA' | 'fail' | 'unknown';
        pass: boolean;
        target: number;
    };

    /** Output formats of formatColor: 'oklch', 'hsl', 'hex', 'rgb'. */
    export const COLOR_FORMATS: Array<'oklch' | 'hsl' | 'hex' | 'rgb'>;
    /**
     * A culori color object for any CSS color text (or a bare v3 "h s% l%" triplet); null when it isn't one.
     * @effects pure
     */
    export function parseColor(value: string): CuloriColor | null;
    /**
     * True when the text is a color this module can read (var(), color-mix() and keywords like transparent aren't).
     * @effects pure
     */
    export function isColor(value: string): boolean;
    /**
     * The OKLCH channels of a color, or null. Achromatic colors get h = 0.
     * @effects pure
     */
    export function toOklch(value: string): { l: number; c: number; h: number; alpha: number } | null;
    /**
     * Canonical stored form: oklch(L C H) with L, C to 5 decimals and H to 3 (/ A when translucent). Non-colors are returned unchanged.
     * @effects pure
     */
    export function canonicalColor(value: string): string;
    /**
     * In the sRGB gamut ('rgb', default) or Display P3 ('p3')?
     * @effects pure
     */
    export function inGamut(value: string, gamut?: 'rgb' | 'p3'): boolean;
    /**
     * Write a color as 'oklch' (canonical), 'hsl', 'hex' or 'rgb'. hex / rgb / hsl are chroma-clamped into sRGB. options.legacy: hsl as Tailwind v3's bare "h s% l%".
     * @effects pure
     */
    export function formatColor(
        value: string,
        format?: 'oklch' | 'hsl' | 'hex' | 'rgb',
        options?: { legacy?: boolean }
    ): string;
    /**
     * WCAG 2.x contrast ratio (1–21). Translucent colors are composited over `base` (default white). null when either isn't a color.
     * @effects pure
     */
    export function contrast(foreground: string, background: string, base?: string): number | null;
    /** WCAG thresholds: text { AA: 4.5, AAA: 7 }, ui { AA: 3, AAA: 4.5 }. */
    export const CONTRAST_TARGETS: Record<ContrastKind, { AA: number; AAA: number }>;
    /**
     * The level of a pair (or of a ratio passed as the first argument).
     * @effects pure
     */
    export function contrastLevel(
        foreground: string | number,
        background?: string | null,
        kind?: ContrastKind
    ): ContrastResult;
    /**
     * The nearest foreground that reaches `target` on the background (OKLCH lightness moved, hue and chroma kept). @default target 4.5
     * @effects pure
     */
    export function fixContrast(foreground: string, background: string, target?: number): string;
    /**
     * The candidate with the best contrast on the background (default: near-white and near-black).
     * @effects pure
     */
    export function bestForeground(background: string, candidates?: string[]): string;
    /**
     * OKLCH adjustment of one color: hue (degrees added), chroma and lightness (factors). Non-colors pass through.
     * @effects pure
     */
    export function adjustColor(value: string, adjust: { hue?: number; chroma?: number; lightness?: number }): string;
    /** The theme pairs the contrast checker measures: [{ group, fg, bg, kind }]. */
    export const CONTRAST_PAIRS: Array<{
        group: string;
        fg: string;
        bg: string | ((tokens: Record<string, string>) => string);
        kind: ContrastKind;
    }>;
    /**
     * Check a resolved token set: one result per CONTRAST_PAIRS pair that has two color values.
     * @effects pure
     */
    export function checkContrast(
        tokens: Record<string, string>
    ): Array<
        { group: string; fg: string; bg: string; kind: ContrastKind; fgValue: string; bgValue: string } & ContrastResult
    >;
    /** Tokens shared by light and dark (stored in the light set only): fonts, radius, letter spacing, spacing, shadows. */
    export const SHARED_TOKENS: string[];
    /** The shadcn color tokens, in export order. */
    export const COLOR_TOKENS: string[];
    /**
     * Read theme tokens from pasted shadcn theme CSS (v4 or v3) or JSON. Colors become canonical OKLCH.
     * @effects pure
     */
    export function parseThemeCss(
        text: string,
        knownTokens?: string[]
    ): {
        light: Record<string, string>;
        dark: Record<string, string>;
        count: number;
        custom: string[];
        skipped: string[];
    };
    /**
     * Theme CSS for any shadcn app: Tailwind 4 (default; :root / .dark / @theme inline) or 3 (@layer base, bare HSL).
     * @effects pure
     */
    export function themeToCss(
        resolved: ThemeTokens,
        options?: { tailwind?: 3 | 4; format?: 'oklch' | 'hsl' | 'hex' | 'rgb' }
    ): string;
    /**
     * A full light + dark token set from a few inputs (hue h, chroma c, primary lightness pl / pd, tint, chart steps, radius, fonts). Foregrounds are fixed to the target contrast.
     * @effects pure
     */
    export function generateTheme(spec: {
        h: number;
        c: number;
        pl: number;
        pd: number;
        [option: string]: unknown;
    }): ThemeTokens;
    /**
     * A full, contrast-safe theme from one brand color.
     * @effects pure
     */
    export function themeFromColor(
        seed: string,
        options?: {
            tint?: 'neutral' | 'tinted';
            contrast?: 'AA' | 'AAA';
            radius?: string;
            sans?: string;
            serif?: string;
            mono?: string;
        }
    ): ThemeTokens;
    /**
     * adjustColor applied to every color token in { light, dark }; other tokens are untouched.
     * @effects pure
     */
    export function adjustTheme(
        tokens: ThemeTokens,
        adjust: { hue?: number; chroma?: number; lightness?: number }
    ): ThemeTokens;
}

/**
 * Exports: The `cn` class-name helper
 */
declare module 'utilities:cn' {
    /**
     * Join class names (clsx) and merge conflicting Tailwind utilities (tailwind-merge).
     * @effects pure
     */
    export function cn(...inputs: unknown[]): string;
}

/**
 * Exports: dnd-kit: `@dnd-kit/core`, `@dnd-kit/sortable` and `CSS` in one module (see [Work views](../primitives/work-views.md#drag-and-drop-utilitiesdnd-kit))
 *
 * utilities:dnd-kit: the host's copy of dnd-kit for widgets (app/visual-board, app/calendar-view),
 * on the host's React, so drag state lives in the widget's own tree. Studio's Menus and Designer
 * use the same packages from their own chunk (Studio carries its own React copy).
 * import { DndContext, useDraggable, useDroppable, KeyboardSensor, PointerSensor, useSensor,
 * useSensors, sortableKeyboardCoordinates, CSS } from 'utilities:dnd-kit';
 * One namespace: @dnd-kit/core, @dnd-kit/sortable and CSS from @dnd-kit/utilities (no name clashes).
 * In a shadow root, pass DndContext `accessibility={{ container }}` with an element inside the
 * widget: the screen-reader instructions and live region must sit in the same root as the
 * draggables, or their aria-describedby ids don't resolve.
 * utilities:dnd-kit: the host's copy of dnd-kit for widgets (app/visual-board, app/calendar-view),
 * on the host's React, so drag state lives in the widget's own tree. Studio's Menus and Designer
 * use the same packages from their own chunk (Studio carries its own React copy).
 * import { DndContext, useDraggable, useDroppable, KeyboardSensor, PointerSensor, useSensor,
 * useSensors, sortableKeyboardCoordinates, CSS } from 'utilities:dnd-kit';
 * One namespace: @dnd-kit/core, @dnd-kit/sortable and CSS from @dnd-kit/utilities (no name clashes).
 * In a shadow root, pass DndContext `accessibility={{ container }}` with an element inside the
 * widget: the screen-reader instructions and live region must sit in the same root as the
 * draggables, or their aria-describedby ids don't resolve.
 */
declare module 'utilities:dnd-kit' {
    export * from '@dnd-kit/core';
    export * from '@dnd-kit/sortable';
    export { CSS, useCombinedRefs } from '@dnd-kit/utilities';
}

/** TanStack Query 5, the host's copy: hooks share the page's QueryClient (import { useQuery } from 'utilities:react-query'). */
declare module 'utilities:react-query' {
    export * from '@tanstack/react-query';
}

/** TanStack Table 8 (headless table state: sorting, selection, visibility, ordering, sizing), for the list primitives. */
declare module 'utilities:react-table' {
    export * from '@tanstack/react-table';
}

/** TanStack Virtual 3 (row virtualization). */
declare module 'utilities:react-virtual' {
    export * from '@tanstack/react-virtual';
}
