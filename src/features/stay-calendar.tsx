"use client";

import { useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useLanguage } from "./language";
import { Button } from "@/components/ui/button";

const weekdays = { ko: ["일", "월", "화", "수", "목", "금", "토"], en: ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"] };
export const utcDay = (value: string) => new Date(value + "T00:00:00Z");
export const dateString = (date: Date) => date.toISOString().slice(0, 10);
export function parseStayDate(value: string | null) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return "";
  const date = utcDay(value);
  return Number.isFinite(date.valueOf()) && dateString(date) === value ? value : "";
}

export function offsetDay(value: string, offset: number) {
  const date = utcDay(value);
  date.setUTCDate(date.getUTCDate() + offset);
  return dateString(date);
}

export function StayCalendar({ today, checkIn, checkOut, onSelect }: {
  today: string;
  checkIn: string;
  checkOut: string;
  onSelect: (date: string) => void;
}) {
  const { language, text } = useLanguage();
  const dayFormat = new Intl.DateTimeFormat(language, { timeZone: "UTC", dateStyle: "full" });
  const [monthOverride, setMonthOverride] = useState<string>();
  const first = monthOverride ?? (checkIn || today).slice(0, 7) + "-01";
  const firstDate = utcDay(first);
  const monthLabel = first.slice(0, 7).replace("-", ". ");
  const days = new Date(Date.UTC(firstDate.getUTCFullYear(), firstDate.getUTCMonth() + 1, 0)).getUTCDate();

  function moveMonth(amount: number) {
    const next = utcDay(first);
    next.setUTCMonth(next.getUTCMonth() + amount);
    setMonthOverride(dateString(next));
  }

  return (
    <div className="stay-calendar">
      <div className="calendar-step">
        <Button variant="ghost" size="sm" className="size-8 p-0" disabled={first.slice(0, 7) <= today.slice(0, 7)} aria-label={text("이전 달", "Previous month")} onClick={() => moveMonth(-1)}><ChevronLeft /></Button>
        <strong aria-live="polite">{monthLabel}</strong>
        <Button variant="ghost" size="sm" className="size-8 p-0" aria-label={text("다음 달", "Next month")} onClick={() => moveMonth(1)}><ChevronRight /></Button>
      </div>
      <div className="calendar-grid" role="group" aria-label={monthLabel + text(" 날짜 선택", " date selection")}>
        {weekdays[language].map((weekday) => <span className="calendar-weekday" key={weekday}>{weekday}</span>)}
        {Array.from({ length: firstDate.getUTCDay() }, (_, index) => <span key={`spacer-${index}`} />)}
        {Array.from({ length: days }, (_, index) => {
          const value = offsetDay(first, index);
          const isEndpoint = value === checkIn || value === checkOut;
          const inRange = Boolean(checkIn && checkOut && value > checkIn && value < checkOut);
          return (
            <button
              type="button"
              key={value}
              className="calendar-day"
              data-in-range={inRange || undefined}
              aria-pressed={isEndpoint}
              aria-current={value === today ? "date" : undefined}
              aria-label={dayFormat.format(utcDay(value))}
              disabled={value < today}
              onClick={() => onSelect(value)}
            >{index + 1}</button>
          );
        })}
      </div>
    </div>
  );
}
