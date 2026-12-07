"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";

export type Language = "ko" | "en";
const storageKey = "pado-language";
type LanguageContextValue = {
  language: Language;
  setLanguage: (language: Language) => void;
  text: (korean: string, english: string) => string;
};
const LanguageContext = createContext<LanguageContextValue>({
  language: "ko",
  setLanguage: () => {},
  text: (korean) => korean,
});

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [language, updateLanguage] = useState<Language>("ko");

  useEffect(() => {
    try {
      if (localStorage.getItem(storageKey) === "en") {
        updateLanguage("en");
        document.documentElement.lang = "en";
      }
    } catch {
      // Korean remains the initial language when storage is unavailable.
    }
  }, []);

  function setLanguage(next: Language) {
    updateLanguage(next);
    document.documentElement.lang = next;
    try {
      localStorage.setItem(storageKey, next);
    } catch {
      // The language choice remains active until refresh.
    }
  }

  return <LanguageContext.Provider value={{ language, setLanguage, text: (ko, en) => language === "ko" ? ko : en }}>
    {children}
  </LanguageContext.Provider>;
}

export function useLanguage() {
  return useContext(LanguageContext);
}
