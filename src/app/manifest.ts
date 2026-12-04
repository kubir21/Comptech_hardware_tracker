import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Comptech Field Tracker",
    short_name: "Field Tracker",
    description: "Proof of arrival and delivery for Comptech hardware engineers.",
    start_url: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#f4f1f5",
    theme_color: "#5c0f26",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
  };
}
