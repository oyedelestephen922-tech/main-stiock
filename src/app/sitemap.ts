import type { MetadataRoute } from "next";
import { ASSETS } from "@/lib/assets";
import { config } from "@/lib/config";

export default function sitemap(): MetadataRoute.Sitemap {
  const base = config.siteUrl;
  const now = new Date();
  return [
    { url: `${base}/`, lastModified: now, changeFrequency: "daily", priority: 1 },
    { url: `${base}/markets`, lastModified: now, changeFrequency: "hourly", priority: 0.9 },
    { url: `${base}/learn`, lastModified: now, changeFrequency: "monthly", priority: 0.6 },
    ...ASSETS.map((a) => ({
      url: `${base}/markets/${a.ticker}`,
      lastModified: now,
      changeFrequency: "hourly" as const,
      priority: 0.7,
    })),
  ];
}
