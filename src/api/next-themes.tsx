"use client";

import {
  createContext,
  type PropsWithChildren,
  use,
  useEffect,
  useState,
} from "react";

// Zudoku reads the color mode through next-themes. The real provider writes
// its own attribute and storage key, and renders a script tag that React
// rejects on the client. vite.config.ts gives Zudoku this module instead, so
// Zudoku follows the "dark" class that Holocron sets on the html element.

type Theme = "light" | "dark";

const ThemeContext = createContext<Theme | undefined>(undefined);

export const ThemeProvider = ({ children }: PropsWithChildren) => {
  const [theme, setTheme] = useState<Theme>();
  useEffect(() => {
    const html = document.documentElement;
    const update = () =>
      setTheme(html.classList.contains("dark") ? "dark" : "light");
    update();
    const observer = new MutationObserver(update);
    observer.observe(html, { attributes: true, attributeFilter: ["class"] });
    return () => observer.disconnect();
  }, []);
  return <ThemeContext value={theme}>{children}</ThemeContext>;
};

export const useTheme = () => {
  const theme = use(ThemeContext);
  return {
    theme,
    resolvedTheme: theme,
    systemTheme: theme,
    themes: ["light", "dark"],
    setTheme: () => {},
  };
};
