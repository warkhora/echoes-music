import { ImageResponse } from "next/og";

export const alt = "Echoes Music: your music, with room to breathe";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

// The hero in one still picture, for links shared in chats and feeds.
export default function Image() {
  const ring = (d: number, color: string, w: number) => (
    <div style={{ position: "absolute", left: 900 - d / 2, top: 300 - d / 2, width: d, height: d, borderRadius: 9999, border: `${w}px solid ${color}`, display: "flex" }} />
  );
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", background: "#07080d", color: "#eef0f6", position: "relative" }}>
        <div style={{ position: "absolute", left: 500, top: -100, width: 800, height: 800, display: "flex", backgroundImage: "radial-gradient(circle, rgba(122,85,255,0.75), rgba(79,209,255,0.14) 45%, rgba(7,8,13,0) 68%)" }} />
        {ring(560, "rgba(184,164,255,0.16)", 2)}
        {ring(430, "rgba(184,164,255,0.32)", 3)}
        {ring(310, "rgba(255,255,255,0.7)", 4)}
        <div style={{ position: "absolute", left: 780, top: 180, width: 240, height: 240, borderRadius: 9999, background: "#05060a", display: "flex" }} />
        <div style={{ display: "flex", flexDirection: "column", justifyContent: "center", paddingLeft: 80 }}>
          <div style={{ fontSize: 34, color: "#b8a4ff", display: "flex" }}>Echoes Music</div>
          <div style={{ fontSize: 88, lineHeight: 1.02, letterSpacing: -4, marginTop: 24, display: "flex", flexDirection: "column" }}>
            <span>Your music,</span><span>with room</span><span>to breathe.</span>
          </div>
          <div style={{ fontSize: 28, marginTop: 32, color: "rgba(238,240,246,0.75)", display: "flex" }}>Free for Windows, macOS and Linux</div>
        </div>
      </div>
    ),
    size,
  );
}
