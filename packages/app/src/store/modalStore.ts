// src/store/modalStore.ts
import { create } from 'zustand';

export interface ModalCheckboxOption {
  /** Checkbox label rendered inside the dialog body. */
  label: string;
  /** Whether the checkbox starts checked. Defaults to `false`. */
  defaultChecked?: boolean;
}

/**
 * Options blueprint required to spin up a global workflow message prompt.
 */
export interface ModalOptions {
  /** Title header text shown on the confirmation window framework. */
  title: string;

  /** Contextual body content or descriptive message context. */
  message: string;

  /** Optional icon descriptor from the core glyph registry. */
  iconName?: string;

  /**
   * Action triggers rendered dynamically inside the dialog action frame.
   * @example ['Yes', 'No', 'Cancel']
   */
  buttons?: string[];

  /** Optional checkbox displayed below the message body. */
  checkbox?: ModalCheckboxOption;
}

export interface ModalCheckboxResult {
  button: string | null;
  checked: boolean;
}

/**
 * Core state layout schema managing async confirmation windows natively.
 */
interface ModalState {
  /** Toggles the global display state visibility mapping layer. */
  isOpen: boolean;

  /** Active configuration state loaded inside the operational prompt container. */
  options: ModalOptions | null;

  /** Live checkbox state for the currently active modal (when `options.checkbox` is set). */
  checkboxChecked: boolean;

  /** Intercepted callback resolution loop tracker keeping the Promise context alive. */
  resolvePromise: ((value: ModalCheckboxResult) => void) | null;

  /**
   * Mounts a custom window message overlay context and suspends flow control until resolved.
   * @param options Structure handling titles, logs, and footer control layouts.
   * @returns Resolves directly to the string value of the clicked button or null if dismissed.
   */
  showModal: (options: ModalOptions) => Promise<string | null>;

  /**
   * Same as `showModal`, but resolves with both the clicked button and the checkbox state.
   */
  showModalWithCheckbox: (options: ModalOptions) => Promise<ModalCheckboxResult>;

  /** Updates the checkbox state while the dialog is open. */
  setCheckboxChecked: (checked: boolean) => void;

  /**
   * Clears the current window frame memory context and dispatches unresolved promise payloads.
   * @param selectedValue The text identity value of the pressed button component.
   */
  closeModal: (selectedValue: string | null, checkedOverride?: boolean) => void;
}

/**
 * Internal Platform Store Engine: Async Modal orchestration bridge.
 * Helps decoupled systems prompt confirmations cleanly without tracking block state arrays inside views.
 * * @internal This is a core private store module. Do not expose this wrapper directly to the Extension API layer.
 */
export const useModalStore = create<ModalState>((set, get) => ({
  isOpen: false,
  options: null,
  checkboxChecked: false,
  resolvePromise: null,

  showModal: (options) => {
    return get()
      .showModalWithCheckbox(options)
      .then((res) => res.button);
  },

  showModalWithCheckbox: (options) => {
    return new Promise((resolve) => {
      set({
        isOpen: true,
        options,
        checkboxChecked: Boolean(options.checkbox?.defaultChecked),
        resolvePromise: resolve,
      });
    });
  },

  setCheckboxChecked: (checked) => {
    set({ checkboxChecked: checked });
  },

  closeModal: (selectedValue, checkedOverride) => {
    const { resolvePromise, checkboxChecked } = get();
    const finalChecked = checkedOverride !== undefined ? checkedOverride : checkboxChecked;
    if (resolvePromise) {
      resolvePromise({ button: selectedValue, checked: finalChecked });
    }
    set({
      isOpen: false,
      options: null,
      checkboxChecked: false,
      resolvePromise: null,
    });
  },
}));