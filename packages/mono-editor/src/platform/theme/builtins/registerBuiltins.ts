import { monoThemeService } from '../ThemeService';
import { AYU_DARK_ID, AYU_DARK_LABEL, ayuDarkThemeData } from './ayu-dark';
import { CATPPUCCIN_LATTE_ID, CATPPUCCIN_LATTE_LABEL, catppuccinLatteThemeData } from './catppuccin-latte';
import { CATPPUCCIN_MOCHA_ID, CATPPUCCIN_MOCHA_LABEL, catppuccinMochaThemeData } from './catppuccin-mocha';
import { DRACULA_ID, DRACULA_LABEL, draculaThemeData } from './dracula';
import { GITHUB_DARK_ID, GITHUB_DARK_LABEL, githubDarkThemeData } from './github-dark';
import { GITHUB_LIGHT_ID, GITHUB_LIGHT_LABEL, githubLightThemeData } from './github-light';
import { GRUVBOX_DARK_ID, GRUVBOX_DARK_LABEL, gruvboxDarkThemeData } from './gruvbox-dark';
import { HC_BLACK_ID, HC_BLACK_LABEL, hcBlackThemeData } from './hc-black';
import { MATERIAL_OCEAN_ID, MATERIAL_OCEAN_LABEL, materialOceanThemeData } from './material-ocean';
import { MONOKAI_PRO_ID, MONOKAI_PRO_LABEL, monokaiProThemeData } from './monokai-pro';
import {
  MSCODE_AMOLED_ID,
  MSCODE_AMOLED_LABEL,
  mscodeAmoledThemeData,
} from './mscode-amoled';
import {
  MSCODE_DARK_ID,
  MSCODE_DARK_LABEL,
  mscodeDarkThemeData,
} from './mscode-dark';
import {
  MSCODE_LIGHT_ID,
  MSCODE_LIGHT_LABEL,
  mscodeLightThemeData,
} from './mscode-light';
import { NIGHT_OWL_ID, NIGHT_OWL_LABEL, nightOwlThemeData } from './night-owl';
import { NORD_ID, NORD_LABEL, nordThemeData } from './nord';
import { ONE_DARK_PRO_ID, ONE_DARK_PRO_LABEL, oneDarkProThemeData } from './one-dark-pro';
import { ROSE_PINE_ID, ROSE_PINE_LABEL, rosePineThemeData } from './rose-pine';
import {
  SOLARIZED_DARK_ID,
  SOLARIZED_DARK_LABEL,
  solarizedDarkThemeData,
} from './solarized-dark';
import {
  SOLARIZED_LIGHT_ID,
  SOLARIZED_LIGHT_LABEL,
  solarizedLightThemeData,
} from './solarized-light';
import { TOKYO_NIGHT_ID, TOKYO_NIGHT_LABEL, tokyoNightThemeData } from './tokyo-night';

let registered = false;

/** Idempotent — safe to call from createMonoEditor and app bootstrap. */
export function registerBuiltinThemes(): void {
  if (registered) return;
  registered = true;
  monoThemeService.defineTheme(MSCODE_DARK_ID, mscodeDarkThemeData, {
    label: MSCODE_DARK_LABEL,
    type: 'dark',
  });
  monoThemeService.defineTheme(MSCODE_LIGHT_ID, mscodeLightThemeData, {
    label: MSCODE_LIGHT_LABEL,
    type: 'light',
  });
  monoThemeService.defineTheme(MSCODE_AMOLED_ID, mscodeAmoledThemeData, {
    label: MSCODE_AMOLED_LABEL,
    type: 'dark',
  });
  monoThemeService.defineTheme(SOLARIZED_DARK_ID, solarizedDarkThemeData, {
    label: SOLARIZED_DARK_LABEL,
    type: 'dark',
  });
  monoThemeService.defineTheme(SOLARIZED_LIGHT_ID, solarizedLightThemeData, {
    label: SOLARIZED_LIGHT_LABEL,
    type: 'light',
  });
  monoThemeService.defineTheme(HC_BLACK_ID, hcBlackThemeData, {
    label: HC_BLACK_LABEL,
    type: 'high-contrast',
  });
  monoThemeService.defineTheme(ONE_DARK_PRO_ID, oneDarkProThemeData, {
    label: ONE_DARK_PRO_LABEL,
    type: 'dark',
  });
  monoThemeService.defineTheme(DRACULA_ID, draculaThemeData, {
    label: DRACULA_LABEL,
    type: 'dark',
  });
  monoThemeService.defineTheme(GITHUB_DARK_ID, githubDarkThemeData, {
    label: GITHUB_DARK_LABEL,
    type: 'dark',
  });
  monoThemeService.defineTheme(GITHUB_LIGHT_ID, githubLightThemeData, {
    label: GITHUB_LIGHT_LABEL,
    type: 'light',
  });
  monoThemeService.defineTheme(MONOKAI_PRO_ID, monokaiProThemeData, {
    label: MONOKAI_PRO_LABEL,
    type: 'dark',
  });
  monoThemeService.defineTheme(NORD_ID, nordThemeData, {
    label: NORD_LABEL,
    type: 'dark',
  });
  monoThemeService.defineTheme(TOKYO_NIGHT_ID, tokyoNightThemeData, {
    label: TOKYO_NIGHT_LABEL,
    type: 'dark',
  });
  monoThemeService.defineTheme(CATPPUCCIN_MOCHA_ID, catppuccinMochaThemeData, {
    label: CATPPUCCIN_MOCHA_LABEL,
    type: 'dark',
  });
  monoThemeService.defineTheme(CATPPUCCIN_LATTE_ID, catppuccinLatteThemeData, {
    label: CATPPUCCIN_LATTE_LABEL,
    type: 'light',
  });
  monoThemeService.defineTheme(GRUVBOX_DARK_ID, gruvboxDarkThemeData, {
    label: GRUVBOX_DARK_LABEL,
    type: 'dark',
  });
  monoThemeService.defineTheme(AYU_DARK_ID, ayuDarkThemeData, {
    label: AYU_DARK_LABEL,
    type: 'dark',
  });
  monoThemeService.defineTheme(NIGHT_OWL_ID, nightOwlThemeData, {
    label: NIGHT_OWL_LABEL,
    type: 'dark',
  });
  monoThemeService.defineTheme(ROSE_PINE_ID, rosePineThemeData, {
    label: ROSE_PINE_LABEL,
    type: 'dark',
  });
  monoThemeService.defineTheme(MATERIAL_OCEAN_ID, materialOceanThemeData, {
    label: MATERIAL_OCEAN_LABEL,
    type: 'dark',
  });
  // Default active
  monoThemeService.setTheme(MSCODE_DARK_ID);
}

export const BUILTIN_THEME_IDS = [
  MSCODE_DARK_ID,
  MSCODE_LIGHT_ID,
  MSCODE_AMOLED_ID,
  SOLARIZED_DARK_ID,
  SOLARIZED_LIGHT_ID,
  HC_BLACK_ID,
  ONE_DARK_PRO_ID,
  DRACULA_ID,
  GITHUB_DARK_ID,
  GITHUB_LIGHT_ID,
  MONOKAI_PRO_ID,
  NORD_ID,
  TOKYO_NIGHT_ID,
  CATPPUCCIN_MOCHA_ID,
  CATPPUCCIN_LATTE_ID,
  GRUVBOX_DARK_ID,
  AYU_DARK_ID,
  NIGHT_OWL_ID,
  ROSE_PINE_ID,
  MATERIAL_OCEAN_ID,
] as const;
