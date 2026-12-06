import { configRegistry } from '@/core/extensionAPI/registry/configurationRegistry';
import { editorSection } from './branchs/editor/editorSettings'; 
import { workbenchSection } from './branchs/workbench/workbenchSettings';
import { terminalSection } from './branchs/terminal/terminalSettings';
import { lspSection } from './branchs/lsp/lspSettings'; 
import { gitSection } from './branchs/git/gitSettings';
import { analyticsSection } from './branchs/analytics/analyticsSettings';
import { browserSection } from './branchs/browser/browserSettings';
 
export type { SettingDefinition, SettingType, SettingOption } from '@/core/extensionAPI/registry/configurationRegistry';

configRegistry.registerConfiguration(editorSection);
configRegistry.registerConfiguration(workbenchSection);
configRegistry.registerConfiguration(terminalSection);
configRegistry.registerConfiguration(lspSection); 
configRegistry.registerConfiguration(gitSection);
configRegistry.registerConfiguration(analyticsSection);
configRegistry.registerConfiguration(browserSection);

/**
 * Cached map layout representing total registered configuration properties compiled down across namespaces.
 */
export const settingsRegistry = configRegistry.getAllSettings();

/**
 * Re-evaluates defaults schemas mapped out dynamically by registration records to form standard initialization states.
 * 
 * @returns Flat key-value record holding baseline application parameter states.
 */
export const getDefaultSettings = (): Record<string, any> => configRegistry.getDefaults();


