// src/core/extensionAPI/modules/uiModule.ts

import { Collapsible } from '@/ui/components/Collapsible/Collapsible';
import { Button }      from '@/ui/components/Button/Button';
import { SplitButton }      from '@/ui/components/Button/SplitButton';
import { Icon }        from '@/ui/components/Icon/IconRegistry';
import { InputBox }    from '@/ui/components/InputBox/InputBox';
import { Modal }       from '@/ui/components/Modal/Modal';
import { Select }      from '@/ui/components/Select/Select';
import { RichText }    from '@/ui/components/RichText/RichText';
import { ColorPicker } from '@/ui/components/ColorPicker/ColorPicker';
import { SuggestPalette } from '@/ui/components/SuggestPalette/SuggestPalette';
import { SidebarActions } from '@/ui/components/SidebarEngine/SidebarActions';
import { SidebarHeader }  from '@/ui/components/SidebarHeader/SidebarHeader';


export const createUIModule = (_extId: string) => ({
  /**
   * MS Code Native React Components.
   * Allows extension developers to build custom views that perfectly match the IDE's theme and behavior.
   */
  components: {
    /**
     * Highly flexible Collapsible/Accordion component.
     * * @example
     * const { Collapsible } = mscode.ui.components;
     * * const MyCustomView = () => (
     * <Collapsible 
     * title="Advanced Options" 
     * actions={[{ id: 'add', icon: 'plus', onClick: () => {} }]}
     * >
     * <div>Inside content</div>
     * </Collapsible>
     * );
     */
    Collapsible,
    
    /**
     * Standard MS Code Button. Supports variants and split-button layouts.
     */
    Button,
    SplitButton,
    
    /**
     * Standard MS Code Icon component leveraging the Codicon library.
     */
    Icon,

    /**
     * Native Input Box for text entry with optional inside-icons.
     */
    InputBox ,
    
    /**
     * Native MS Code Modal component for building custom dialogs.
     * @example
     * const { Modal } = mscode.ui.components;
     * <Modal isOpen={open} title="Custom Form" onClose={() => setOpen(false)}>
     * <input type="text" />
     * </Modal>
     */
    Modal ,
    
    /**
     * Native MS Code Select Dropdown.
     * @example
     * const { Select } = mscode.ui.components;
     * <Select options={[{label: 'A', value: 'a'}]} value={val} onChange={setVal} />
     */
    Select,
    
    /**
     * Native RichText component to render Markdown content (supports #setting# links).
     * @example
     * const { RichText } = mscode.ui.components;
     * * const content = "### Guide \n Click to configure: #editor.wordWrap#";
     * * <RichText 
     * text={content} 
     * onLinkClick={(settingId) => console.log('Open setting:', settingId)} 
     * />
     */
    RichText ,

    /**
     * Native MS Code Color Palette matching the Mono Editor color picker.
     * Supports Hex, RGB/RGBA, and HSL/HSLA formats in popover or inline mode.
     */
    ColorPicker,

    /**
     * Reusable MonoEditor-style floating suggestion palette for slash commands,
     * mentions, and inline input completions.
     */
    SuggestPalette,

    /**
     * Native MS Code overflow-aware action bar.
     * Renders up to `maxOverflow` inline icon buttons and automatically shifts
     * remaining items into a built-in `⋮` context menu with submenu support.
     */
    SidebarActions,

    /**
     * Native MS Code sidebar header bar.
     */
    SidebarHeader,
    
  }
});

export type UIModule = ReturnType<typeof createUIModule>;