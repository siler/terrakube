import { ReactNode, useState } from "react";
import {
  ColorSchemeOption,
  ThemeMode,
  colorSchemeOptions,
  defaultColorScheme,
  defaultThemeMode,
  themeModeOptions,
} from "../config/themeConfig";
import { isOneOf } from "@/modules/utils/typeGuards";
import { ThemeContext } from "./useTheme";

const getStoredColorScheme = (): ColorSchemeOption => {
  if (typeof window === "undefined") {
    return defaultColorScheme;
  }

  const saved = localStorage.getItem("terrakube-color-scheme");
  return isOneOf(colorSchemeOptions, saved) ? saved : defaultColorScheme;
};

const getStoredThemeMode = (): ThemeMode => {
  if (typeof window === "undefined") {
    return defaultThemeMode;
  }

  const saved = localStorage.getItem("terrakube-theme-mode");
  return isOneOf(themeModeOptions, saved) ? saved : defaultThemeMode;
};

export const ThemeProvider = ({ children }: { children: ReactNode }) => {
  const [colorScheme, setColorSchemeState] = useState<ColorSchemeOption>(getStoredColorScheme);
  const [themeMode, setThemeModeState] = useState<ThemeMode>(getStoredThemeMode);

  const setColorScheme = (scheme: ColorSchemeOption) => {
    localStorage.setItem("terrakube-color-scheme", scheme);
    setColorSchemeState(scheme);
  };

  const setThemeMode = (mode: ThemeMode) => {
    localStorage.setItem("terrakube-theme-mode", mode);
    setThemeModeState(mode);
  };

  return (
    <ThemeContext.Provider value={{ colorScheme, themeMode, setColorScheme, setThemeMode }}>
      {children}
    </ThemeContext.Provider>
  );
};
