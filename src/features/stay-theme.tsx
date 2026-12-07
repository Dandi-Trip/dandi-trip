"use client";

import { useEffect, useState } from "react";
import { Palette } from "lucide-react";
import { useLanguage } from "./language";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

const themes = [
  { id: "ocean", name: "광안 바다", en: "Gwangalli Sea" },
  { id: "sunset", name: "영도 노을", en: "Yeongdo Sunset" },
  { id: "forest", name: "동백 숲", en: "Camellia Forest" },
] as const;
type ThemeId = typeof themes[number]["id"];
const themeKey = "pado-theme";

function isTheme(value: string | null): value is ThemeId {
  return themes.some((theme) => theme.id === value);
}

export function StayTheme() {
  const { text } = useLanguage();
  const [theme, setTheme] = useState<ThemeId>("ocean");

  useEffect(() => {
    try {
      const stored = localStorage.getItem(themeKey);
      if (isTheme(stored)) {
        setTheme(stored);
        document.documentElement.dataset.theme = stored;
      }
    } catch {
      // The default is available when browser storage is disabled.
    }
  }, []);

  function selectTheme(value: string) {
    if (!isTheme(value)) return;
    setTheme(value);
    document.documentElement.dataset.theme = value;
    try {
      localStorage.setItem(themeKey, value);
    } catch {
      // The selected theme remains active for the current page.
    }
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm" aria-label={text("테마 선택", "Select theme")} title={text("테마 선택", "Select theme")}><Palette /><span className="hidden sm:inline">{text("테마", "Theme")}</span></Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" aria-label={text("색상 테마", "Color theme")}>
        <DropdownMenuRadioGroup value={theme} onValueChange={selectTheme}>
          {themes.map((option) => (
            <DropdownMenuRadioItem value={option.id} key={option.id}>
              <span className="theme-swatch" data-swatch={option.id} aria-hidden="true" />{text(option.name, option.en)}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
