"use client";

import { PartnerBlock } from "@/components/PartnerBlock";
import { useEffect, useMemo, useState, useRef } from "react";

import { getSupabaseClient } from "@my-small-business/supabase/client";
import Link from "next/link";
import { FaUtensils, FaArrowRight, FaPhone, FaClock, FaEnvelope, FaMapMarkerAlt } from "react-icons/fa";
import { Icon } from "@/components/Icon";
import Image from "next/image";
import { TypewriterText } from "@/components/TypewriterText";
import { Hero } from "./components/Hero";
import { getHomePromotions } from "@/app/actions/promotions";
import { getTopSellingProducts, type TopSellerProduct } from "@/app/actions/top-sellers";
import type { Promotion } from "@/lib/promotions";
import { useFeatureFlag } from "@/hooks/useFeatureFlag";
import { PublicReviewBlock } from "@/components/PublicReviewBlock";
import { ReviewSummaryWidget } from "@/components/ReviewSummaryWidget";
import { AnnouncementModal } from "@/components/AnnouncementModal";
import type { Announcement, StoreHours } from "@my-small-business/types";
import { splitTopSellers } from "@/lib/top-sellers-presentation";
import {
  buildDefaultStoreHours,
  formatStoreHoursTime,
  getCustomStoreHoursOverrides,
  getStoreDateContext,
  getStoreHoursForDate,
  isStoreOpenNow,
} from "@/lib/store-hours";

// Hallmark · component: top-sellers · genre: playful · theme: coastal-market
// states: default · hover · focus · active · loading · empty
// pre-emit critique: P4 H5 E4 S5 R4 V4

interface FeaturedProduct {
  id: string;
  name: string;
  description: string | null;
  sale_price: number;
  image_url: string | null;
  slug?: string | null;
}

interface ContactFormData {
  name: string;
  email: string;
  phone: string;
  message: string;
}

export default function Home() {
  const [featuredProducts, setFeaturedProducts] = useState<FeaturedProduct[]>([]);
  const [topSellers, setTopSellers] = useState<TopSellerProduct[]>([]);
  const [loading, setLoading] = useState(true);
  const [imageErrors, setImageErrors] = useState<Set<string>>(new Set());
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [contactForm, setContactForm] = useState<ContactFormData>({
    name: "",
    email: "",
    phone: "",
    message: "",
  });
  const [contactPhoneError, setContactPhoneError] = useState<string | null>(null);
  const [contactLoading, setContactLoading] = useState(false);
  const [contactMessage, setContactMessage] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const { flags, onlineOrderEnabled, isLoading: flagLoading } = useFeatureFlag();
  const [storeHours, setStoreHours] = useState<StoreHours | null>(null);
  const [homePromotions, setHomePromotions] = useState<Promotion[]>([]);
  // PWA install prompt state
  const [deferredPrompt, setDeferredPrompt] = useState<any>(null);
  const [showInstall, setShowInstall] = useState(false);
  const { featured: featuredTopSellers, remaining: remainingTopSellers } = useMemo(
    () => splitTopSellers(topSellers),
    [topSellers],
  );

  // Check localStorage for dismiss flag
  useEffect(() => {
    const dismissed = localStorage.getItem('pwa-install-dismissed-until');
    if (dismissed && Date.now() < Number(dismissed)) {
      setShowInstall(false);
    }
  }, []);

  useEffect(() => {
    const handler = (e: any) => {
      e.preventDefault();
      // Check if user has dismissed recently
      const dismissed = localStorage.getItem('pwa-install-dismissed-until');
      if (dismissed && Date.now() < Number(dismissed)) {
        setShowInstall(false);
        return;
      }
      setDeferredPrompt(e);
      setShowInstall(true);
    };
    window.addEventListener('beforeinstallprompt', handler);
    return () => window.removeEventListener('beforeinstallprompt', handler);
  }, []);

  useEffect(() => {
    const fetchData = async () => {
      try {
        const supabase = getSupabaseClient();

        // Public RLS ensures only active published announcements are visible
        const [{ data: announcementData, error: announcementError }, { data: storeHoursRow }, { data: defaultsRow }] = await Promise.all([
          supabase
            .from("announcements")
            .select("*")
            .order("priority", { ascending: false })
            .order("starts_at", { ascending: false }),
          supabase.from("settings").select("value").eq("key", "store_hours").maybeSingle(),
          supabase.from("settings").select("value").eq("key", "defaults").maybeSingle(),
        ]);

        const storeHoursVal = storeHoursRow?.value as StoreHours | undefined;
        const defaultsVal = (defaultsRow?.value as { store_open_time?: string; store_close_time?: string } | undefined) ?? {};
        setStoreHours(
          storeHoursVal && typeof storeHoursVal === "object"
            ? storeHoursVal
            : buildDefaultStoreHours(defaultsVal.store_open_time ?? "10:00", defaultsVal.store_close_time ?? "21:00")
        );

        if (announcementError) {
          console.error("Error fetching announcements:", announcementError);
        } else {
          setAnnouncements((announcementData ?? []) as Announcement[]);
        }

        // Fetch featured products marked with is_featured flag
        const { data, error } = await supabase
          .from("sale_products")
          .select("id, name, description, sale_price, image_url, slug")
          .eq("is_active", true)
          .eq("is_featured", true)
          .not("image_url", "is", null)
          .limit(6)
          .order("created_at", { ascending: false });

        if (error) {
          console.error("Error fetching featured products:", error);
        } else {
          setFeaturedProducts(data || []);
        }

        const topSellersResult = await getTopSellingProducts(12);
        if (topSellersResult.data) setTopSellers(topSellersResult.data);

        const promoRes = await getHomePromotions();
        if (promoRes.data) setHomePromotions(promoRes.data);
      } catch (error) {
        console.error("Error fetching data:", error);
      } finally {
        setLoading(false);
      }
    };

    void fetchData();
  }, []);

  const handleInstallClick = async () => {
    if (!deferredPrompt) return;
    deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      setShowInstall(false);
      setDeferredPrompt(null);
    }
  };

  const handleCloseInstall = () => {
    // Dismiss for 7 days
    const sevenDays = 7 * 24 * 60 * 60 * 1000;
    localStorage.setItem('pwa-install-dismissed-until', String(Date.now() + sevenDays));
    setShowInstall(false);
  };
  const enablePickupOrder = flagLoading ? true : (onlineOrderEnabled ?? true);

  // Structured data for SEO
  const structuredData = {
    "@context": "https://schema.org",
    "@type": "Restaurant",
    "name": "Pappa's Ocean Catch",
    "image": `${process.env.NEXT_PUBLIC_SITE_URL || "https://pappasfishnchips.com.au"}/og-image.jpg`,
    "description": "Fresh fish and chips takeaway in Melton. Traditional batter, hand-cut chips, and the freshest seafood daily.",
    "address": {
      "@type": "PostalAddress",
      "addressLocality": "Melton",
      "addressRegion": "VIC",
      "addressCountry": "AU",
    },
    "telephone": "+61397438150",
    "priceRange": "1$-100$",
    "servesCuisine": "Fish and Chips",
    "openingHoursSpecification": [
      {
        "@type": "OpeningHoursSpecification",
        "dayOfWeek": ["Monday", "Tuesday", "Wednesday", "Thursday"],
        "opens": "11:00",
        "closes": "20:30",
      },
      {
        "@type": "OpeningHoursSpecification",
        "dayOfWeek": "Friday",
        "opens": "11:00",
        "closes": "21:00",
      },
      {
        "@type": "OpeningHoursSpecification",
        "dayOfWeek": ["Saturday", "Sunday"],
        "opens": "11:00",
        "closes": "20:30",
      },
    ],
    "url": process.env.NEXT_PUBLIC_SITE_URL || "https://pappasfishnchips.com.au",
    "menu": `${process.env.NEXT_PUBLIC_SITE_URL || "https://pappasfishnchips.com.au"}/menu`,
    "acceptsReservations": false,
    "hasMenu": true,
  };

  const handleContactSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setContactLoading(true);
    setContactMessage(null);

    try {
      const response = await fetch((process.env.NEXT_PUBLIC_API_URL || '') + "/api/contact", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(contactForm),
      });

      const data = await response.json();

      if (data.success) {
        setContactMessage({ type: "success", text: data.message });
        setContactForm({ name: "", email: "", phone: "", message: "" });
      } else {
        setContactMessage({ type: "error", text: data.error || "Failed to send message" });
      }
    } catch (error) {
      setContactMessage({
        type: "error",
        text: "An error occurred. Please try again later.",
      });
    } finally {
      setContactLoading(false);
    }
  };

  useEffect(() => {
    const script = document.createElement('script');
    script.id = 'restaurant-structured-data';
    script.type = 'application/ld+json';
    script.text = JSON.stringify(structuredData);
    document.head.appendChild(script);
    return () => {
      const existingScript = document.getElementById('restaurant-structured-data');
      if (existingScript) {
        existingScript.remove();
      }
    };
  }, [structuredData]);

  // Add an id to the review section for scrolling
  const reviewSectionId = "public-review-section";

  return (
    <>
      <AnnouncementModal announcements={announcements} />
      <div className="min-h-screen bg-white">
        {/* PWA Install Prompt Button */}
        {showInstall && (
          <div
            className="sticky top-0 left-0 w-full z-50 flex items-center justify-between px-4 py-2 bg-gradient-to-r from-blue-500 via-sky-500 to-cyan-500 text-white shadow-md animate-fade-in"
            style={{ minHeight: 0, borderRadius: 0 }}
          >
            <div className="flex items-center gap-2">
              <svg className="w-6 h-6 text-white/90" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4" /></svg>
              <span className="font-medium text-base">Install our app for a better experience!</span>
            </div>
            <div className="flex items-center gap-2">
              <button
                className="px-4 py-1 rounded bg-white text-sky-700 font-semibold hover:bg-sky-100 transition-colors border border-white/30 shadow-sm"
                onClick={handleInstallClick}
              >
                Install
              </button>
              <button
                className="ml-2 p-1 rounded hover:bg-white/20 transition-colors"
                aria-label="Close install prompt"
                onClick={handleCloseInstall}
              >
                <svg className="w-5 h-5 text-white/80" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" /></svg>
              </button>
            </div>
          </div>
        )}
        {/* Hero Section */}
        <Hero
          homePromotions={homePromotions}
          enablePickupOrder={enablePickupOrder}
          reviewSectionId={reviewSectionId}
        />

        {/* Featured Products Section */}
        <section className="py-20 px-4 bg-gradient-to-b from-white to-gray-50">
          <div className="max-w-7xl mx-auto">
            <div className="text-center mb-12">
              <h2 className="text-4xl md:text-5xl font-bold text-gray-900 mb-4">
                Popular Choices
              </h2>
              <p className="text-xl text-gray-600 max-w-2xl mx-auto">
                Discover our chef&apos;s special selections, crafted with the finest ingredients
              </p>
            </div>

            {loading ? (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-8">
                {[...Array(6)].map((_, i) => (
                  <div
                    key={i}
                    className="bg-white rounded-lg shadow-md overflow-hidden animate-pulse"
                  >
                    <div className="h-64 bg-gray-200" />
                    <div className="p-6">
                      <div className="h-6 bg-gray-200 rounded mb-2" />
                      <div className="h-4 bg-gray-200 rounded w-2/3" />
                    </div>
                  </div>
                ))}
              </div>
            ) : featuredProducts.length > 0 ? (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-8">
                {featuredProducts.map((product) => (
                  <Link
                    key={product.id}
                    href={`/order/product/${product.slug?.trim() ? product.slug.trim() : product.id}`}
                    aria-label={`View details for ${product.name}`}
                    className="bg-white rounded-lg shadow-md overflow-hidden hover:shadow-xl transition-shadow group block focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-500"
                  >
                    <div className="relative h-64 overflow-hidden">
                      {product.image_url && !imageErrors.has(product.id) ? (
                        <Image
                          src={product.image_url}
                          alt={product.name}
                          fill
                          className="object-cover group-hover:scale-110 transition-transform duration-300"
                          unoptimized
                          onError={() => {
                            setImageErrors((prev) => new Set(prev).add(product.id));
                          }}
                        />
                      ) : (
                        <div className="w-full h-full bg-gradient-to-br from-rose-100 to-orange-100 flex items-center justify-center">
                          <Icon icon={FaUtensils} className="w-16 h-16 text-rose-300" />
                        </div>
                      )}
                      <div className="absolute inset-0 bg-gradient-to-t from-black/60 to-transparent opacity-0 group-hover:opacity-100 transition-opacity" />
                    </div>
                    <div className="p-6">
                      <h3 className="text-xl font-bold text-gray-900 mb-2">
                        {product.name}
                      </h3>
                      {product.description && (
                        <p className="text-gray-600 mb-4 line-clamp-2">
                          {product.description}
                        </p>
                      )}
                      <div className="flex items-center justify-between">
                        <span className="text-2xl font-bold text-rose-600">
                          ${product.sale_price.toFixed(2)}
                        </span>
                        <span className="text-rose-600 group-hover:text-rose-700 font-semibold flex items-center gap-1">
                          View Details
                          <Icon icon={FaArrowRight} className="w-4 h-4" />
                        </span>
                      </div>
                    </div>
                  </Link>
                ))}
              </div>
            ) : (
              <div className="text-center py-12">
                <p className="text-gray-600 text-lg">
                  Check back soon for our Popular Choices!
                </p>
              </div>
            )}

            <div className="text-center mt-12">
              <Link
                href="/menu"
                className="inline-flex items-center gap-2 px-8 py-4 bg-rose-600 text-white rounded-lg font-semibold text-lg hover:bg-rose-700 transition-colors shadow-lg"
              >
                View Full Menu
                <Icon icon={FaArrowRight} className="w-5 h-5" />
              </Link>
            </div>
          </div>
        </section>

        <section className="bg-slate-950 px-4 py-16 text-white sm:py-20">
          <div className="mx-auto max-w-7xl">
            <div className="mb-8 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
              <div className="max-w-xl">
                <p className="text-sm font-bold uppercase tracking-[0.2em] text-amber-300">Fresh from today&apos;s orders</p>
                <h2 className="mt-3 text-3xl font-bold tracking-tight sm:text-4xl">Top Sellers Today</h2>
                <p className="mt-3 text-base leading-7 text-slate-300">The crowd&apos;s favourites, ranked as the day unfolds.</p>
              </div>
              <Link href="/order" className="inline-flex min-h-11 items-center gap-2 self-start rounded-full border border-white/30 px-5 py-2.5 font-semibold text-white transition hover:border-amber-300 hover:bg-white/10 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-300 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-950 sm:self-auto">
                Start an order <Icon icon={FaArrowRight} className="h-4 w-4" />
              </Link>
            </div>

            {loading ? (
              <div className="grid gap-4 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
                <div className="aspect-[16/10] animate-pulse rounded-3xl bg-slate-800" />
                <div className="grid grid-cols-2 gap-3">{[...Array(6)].map((_, index) => <div key={index} className="aspect-[4/3] animate-pulse rounded-2xl bg-slate-800" />)}</div>
              </div>
            ) : featuredTopSellers.length > 0 ? (
              <div className="grid gap-4 lg:grid-cols-[minmax(0,0.95fr)_minmax(0,1.05fr)]">
                <div className="grid grid-rows-3 gap-3 lg:h-full">
                  {featuredTopSellers.map((product, index) => (
                    <Link key={product.id} href={`/order/product/${product.slug?.trim() ? product.slug.trim() : product.id}`} aria-label={`View ${product.name}, top seller number ${index + 1}`} className="group relative flex min-h-40 min-w-0 overflow-hidden rounded-2xl bg-slate-900 ring-1 ring-white/10 transition hover:ring-amber-300/70 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-300 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-950 lg:min-h-0">
                      {product.image_url ? <Image src={product.image_url} alt={product.name} fill unoptimized className="object-cover transition duration-500 group-hover:scale-105" /> : <div className="absolute inset-0 flex items-center justify-center bg-slate-800"><Icon icon={FaUtensils} className="h-10 w-10 text-amber-300" /></div>}
                      <div className="absolute inset-0 bg-gradient-to-r from-slate-950/95 via-slate-950/50 to-slate-950/10" />
                      <div className="relative flex w-full items-end justify-between gap-3 p-4 sm:p-5">
                        <div className="min-w-0"><span className="inline-flex rounded-full bg-amber-300 px-2.5 py-1 text-[11px] font-black uppercase tracking-[0.12em] text-slate-950">Today&apos;s #{index + 1}</span><h3 className="mt-2 text-lg font-bold leading-tight text-white line-clamp-2 sm:text-xl">{product.name}</h3></div>
                        <span className="shrink-0 text-base font-bold text-amber-300">${product.sale_price.toFixed(2)}</span>
                      </div>
                    </Link>
                  ))}
                </div>

                <div className="grid grid-cols-2 gap-3">
                  {remainingTopSellers.map((product, index) => (
                    <Link key={product.id} href={`/order/product/${product.slug?.trim() ? product.slug.trim() : product.id}`} aria-label={`View ${product.name}, top seller number ${index + 4}`} className="group relative min-w-0 overflow-hidden rounded-2xl bg-slate-900 ring-1 ring-white/10 transition hover:-translate-y-0.5 hover:ring-amber-300/70 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-300 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-950">
                      <div className="relative aspect-[4/3] bg-slate-800">{product.image_url ? <Image src={product.image_url} alt={product.name} fill unoptimized className="object-cover transition duration-300 group-hover:scale-105" /> : <div className="flex h-full items-center justify-center"><Icon icon={FaUtensils} className="h-8 w-8 text-amber-300" /></div>}<span className="absolute left-2 top-2 rounded-full bg-slate-950/85 px-2 py-1 text-xs font-bold text-white">#{index + 4}</span></div>
                      <div className="flex items-start justify-between gap-2 p-3"><h3 className="min-w-0 text-sm font-bold leading-5 text-white line-clamp-2">{product.name}</h3><span className="shrink-0 text-sm font-bold text-amber-300">${product.sale_price.toFixed(2)}</span></div>
                    </Link>
                  ))}
                </div>
              </div>
            ) : (
              <div className="rounded-3xl border border-dashed border-slate-600 bg-slate-900/60 px-6 py-12 text-center"><Icon icon={FaUtensils} className="mx-auto h-10 w-10 text-amber-300" /><p className="mt-4 font-semibold text-white">Today&apos;s favourites are still warming up.</p><Link href="/order" className="mt-4 inline-flex min-h-11 items-center rounded-full bg-amber-300 px-5 py-2.5 font-bold text-slate-950 transition hover:bg-amber-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-slate-950">Browse the menu</Link></div>
            )}
          </div>
        </section>

        {/* Partner Block Section */}
        <PartnerBlock />

        {/* About Section */}
        <section className="py-20 px-4 bg-white">
          <div className="max-w-4xl mx-auto text-center">
            <h2 className="text-4xl md:text-5xl font-bold text-gray-900 mb-6">
              About Us
            </h2>
            <p className="text-xl text-gray-600 leading-relaxed mb-6">
              At Pappa&apos;s Ocean Catch, we&apos;re passionate about serving the finest fish and chips
              made with the freshest catch from the ocean. Our traditional batter recipe, perfected over
              years, creates that perfect golden crunch that pairs beautifully with our hand-cut chips.
            </p>
            <p className="text-xl text-gray-600 leading-relaxed">
              We source only the best quality fish daily, ensuring every meal is fresh, crispy, and
              full of flavor. Whether you&apos;re craving classic fish and chips, or exploring our
              seafood selection, we bring the authentic taste of the ocean to your table.
            </p>
          </div>
        </section>

        {/* Opening Hours Section */}
        {flags?.show_opening_hours !== false && (() => {
          const hours = storeHours ?? buildDefaultStoreHours("11:00", "20:30");
          const { dateStr: todayStr, dayOfWeek: todayDay } = getStoreDateContext(new Date());
          const openNow = isStoreOpenNow(hours);
          const todayOverride = Object.prototype.hasOwnProperty.call(hours, todayStr)
            ? getStoreHoursForDate(hours, todayStr, todayDay)
            : undefined;
          const upcomingOverrides = getCustomStoreHoursOverrides(hours).filter((o) => o.date >= todayStr).slice(0, 5);
          const weekRows: Array<{ key: string; label: string }> = [
            { key: "1", label: "Monday" },
            { key: "2", label: "Tuesday" },
            { key: "3", label: "Wednesday" },
            { key: "4", label: "Thursday" },
            { key: "5", label: "Friday" },
            { key: "6", label: "Saturday" },
            { key: "0", label: "Sunday" },
          ];
          return (
            <section className="py-20 px-4 bg-gradient-to-b from-gray-50 to-white">
              <div className="max-w-4xl mx-auto">
                <div className="text-center mb-12">
                  <div className="inline-flex items-center justify-center w-16 h-16 bg-rose-100 rounded-full mb-4">
                    <Icon icon={FaClock} className="w-8 h-8 text-rose-600" />
                  </div>
                  <h2 className="text-4xl md:text-5xl font-bold text-gray-900 mb-4">
                    Opening Hours
                  </h2>
                  <p className="text-xl text-gray-600 mb-4">
                    We&apos;re here to serve you fresh seafood every day
                  </p>
                  <span
                    className={`inline-flex items-center gap-2 px-4 py-1.5 rounded-full text-sm font-semibold ${
                      openNow
                        ? "bg-emerald-100 text-emerald-800"
                        : "bg-amber-100 text-amber-800"
                    }`}
                  >
                    {openNow ? "Open now for orders" : "Currently closed • Pre-order available"}
                  </span>
                </div>
                <div className="bg-white rounded-lg shadow-lg p-8 md:p-12">
                  {todayOverride !== undefined && (
                    <div className="mb-6 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-center text-sm font-medium text-amber-900">
                      {todayOverride
                        ? `Special hours today: ${formatStoreHoursTime(todayOverride.open)} – ${formatStoreHoursTime(todayOverride.close)}`
                        : "Closed today for a special holiday / closure"}
                    </div>
                  )}
                  <div className="space-y-2 text-center">
                    {weekRows.map(({ key, label }, index) => {
                      const dayHours = hours[key];
                      const isToday = String(todayDay) === key;
                      return (
                        <div
                          key={key}
                          className={`flex items-center justify-between py-3.5 ${
                            index < weekRows.length - 1 ? "border-b border-gray-200" : ""
                          }`}
                        >
                          <span className={`text-lg font-semibold ${isToday ? "text-rose-700" : "text-gray-700"}`}>
                            {label}{isToday ? " (Today)" : ""}
                          </span>
                          <span className={`text-lg md:text-xl font-bold ${dayHours ? "text-rose-600" : "text-gray-400"}`}>
                            {dayHours
                              ? `${formatStoreHoursTime(dayHours.open)} - ${formatStoreHoursTime(dayHours.close)}`
                              : "Closed"}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                  {upcomingOverrides.length > 0 && (
                    <div className="mt-6 pt-6 border-t border-gray-200">
                      <h3 className="text-sm font-semibold uppercase tracking-wide text-gray-500 mb-3 text-center">
                        Upcoming Holiday &amp; Special Hours
                      </h3>
                      <div className="space-y-2">
                        {upcomingOverrides.map(({ date, hours: custom }) => {
                          const formattedDate = new Date(`${date}T12:00:00Z`).toLocaleDateString("en-AU", {
                            weekday: "short",
                            day: "numeric",
                            month: "short",
                            year: "numeric",
                            timeZone: "UTC",
                          });
                          return (
                            <div key={date} className="flex items-center justify-between text-sm py-1.5">
                              <span className="font-medium text-gray-700">{formattedDate}</span>
                              <span className={`font-semibold ${custom ? "text-rose-600" : "text-amber-700"}`}>
                                {custom
                                  ? `${formatStoreHoursTime(custom.open)} - ${formatStoreHoursTime(custom.close)}`
                                  : "Closed"}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </section>
          );
        })()}

        {/* Contact Form Section */}
        <section className="py-20 px-4 bg-white">
          <div className="max-w-4xl mx-auto">
            <div className="text-center mb-12">
              <div className="inline-flex items-center justify-center w-16 h-16 bg-rose-100 rounded-full mb-4">
                <Icon icon={FaEnvelope} className="w-8 h-8 text-rose-600" />
              </div>
              <h2 className="text-4xl md:text-5xl font-bold text-gray-900 mb-4">
                Get in Touch
              </h2>
              <p className="text-xl text-gray-600">
                Have a question or feedback? We&apos;d love to hear from you!
              </p>
            </div>
            <div className="bg-white rounded-lg shadow-lg p-8 md:p-12">
              <form onSubmit={handleContactSubmit} className="space-y-6">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  <div>
                    <label htmlFor="name" className="block text-sm font-medium text-gray-700 mb-2">
                      Name *
                    </label>
                    <input
                      type="text"
                      id="name"
                      required
                      value={contactForm.name}
                      onChange={(e) =>
                        setContactForm({ ...contactForm, name: e.target.value })
                      }
                      className="w-full px-4 py-3 border border-gray-300 rounded-lg bg-white text-gray-900 placeholder:text-gray-400 focus:ring-2 focus:ring-rose-500 focus:border-transparent outline-none transition"
                      placeholder="Your name"
                    />
                  </div>
                  <div>
                    <label htmlFor="email" className="block text-sm font-medium text-gray-700 mb-2">
                      Email *
                    </label>
                    <input
                      type="email"
                      id="email"
                      required
                      value={contactForm.email}
                      onChange={(e) =>
                        setContactForm({ ...contactForm, email: e.target.value })
                      }
                      className="w-full px-4 py-3 border border-gray-300 rounded-lg bg-white text-gray-900 placeholder:text-gray-400 focus:ring-2 focus:ring-rose-500 focus:border-transparent outline-none transition"
                      placeholder="your@email.com"
                    />
                  </div>
                </div>
                <div>
                  <label htmlFor="phone" className="block text-sm font-medium text-gray-700 mb-2">
                    Phone
                  </label>
                  <input
                    type="tel"
                    id="phone"
                    value={contactForm.phone}
                    onChange={(e) => {
                      setContactForm({ ...contactForm, phone: e.target.value });
                      const auPhone = e.target.value.trim();
                      const auPattern = /^(\+61|0)[2-478]\d{8}$/;
                      if (auPhone && !auPattern.test(auPhone.replace(/\s+/g, ''))) {
                        setContactPhoneError('Please enter a valid Australian phone number.');
                      } else {
                        setContactPhoneError(null);
                      }
                    }}
                    className={`w-full px-4 py-3 border ${contactPhoneError ? 'border-red-500' : 'border-gray-300'} rounded-lg bg-white text-gray-900 placeholder:text-gray-400 focus:ring-2 focus:ring-rose-500 focus:border-transparent outline-none transition`}
                    placeholder="e.g. 0412 345 678 or +61412 345 678"
                  />
                  {contactPhoneError && <div className="text-red-500 text-xs mt-1">{contactPhoneError}</div>}
                </div>
                <div>
                  <label htmlFor="message" className="block text-sm font-medium text-gray-700 mb-2">
                    Message *
                  </label>
                  <textarea
                    id="message"
                    required
                    rows={6}
                    value={contactForm.message}
                    onChange={(e) =>
                      setContactForm({ ...contactForm, message: e.target.value })
                    }
                    className="w-full px-4 py-3 border border-gray-300 rounded-lg bg-white text-gray-900 placeholder:text-gray-400 focus:ring-2 focus:ring-rose-500 focus:border-transparent outline-none transition resize-none"
                    placeholder="Tell us how we can help..."
                  />
                </div>
                {contactMessage && (
                  <div
                    className={`p-4 rounded-lg ${contactMessage.type === "success"
                      ? "bg-green-50 text-green-800 border border-green-200"
                      : "bg-red-50 text-red-800 border border-red-200"
                      }`}
                  >
                    {contactMessage.text}
                  </div>
                )}
                <button
                  type="submit"
                  disabled={contactLoading}
                  className="w-full md:w-auto px-8 py-4 bg-rose-600 text-white rounded-lg font-semibold text-lg hover:bg-rose-700 transition-colors shadow-lg hover:shadow-xl disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {contactLoading ? "Sending..." : "Send Message"}
                </button>
              </form>
            </div>
          </div>
        </section>

        {/* Map Section */}
        <section className="py-20 px-4 bg-gradient-to-b from-white to-gray-50">
          <div className="max-w-6xl mx-auto">
            <div className="text-center mb-12">
              <div className="inline-flex items-center justify-center w-16 h-16 bg-rose-100 rounded-full mb-4">
                <Icon icon={FaMapMarkerAlt} className="w-8 h-8 text-rose-600" />
              </div>
              <h2 className="text-4xl md:text-5xl font-bold text-gray-900 mb-4">
                Find Us
              </h2>
              <p className="text-xl text-gray-600">
                Visit us at our location in Melton
              </p>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
              {/* Address Card */}
              <div className="bg-white rounded-lg shadow-lg p-8">
                <h3 className="text-2xl font-bold text-gray-900 mb-4">Our Location</h3>
                <div className="space-y-4">
                  <div className="flex items-start gap-3">
                    <Icon icon={FaMapMarkerAlt} className="w-5 h-5 text-rose-600 mt-1 flex-shrink-0" />
                    <div>
                      <p className="text-lg font-semibold text-gray-900">Pappa&apos;s Ocean Catch</p>
                      <p className="text-gray-600">
                        2/87 Unitt Street<br />
                        Melton VIC 3337<br />
                        Australia
                      </p>
                    </div>
                  </div>
                  <div className="flex items-start gap-3">
                    <Icon icon={FaPhone} className="w-5 h-5 text-rose-600 mt-1 flex-shrink-0" />
                    <div>
                      <p className="text-gray-600">
                        <a href="tel:+61397438150" className="hover:text-rose-600 transition-colors">
                          (03) 9743 8150
                        </a>
                      </p>
                    </div>
                  </div>
                </div>
                <div className="mt-6">
                  <a
                    href="https://www.google.com/maps/dir/?api=1&destination=-37.682364,144.580813"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-2 px-6 py-3 bg-rose-600 text-white rounded-lg font-semibold hover:bg-rose-700 transition-colors shadow-lg hover:shadow-xl"
                  >
                    <Icon icon={FaArrowRight} className="w-4 h-4" />
                    Get Directions
                  </a>
                </div>
              </div>

              {/* Google Maps Embed */}
              <div className="rounded-lg shadow-lg overflow-hidden">
                <iframe
                  src="https://www.google.com/maps/embed?pb=!1m18!1m12!1m3!1d3144.1234567890123!2d144.580813!3d-37.682364!2m3!1f0!2f0!3f0!3m2!1i1024!2i768!4f13.1!3m3!1m2!1s0x6ad6ed3df5090b31%3A0xc1552fd45e7cd665!2sPappa%27s%20Ocean%20Catch!5e0!3m2!1sen!2sau!4v1704960000000!5m2!1sen!2sau"
                  width="100%"
                  height="100%"
                  style={{ minHeight: "400px", border: 0 }}
                  allowFullScreen
                  loading="lazy"
                  referrerPolicy="no-referrer-when-downgrade"
                  title="Pappa's Ocean Catch Location - 2/87 Unitt Street, Melton VIC 3337"
                  className="w-full"
                />
              </div>
            </div>
          </div>
        </section>

        {/* Public Reviews Section - always at the very end of the page */}
        <div id={reviewSectionId}>
          <PublicReviewBlock />
        </div>
      </div>
    </>
  );
}
