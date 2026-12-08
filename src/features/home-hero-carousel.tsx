"use client";

import { useEffect, useRef, useState } from "react";
import { Info, Pause, Play } from "lucide-react";
import Image from "next/image";
import { Button } from "@/components/ui/button";
import { useLanguage } from "./language";
import styles from "./home-hero-carousel.module.css";

const slides = [
  {
    desktop: "/stays/busan-panorama.webp",
    mobile: "/stays/busan-panorama-mobile.webp",
    credit: "panorama",
  },
  // Portrait photos are shown whole; their sides fade into a blurred, mirrored backdrop of the same photo.
  { desktop: "/stays/hero-gwangan-fireworks.webp", backdrop: "/stays/hero-gwangan-fireworks-backdrop.webp", credit: "generated" },
  { desktop: "/stays/hero-haeundae-sunset.webp", backdrop: "/stays/hero-haeundae-sunset-backdrop.webp", credit: "generated" },
  { desktop: "/stays/haeundae.webp", credit: "generated" },
] as const;

const swipeThreshold = 45;
const slideNumber = (index: number) => String(index).padStart(2, "0");

export function HomeHeroCarousel() {
  const { text } = useLanguage();
  const [activeSlide, setActiveSlide] = useState(0);
  const [paused, setPaused] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [motionOverride, setMotionOverride] = useState(false);
  const [documentVisible, setDocumentVisible] = useState(true);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const pointerStart = useRef<number | null>(null);
  const carouselRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const updatePreference = () => setReducedMotion(media.matches);
    const updateVisibility = () => setDocumentVisible(!document.hidden);
    updatePreference();
    updateVisibility();
    media.addEventListener("change", updatePreference);
    document.addEventListener("visibilitychange", updateVisibility);
    return () => {
      media.removeEventListener("change", updatePreference);
      document.removeEventListener("visibilitychange", updateVisibility);
    };
  }, []);

  useEffect(() => {
    if (paused || (reducedMotion && !motionOverride) || hovered || focused || !documentVisible) return;
    const timer = window.setInterval(() => {
      setActiveSlide((current) => (current + 1) % slides.length);
    }, 5000);
    return () => window.clearInterval(timer);
  }, [documentVisible, focused, hovered, motionOverride, paused, reducedMotion]);

  useEffect(() => {
    const heroElement = carouselRef.current?.closest(".home-hero");
    if (!(heroElement instanceof HTMLElement)) return;
    const hero = heroElement;

    function onPointerDown(nativeEvent: Event) {
      if (!(nativeEvent instanceof PointerEvent)) return;
      const event = nativeEvent;
      if (event.target instanceof Element && event.target.closest("button, summary, a")) return;
      if (event.pointerType === "mouse" && event.button !== 0) return;
      pointerStart.current = event.clientX;
      hero.setPointerCapture?.(event.pointerId);
    }

    function onPointerUp(nativeEvent: Event) {
      if (!(nativeEvent instanceof PointerEvent)) return;
      const event = nativeEvent;
      if (pointerStart.current === null) return;
      const distance = event.clientX - pointerStart.current;
      pointerStart.current = null;
      if (Math.abs(distance) >= swipeThreshold) moveBy(distance < 0 ? 1 : -1);
    }

    function onPointerCancel() {
      pointerStart.current = null;
    }

    hero.addEventListener("pointerdown", onPointerDown);
    hero.addEventListener("pointerup", onPointerUp);
    hero.addEventListener("pointercancel", onPointerCancel);
    return () => {
      hero.removeEventListener("pointerdown", onPointerDown);
      hero.removeEventListener("pointerup", onPointerUp);
      hero.removeEventListener("pointercancel", onPointerCancel);
    };
  }, []);

  function moveBy(offset: number) {
    setActiveSlide((current) => (current + offset + slides.length) % slides.length);
  }

  const currentSlide = slides[activeSlide];
  const pauseAutomatic = paused || (reducedMotion && !motionOverride);
  const pauseLabel = pauseAutomatic
    ? text("자동 넘김 직접 켜기", "Enable automatic slides")
    : text("자동 넘김 멈추기", "Pause automatic slides");

  return (
    <>
      <div
        ref={carouselRef}
        className={styles.carousel}
        aria-label={text("부산 숙소 풍경", "Busan stay scenes")}
        onPointerEnter={() => setHovered(true)}
        onPointerLeave={() => setHovered(false)}
      >
        {slides.map((slide, index) => (
          <picture
            key={slide.desktop}
            className={`${styles.photo} ${index === activeSlide ? styles.active : ""}`}
            aria-hidden="true"
          >
            {"backdrop" in slide ? (
              <>
                <Image src={slide.backdrop} alt="" fill sizes="100vw" loading="lazy" draggable={false} />
                <Image src={slide.desktop} alt="" width={952} height={1269} sizes="40vw" className={styles.portrait} loading="lazy" draggable={false} />
              </>
            ) : (
              <>
                {"mobile" in slide && <source media="(max-width: 639px)" srcSet={slide.mobile} />}
                <Image
                  src={slide.desktop}
                  alt=""
                  fill
                  sizes="100vw"
                  priority={index === 0}
                  loading={index === 0 ? "eager" : "lazy"}
                  draggable={false}
                />
              </>
            )}
          </picture>
        ))}
      </div>
      <div
        className={styles.controls}
        role="group"
        aria-label={text("배너 사진 선택", "Banner slide controls")}
        onPointerEnter={() => setHovered(true)}
        onPointerLeave={() => setHovered(false)}
        onFocusCapture={() => setFocused(true)}
        onBlurCapture={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false);
        }}
      >
        <div className={styles.track}>
          {slides.map((slide, index) => (
            <Button
              key={slide.desktop}
              variant="ghost"
              size="icon"
              className={styles.slideButton}
              aria-label={text(`${index + 1}번 사진`, `Slide ${index + 1}`)}
              aria-current={index === activeSlide ? "true" : undefined}
              onClick={() => setActiveSlide(index)}
            />
          ))}
          <span
            aria-hidden="true"
            className={styles.indicator}
            style={{ width: `${100 / slides.length}%`, transform: `translateX(${activeSlide * 100}%)` }}
          />
        </div>
        <span className={styles.count}>{slideNumber(activeSlide + 1)} / {slideNumber(slides.length)}</span>
        <Button
          variant="ghost"
          size="icon"
          className={styles.playback}
          aria-label={pauseLabel}
          onClick={() => {
            if (reducedMotion && !motionOverride) {
              setMotionOverride(true);
              setPaused(false);
              return;
            }
            setPaused((value) => !value);
          }}
        >{pauseAutomatic ? <Play aria-hidden="true" /> : <Pause aria-hidden="true" />}</Button>
      </div>
      <details className="home-photo-info">
        <summary aria-label={text("배너 사진 출처", "Banner photo credit")} title={text("배너 사진 출처", "Banner photo credit")}>
          <Info size={17} aria-hidden="true" />
        </summary>
        {currentSlide.credit === "panorama" ? (
          <a href="https://visitbusan.net/archive/dataSearch/view.nm?dataSid=METADATA004935">
            {text("광안대교 야경 · 부산광역시 권기학(2019) · 공공누리 제1유형", "Gwangan Bridge at night · Busan Metropolitan City / Kwon Gi-hak (2019) · KOGL Type 1")}
          </a>
        ) : (
          <span className={styles.credit}>{text("부산 풍경 · Dandi Trip 생성 이미지", "Busan scenery · Dandi Trip generated image")}</span>
        )}
      </details>
    </>
  );
}
