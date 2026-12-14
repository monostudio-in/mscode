// src/core/extensionAPI/modules/window/modalAPI.ts

import { useModalStore, type ModalOptions } from '@/store/modalStore';
import {
  assertExtensionPermission,
  useExtensionModalStore,
  type CustomModalHandle,
  type CustomModalOptions,
} from '@/store/extensionModalStore';

export type { CustomModalHandle, CustomModalOptions };

/**
 * Factory function to create the Modal API.
 * Provides message dialogs (`showModalDialog`) and custom sandboxed content modals (`showCustomModal`).
 */
export const createModalAPI = (extId = 'core') => ({
  /**
   * Displays a modal dialog and returns a promise that resolves when the user interacts with it.
   * @param {ModalOptions} options Configuration for the modal (title, message, buttons, etc.).
   * @returns {Promise<string | null>} A promise resolving to the ID of the clicked button or null if dismissed.
   */
  showModalDialog: (options: ModalOptions): Promise<string | null> => {
    return useModalStore.getState().showModal(options);
  },

  /**
   * Displays a custom sandboxed modal hosting a loopback URL or static HTML page.
   * Requires manifest permission `"ui.customModal"`.
   */
  showCustomModal: (options: CustomModalOptions): CustomModalHandle => {
    assertExtensionPermission(extId, 'ui.customModal');
    return useExtensionModalStore.getState().openModal(extId, options);
  },
});
