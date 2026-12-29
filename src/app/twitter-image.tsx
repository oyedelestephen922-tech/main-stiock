import { ImageResponse } from "next/og";

export const alt = "MainStocks — The on-chain stock market, reimagined. Built on Ink.";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

/** Link preview shown on X, Telegram, WhatsApp, Discord… for every page of mainstock.lol. */
export default function OpengraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: "72px 80px",
          background:
            "radial-gradient(70% 90% at 85% 20%, rgba(22,119,255,0.35), rgba(5,7,11,0) 70%), #05070b",
          color: "#f4f7fb",
          fontFamily: "sans-serif",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 22 }}>
          <svg width="76" height="76" viewBox="0 0 32 32" fill="none">
            <defs>
              <linearGradient id="g" x1="4" y1="28" x2="27" y2="4" gradientUnits="userSpaceOnUse">
                <stop offset="0" stopColor="#1677FF" />
                <stop offset="0.55" stopColor="#2997FF" />
                <stop offset="1" stopColor="#83C8FF" />
              </linearGradient>
            </defs>
            <path d="M5 10.5 L25.5 5.5" stroke="#2997FF" strokeOpacity="0.4" strokeWidth="1" strokeDasharray="1.5 2" />
            <path d="M5 27 L5 10.5 L14 20 L25.5 5.5 L25.5 27" stroke="url(#g)" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round" />
            <circle cx="5" cy="10.5" r="2.1" fill="#2997FF" />
            <circle cx="14" cy="20" r="1.6" fill="#4DB5FF" />
            <circle cx="25.5" cy="5.5" r="2.5" fill="#83C8FF" />
          </svg>
          <div style={{ display: "flex", fontSize: 44, fontWeight: 800, letterSpacing: 4 }}>
            MAIN<span style={{ color: "#2997FF" }}>STOCKS</span>
          </div>
        </div>

        <div style={{ display: "flex", flexDirection: "column" }}>
          <div style={{ fontSize: 84, fontWeight: 700, lineHeight: 1.05, letterSpacing: -2 }}>The market,</div>
          <div style={{ fontSize: 84, fontWeight: 700, lineHeight: 1.05, letterSpacing: -2, color: "#4DB5FF" }}>
            built around you.
          </div>
          <div style={{ marginTop: 26, fontSize: 30, color: "#a9b4c4" }}>The on-chain stock market, reimagined.</div>
        </div>

        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 28 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 14, color: "#a9b4c4" }}>
            <div style={{ width: 14, height: 14, borderRadius: 7, background: "#2997FF" }} />
            Built on Ink
          </div>
          <div style={{ color: "#f4f7fb", fontWeight: 700 }}>mainstock.lol</div>
        </div>
      </div>
    ),
    size,
  );
}
