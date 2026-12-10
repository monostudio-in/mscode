// src/core/extensionAPI/modules/window/filePickerAPI.ts

import { useFilePickerStore, type PickerOptions } from '@/store/filePickerStore';
import { msEvents } from '@/core/extensionAPI/events/EventManager';

export const createFilePickerAPI = () => {
  const showOpenDialog = (options: PickerOptions): Promise<string | null> => {
    return useFilePickerStore.getState().showPicker(options);
  };

  const showMultiPicker = (options?: Omit<PickerOptions, 'mode'>): Promise<string[] | null> => {
    return useFilePickerStore.getState().showMultiPicker(options);
  };

  return {
    /**
     * Shows a file or folder picker dialog to the user.
     * @param {PickerOptions} options - Configuration for the picker (e.g., mode, title).
     * @returns {Promise<string | null>} A promise that resolves to the selected path, or null if the user cancelled.
     */
    showOpenDialog,

    /**
     * Shows a multi-file picker dialog returning all chosen paths or null.
     */
    showMultiPicker,

    /**
     * Alias supporting file, folder, saveAs, and multiFile picker modes.
     */
    showFilePicker: (
      options: PickerOptions,
    ): Promise<string | string[] | null> => {
      if (options.mode === 'multiFile') {
        const { mode: _mode, ...rest } = options;
        return showMultiPicker(rest);
      }
      return showOpenDialog(options);
    },

  // ────────────────────────────────────────────────────────
  // EVENT LISTENERS
  // ────────────────────────────────────────────────────────

  /**
   * Fired when the file/folder picker dialog is opened.
   * @param handler Callback function receiving the `PickerOptions` used to open the dialog.
   * @returns A disposable object to unregister the listener.
   */
  onDidOpenFilePicker: (handler: (options: PickerOptions) => void) => {
    return { dispose: msEvents.on('onDidOpenFilePicker', handler) };
  },

  /**
   * Fired when the file/folder picker dialog is closed.
   * @param handler Callback function receiving the selected path as a string, or `null` if the dialog was cancelled.
   * @returns A disposable object to unregister the listener.
   */
  onDidCloseFilePicker: (handler: (selectedPath: string | null) => void) => {
    return { dispose: msEvents.on('onDidCloseFilePicker', handler) };
  },
  };
};









// Extension Code Example:
/*
```javascript
// Listen for when a picker is opened
const openSub = mscode.window.onDidOpenFilePicker((options) => {
    console.log(`User is currently browsing for a ${options.mode}...`);
});

// Listen for when the user makes a selection or cancels
const closeSub = mscode.window.onDidCloseFilePicker((path) => {
    if (path) {
        console.log(`Global listener detected a selection: ${path}`);
    } else {
        console.log(`Global listener detected picker cancellation.`);
    }
});

// Cleanup listeners on deactivation
// openSub.dispose();
// closeSub.dispose();
```
*/